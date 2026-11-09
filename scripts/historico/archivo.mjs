// Archivo diario de partidos (data/historico/flashscore): lo comparten la publicación
// de cada hora (scripts/collect-data.mjs guarda la última cuota de Apuesta Total de
// cada partido antes de que empiece) y el flujo "Archivo diario"
// (scripts/historico/archivo-diario.mjs, que la junta con el resultado y las
// estadísticas del partido terminado).
//
// Mismo formato que los históricos de ESPN y Sofascore (fútbol) y de la Euroliga
// (básquet), para que la prueba retrospectiva y el entrenamiento los lean igual:
//   id, t (inicio, s), l: [país, liga], h / a: [id, nombre], g: [local, visita],
//   fútbol: st, ls (tiempos), s (estadísticas: c córners, y amarillas, r rojas,
//     s remates, t tiros al arco, f faltas, p posesión, o fueras de juego, x xG),
//     c1: [local, visita, total] (córners del 1.er tiempo);
//   básquet: q: [[cuartos del local], [de la visita]], p: [[jugadores del local],
//     [de la visita]] con [id, nombre, titular, ...PLAYER_FIELDS] (solo con Más/Menos
//     de jugador en la casa);
//   k: cuotas de Apuesta Total { mercado: [[línea, lado 1, lado 2], ...] } (Más/Menos:
//     más, menos; hándicap: local, visita con la línea del local; ambos anotan: sí, no;
//     ganador: local, visita), ka: cuándo se leyeron (s) y kt: { mercado: cuándo } de
//     los que faltaron en la última lectura (se quedan los de la anterior);
//   kp: probabilidad del análisis estadístico (la de la página, sin la red) del lado 1
//     en las líneas que muestra la página, con esas mismas cuotas: { mercado: [[línea,
//     p], ...] }. Sirve para calibrar cada mercado con sus resultados
//     (scripts/historico/calibracion.mjs);
//   k0a: cuándo se leyeron por primera vez las cuotas del partido (s) y k0: { mercado:
//     [línea, lado 1, lado 2] } con la línea más pareja de esa primera lectura en los
//     mercados en que ya no es la de k (otra línea u otras cuotas). Con las dos se ve
//     hacia dónde movió la casa cada mercado (selector de apuestas, nivel "movimiento").
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseMarketId } from '../../docs/js/analysis/catalog.js';
import { wholeLinesOk } from '../../docs/js/analysis/engine.js';
import { mainLine } from '../../docs/js/analysis/markets.js';
import { basicNorm } from '../../docs/js/analysis/matching.js';

export const ODDS_DIR = path.resolve('.cache/archivo-cuotas'); // <fecha>.json: { id: [leídas (s), k, kt | null, kp?] }
export const PLAYER_FIELDS = ['min', 'pts', 'reb', 'ast', 'tpm', 'stl', 'blk', 'tov', 'oreb', 'dreb', 'ftm', 'fgm', 'fga', 'tpa', 'fta'];
const SIDES = { OU: ['over', 'under'], HCP: ['home', 'away'], BTTS: ['yes', 'no'], ML: ['home', 'away'] };
const FOOTBALL_STATS = { c: 'corners', y: 'yellows', r: 'reds', s: 'shots', t: 'shots_on', f: 'fouls', p: 'possession', o: 'offsides', x: 'xg' };

export const archivePath = (sport, date) => `flashscore/${sport}/${date.slice(0, 4)}/${date.slice(5)}.json`;

