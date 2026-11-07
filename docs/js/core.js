// Pestaña Core: aciertos de todas las apuestas guardadas (por tipo de mercado, liga, línea y
// número de repeticiones de los errores de cuota), de un día o de todos los días juntos,
// a partir de las listas cortas que guarda history.coreEntry.
import { profitOf } from './analysis/outcomes.js';
import { CORE_ORIGINS, CORE_SPORTS, CORE_STATUS_OF, marketTypeOf } from './history.js';

// Desde este día se guardan las 18 combinaciones de los errores de cuota (número de veces).
export const REPEAT_FROM = '2026-10-23';
// Menos resueltas que esto: la fila va en gris (una sola apuesta mueve mucho el porcentaje).
export const FEW = 10;

// Apuestas de los días elegidos ({ fecha: lista de Core }), como objetos. Con varios días,
// la misma apuesta (mismo origen, partido, mercado, lado y línea) guardada en dos días
// cuenta una vez: la que tiene resultado, o la del primer día.
export function coreBets(days = {}, { date = 'todos', sport = 'todos', origin = null } = {}) {
  const dates = Object.keys(days)
    .filter((d) => date === 'todos' || d === date)
    .sort();
  const out = new Map();
  for (const d of dates) {
    const { leagues = [], rows = [] } = days[d] || {};
    for (const [o, s, eventId, market, sel, line, st, odds, g, rn, rl] of rows) {
      const from = CORE_ORIGINS[o];
      const sp = CORE_SPORTS[s];
      if (origin && from !== origin) continue;
      if (sport !== 'todos' && sp !== sport) continue;
      const key = `${o}|${eventId}|${market}|${sel}|${line}`;
      const old = out.get(key);
      const status = CORE_STATUS_OF[st] || 'pending';
      if (old && (old.status !== 'pending' || status === 'pending')) continue;
      const [country, league] = leagues[g] || ['', ''];
      out.set(key, { date: d, origin: from, sport: sp, eventId, market, sel, line, status, odds, country, league, rn: rn ?? null, rl: rl ?? null });
    }
  }
  return [...out.values()];
}

// Aciertos, ganancia (a 1 u por apuesta), cuota media de las resueltas y pendientes.
export function coreStats(bets = []) {
  const s = { n: 0, won: 0, lost: 0, void: 0, pending: 0, profit: 0, staked: 0, oddsSum: 0 };
  for (const b of bets) {
    s.n++;
    if (b.status === 'pending') {
      s.pending++;
      continue;
    }
    if (b.status === 'void') {
      s.void++;
      continue;
    }
    if (b.status === 'won' || b.status === 'half_won') s.won++;
    else s.lost++;
    s.profit += profitOf(b.status, b.odds);
    s.staked++;
    s.oddsSum += b.odds || 0;
  }
  return s;
}

export const resolvedOf = (s) => s.won + s.lost;
export const hitOf = (s) => (resolvedOf(s) ? s.won / resolvedOf(s) : null);
export const roiOf = (s) => (s.staked ? s.profit / s.staked : null);
export const meanOddsOf = (s) => (s.staked ? s.oddsSum / s.staked : null);

