// Pestaña Ruta: los resultados del Historial resumidos en grupos de apuestas (nivel de
// confianza de cada método, tipo de mercado y lado, cada combinación de errores de cuota)
// con un veredicto según la ganancia y cuántas apuestas hay, la ruta (qué seguir y qué
// evitar) y las apuestas por jugar de un día que caen en lo que conviene seguir.
import { addSides, latestByMethod, marketTypeOf, marketTypeOfKey, sideOf, SIDES } from './history.js';
import { LEVELS } from './analysis/picks.js';
import { LEVELS as ERROR_LEVELS } from './errores.js';
import { sportOf } from './sports.js';

export const METHOD_NAMES = { estadistico: 'Estadístico', red_neuronal: 'Red neuronal' };
const SIDE_NAMES = Object.fromEntries(SIDES);

// Resueltas mínimas para opinar de un grupo; con menos, cualquier resultado puede ser suerte.
export const MIN_N = 20;

// Veredictos, de mejor a peor. "Apostar" pide ganancia, al menos 40 resueltas y que sea
// difícil que salga por suerte (la ganancia está a 2 errores estándar o más de cero);
// "Evitar", pérdida a 1,5 errores estándar o más. Con muchos grupos, alguno sale bien por
// azar: por eso la exigencia es alta.
export const VERDICTS = {
  apostar: { name: 'Apostar', icon: '✓', text: 'Ganó con suficientes apuestas para que no parezca solo suerte.' },
  prometedor: { name: 'Prometedor', icon: '◐', text: 'Gana, pero todavía puede ser suerte: seguir mirando.' },
  neutral: { name: 'Sin ventaja', icon: '–', text: 'Ni gana ni pierde de forma clara.' },
  evitar: { name: 'Evitar', icon: '✕', text: 'Pierde con suficientes apuestas para que no parezca solo mala suerte.' },
  pocas: { name: 'Pocas apuestas', icon: '…', text: `Menos de ${MIN_N} resueltas: todavía no dice nada.` },
};
const VERDICT_ORDER = Object.keys(VERDICTS);
export const compareVerdicts = (a, b) => VERDICT_ORDER.indexOf(a.verdict.id) - VERDICT_ORDER.indexOf(b.verdict.id) || (b.verdict.z ?? 0) - (a.verdict.z ?? 0);

// Veredicto de un grupo de apuestas a 1 u cada una: { id, n, roi, hit, odds, z }. z: la
// ganancia por apuesta dividida por su error estándar, que sale del acierto y de la cuota
// media de las ganadas (aproximada desde la ganancia).
export function verdictOf(s) {
  const n = (s?.won || 0) + (s?.lost || 0);
  const roi = s?.staked ? s.profit / s.staked : null;
  const hit = n ? s.won / n : null;
  if (n < MIN_N || roi == null) return { id: 'pocas', n, roi, hit, odds: null, z: null };
  const odds = s.won ? 1 + (s.profit + s.lost) / s.won : 2;
  const p = (s.won + 1) / (n + 2); // sin 0 ni 1: con todas ganadas el error no es cero
  const z = roi / Math.max(odds * Math.sqrt((p * (1 - p)) / n), 1e-6);
  const id = roi > 0 ? (n >= 40 && z >= 2 ? 'apostar' : z >= 1 ? 'prometedor' : 'neutral') : z <= -1.5 ? 'evitar' : 'neutral';
  return { id, n, roi, hit, odds, z };
}

const typeName = (key) => {
  const t = marketTypeOfKey(key);
  return `${sportOf(t.sport).name} · ${t.name}`;
};
export const comboName = (id) => {
  const [venue, n, level] = String(id).split('|');
  return `Últimos ${n} · Exigencia ${ERROR_LEVELS[level]?.name || level} · ${venue === 'all' ? 'Todos los partidos' : 'Local / Visita'}`;
};