// Ofertas de la página (offersFromApuestaTotal) → k. Cada grupo de la casa con sus dos
// lados; una línea repetida (p. ej. el mercado normal y el asiático) va una vez.
export function oddsK(offers = []) {
  const groups = new Map();
  for (const o of offers) {
    const key = o.group || `${o.market}|${o.line ?? ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  }
  const k = {};
  const seen = new Set();
  for (const list of groups.values()) {
    const { market, line } = list[0];
    const sides = SIDES[parseMarketId(market)?.t];
    if (!sides || list.length !== 2 || list.some((o) => o.market !== market || (o.line ?? null) !== (line ?? null))) continue;
    const [a, b] = sides.map((s) => list.find((o) => o.sel === s));
    if (!(a?.price > 1) || !(b?.price > 1)) continue;
    const id = `${market}|${line ?? ''}`;
    if (seen.has(id)) continue;
    seen.add(id);
    (k[market] ||= []).push([line ?? null, a.price, b.price]);
  }
  for (const list of Object.values(k)) list.sort((x, y) => (x[0] ?? 0) - (y[0] ?? 0));
  return k;
}

// La última cuota de cada partido por jugar (se pisa en cada corrida hasta que empieza).
// Un mercado que falta en esta lectura (error al pedirlo, suspendido un rato) se queda
// con la cuota de la anterior y su hora en kt. events: [[id, ofertas]].
export async function saveOdds(date, events, now = Date.now()) {
  if (!events.length) return 0;
  const file = path.join(ODDS_DIR, `${date}.json`);
  const saved = (await readJsonFile(file)) || {};
  const at = Math.round(now / 1000);
  let n = 0;
  for (const [id, offers] of events) {
    const k = oddsK(offers);
    if (!Object.keys(k).length) continue;
    const [prevAt, prevK = {}, prevKt] = saved[id] || [];
    const kt = {};
    for (const market of Object.keys(prevK)) if (!k[market]) kt[market] = prevKt?.[market] ?? prevAt;
    saved[id] = [at, { ...prevK, ...k }, ...(Object.keys(kt).length ? [kt] : [])]; // kp: lo agrega saveModel después
    n++;
  }
  await fs.mkdir(ODDS_DIR, { recursive: true });
  await fs.writeFile(file, JSON.stringify(saved));
  await saveOpening(date, events, at);
  return n;
}

// Primera lectura de cada mercado de cada partido (no se pisa): la línea más pareja con
// sus dos cuotas, en <fecha>-apertura.json: { id: [leída (s), { mercado: [línea, lado 1,
// lado 2] }] }. events: [[id, ofertas, deporte]].
const openingFile = (date) => path.join(ODDS_DIR, `${date}-apertura.json`);
async function saveOpening(date, events, at) {
  const file = openingFile(date);
  const saved = (await readJsonFile(file)) || {};
  let changed = false;
  for (const [id, offers, sport] of events) {
    const k = oddsK(offers);
    const [first = at, rows = {}] = saved[id] || [];
    for (const [market, lines] of Object.entries(k)) {
      if (rows[market]) continue;
      const row = mainLine(lines, { whole: wholeLinesOk(sport, market) });
      if (!row) continue;
      rows[market] = row;
      changed = true;
    }
    if (Object.keys(rows).length) saved[id] = [first, rows];
  }
  if (changed) await fs.writeFile(file, JSON.stringify(saved));
}
export const readOpening = (date) => readJsonFile(openingFile(date)).then((x) => x || {});

// De la primera lectura de un partido ([leída, { mercado: fila }]), los mercados cuya
// línea más pareja ya no es esa en k (las cuotas de ahora): { mercado: fila }.
export function openingDiff(opening, k, sport) {
  const out = {};
  for (const [market, row] of Object.entries(opening?.[1] || {})) {
    const now = mainLine(k?.[market] || [], { whole: wholeLinesOk(sport, market) });
    if (now && JSON.stringify(now) !== JSON.stringify(row)) out[market] = row;
  }
  return out;
}

// Candidatos del análisis estadístico de un partido (engine.baseCandidates) → kp: la
// probabilidad del lado 1 de cada línea analizada.
export function modelK(candidates = []) {
  const kp = {};
  for (const c of candidates) {
    const sides = SIDES[parseMarketId(c.market)?.t];
    // pRaw: sin la calibración del archivo (la publicación no la carga, pero por las dudas).
    const p = c.pRaw ?? c.pBase;
    if (!sides || c.sel !== sides[0] || !Number.isFinite(p)) continue;
    (kp[c.market] ||= []).push([c.line ?? null, Math.round(p * 1e4) / 1e4]);
  }
  for (const list of Object.values(kp)) list.sort((x, y) => (x[0] ?? 0) - (y[0] ?? 0));
  return kp;
}

// Las probabilidades del análisis junto a la última cuota guardada en esta corrida.
// entries: [[id, kp]].
export async function saveModel(date, entries) {
  if (!entries.length) return 0;
  const file = path.join(ODDS_DIR, `${date}.json`);
  const saved = (await readJsonFile(file)) || {};
  let n = 0;
  for (const [id, kp] of entries) {
    if (!saved[id] || !Object.keys(kp).length) continue;
    const [at, k, kt = null] = saved[id];
    saved[id] = [at, k, kt, kp];
    n++;
  }
  await fs.writeFile(file, JSON.stringify(saved));
  return n;
}

export const readOdds = (date) => readJsonFile(path.join(ODDS_DIR, `${date}.json`)).then((x) => x || {});

async function readJsonFile(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

const pairOk = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);

// Partido terminado de Flashscore (getSportDay, con per = periodsFromRow) → fila del
// archivo. stats: parseFsStats (fútbol); players: parseFsPlayers (básquet); odds:
// [leídas, k] de saveOdds; opening: [leída, filas] de la primera lectura (readOpening).
export function archiveMatch(ev, { per = null, stats = null, players = null, odds = null, opening = null } = {}) {
  if (ev.state !== 'finalizado' || !ev.score || !Number.isFinite(ev.score.home) || !Number.isFinite(ev.score.away)) return null;
  const m = {
    id: ev.id,
    t: Math.round(ev.start / 1000),
    l: [ev.category?.name || '', ev.tournament?.name || ''],
    h: [ev.home.id || null, ev.home.name],
    a: [ev.away.id || null, ev.away.name],
    g: [ev.score.home, ev.score.away],
  };
  const periods = Array.isArray(per) && per.every(pairOk) ? per : null;
  if (ev.sport === 'football') {
    // Sin los tiempos no se sabe si hubo prórroga (la casa liquida a los 90 minutos):
    // no va (pasa en ligas chicas). Con prórroga o penales hay más de dos periodos.
    if (!periods) return null;
    m.st = periods.length > 2 ? 'AET' : 'FT';
    m.ls = periods;
    const s = {};
    for (const [code, name] of Object.entries(FOOTBALL_STATS)) if (pairOk(stats?.[name]?.ft)) s[code] = stats[name].ft;
    // Flashscore no pone la fila de rojas si no hubo (la página las cuenta como 0).
    if (s.y && !s.r) s.r = [0, 0];
    if (Object.keys(s).length) m.s = s;
    const c1 = stats?.corners?.h1;
    if (pairOk(c1)) m.c1 = [c1[0], c1[1], c1[0] + c1[1]];
  } else if (ev.sport === 'basketball') {
    if (periods) m.q = [periods.map((p) => p[0]), periods.map((p) => p[1])];
    const p = playersOf(players, ev);
    if (p) m.p = p;
  }
  if (odds?.[1] && Object.keys(odds[1]).length) {
    m.k = odds[1];
    m.ka = odds[0];
    if (odds[2]) m.kt = odds[2];
    if (odds[3] && Object.keys(odds[3]).length) m.kp = odds[3];
    if (Number.isFinite(opening?.[0])) {
      m.k0a = opening[0];
      const k0 = openingDiff(opening, m.k, ev.sport);
      if (Object.keys(k0).length) m.k0 = k0;
    }
  }
  return m;
}

// Tabla de jugadores de Flashscore → [[local], [visita]]. Cada equipo por su nombre (si
// no se reconoce, en el orden del feed: primero el local).
function playersOf(teams, ev) {
  if (!Array.isArray(teams) || teams.length !== 2) return null;
  const same = (a, b) => basicNorm(a || '') === basicNorm(b || '');
  const swapped = same(teams[0].team, ev.away.name) || same(teams[1].team, ev.home.name);
  const ordered = swapped ? [teams[1], teams[0]] : teams;
  const row = (p) => [p.id ? `fs:${p.id}` : null, p.name, null, ...PLAYER_FIELDS.map((f) => (Number.isFinite(p[f]) ? p[f] : null))];
  const out = ordered.map((t) => (t.players || []).filter((p) => p.min > 0).map(row));
  return out.some((list) => list.length) ? out : null;
}

// Junta lo ya archivado de un día con lo nuevo: un partido que terminó tarde se suma al
// día siguiente y a uno guardado se le agrega lo que le faltaba (p. ej. estadísticas
// que Flashscore todavía no tenía, o la tabla de jugadores completa); lo ya guardado no
// cambia.
const playerCount = (p) => (p || []).reduce((n, list) => n + list.length, 0);
// Lo guardado tal cual (en su orden) más lo que solo tiene lo nuevo.
const withMissing = (saved, fresh) => {
  const out = { ...saved };
  for (const [key, value] of Object.entries(fresh)) if (!(key in out)) out[key] = value;
  return out;
};
export function mergeMatches(old = [], fresh = []) {
  const byId = new Map(old.map((m) => [m.id, m]));
  let added = 0;
  let completed = 0;
  for (const m of fresh) {
    if (!m) continue;
    const prev = byId.get(m.id);
    if (!prev) {
      byId.set(m.id, m);
      added++;
      continue;
    }
    const next = withMissing(prev, m);
    if (m.s && prev.s) next.s = withMissing(prev.s, m.s);
    if (m.p && (!prev.p || (prev.p.some((list) => !list.length) && playerCount(m.p) > playerCount(prev.p)))) next.p = m.p;
    if (JSON.stringify(next) !== JSON.stringify(prev)) {
      byId.set(m.id, next);
      completed++;
    }
  }
  const matches = [...byId.values()].sort((a, b) => a.t - b.t || String(a.id).localeCompare(String(b.id)));
  return { matches, added, completed };
}

// ¿Le falta algo que se puede pedir? Fútbol con cuotas: córners (también del 1.er
// tiempo), tarjetas, remates y tiros al arco; básquet con Más/Menos de jugador: los
// jugadores de los dos equipos. (Lo que la liga no tiene se pide solo los días que se
// revisan.)
const FOOTBALL_DETAIL = ['c', 'y', 's', 't'];
export function needsDetail(m, sport) {
  if (!m?.k) return false;
  if (sport === 'football') return !m.s || FOOTBALL_DETAIL.some((x) => !m.s[x]) || !m.c1;
  if (sport === 'basketball') return hasPlayerLines(m.k) && !(m.p && m.p.every((list) => list.length));
  return false;
}
export const hasPlayerLines = (k) => Object.keys(k || {}).some((x) => /^OU\.pl_/.test(x));
