// Analista del Selector: de los picks de cada análisis elige las mejores del día y una IA
// (Gemini, gemini.js) busca el contexto en internet y dice Apostar o No apostar.
//
// Filtro (nuestro código, con los números del análisis):
// - fútbol y básquet; en básquet, solo las directas (las inversas siguen en Jugadores);
// - cuota de al menos ANALYST_MIN_ODDS, sin Ganador ni Ambos anotan en el primer tiempo;
// - partidos que todavía no empezaron;
// - las ANALYST_TOP del día con mayor % del modelo (el promedio de los métodos que la
//   mandaron): en las simulaciones, la confianza del modelo fue la señal que más pesó.
// IA, por partido (una investigación para todas sus apuestas, para gastar menos cupo):
// 1. investigación con búsqueda en Google (bajas, alineaciones, rotaciones, motivación,
//    clima, árbitro, movimiento de cuotas) con sus fuentes;
// 2. veredicto en JSON: apostar / no_apostar, su probabilidad y por qué. Decide la IA;
//    un "apostar" sin fuentes de la búsqueda se guarda como "no_apostar".
// Memoria: cómo le fue antes a sus veredictos (por tipo de mercado) va en cada consulta.
import { compactAnalysis, countsInStats, coreLeagueOf, marketTypeOf, marketTypeOfKey, selectorKey } from './history.js';
import { EXCLUDED_TYPES } from './selector.js';
import { BOOKMAKERS } from './analysis/picks.js';
import { parseJson } from './gemini.js';

export const ANALYST_MIN_ODDS = 1.7;
export const ANALYST_TOP = 10;
// Margen antes del inicio: un partido que empieza en menos de esto ya no se analiza.
export const ANALYST_LEAD_MS = 10 * 60 * 1000;
const SPORTS = new Set(['football', 'basketball']);
const METHOD = { estadistico: 'Estadístico', red_neuronal: 'Red neuronal', red_unica: 'RN All' };

const excludedType = (type) => EXCLUDED_TYPES.has(type) || /\|ML$/.test(type);
const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);

// Candidatas del Analista entre los picks de los análisis hechos juntos: copias de los
// picks con lo que dijo cada método (ps), su puntaje (score) y los últimos partidos del
// jugador (last5). taken: claves ya analizadas ese día; already: cuántas ya tiene el día.
export function analystCandidates(results, { taken = new Set(), already = 0, now = Date.now(), top = ANALYST_TOP, minOdds = ANALYST_MIN_ODDS } = {}) {
  const picks = new Map();
  const last5 = new Map();
  for (const r of results) {
    for (const c of r.candidates || []) if (Array.isArray(c.last5)) last5.set(`${c.eventId}|${c.market}|${c.sel}|${c.line}`, c.last5);
    const stored = compactAnalysis(r);
    for (const p of stored.picks) {
      if (!countsInStats(p)) continue;
      const k = selectorKey(p);
      if (!picks.has(k)) {
        const ev = stored.events?.[p.eventId] || {};
        picks.set(k, { p, from: [], ps: {}, ev, run: stored.run });
      }
      const x = picks.get(k);
      if (!x.from.includes(r.method)) x.from.push(r.method);
      if (Number.isFinite(p.p)) x.ps[r.method] = r3(p.p);
    }
  }
  const out = [];
  for (const [k, { p, from, ps, ev, run }] of picks) {
    const type = marketTypeOf(p.sport, p.market).key;
    if (!SPORTS.has(p.sport) || excludedType(type) || taken.has(k)) continue;
    if (!(p.odds >= minOdds)) continue;
    if (!(Number(p.start) > now + ANALYST_LEAD_MS)) continue;
    const probs = Object.values(ps);
    if (!probs.length) continue;
    const score = probs.reduce((a, x) => a + x, 0) / probs.length;
    const { factors, prices: _pr, pBase: _pb, reference: _r, score: _s, ...bet } = p;
    const { country, league } = coreLeagueOf(ev);
    out.push({ ...bet, from, run, country, league, inv: false, ps, an: { score: r3(score) }, factors: factors || [], ...(last5.has(k) ? { last5: last5.get(k) } : {}), ev: { home: ev.home || '', away: ev.away || '', league: ev.league || '', country: ev.country || '' } });
  }
  out.sort((a, b) => b.an.score - a.an.score || b.odds - a.odds || String(a.label).localeCompare(String(b.label), 'es'));
  return out.slice(0, Math.max(0, top - already));
}

