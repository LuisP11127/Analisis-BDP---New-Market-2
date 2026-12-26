// Archivo diario de partidos (data/historico/flashscore): lo comparten la publicación
// de la página (scripts/collect-data.mjs guarda la última cuota de Apuesta Total de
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
//   k0: la primera cuota que se leyó de las líneas que se movieron hasta la última
//     (mismo formato que k) y ka0: cuándo se leyó (s). Desde el 11/11/2026;
//   kp: probabilidad del análisis estadístico (la de la página, sin la red) del lado 1
//     en las líneas que muestra la página, con esas mismas cuotas: { mercado: [[línea,
//     p], ...] }. Sirve para calibrar cada mercado con sus resultados
//     (scripts/historico/calibracion.mjs).
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseMarketId } from '../../docs/js/analysis/catalog.js';
import { basicNorm } from '../../docs/js/analysis/matching.js';

export const ODDS_DIR = path.resolve('.cache/archivo-cuotas'); // <fecha>.json: { id: [leídas (s), k, kt | null, kp | null, abre?, consenso?] }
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
// con la cuota de la anterior y su hora en kt. Además, la primera cuota que se leyó de
// cada línea (abre: { a: primera lectura (s), k: { mercado: [[línea, lado 1, lado 2]] } }),
// para ver cuánto se movió hasta el cierre. events: [[id, ofertas]].
export async function saveOdds(date, events, now = Date.now()) {
  if (!events.length) return 0;
  const file = path.join(ODDS_DIR, `${date}.json`);
  const saved = (await readJsonFile(file)) || {};
  const at = Math.round(now / 1000);
  let n = 0;
  for (const [id, offers] of events) {
    const k = oddsK(offers);
    if (!Object.keys(k).length) continue;
    const [prevAt, prevK = {}, prevKt, , prevOpen = null, prevCs = null] = saved[id] || [];
    const kt = {};
    for (const market of Object.keys(prevK)) if (!k[market]) kt[market] = prevKt?.[market] ?? prevAt;
    // kp (probabilidades del análisis) es de cada lectura: lo pone saveModel en esta corrida.
    // El consenso de casas se conserva hasta que saveConsensus guarde uno nuevo.
    saved[id] = [at, { ...prevK, ...k }, Object.keys(kt).length ? kt : null, null, openingK(prevOpen, k, at), prevCs];
    n++;
  }
  await fs.mkdir(ODDS_DIR, { recursive: true });
  await fs.writeFile(file, JSON.stringify(saved));
  return n;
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

// Primera cuota de cada línea: la de antes y, de las líneas nuevas, la de esta lectura.
// Partidos guardados antes de este cambio: su primera lectura es la de ahora.
export function openingK(prev, k, at) {
  const open = { a: prev?.a ?? at, k: { ...(prev?.k || {}) } };
  for (const [market, lines] of Object.entries(k)) {
    const have = open.k[market] || [];
    const known = new Set(have.map((x) => x[0] ?? ''));
    const added = lines.filter((x) => !known.has(x[0] ?? ''));
    if (added.length) open.k[market] = [...have, ...added].sort((x, y) => (x[0] ?? 0) - (y[0] ?? 0));
  }
  return open;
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
    const [at, k, kt = null, , open = null, cs = null] = saved[id];
    saved[id] = [at, k, kt, kp, open, cs];
    n++;
  }
  await fs.writeFile(file, JSON.stringify(saved));
  return n;
}

// Consenso de las otras casas (analysis/consensus.js) junto a la cuota guardada, con la
// hora en que se leyó: { a: leído (s), k: consenso }. entries: [[id, consenso]].
export async function saveConsensus(date, entries, now = Date.now()) {
  if (!entries.length) return 0;
  const file = path.join(ODDS_DIR, `${date}.json`);
  const saved = (await readJsonFile(file)) || {};
  const a = Math.round(now / 1000);
  let n = 0;
  for (const [id, cs] of entries) {
    if (!saved[id] || !cs || !Object.keys(cs).length) continue;
    const row = saved[id];
    while (row.length < 5) row.push(null);
    row[5] = { a, k: cs };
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
// [leídas, k] de saveOdds.
export function archiveMatch(ev, { per = null, stats = null, players = null, odds = null, referee = null } = {}) {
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
    // Árbitro (para medir si sirve en las tarjetas).
    if (referee) m.ref = referee;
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
    // Primera cuota (k0) de las líneas que se movieron hasta la última, y su hora (ka0).
    const k0 = movedK(odds[4]?.k, odds[1]);
    if (k0) {
      m.k0 = k0;
      m.ka0 = odds[4].a;
    }
    // Consenso de las otras casas (cs) y su hora de lectura (csa).
    if (odds[5]?.k && Object.keys(odds[5].k).length) {
      m.cs = odds[5].k;
      m.csa = odds[5].a;
    }
  }
  return m;
}

// De la primera cuota de cada línea, las que no son iguales a la última (las que no se
// movieron no hace falta guardarlas dos veces). null si ninguna se movió.
export function movedK(open, last) {
  if (!open || !last) return null;
  const out = {};
  for (const [market, lines] of Object.entries(open)) {
    const now = new Map((last[market] || []).map((x) => [x[0] ?? '', x]));
    const moved = lines.filter((x) => {
      const y = now.get(x[0] ?? '');
      return y && (y[1] !== x[1] || y[2] !== x[2]);
    });
    if (moved.length) out[market] = moved;
  }
  return Object.keys(out).length ? out : null;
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
// tiempo), tarjetas, remates y tiros al arco (el árbitro viene en el mismo pedido y no
// se vuelve a pedir solo: muchas ligas no lo anuncian); básquet con Más/Menos de jugador: los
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
