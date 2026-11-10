// Selector de apuestas: busca patrones que se repiten en las apuestas ya resueltas y
// marca las del análisis que cumplen uno. Lo comparten el flujo "Archivo diario"
// (scripts/historico/selector.mjs, que evalúa los patrones cada día y escribe
// docs/data/modelo/selector.json) y la pestaña Selector de la página (que los aplica
// a las apuestas del análisis).
//
// Dos fuentes de apuestas resueltas:
//  - archivo ('a'): cada línea de Apuesta Total del archivo diario
//    (data/historico/flashscore) con la probabilidad del estadístico (kp), los dos
//    lados, con su cuota real. Son todos los partidos con cuotas, no solo los analizados.
//  - historial ('h'): lo que mandó cada análisis guardado (picks de los dos métodos,
//    "Con valor" y errores de cuota), con la mejor cuota de las dos casas.
//
// Un patrón es un grupo fijo de apuestas: mercado y lado más, como mucho, dos
// condiciones (la probabilidad del estadístico, la de la casa, su diferencia, la
// cuota, la liga, el contexto del partido; en el historial, de dónde salió y cuántas
// veces la marcó el error de cuota). El catálogo está fijo en segmentKeys: no se
// buscan condiciones a la medida de los datos.
//
// Estados (classify), con la ganancia a 1 u por apuesta:
//  - aprobado: ganancia positiva que no se explica por azar (error estándar agrupado
//    por partido, porque las apuestas de un mismo partido se mueven juntas, y control
//    de falsos descubrimientos de Benjamini-Hochberg entre todos los patrones
//    probados), positiva en la mayoría de los días y en las dos mitades del periodo, y
//    confirmada después de detectarla: al menos RULES.forwardBets apuestas posteriores
//    con ganancia;
//  - en observación: ganancia positiva con z ≥ RULES.watchZ, en la mayoría de los días
//    y en las dos mitades, pero sin pasar todavía lo anterior. No está demostrado: se
//    muestra para seguirlo;
//  - descartado: estuvo en observación o aprobado y dejó de cumplir.
import { STAT_NAME } from './catalog.js';
import { marketInfo } from './picks.js';
import { isCurrentMarket, latestByMethod } from '../history.js';
import { sportOf } from '../sports.js';

export const RULES = {
  minBets: 150, // apuestas resueltas del patrón
  minEvents: 40, // partidos distintos
  minDays: 8, // días con al menos 3 apuestas
  fdr: 0.1, // Benjamini-Hochberg
  minDayShare: 0.55, // días con ganancia (de los que tienen al menos 3 apuestas)
  watchZ: 1.5, // en observación
  forwardBets: 60, // apuestas después de detectarlo para aprobarlo (o descartarlo)
  windowDays: 120, // días que se miran hacia atrás
};

// ---- Variables de cada apuesta ----

const P_CUTS = [0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7];
const Q_CUTS = [0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.75];
const E_CUTS = [-0.06, -0.03, -0.01, 0.01, 0.03, 0.06];
const O_CUTS = [1.4, 1.6, 1.75, 1.9, 2.1, 2.5];
const SPREAD_CUTS = [3, 6, 9, 12];
const CUTS = { pb: P_CUTS, qb: Q_CUTS, eb: E_CUTS, ob: O_CUTS, sp: SPREAD_CUTS };

export function bucket(x, cuts) {
  if (!Number.isFinite(x)) return null;
  const i = cuts.findIndex((c) => x < c);
  return i < 0 ? cuts.length : i;
}