const compareTypes = (a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.name.localeCompare(b.name, 'es');

// Por tipo de mercado, en el orden de la lista: [{ key, sport, name, bets }].
export function byType(bets) {
  const groups = new Map();
  for (const b of bets) {
    const t = marketTypeOf(b.sport, b.market);
    if (!groups.has(t.key)) groups.set(t.key, { ...t, bets: [] });
    groups.get(t.key).bets.push(b);
  }
  return [...groups.values()].sort(compareTypes);
}

// Por liga, de más a menos resueltas: [{ key, country, league, bets }].
export function byLeague(bets) {
  const groups = new Map();
  for (const b of bets) {
    const key = `${b.country}|${b.league}`;
    if (!groups.has(key)) groups.set(key, { key, country: b.country, league: b.league, bets: [] });
    groups.get(key).bets.push(b);
  }
  const resolved = (g) => g.bets.filter((b) => b.status !== 'pending' && b.status !== 'void').length;
  return [...groups.values()].sort((a, b) => resolved(b) - resolved(a) || b.bets.length - a.bets.length || a.league.localeCompare(b.league, 'es'));
}

const SIDE_ORDER = ['over', 'under', 'yes', 'no', 'home', 'away', 'draw'];
const SIDE_NAME = { over: 'Más', under: 'Menos', yes: 'Sí', no: 'No', home: 'Local', away: 'Visita', draw: 'Empate' };
const fmtLine = (x, sign) => {
  const v = Math.round(x * 100) / 100;
  return `${sign && v > 0 ? '+' : ''}${String(v).replace('-', '−')}`;
};

// Nombre de un lado y su línea: "Más 2.5", "Local +0.5", "Visita −0.5", "Sí". En los
// hándicaps la línea guardada es la del local: la de la visita es la contraria.
export function lineName(market, sel, line) {
  const side = SIDE_NAME[sel] || sel;
  if (line == null || line === '') return side;
  const handicap = /^HCP/.test(String(market));
  const value = handicap && sel === 'away' ? -line : line;
  return `${side} ${fmtLine(value, handicap)}`;
}

// Por lado y línea (dentro de un tipo de mercado): Más antes que Menos, líneas de menor a mayor.
export function byLine(bets) {
  const groups = new Map();
  for (const b of bets) {
    const key = `${b.sel}|${b.line ?? ''}`;
    // Línea como se ve (en los hándicaps de la visita, la contraria a la guardada).
    const shown = b.line == null ? null : /^HCP/.test(String(b.market)) && b.sel === 'away' ? -b.line : b.line;
    if (!groups.has(key)) groups.set(key, { key, sel: b.sel, line: shown, name: lineName(b.market, b.sel, b.line), bets: [] });
    groups.get(key).bets.push(b);
  }
  const sideRank = (s) => (SIDE_ORDER.includes(s) ? SIDE_ORDER.indexOf(s) : SIDE_ORDER.length);
  return [...groups.values()].sort((a, b) => sideRank(a.sel) - sideRank(b.sel) || String(a.sel).localeCompare(String(b.sel)) || (a.line ?? -Infinity) - (b.line ?? -Infinity));
}

// Errores de cuota por número de veces: en cuántos de los últimos 5, 10 y 15 salió (rn) o en
// cuántas exigencias (rl: 1 = solo Baja, 2 = Baja y Media, 3 = las tres). Sin dato: días
// antes del 23/10, que solo guardaron una combinación.
export const REPEAT_ROWS = {
  rn: [
    [1, '1 vez (en uno de los últimos 5, 10 y 15)'],
    [2, '2 veces'],
    [3, '3 veces (en los tres)'],
  ],
  rl: [
    [1, '1 exigencia (solo Baja)'],
    [2, '2 exigencias (Baja y Media)'],
    [3, '3 exigencias (Baja, Media y Alta)'],
  ],
};

export function byRepeat(bets, field = 'rn') {
  const withData = bets.filter((b) => b[field] != null);
  return {
    rows: REPEAT_ROWS[field].map(([n, name]) => ({ n, name, bets: withData.filter((b) => b[field] === n) })),
    repeated: withData.filter((b) => b[field] >= 2),
    withData,
    noData: bets.length - withData.length,
  };
}

// ---- Por lado (vs): los dos lados de cada mercado en columnas ----

// Lados de cada mercado: Más/Menos en los totales (también los de jugador), Sí/No en
// ambos marcan, Local/Visita en hándicap y ganador.
export const SIDE_PAIRS = [
  ['over', 'under'],
  ['yes', 'no'],
  ['home', 'away'],
];
export const sideName = (sel) => SIDE_NAME[sel] || sel;
export function sidePair(bets) {
  const sels = new Set(bets.map((b) => b.sel));
  return SIDE_PAIRS.find((p) => p.some((s) => sels.has(s))) || null;
}

// Más de estas líneas distintas en una liga: se agrupan en rangos (hasta este número de filas).
export const MAX_LINES = 8;

// Nombre de una línea en "Por lado": la línea tal cual en los totales; en los hándicaps,
// la del local y la de la visita ("L +0.5 / V −0.5"), porque la fila tiene los dos lados.
export function lineLabel(market, line) {
  if (!/^HCP/.test(String(market))) return fmtLine(line, false);
  return `L ${fmtLine(line, true)} / V ${fmtLine(-line, true)}`;
}

// Filas de "Por lado" de un tipo de mercado: cada liga (de más a menos resueltas) con sus
// líneas debajo, de menor a mayor. Si una liga tiene más de MAX_LINES líneas y no se pidió
// separarlas (split), van en rangos seguidos con más o menos las mismas líneas cada uno.
// { pair, leagues: [{ key, country, league, bets, lines: [{ name, bets }], groupable }] }.
export function sideRows(bets, { split = false } = {}) {
  const pair = sidePair(bets);
  const market = bets[0]?.market;
  const leagues = byLeague(bets).map((g) => {
    const byValue = new Map();
    for (const b of g.bets) {
      if (b.line == null) continue;
      if (!byValue.has(b.line)) byValue.set(b.line, []);
      byValue.get(b.line).push(b);
    }
    const lines = [...byValue.entries()].sort((a, b) => a[0] - b[0]).map(([line, list]) => ({ line, name: lineLabel(market, line), bets: list }));
    const groupable = lines.length > MAX_LINES;
    if (!groupable || split) return { ...g, lines, groupable };
    const size = Math.ceil(lines.length / MAX_LINES);
    const ranges = [];
    for (let i = 0; i < lines.length; i += size) {
      const part = lines.slice(i, i + size);
      const ends = [part[0], part[part.length - 1]];
      const name = part.length === 1 ? part[0].name : /^HCP/.test(String(market)) ? `L ${fmtLine(ends[0].line, true)} a ${fmtLine(ends[1].line, true)}` : `${ends[0].name} a ${ends[1].name}`;
      ranges.push({ line: ends[0].line, name, bets: part.flatMap((x) => x.bets), range: part.length > 1 });
    }
    return { ...g, lines: ranges, groupable };
  });
  return { pair, leagues };
}
