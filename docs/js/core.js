// Pestaña Core: aciertos de todas las apuestas guardadas (por tipo de mercado, liga, línea y
// número de repeticiones de los errores de cuota), de un día o de todos los días juntos,
// a partir de las listas cortas que guarda history.coreEntry.
import { profitOf } from './analysis/outcomes.js';
import { CORE_ORIGINS, CORE_SPORTS, CORE_STATUS_OF, marketTypeOf, playerOf } from './history.js';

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
    for (const [o, s, eventId, market, sel, line, st, odds, g, rn, rl, pE, pR, ps, pos, role, cl] of rows) {
      const from = CORE_ORIGINS[o];
      const sp = CORE_SPORTS[s];
      if (origin && from !== origin) continue;
      if (sport !== 'todos' && sp !== sport) continue;
      // Picks que solo mandó RN All (listas guardadas antes de quitarla): sin % de los dos métodos.
      if (from === 'picks' && !Number.isFinite(pE) && !Number.isFinite(pR)) continue;
      const key = `${o}|${eventId}|${market}|${sel}|${line}`;
      const old = out.get(key);
      const status = CORE_STATUS_OF[st] || 'pending';
      if (old && (old.status !== 'pending' || status === 'pending')) continue;
      const [country, league] = leagues[g] || ['', ''];
      const ext = ps ? { player: playerOf(market), pSide: ps === 'a' ? 'away' : 'home', pos: pos ?? null, starter: role === 't' ? true : role === 's' ? false : null } : {};
      out.set(key, { date: d, origin: from, sport: sp, eventId, market, sel, line, status, odds, country, league, rn: rn ?? null, rl: rl ?? null, pE: pE ?? null, pR: pR ?? null, cl: cl ?? null, ...ext });
    }
  }
  return oneSidePerPick([...out.values()], (b) => maxProb(b));
}

// Mayor % que le dio algún método a un pick (estadístico o red neuronal).
const maxProb = (b) => Math.max(...[b.pE, b.pR].filter(Number.isFinite));

// Picks con los dos lados del mismo partido, mercado y línea (un método mandó Más y otro
// Menos): cuenta solo el lado con mayor %; con el mismo %, los dos. Solo en los picks:
// "Con valor" y los errores de cuota quedan como están. prob(b): el % de cada apuesta.
export function oneSidePerPick(bets, prob) {
  const best = new Map();
  for (const b of bets) {
    if (b.origin !== 'picks') continue;
    const p = prob(b);
    if (!Number.isFinite(p)) continue;
    const k = `${b.eventId}|${b.market}|${b.line}`;
    const cur = best.get(k);
    if (!cur || p > cur.p) best.set(k, { p, sels: new Set([b.sel]) });
    else if (p === cur.p) cur.sels.add(b.sel);
  }
  return bets.filter((b) => {
    if (b.origin !== 'picks') return true;
    const cur = best.get(`${b.eventId}|${b.market}|${b.line}`);
    return !cur || cur.sels.has(b.sel) || !Number.isFinite(prob(b));
  });
}