const SIDES = { OU: ['over', 'under'], HCP: ['home', 'away'], BTTS: ['yes', 'no'], ML: ['home', 'away'] };
const typeOf = (market) => String(market).split(/[.@#]/)[0];
export const sidesOf = (market) => SIDES[typeOf(market)] || null;
export const noVig = (a, b) => 1 / a / (1 / a + 1 / b);
// Liga sin la fase ("Conference League - Fase de liga" → "Conference League").
export const leagueKey = (country, league) => `${country || ''}|${String(league || '').split(' - ')[0].trim()}`;
// Mercado sin el jugador ('OU.pl_pts#LeBron James' → 'OU.pl_pts').
export const baseMarket = (market) => String(market).split('#')[0];
const isPlayer = (base) => /^OU\.pl_/.test(base);

// Apuesta del archivo: un lado de una línea de Apuesta Total con la probabilidad del
// estadístico de ese lado (p, sin la calibración del archivo, como kp) y la de la casa
// sin su margen (q). ctx: { goals: línea de goles del partido, spread: hándicap del
// local } (las líneas de la casa en ese partido).
export function archiveBet({ date, ev, sport, league, market, side, line, odds, other, p, ctx = {} }) {
  const base = baseMarket(market);
  const q = noVig(odds, other);
  const b = { src: 'a', date, ev, sport, market, base, side, line: line ?? null, odds, p: Number.isFinite(p) ? p : null, q, lg: league || null };
  b.pb = bucket(b.p, P_CUTS);
  b.qb = bucket(q, Q_CUTS);
  b.eb = b.p == null ? null : bucket(b.p - q, E_CUTS);
  b.ob = bucket(odds, O_CUTS);
  b.ag = b.p == null ? null : Number(b.p >= 0.5 === q >= 0.5);
  b.cx = null;
  if (sport === 'football' && Number.isFinite(ctx.goals)) b.cx = `gl:${ctx.goals}`;
  if (sport === 'basketball' && Number.isFinite(ctx.spread)) b.cx = `sp:${bucket(Math.abs(ctx.spread), SPREAD_CUTS)}`;
  return b;
}

// Apuesta del historial: de dónde salió (P pick de algún método, V con valor, E error de
// cuota con el lugar Todos), en cuántos de los últimos 5, 10 y 15 y en cuántas
// exigencias la marcó el error de cuota (rep: "2.3"; los días anteriores al 23/10 solo
// guardaron una combinación: error sin rep) y el nivel del pick.
export function historyBet({ date, ev, sport, market, side, line, odds, pick = false, value = false, error = false, combos = null, level = null }) {
  const ids = Object.keys(combos || {}).filter((id) => id.startsWith('all|'));
  const or = `${pick ? 'P' : ''}${value ? 'V' : ''}${ids.length || error ? 'E' : ''}`;
  const rep = ids.length ? `${new Set(ids.map((id) => id.split('|')[1])).size}.${new Set(ids.map((id) => id.split('|')[2])).size}` : null;
  return { src: 'h', date, ev, sport, market, base: baseMarket(market), side, line: line ?? null, odds, or, rep, pk: Number(pick), lv: pick ? level : null };
}

// Apuestas de un día del historial (o de los análisis recién hechos, con la misma
// forma: { date, analyses, erroresGrid, errores }): picks de los dos métodos (lo último
// de cada mercado), "Con valor" y errores de cuota con el lugar Todos, una vez cada una,
// con la mejor cuota. win: 1, 0 o null (pendiente, nula); ref: la apuesta guardada.
export function dayBets(day) {
  const byKey = new Map();
  const add = (b, patch) => {
    if (!isCurrentMarket(b)) return;
    const odds = b.odds ?? b.best?.price;
    const k = `${b.eventId}|${b.market}|${b.sel}|${b.line ?? ''}`;
    const x = byKey.get(k) || byKey.set(k, { b, odds, status: b.status, pick: false, value: false, error: false, combos: null, level: null, pE: null, pR: null }).get(k);
    if (Number.isFinite(odds) && !(x.odds >= odds)) x.odds = odds;
    if (winOf(b.status) != null) x.status = b.status;
    Object.assign(x, patch(x));
  };
  // Lo que le dio cada método a la apuesta (como pick o como "con valor").
  const prob = (method, p) => (Number.isFinite(p.p) ? { [method === 'red_neuronal' ? 'pR' : 'pE']: p.p } : {});
  for (const [method, lists] of latestByMethod(day)) {
    for (const p of lists.picks.values()) add(p, (x) => ({ pick: true, level: method === 'estadistico' || !x.level ? p.level : x.level, ...prob(method, p) }));
    for (const p of lists.valuePicks.values()) add(p, () => ({ value: true, ...prob(method, p) }));
  }
  const grid = (day.erroresGrid || []).filter((e) => Object.keys(e.combos || {}).some((id) => id.startsWith('all|')));
  if (grid.length) for (const e of grid) add(e, (x) => ({ error: true, combos: { ...(x.combos || {}), ...e.combos } }));
  else for (const e of day.errores || []) if ((e.settings?.venue || 'all') === 'all') add(e, () => ({ error: true }));
  const events = Object.assign({}, ...(day.analyses || []).map((a) => a.events || {}));
  return [...byKey.values()].map((x) => {
    const b = historyBet({ date: day.date, ev: x.b.eventId, sport: x.b.sport, market: x.b.market, side: x.b.sel, line: x.b.line, odds: x.odds, pick: x.pick, value: x.value, error: x.error, combos: x.combos, level: x.level });
    const ev = events[x.b.eventId];
    return Object.assign(b, { win: winOf(x.status), ref: x.b, pE: x.pE, pR: x.pR, lg: ev ? leagueKey(ev.country, ev.league) : null });
  });
}

// ---- Catálogo de patrones ----

// Patrones a los que pertenece una apuesta. Los de jugador cuentan en su estadística y
// en "todas las estadísticas" (OU.pl).
export function segmentKeys(b) {
  const out = [];
  const mks = isPlayer(b.base) ? [b.base, 'OU.pl'] : [b.base];
  if (b.src === 'a') {
    for (const mk of mks) {
      const root = `a~${b.sport}~${mk}~${b.side}`;
      out.push(root);
      for (const f of ['pb', 'qb', 'eb', 'ob', 'ag']) if (b[f] != null) out.push(`${root}~${f}=${b[f]}`);
      if (b.lg) out.push(`${root}~lg=${b.lg}`);
      if (b.cx != null) out.push(`${root}~cx=${b.cx}`);
      if (b.pb != null && b.qb != null) out.push(`${root}~pb=${b.pb}~qb=${b.qb}`);
    }
    return out;
  }
  if (!b.or) return out;
  for (const mk of mks) {
    const root = `h~${b.sport}~${mk}~${b.side}`;
    out.push(`${root}~or=${b.or}`);
    if (b.rep) out.push(`${root}~rep=${b.rep}~pk=${b.pk}`);
    if (b.lv) out.push(`${root}~lv=${b.lv}`);
  }
  out.push(`h~*~*~*~or=${b.or}`);
  if (b.rep) out.push(`h~*~*~*~rep=${b.rep}~pk=${b.pk}`);
  return out;
}

// Patrón de solo mercado y lado (la base contra la que se compara).
export const isBaseline = (id) => id.split('~').length === 4;

// ---- Nombres ----

const SIDE_NAME = { over: 'Más', under: 'Menos', yes: 'Sí', no: 'No', home: 'Local', away: 'Visita' };
const ORIGIN_NAME = { P: 'pick', V: 'con valor', E: 'error de cuota' };
const SOURCE_NAME = { a: 'Archivo (todas las líneas de Apuesta Total)', h: 'Historial (lo que mandó el análisis)', m: 'Modelo combinado' };
export const sourceName = (src) => SOURCE_NAME[src] || src;
const pctNum = (x) => `${Math.round(x * 100)}`;
const num = (x) => String(Math.round(x * 100) / 100);

function rangeText(cuts, i, fmt, unit = '') {
  if (i <= 0) return `menos de ${fmt(cuts[0])}${unit}`;
  if (i >= cuts.length) return `${fmt(cuts[cuts.length - 1])}${unit} o más`;
  return `${fmt(cuts[i - 1])}–${fmt(cuts[i])}${unit}`;
}
const signed = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(Math.round(x * 100))}`;

export function marketName(sport, mk) {
  if (mk === '*') return 'Todos los mercados';
  if (mk === 'OU.pl') return 'Jugador (todas las estadísticas)';
  if (isPlayer(mk)) return `Jugador: ${STAT_NAME[mk.slice(3)] || mk}`;
  return marketInfo(sport, mk)?.name || mk;
}

function conditionText(f, v) {
  if (f === 'pb') return `estadístico ${rangeText(P_CUTS, Number(v), pctNum, ' %')}`;
  if (f === 'qb') return `la casa ${rangeText(Q_CUTS, Number(v), pctNum, ' %')}`;
  if (f === 'eb') {
    const i = Number(v);
    if (i <= 0) return `estadístico ${Math.abs(E_CUTS[0] * 100)}+ puntos por debajo de la casa`;
    if (i >= E_CUTS.length) return `estadístico ${E_CUTS[E_CUTS.length - 1] * 100}+ puntos por encima de la casa`;
    return `estadístico − casa entre ${signed(E_CUTS[i - 1])} y ${signed(E_CUTS[i])} puntos`;
  }
  if (f === 'ob') return `cuota ${rangeText(O_CUTS, Number(v), num)}`;
  if (f === 'ag') return v === '1' ? 'el estadístico y la casa favorecen este lado' : 'el estadístico favorece este lado y la casa el otro (o al revés)';
  if (f === 'lg') return `liga ${v.split('|').filter(Boolean).join(' · ')}`;
  if (f === 'cx') {
    const [k, x] = v.split(':');
    return k === 'gl' ? `línea de goles del partido ${x}` : `hándicap del partido ${rangeText(SPREAD_CUTS, Number(x), num, ' puntos')}`;
  }
  if (f === 'or') return v === 'E' ? 'solo error de cuota' : v.split('').map((c) => ORIGIN_NAME[c]).join(' + ');
  if (f === 'rep') {
    const [n, l] = v.split('.');
    return `error de cuota en ${n} de los últimos 5/10/15 y en ${l} ${l === '1' ? 'exigencia' : 'exigencias'}`;
  }
  if (f === 'pk') return v === '1' ? 'además es pick' : 'no es pick';
  if (f === 'lv') return `nivel ${{ alta: 'Alta', moderada_alta: 'Moderada-alta', moderada: 'Moderada', baja: 'Baja' }[v] || v}`;
  return `${f} ${v}`;
}

// "Básquet · Jugador: puntos · Menos · estadístico 55–60 %".
export function describe(id) {
  const [src, sport, mk, side, ...conds] = id.split('~');
  if (src === 'm') return `${sportOf(sport).name} · ${marketName(sport, mk)} · probabilidad combinada (casa + estadístico) con valor`;
  const parts = [sport === '*' ? 'Todos los deportes' : sportOf(sport).name, marketName(sport, mk)];
  if (side !== '*') parts.push(SIDE_NAME[side] || side);
  for (const c of conds) {
    const [f, ...rest] = c.split('=');
    parts.push(conditionText(f, rest.join('=')));
  }
  return parts.join(' · ');
}

// ---- Estadística de cada patrón ----

// Resultado de una apuesta del historial → 1 / 0 (nula, devuelta o pendiente: null).
const WIN = { won: 1, half_won: 1, lost: 0, half_lost: 0 };
export const winOf = (status) => WIN[status] ?? null;
export const profitOfBet = (b) => (b.win ? b.odds - 1 : -1);

// Suma las apuestas resueltas (con b.win 1 o 0) por patrón. Las apuestas de un mismo
// partido van juntas (orden por partido) para el error estándar agrupado.
export function accumulate(bets, keysOf = segmentKeys) {
  const S = new Map();
  const sorted = bets.filter((b) => b.win === 0 || b.win === 1).sort((a, b) => String(a.ev).localeCompare(String(b.ev)));
  const flush = (s) => {
    if (s.cur == null) return;
    s.s2 += s.cs * s.cs;
    s.sn += s.cs * s.cn;
    s.n2 += s.cn * s.cn;
    s.events++;
  };
  for (const b of sorted) {
    const pr = profitOfBet(b);
    for (const k of keysOf(b)) {
      let s = S.get(k);
      if (!s) S.set(k, (s = { n: 0, w: 0, profit: 0, odds: 0, events: 0, s2: 0, sn: 0, n2: 0, cur: null, cs: 0, cn: 0, days: new Map() }));
      if (s.cur !== b.ev) {
        flush(s);
        s.cur = b.ev;
        s.cs = 0;
        s.cn = 0;
      }
      s.cs += pr;
      s.cn++;
      s.n++;
      s.w += b.win;
      s.profit += pr;
      s.odds += b.odds;
      const d = s.days.get(b.date) || [0, 0, 0];
      d[0]++;
      d[1] += b.win;
      d[2] += pr;
      s.days.set(b.date, d);
    }
  }
  for (const s of S.values()) flush(s);
  return S;
}

const normSf = (z) => 0.5 * erfc(z / Math.SQRT2);
function erfc(x) {
  // Abramowitz y Stegun 7.1.26 (error < 1.5e-7).
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return x >= 0 ? y : 2 - y;
}

// Números de un patrón: acierto, ROI, z con el error estándar agrupado por partido,
// días con ganancia y ROI de cada mitad del periodo.
export function summarize(s) {
  const m = s.profit / s.n;
  const v = (s.s2 - 2 * m * s.sn + m * m * s.n2) / (s.n * s.n);
  const se = Math.sqrt(Math.max(v, 1e-12));
  const days = [...s.days.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const counted = days.filter(([, d]) => d[0] >= 3);
  const mid = Math.floor(days.length / 2);
  const half = (list) => {
    const n = list.reduce((x, [, d]) => x + d[0], 0);
    return n ? list.reduce((x, [, d]) => x + d[2], 0) / n : null;
  };
  return {
    n: s.n,
    w: s.w,
    hit: s.w / s.n,
    roi: m,
    odds: s.odds / s.n,
    events: s.events,
    z: m / se,
    pValue: normSf(m / se),
    ndays: counted.length,
    dayShare: counted.length ? counted.filter(([, d]) => d[2] > 0).length / counted.length : 0,
    halves: days.length >= 2 ? [half(days.slice(0, mid)), half(days.slice(mid))] : [null, null],
    days,
  };
}

// Benjamini-Hochberg: el q de cada p (en el mismo orden).
export function bhAdjust(pvals) {
  const order = pvals.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]);
  const q = new Array(pvals.length);
  let min = 1;
  for (let r = order.length - 1; r >= 0; r--) {
    const [p, i] = order[r];
    min = Math.min(min, (p * order.length) / (r + 1));
    q[i] = min;
  }
  return q;
}

const enough = (x, r = RULES) => x.n >= r.minBets && x.events >= r.minEvents && x.ndays >= r.minDays;
const consistent = (x, r = RULES) => x.roi > 0 && x.dayShare >= r.minDayShare && x.halves.every((h) => h != null && h > 0);

// Lo de después de detectarlo (días posteriores a `since`).
export function forwardOf(days, since) {
  const after = since ? days.filter(([d]) => d > since) : [];
  const n = after.reduce((x, [, d]) => x + d[0], 0);
  const w = after.reduce((x, [, d]) => x + d[1], 0);
  const profit = after.reduce((x, [, d]) => x + d[2], 0);
  return { n, w, profit, roi: n ? profit / n : null, days: after.length };
}

// Estado de un patrón con sus números (x: summarize + q), lo de después de detectarlo y
// si ya estaba listado. 'aprobado' | 'observacion' | 'descartado' | null (no se lista).
export function classify(x, forward, { listed = false, r = RULES } = {}) {
  const ok = enough(x, r) && consistent(x, r);
  const strong = ok && x.q <= r.fdr;
  const watch = ok && x.z >= r.watchZ;
  // Después de detectarlo perdió con suficientes apuestas: descartado.
  if (listed && forward.n >= r.forwardBets && !(forward.roi > 0)) return 'descartado';
  if (strong && forward.n >= r.forwardBets && forward.roi > 0) return 'aprobado';
  if (watch || strong) return 'observacion';
  return listed ? 'descartado' : null;
}

// Evalúa todos los patrones con las apuestas resueltas. old: el selector.json anterior
// (para saber desde cuándo se sigue cada patrón). today: último día con datos.
export function evaluate(bets, { old = null, today = null, r = RULES } = {}) {
  const stats = accumulate(bets);
  const rows = [];
  for (const [id, s] of stats) {
    const x = summarize(s);
    if (enough(x, r)) rows.push({ id, ...x });
  }
  const qs = bhAdjust(rows.map((x) => x.pValue));
  rows.forEach((x, i) => (x.q = qs[i]));
  const prev = new Map((old?.patterns || []).map((p) => [p.id, p]));
  const last = today || bets.reduce((m, b) => (b.date > m ? b.date : m), '');
  const patterns = [];
  const discarded = [];
  const byId = new Map(rows.map((x) => [x.id, x]));
  for (const x of rows) {
    const before = prev.get(x.id);
    const since = before?.since || last;
    const fwd = forwardOf(x.days, before ? since : null);
    const status = classify(x, fwd, { listed: Boolean(before), r });
    if (status === 'aprobado' || status === 'observacion') patterns.push(pattern(x, status, since, fwd));
    else if (status === 'descartado') discarded.push({ id: x.id, since: before.since, until: last, n: x.n, roi: round(x.roi), z: round(x.z, 2), forward: fwdOut(fwd) });
  }
  // Listado antes y ahora sin apuestas suficientes (p. ej. una liga que salió del periodo).
  for (const [id, p] of prev) if (!byId.has(id)) discarded.push({ id, since: p.since, until: last, n: p.n, roi: p.roi, z: p.z, forward: p.forward, reason: 'sin apuestas suficientes en el periodo' });
  // Los descartados antes siguen en la lista, salvo que hayan vuelto a cumplir (empiezan de nuevo).
  const listed = new Set(patterns.map((p) => p.id));
  for (const d of old?.discarded || []) if (!listed.has(d.id)) discarded.push(d);
  patterns.sort((a, b) => (a.status === b.status ? b.z - a.z : a.status === 'aprobado' ? -1 : 1));
  const baseline = rows.filter((x) => isBaseline(x.id) || /^h~\*~\*~\*~or=/.test(x.id)).map((x) => ({ id: x.id, n: x.n, hit: round(x.hit), odds: round(x.odds), roi: round(x.roi), z: round(x.z), events: x.events }));
  return { tested: rows.length, patterns, discarded: dedupeDiscarded(discarded), baseline };
}

const dedupeDiscarded = (list) => {
  const seen = new Set();
  return list.filter((d) => !seen.has(d.id) && seen.add(d.id)).slice(0, 40);
};

function round(x, d = 3) {
  return Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null;
}
const fwdOut = (f) => ({ n: f.n, w: f.w, roi: round(f.roi), days: f.days });

function pattern(x, status, since, fwd) {
  return {
    id: x.id,
    status,
    since,
    n: x.n,
    w: x.w,
    hit: round(x.hit),
    odds: round(x.odds),
    roi: round(x.roi),
    z: round(x.z, 2),
    q: round(x.q),
    events: x.events,
    dayShare: round(x.dayShare, 2),
    ndays: x.ndays,
    halves: x.halves.map((h) => round(h)),
    forward: fwdOut(fwd),
    record: x.days.slice(-40).map(([d, [n, w, p]]) => [d, n, w, round(p, 2)]),
  };
}

// ---- Modelo combinado (casa + estadístico) ----

// Regresión logística del lado 1 con logit(casa) y logit(estadístico): si el estadístico
// sabe algo que la casa no, su coeficiente sale distinto de cero y la pérdida baja.
const logit = (p) => {
  const x = Math.min(1 - 1e-4, Math.max(1e-4, p));
  return Math.log(x / (1 - x));
};
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
export const stackFeatures = (q1, p1) => [logit(q1), logit(p1), 1];

// rows: [{ x: [3], y }]. Newton con un poco de regularización hacia "solo la casa" (1, 0, 0).
export function fitStack(rows, lambda = 20) {
  const prior = [1, 0, 0];
  let w = prior.slice();
  for (let it = 0; it < 25; it++) {
    const g = [0, 0, 0];
    const H = [
      [lambda, 0, 0],
      [0, lambda, 0],
      [0, 0, lambda],
    ];
    for (let i = 0; i < 3; i++) g[i] = lambda * (w[i] - prior[i]);
    for (const { x, y } of rows) {
      const p = sigmoid(x[0] * w[0] + x[1] * w[1] + x[2] * w[2]);
      const k = p * (1 - p);
      for (let i = 0; i < 3; i++) {
        g[i] += (p - y) * x[i];
        for (let j = 0; j < 3; j++) H[i][j] += k * x[i] * x[j];
      }
    }
    const step = solve3(H, g);
    w = w.map((v, i) => v - step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-7) break;
  }
  return w;
}

function solve3(A, b) {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[3] / row[i]);
}

export const stackProb = (w, q1, p1) => {
  const x = stackFeatures(q1, p1);
  return sigmoid(x[0] * w[0] + x[1] * w[1] + x[2] * w[2]);
};

// Grupo del modelo combinado: el mercado (los de jugador, todos juntos).
export const stackGroup = (sport, market) => `${sport}:${isPlayer(baseMarket(market)) ? 'OU.pl' : baseMarket(market)}`;
// Valor mínimo (probabilidad combinada × cuota − 1) para marcar una apuesta.
export const STACK_EV = 0.02;

// ---- En la página: las apuestas del análisis que cumplen un patrón ----

// Apuestas de los análisis recién hechos (estadístico y red neuronal, los que haya):
// las del archivo (los dos lados de cada línea con cuota de Apuesta Total en los dos
// lados, con la probabilidad del estadístico sin la calibración del archivo, como en
// el archivo) y las del historial (picks, con valor y errores de cuota).
export function analysisBets(analyses) {
  const list = analyses.filter(Boolean);
  if (!list.length) return [];
  const base = list.find((a) => a.method === 'estadistico') || list[0];
  const events = Object.assign({}, ...list.map((a) => a.events || {}));
  const date = base.date;
  const at = (c) => c?.prices?.apuestatotal;
  const cands = (base.candidates || []).filter((c) => at(c) > 1 && sidesOf(c.market));
  const pairs = new Map();
  for (const c of cands) {
    const k = `${c.eventId}|${c.market}|${c.line ?? ''}`;
    (pairs.get(k) || pairs.set(k, []).get(k)).push(c);
  }
  // Líneas de goles y hándicap del partido: las de Apuesta Total (la más baja si hay varias).
  const ctxOf = new Map();
  for (const list2 of pairs.values()) {
    if (list2.length !== 2) continue;
    const c = list2[0];
    const ctx = ctxOf.get(c.eventId) || ctxOf.set(c.eventId, {}).get(c.eventId);
    const key = c.market === 'OU' ? 'goals' : c.market === 'HCP' ? 'spread' : null;
    if (key && c.line != null && !(ctx[key] <= c.line)) ctx[key] = c.line;
  }
  const out = [];
  for (const list2 of pairs.values()) {
    if (list2.length !== 2) continue;
    for (const c of list2) {
      const other = list2.find((x) => x !== c);
      const ev = events[c.eventId] || {};
      const b = archiveBet({ date, ev: c.eventId, sport: c.sport, league: leagueKey(ev.country, ev.league), market: c.market, side: c.sel, line: c.line, odds: at(c), other: at(other), p: c.pRaw ?? c.pBase, ctx: ctxOf.get(c.eventId) || {} });
      out.push(Object.assign(b, { ref: c }));
    }
  }
  const day = { date, analyses: list, erroresGrid: base.erroresGrid || list.find((a) => a.erroresGrid)?.erroresGrid || [], errores: base.errores || [] };
  return [...out, ...dayBets(day)];
}

// Marca las apuestas que cumplen un patrón aprobado o en observación (y el modelo
// combinado de los mercados donde está aprobado). Una apuesta que sale en las dos
// fuentes va una vez, con todos sus patrones: [{ key, eventId, sport, market, side,
// line, label, at (cuota de Apuesta Total), best (mejor cuota), hits: [patrón] }].
export function selectBets(bets, selector) {
  const patterns = new Map((selector?.patterns || []).map((p) => [p.id, p]));
  const models = selector?.model || {};
  const out = new Map();
  for (const b of bets) {
    const hits = segmentKeys(b)
      .map((k) => patterns.get(k))
      .filter(Boolean);
    const m = b.src === 'a' && b.p != null ? models[stackGroup(b.sport, b.market)] : null;
    if (m?.approved && Array.isArray(m.coef)) {
      const first = sidesOf(b.market)[0] === b.side;
      const P1 = stackProb(m.coef, first ? b.q : 1 - b.q, first ? b.p : 1 - b.p);
      const P = first ? P1 : 1 - P1;
      if (P * b.odds - 1 >= STACK_EV) hits.push({ id: `m~${b.sport}~${stackGroup(b.sport, b.market).split(':')[1]}~${b.side}`, status: 'aprobado', model: m, p: P });
    }
    if (!hits.length) continue;
    const key = `${b.ev}|${b.market}|${b.side}|${b.line ?? ''}`;
    const x =
      out.get(key) ||
      out
        .set(key, { key, eventId: b.ev, sport: b.sport, market: b.market, side: b.side, line: b.line, label: b.ref?.label || '', at: null, best: null, source: null, start: b.ref?.start ?? null, hits: [] })
        .get(key);
    if (b.src === 'a') x.at = b.odds;
    else if (!(x.best >= b.odds)) Object.assign(x, { best: b.odds, source: b.ref?.best?.source || b.ref?.source || null });
    if (!x.label && b.ref?.label) x.label = b.ref.label;
    for (const p of hits) if (!x.hits.some((y) => y.id === p.id)) x.hits.push(p);
  }
  const rank = (p) => (p.status === 'aprobado' ? 1 : 0);
  for (const x of out.values()) x.hits.sort((a, b) => rank(b) - rank(a) || (b.z ?? 0) - (a.z ?? 0));
  return [...out.values()];
}