// Las candidatas agrupadas por partido (una investigación por partido), en orden de inicio.
export function byMatch(cands) {
  const groups = new Map();
  for (const c of cands) (groups.get(c.eventId) || groups.set(c.eventId, []).get(c.eventId)).push(c);
  return [...groups.values()].sort((a, b) => (a[0].start || 0) - (b[0].start || 0));
}

// ---- Memoria: cómo le fue antes a la IA ----

const won = (s) => s === 'won' || s === 'half_won';
const lost = (s) => s === 'lost' || s === 'half_lost';

// Resumen de los veredictos ya resueltos (de las apuestas del Analista de días anteriores):
// por veredicto y tipo de mercado, acertadas/resueltas. Texto corto para la consulta.
export function memoryText(bets = []) {
  const done = bets.filter((b) => b.ia && (won(b.status) || lost(b.status)));
  if (!done.length) return 'Todavía no hay veredictos tuyos resueltos.';
  const groups = new Map();
  for (const b of done) {
    const k = `${b.ia.veredicto}|${marketTypeOf(b.sport, b.market).key}`;
    const g = groups.get(k) || { w: 0, n: 0 };
    g.n++;
    if (won(b.status)) g.w++;
    groups.set(k, g);
  }
  const total = (v) => {
    const l = done.filter((b) => b.ia.veredicto === v);
    const w = l.filter((b) => won(b.status)).length;
    return l.length ? `${w}/${l.length} (${Math.round((w * 100) / l.length)}%)` : 'sin resueltas';
  };
  const lines = [...groups.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 12)
    .map(([k, g]) => {
      const [v, type] = k.split(/\|(.*)/s);
      return `- ${v === 'apostar' ? 'Apostar' : 'No apostar'} en ${marketTypeOfKey(type).name}: ${g.w}/${g.n} acertadas`;
    });
  return [`Tus veredictos anteriores (apuestas ya resueltas): "apostar" ${total('apostar')}, "no_apostar" ${total('no_apostar')} (en "no_apostar", acertada quiere decir que la apuesta igual se ganó).`, ...lines].join('\n');
}

// ---- Mensajes ----

const fmtPct = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : '–');
const limaTime = (ms) => new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
const SPORT = { football: 'fútbol', basketball: 'básquet' };

// Línea de una candidata con nuestros números.
export function betLine(c, i) {
  const ps = Object.entries(c.ps || {})
    .map(([m, p]) => `${METHOD[m] || m} ${fmtPct(p)}`)
    .join(', ');
  const parts = [
    `[${i + 1}] id=${selectorKey(c)}`,
    `Apuesta: ${c.label}`,
    `Cuota ${c.odds} en ${BOOKMAKERS[c.source] || c.source || 'la casa'} (la casa le da ${fmtPct(1 / c.odds)} con su margen)`,
    `Nuestro modelo: ${ps || '–'}${c.level ? ` · nivel ${c.level}` : ''}`,
  ];
  if (Array.isArray(c.last5) && c.last5.length) parts.push(`Últimos partidos del jugador en esa estadística (del más reciente): ${c.last5.join(', ')}`);
  if (c.factors?.length) parts.push(`Datos del análisis: ${c.factors.slice(0, 8).join(' | ')}`);
  return parts.join('\n   ');
}

const matchName = (g) => `${g[0].ev.home || '?'} vs ${g[0].ev.away || '?'}`;

export function researchPrompt(group) {
  const c = group[0];
  return [
    `Eres un analista de apuestas deportivas. Investiga en internet el partido de ${SPORT[c.sport] || c.sport} ${matchName(group)} (${[c.ev.league, c.ev.country].filter(Boolean).join(', ')}), que empieza el ${limaTime(c.start)} (hora de Lima).`,
    '',
    'Busca información actual y verificable que pueda cambiar el resultado de estas apuestas:',
    ...group.map((x, i) => `[${i + 1}] ${x.label}`),
    '',
    'Revisa, según corresponda: bajas, lesiones y suspensiones; alineaciones o quintetos probables; rotaciones y calendario (partidos seguidos, copas entre semana, viajes); motivación (descenso, clasificación, nada en juego); clima y estado de la cancha (fútbol); árbitro y su promedio de tarjetas (si hay apuestas de tarjetas); forma reciente y enfrentamientos directos; movimiento de las cuotas.',
    'No inventes datos. Si no encuentras algo, dilo. Responde en español, breve, con lo encontrado para cada apuesta por su número.',
  ].join('\n');
}