// Grupos de apuestas de los totales del Historial (history.totals), cada uno con su veredicto:
// - nivel: cada nivel de confianza de cada método (todos los deportes);
// - lado: cada tipo de mercado y lado de cada método, sin Baja y Baja aparte (vista vs);
// - error: cada una de las 18 combinaciones de errores de cuota, por deporte.
// match: con qué se reconoce una apuesta de ese grupo (routeBets). Si el estadístico y la red
// neuronal tienen exactamente los mismos resultados en un grupo (la red todavía no corrige
// ese mercado), va una vez, "Estadístico y Red neuronal", con los ids de los dos (ids).
export function segments(t) {
  const out = [];
  const push = (seg) => out.push({ ...seg, ids: [seg.id], verdict: verdictOf(seg.stats) });
  for (const [m, name] of Object.entries(METHOD_NAMES)) {
    const ms = t?.methods?.[m];
    if (!ms) continue;
    for (const l of LEVELS) {
      if (ms.byLevel?.[l.id]) push({ id: `nivel|${m}|${l.id}`, kind: 'nivel', name: `${name} · nivel ${l.name}`, where: `Historial › Nivel de confianza (${name})`, stats: ms.byLevel[l.id], match: { method: m, level: l.id } });
    }
    for (const group of ['main', 'baja']) {
      const byKey = addSides({}, ms.vs?.[group]);
      for (const [key, sides] of Object.entries(byKey)) {
        for (const [side, stats] of Object.entries(sides)) {
          push({
            id: `lado|${m}|${group}|${key}|${side}`,
            kind: 'lado',
            name: `${name} · ${typeName(key)} · ${SIDE_NAMES[side] || side} ${group === 'baja' ? '(nivel Baja)' : '(sin Baja)'}`,
            where: `Historial › vs (${name}, ${group === 'baja' ? 'Solo Baja' : 'Sin Baja'})`,
            stats,
            match: { method: m, group, type: key, side },
          });
        }
      }
    }
  }
  const same = (a, b) => ['n', 'won', 'lost', 'void', 'pending'].every((k) => (a[k] || 0) === (b[k] || 0)) && Math.abs((a.profit || 0) - (b.profit || 0)) < 0.005;
  const merged = [];
  for (const seg of out) {
    if (seg.match.method !== 'red_neuronal') {
      merged.push(seg);
      continue;
    }
    const twin = merged.find((x) => x.match.method === 'estadistico' && x.id === seg.id.replace('|red_neuronal|', '|estadistico|'));
    if (twin && same(twin.stats, seg.stats)) {
      twin.ids.push(seg.id);
      twin.name = twin.name.replace(/^Estadístico/, 'Estadístico y Red neuronal');
      twin.where = twin.where.replace('(Estadístico', '(cualquiera de los dos');
      twin.match = { ...twin.match, method: 'ambos' };
    } else merged.push(seg);
  }
  out.splice(0, out.length, ...merged);
  for (const [id, c] of Object.entries(t?.erroresGrid || {})) {
    for (const [sport, stats] of Object.entries(c.bySport || {})) {
      push({ id: `error|${id}|${sport}`, kind: 'error', name: `Error de cuota · ${comboName(id)} · ${sportOf(sport).name}`, where: 'Historial › Errores de cuota', stats, match: { combo: id, sport } });
    }
  }
  return out;
}

// La ruta: lo que conviene seguir (Apostar y Prometedor, de más a menos firme) y lo que
// conviene evitar (de más a menos claro).
export function route(segs, { follow = 10, avoid = 8 } = {}) {
  const good = segs.filter((s) => s.verdict.id === 'apostar' || s.verdict.id === 'prometedor').sort(compareVerdicts);
  const bad = segs.filter((s) => s.verdict.id === 'evitar').sort((a, b) => a.verdict.z - b.verdict.z);
  return { follow: good.slice(0, follow), avoid: bad.slice(0, avoid), followAll: good.length, avoidAll: bad.length };
}