// Aciertos, ganancia (a 1 u por apuesta), cuota media de las resueltas y pendientes. CLV
// (de todas las que tienen cuota final, también las pendientes): clvN con cuota final,
// clvSum la suma de (cuota / cuota final − 1) y clvBeat cuántas se tomaron a mejor cuota.
export function coreStats(bets = []) {
  const s = { n: 0, won: 0, lost: 0, void: 0, pending: 0, profit: 0, staked: 0, oddsSum: 0, clvN: 0, clvSum: 0, clvBeat: 0 };
  for (const b of bets) {
    s.n++;
    if (Number.isFinite(b.cl) && Number.isFinite(b.odds)) {
      s.clvN++;
      s.clvSum += b.odds / b.cl - 1;
      if (b.odds > b.cl) s.clvBeat++;
    }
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
// CLV medio (+0.02: se tomó un 2 % por encima de la cuota final) y la parte que le ganó a la cuota final.
export const clvOf = (s) => (s.clvN ? s.clvSum / s.clvN : null);
export const clvBeatOf = (s) => (s.clvN ? s.clvBeat / s.clvN : null);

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

// ---- % de la apuesta (calibración): lo que dijo el modelo frente a lo que pasó ----

// % de un pick según el método: el del estadístico, el de la red neuronal o, en "Ambos",
// el promedio de los que la mandaron (casi siempre dicen lo mismo). null si no tiene.
export function probOf(b, method = 'ambos') {
  if (method === 'estadistico') return b.pE;
  if (method === 'red_neuronal') return b.pR;
  const ps = [b.pE, b.pR].filter((p) => p != null);
  return ps.length ? ps.reduce((a, x) => a + x, 0) / ps.length : null;
}

// Picks con su %, del método elegido (sin "Con valor" ni errores de cuota).
export const probBets = (bets, method = 'ambos') =>
  bets
    .filter((b) => b.origin === 'picks')
    .map((b) => ({ ...b, prob: probOf(b, method) }))
    .filter((b) => b.prob != null);

const RESOLVED = new Set(['won', 'lost', 'half_won', 'half_lost']);
const isWon = (b) => b.status === 'won' || b.status === 'half_won';

// Resumen de un grupo: resueltas, acertadas, falladas, % del modelo (promedio), % real,
// diferencia (real − modelo, en puntos), cuota media, % de la casa (1 / cuota, con su
// margen), ganancia y ROI a 1 u, y pendientes.
export function probStats(bets = []) {
  const done = bets.filter((b) => RESOLVED.has(b.status));
  const n = done.length;
  const won = done.filter(isWon).length;
  const mean = (f) => (n ? done.reduce((a, b) => a + f(b), 0) / n : null);
  const model = mean((b) => b.prob);
  const real = n ? won / n : null;
  const profit = done.reduce((a, b) => a + profitOf(b.status, b.odds), 0);
  return {
    n,
    won,
    lost: n - won,
    model,
    real,
    diff: n ? real - model : null,
    odds: mean((b) => b.odds || 0),
    house: mean((b) => (b.odds ? 1 / b.odds : 0)),
    profit,
    roi: n ? profit / n : null,
    pending: bets.filter((b) => b.status === 'pending').length,
  };
}

// Grupos por %: de 5 puntos (50–55, 55–60…) o de a un punto (50, 51…). Debajo de 50
// (raro en los picks) va todo en un grupo.
export function byProb(bets, mode = 'grupo') {
  const w = mode === 'punto' ? 1 : 5;
  const groups = new Map();
  for (const b of bets) {
    const pts = Math.min(99, Math.floor(b.prob * 100 + 1e-9));
    const from = pts < 50 ? 0 : Math.floor(pts / w) * w;
    if (!groups.has(from)) groups.set(from, { from, to: from === 0 ? 50 : from + w, bets: [] });
    groups.get(from).bets.push(b);
  }
  return [...groups.values()]
    .sort((a, b) => a.from - b.from)
    .map((g) => ({ ...g, name: g.from === 0 ? 'Menos de 50%' : w === 1 ? `${g.from}%` : `${g.from}–${g.to}%` }));
}

// Modelo frente a la casa: cuántos puntos le da el modelo por encima (o por debajo) del %
// de la casa (1 / cuota). Donde más le gana a la casa es donde podría haber ganancia.
export const EDGE_GROUPS = [
  [-Infinity, -5, 'La casa da 5 puntos o más que el modelo'],
  [-5, 0, 'La casa da hasta 5 puntos más'],
  [0, 2, 'El modelo da 0 a 2 puntos más'],
  [2, 5, 'El modelo da 2 a 5 puntos más'],
  [5, 10, 'El modelo da 5 a 10 puntos más'],
  [10, Infinity, 'El modelo da 10 puntos o más'],
];
export function byEdge(bets) {
  return EDGE_GROUPS.map(([lo, hi, name]) => ({
    name,
    lo,
    hi,
    bets: bets.filter((b) => {
      if (!b.odds) return false;
      const edge = (b.prob - 1 / b.odds) * 100;
      return edge >= lo && edge < hi;
    }),
  })).filter((g) => g.bets.length);
}

// Por lado: Más, Menos, Sí, No, Local, Visita (los demás, con su nombre).
export function bySide(bets) {
  const groups = new Map();
  for (const b of bets) {
    if (!groups.has(b.sel)) groups.set(b.sel, { sel: b.sel, name: sideName(b.sel), bets: [] });
    groups.get(b.sel).bets.push(b);
  }
  const rank = (s) => (SIDE_ORDER.includes(s) ? SIDE_ORDER.indexOf(s) : SIDE_ORDER.length);
  return [...groups.values()].sort((a, b) => rank(a.sel) - rank(b.sel));
}

// Por pareja de lados (Más/Menos, Sí/No, Local/Visita), para ponerlos lado a lado:
// [{ pair, name: 'Más / Menos', bets }]. Los que no son de ninguna pareja quedan fuera.
export function byPair(bets) {
  return SIDE_PAIRS.map((pair) => ({ pair, name: pair.map(sideName).join(' / '), bets: bets.filter((b) => pair.includes(b.sel)) })).filter((g) => g.bets.length);
}

// ---- Jugadores: por jugador, mercado, línea y fecha ----

// Apuestas de jugador de los días elegidos (la lista pl de cada día: todo el historial, sin
// los filtros de las demás secciones), como objetos. Con varios días, la misma apuesta
// (mismo origen, partido, mercado, lado y línea) guardada en dos días cuenta una vez: la
// que tiene resultado, o la del primer día.
export function corePlayerBets(days = {}, { date = 'todos', sport = 'todos', origin = null } = {}) {
  const dates = Object.keys(days)
    .filter((d) => date === 'todos' || d === date)
    .sort();
  const out = new Map();
  for (const d of dates) {
    const { leagues = [], pl } = days[d] || {};
    if (!pl) continue;
    for (const [o, s, eventId, market, sel, line, st, odds, g, avg, avgN, mi, pos, ti] of pl.rows || []) {
      const from = CORE_ORIGINS[o];
      const sp = CORE_SPORTS[s];
      if (origin && from !== origin) continue;
      if (sport !== 'todos' && sp !== sport) continue;
      const key = `${o}|${eventId}|${market}|${sel}|${line}`;
      const old = out.get(key);
      const status = CORE_STATUS_OF[st] || 'pending';
      if (old && (old.status !== 'pending' || status === 'pending')) continue;
      const [country, league] = leagues[g] || ['', ''];
      out.set(key, { date: d, origin: from, sport: sp, eventId, market, player: playerOf(market), sel, line, status, odds, country, league, avg: avg ?? null, avgN: avgN ?? null, match: pl.m?.[mi] || '', pos: pos ?? null, team: pl.t?.[ti] ?? null });
    }
  }
  // Un solo lado por partido y línea en los picks, con el % de cada uno (de la lista principal del día).
  const probs = new Map();
  for (const d of dates) for (const [o, , eventId, market, sel, line, , , , , , pE, pR] of days[d]?.rows || []) if (CORE_ORIGINS[o] === 'picks') probs.set(`${eventId}|${market}|${sel}|${line}`, Math.max(...[pE, pR].filter(Number.isFinite)));
  return oneSidePerPick([...out.values()], (b) => probs.get(`${b.eventId}|${b.market}|${b.sel}|${b.line}`));
}

// Acertadas y falladas a Más y a Menos (las medio ganadas cuentan como acertadas), pendientes y nulas.
export function ouStats(bets = []) {
  const s = { over: { won: 0, lost: 0 }, under: { won: 0, lost: 0 }, pending: 0, void: 0 };
  for (const b of bets) {
    if (b.status === 'pending') s.pending++;
    else if (b.status === 'void') s.void++;
    else if (s[b.sel]) s[b.sel][b.status === 'won' || b.status === 'half_won' ? 'won' : 'lost']++;
  }
  s.won = s.over.won + s.under.won;
  s.lost = s.over.lost + s.under.lost;
  return s;
}

const mostCommon = (list) => {
  const n = new Map();
  for (const x of list) if (x) n.set(x, (n.get(x) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
};

// Orden de las fichas: 'n' (más resueltas), 'pct' (mayor %), 'pctlow' (menor %) o 'name'.
function compareGroups(sort) {
  const n = (g) => g.stats.won + g.stats.lost;
  const p = (g) => (n(g) ? g.stats.won / n(g) : -1);
  const cmp = {
    name: (a, b) => a.name.localeCompare(b.name, 'es'),
    pct: (a, b) => p(b) - p(a) || n(b) - n(a),
    pctlow: (a, b) => p(a) - p(b) || n(b) - n(a),
    n: (a, b) => n(b) - n(a) || p(b) - p(a) || a.name.localeCompare(b.name, 'es'),
  };
  return cmp[sort] || cmp.n;
}

// Equipo de un jugador: el de su apuesta más reciente que lo tiene (si cambió de equipo, el nuevo).
const latestTeam = (list) => list.filter((b) => b.team).sort((a, b) => b.date.localeCompare(a.date))[0]?.team || null;

// Una ficha por jugador: [{ name, team, pos, league, bets, stats }] (su posición y liga, las
// más repetidas; su equipo, el más reciente), en el orden elegido.
export function byPlayer(bets, sort = 'n') {
  const groups = new Map();
  for (const b of bets) {
    if (!groups.has(b.player)) groups.set(b.player, []);
    groups.get(b.player).push(b);
  }
  const list = [...groups.entries()].map(([name, list]) => ({ name, team: latestTeam(list), pos: mostCommon(list.map((b) => b.pos)), league: mostCommon(list.map((b) => b.league)), bets: list, stats: ouStats(list) }));
  return list.sort(compareGroups(sort));
}

// Los jugadores (de byPlayer) agrupados por su equipo: [{ name, players, bets, stats }],
// en el mismo orden que los jugadores; los que no tienen equipo, al final en "Sin equipo".
export const NO_TEAM = 'Sin equipo';
export function byTeam(players, sort = 'n') {
  const groups = new Map();
  for (const g of players) {
    const k = g.team || NO_TEAM;
    if (!groups.has(k)) groups.set(k, { name: k, players: [], bets: [] });
    const t = groups.get(k);
    t.players.push(g);
    t.bets.push(...g.bets);
  }
  const cmp = compareGroups(sort);
  return [...groups.values()]
    .map((t) => ({ ...t, stats: ouStats(t.bets) }))
    .sort((a, b) => (a.name === NO_TEAM) - (b.name === NO_TEAM) || cmp(a, b));
}

// Por línea, de menor a mayor: [{ line, bets }].
export function byLine(bets) {
  const groups = new Map();
  for (const b of bets) {
    if (!groups.has(b.line)) groups.set(b.line, []);
    groups.get(b.line).push(b);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([line, list]) => ({ line, bets: list }));
}

// Una fila por apuesta (partido y línea), de la más reciente a la más antigua, con el
// resultado a Más y a Menos (null si no se apostó a ese lado) y el promedio del jugador.
// Si la misma apuesta salió en dos orígenes, cuenta una vez (la que tiene resultado).
export function dateRows(bets) {
  const rows = new Map();
  for (const b of bets) {
    const k = `${b.date}|${b.eventId}|${b.line}`;
    if (!rows.has(k)) rows.set(k, { date: b.date, eventId: b.eventId, line: b.line, match: b.match, avg: b.avg, avgN: b.avgN, over: null, under: null });
    const r = rows.get(k);
    if (r.avg == null && b.avg != null) Object.assign(r, { avg: b.avg, avgN: b.avgN });
    if (b.sel in r && (r[b.sel] == null || r[b.sel] === 'pending')) r[b.sel] = b.status;
  }
  return [...rows.values()].sort((a, b) => b.date.localeCompare(a.date) || String(a.match).localeCompare(String(b.match), 'es'));
}

// Acertadas y falladas de un lado en esas filas (sin pendientes ni nulas).
export function rowsHit(rows, side) {
  const won = rows.filter((r) => r[side] === 'won' || r[side] === 'half_won').length;
  const lost = rows.filter((r) => r[side] === 'lost' || r[side] === 'half_lost').length;
  return { won, lost };
}