export const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    apuestas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          veredicto: { type: 'string', enum: ['apostar', 'no_apostar'] },
          prob: { type: 'number', description: 'Tu probabilidad de que la apuesta se gane, de 0 a 1' },
          a_favor: { type: 'array', items: { type: 'string' } },
          en_contra: { type: 'array', items: { type: 'string' } },
          resumen: { type: 'string' },
        },
        required: ['id', 'veredicto', 'prob', 'a_favor', 'en_contra', 'resumen'],
      },
    },
  },
  required: ['apuestas'],
};

export function verdictPrompt(group, research, memory) {
  return [
    `Eres un analista de apuestas deportivas. Decide, para cada apuesta del partido ${matchName(group)}, si conviene apostar o no.`,
    '',
    'Nuestros números (del análisis estadístico y las redes neuronales de la página):',
    ...group.map((c, i) => betLine(c, i)),
    '',
    'Lo que se encontró en internet sobre el partido:',
    research || '(no se encontró información)',
    '',
    memory,
    '',
    'Para cada apuesta di "apostar" o "no_apostar", con tu probabilidad de que se gane (de 0 a 1), los motivos a favor y en contra (cortos y concretos) y un resumen de una línea.',
    'Ten en cuenta la cuota: apostar solo tiene sentido si crees que la probabilidad real es mayor que la que da la casa. Si la información es insuficiente o contradictoria, di "no_apostar".',
    'Responde solo con JSON: {"apuestas": [{"id", "veredicto", "prob", "a_favor", "en_contra", "resumen"}]}, con el mismo id de cada apuesta.',
  ].join('\n');
}

// ---- Veredictos ----

const clip = (list, n = 5, len = 220) =>
  (Array.isArray(list) ? list : [])
    .map((x) => String(x).trim())
    .filter(Boolean)
    .slice(0, n)
    .map((x) => (x.length > len ? `${x.slice(0, len - 1)}…` : x));

// Apuesta del Analista para guardar: la candidata con el veredicto de la IA. Sin fuentes
// de la búsqueda, un "apostar" queda como "no_apostar" (sinFuentes).
export function withVerdict(c, v, { sources = [], models = {}, at = new Date().toISOString() } = {}) {
  const { ev: _e, factors: _f, ...bet } = c;
  const said = v?.veredicto === 'apostar' ? 'apostar' : 'no_apostar';
  const noSources = said === 'apostar' && !sources.length;
  return {
    ...bet,
    ia: {
      veredicto: noSources ? 'no_apostar' : said,
      ...(noSources ? { sinFuentes: true } : {}),
      prob: Number.isFinite(v?.prob) ? r3(Math.min(1, Math.max(0, v.prob))) : null,
      a_favor: clip(v?.a_favor),
      en_contra: clip(v?.en_contra),
      resumen: clip([v?.resumen], 1, 300)[0] || '',
      fuentes: sources.slice(0, 8),
      modelos: models,
      at,
    },
  };
}

// Analiza las candidatas con la IA, partido por partido. ask(list, prompt, opts) es
// gemini.ask (inyectable para las pruebas). onProgress({ done, total, match, items }).
// → { items, errors }: las apuestas con veredicto y los partidos que no se pudieron analizar.
export async function runAnalyst(cands, { ask, research, verdict, memory = '', onProgress = () => {} }) {
  const groups = byMatch(cands);
  const items = [];
  const errors = [];
  let done = 0;
  for (const g of groups) {
    const match = matchName(g);
    onProgress({ done, total: cands.length, match, items });
    try {
      const found = await ask(research, researchPrompt(g), { search: true });
      const answer = await ask(verdict, verdictPrompt(g, found.text, memory), { schema: VERDICT_SCHEMA });
      const parsed = parseJson(answer.text);
      const byId = new Map((parsed?.apuestas || []).map((v) => [String(v.id), v]));
      const at = new Date().toISOString();
      g.forEach((c, i) => {
        // La IA a veces devuelve el número de la apuesta en vez del id.
        const v = byId.get(selectorKey(c)) || byId.get(String(i + 1)) || parsed?.apuestas?.[i];
        if (!v) return errors.push({ match, label: c.label, error: 'La IA no devolvió veredicto para esta apuesta' });
        items.push(withVerdict(c, v, { sources: found.sources, models: { investigacion: found.model, veredicto: answer.model }, at }));
      });
    } catch (e) {
      errors.push({ match, error: e.message });
      if (e.status === 401 || e.status === 403) break; // clave mala: no sirve seguir
      if (e.status === 429 && /cupo/.test(e.message)) break; // sin cupo en ningún modelo
    }
    done += g.length;
    onProgress({ done, total: cands.length, match, items });
  }
  return { items, errors };
}