// Apuestas por jugar del día que caen en grupos para seguir: los picks de cada método (por
// su nivel y por su tipo de mercado y lado) y los errores de cuota de las 18 combinaciones.
// Cada apuesta una vez, con los grupos que la recomiendan (why) y los que dicen evitarla
// (warn), de la más firme a la menos.
export function routeBets(day, segs, now = Date.now()) {
  const byId = new Map(segs.flatMap((s) => s.ids.map((id) => [id, s])));
  const out = new Map();
  const add = (b, from, ids) => {
    if (!b || b.status !== 'pending' || !(b.start > now) || !(b.odds > 1)) return;
    const found = ids.map((id) => byId.get(id)).filter(Boolean);
    const why = found.filter((s) => s.verdict.id === 'apostar' || s.verdict.id === 'prometedor');
    if (!why.length) return;
    const key = `${b.eventId}|${b.market}|${b.sel}|${b.line}`;
    const old = out.get(key) || { ...b, from: [], why: [], warn: [] };
    if (!old.from.includes(from)) old.from.push(from);
    if (b.odds > old.odds) Object.assign(old, { odds: b.odds, source: b.source });
    for (const s of why) if (!old.why.includes(s)) old.why.push(s);
    for (const s of found.filter((x) => x.verdict.id === 'evitar')) if (!old.warn.includes(s)) old.warn.push(s);
    out.set(key, old);
  };
  for (const [m, { picks }] of latestByMethod(day || {})) {
    for (const p of picks.values()) {
      const side = sideOf(p);
      const group = p.level === 'baja' ? 'baja' : 'main';
      add(p, m, [`nivel|${m}|${p.level}`, side ? `lado|${m}|${group}|${marketTypeOf(p.sport, p.market).key}|${side}` : null]);
    }
  }
  for (const e of day?.erroresGrid || []) add(e, 'errores', Object.keys(e.combos || {}).map((id) => `error|${id}|${e.sport}`));
  const best = (b) => Math.max(...b.why.map((s) => (s.verdict.id === 'apostar' ? 100 : 0) + (s.verdict.z ?? 0)));
  return [...out.values()].map((b) => ({ ...b, why: b.why.sort(compareVerdicts) })).sort((a, b) => best(b) - best(a) || a.start - b.start);
}

// Ganancia acumulada día a día (desde `from`): estadístico y red neuronal sin Baja, errores
// de cuota y Random Bets ([id, nombre, nombre corto]). [{ date, estadistico, ... }] (u acumuladas).
export const SERIES = [
  ['estadistico', 'Estadístico (sin Baja)', 'Estadístico'],
  ['errores', 'Errores de cuota', 'Errores de cuota'],
  ['red_neuronal', 'Red neuronal (sin Baja)', 'Red neuronal'],
  ['random', 'Random Bets', 'Random Bets'],
];
export function profitSeries(index, { from = null } = {}) {
  const sum = Object.fromEntries(SERIES.map(([id]) => [id, 0]));
  const days = Object.keys(index?.days || {})
    .filter((d) => !from || d >= from)
    .sort();
  return days.map((date) => {
    const s = index.days[date];
    const of = { estadistico: s.methods?.estadistico, red_neuronal: s.methods?.red_neuronal, errores: s.errores, random: s.random };
    for (const [id] of SERIES) sum[id] += of[id]?.profit || 0;
    return { date, ...Object.fromEntries(SERIES.map(([id]) => [id, Math.round(sum[id] * 100) / 100])) };
  });
}

// Mejor combinación de errores de cuota de un lugar (y deporte): la de mejor ROI con al menos MIN_N resueltas.
export function bestCombo(grid = {}, venue = 'all', sport = 'todos') {
  let best = null;
  for (const [id, c] of Object.entries(grid)) {
    if (!id.startsWith(`${venue}|`)) continue;
    const s = sport === 'todos' ? c : c.bySport?.[sport];
    const v = verdictOf(s);
    if (v.id !== 'pocas' && (!best || v.roi > best.verdict.roi)) best = { id, stats: s, verdict: v };
  }
  return best;
}

