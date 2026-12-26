// Calibradas NBA (sección del Selector): las mejores apuestas del día en tapones, robos,
// robos + tapones, pérdidas y tiros libres (intentados y anotados) de la NBA, que son los
// mercados de jugador donde las cuotas de Betano se alejan más de lo que pasa.
//
// Tres pasos:
//  1) Minutos esperados de cada jugador: sus minutos recientes, quién falta, quién vuelve,
//     el descanso y la diferencia esperada (árboles entrenados con data/historico/nba).
//  2) Probabilidad de pasar la línea, con su ritmo por minuto y el rival (otros árboles,
//     uno por mercado).
//  3) Calibración: se mezcla esa probabilidad con la de la casa (sin margen) y con los
//     minutos que la casa da por hechos en puntos, rebotes, asistencias y sus sumas. Los
//     pesos salen de las líneas de Betano ya resueltas y se vuelven a ajustar cada día.
//
// El mismo código arma las variables del entrenamiento (scripts/historico/calibradas.mjs),
// el estado diario y las de la página. Los nombres de las variables están en MIN_VARS y
// STAT_VARS, en el orden que esperan los árboles.
import { isNba, treesRaw } from './especial-nba.js';
import { overProbability } from './players.js';

export const CAL_MIN_P = 0.7;
export const CAL_MIN_ODDS = 1.5;
export const CAL_TOP = 10;
export const CAL_MAX_AGE_MS = 3 * 864e5;
const MIN_GAMES = 10;
const MIN_MINUTES = 8;

// Columnas de cada jugador en data/historico/nba, desde los minutos.
const MIN = 0;
const PTS = 1;
const REB = 2;
const AST = 3;
const STL = 5;
const BLK = 6;
const TOV = 7;
const OREB = 8;
const DREB = 9;
const FTM = 10;
const FGA = 12;
const TPA = 13;
const FTA = 14;
const NCOL = 15;

// Mercados de la sección y los mercados finos de los que salen los minutos de la casa.
export const CAL_STATS = { blk: [BLK], stl: [STL], sb: [STL, BLK], tov: [TOV], fta: [FTA], ftm: [FTM] };
export const FINE_STATS = { pts: [PTS], reb: [REB], ast: [AST], ra: [REB, AST], pr: [PTS, REB], pa: [PTS, AST], pra: [PTS, REB, AST] };
const BASE = [BLK, STL, TOV, FTA, FTM]; // sb sale de robos y tapones
const RATED = [...BASE, PTS, REB, AST];
export const MIN_VARS = ['pm', 'm3', 'm10', 'm25', 'ult', 'sdm', 'tit', 'tit5', 'tit10', 'n', 'media_temp', 'u_pts', 'u_fga', 'u_reb', 'u_ast', 'fal', 'dias', 'rk', 'sum_in', 'n_in', 'new_min', 'new_st', 'new_pts', 'new_big', 'ret_min', 'rest', 'g4', 'home', 'exm', 'big', 'n_temp', 'vuelta_n', 'vuelta_g', 'eq10', 'tot_out'];
export const STAT_VARS = ['line', 'e_line', 'e', 'e_pm', 'r98', 'r93', 's5', 's10', 's25', 'sd', 'ult_s', 'z15', 'mhat', 'fta36', 'pctl', 'pm', 'm25', 'sdm', 'n', 'u_reb', 'u_oreb', 'u_dreb', 'u_ast', 'u_pts', 'u_fga', 'u_blk', 'home', 'exm', 'new_big', 'new_ast', 'new_min', 'big', 'da_blk', 'da_stl', 'da_tov', 'da_fta', 'oo_tpa', 'oo_fga', 'oo_tov', 'oo_oreb', 'op_new_min', 'n_temp', 'sum_in'];

const DAY = 86400;
const sum = (a) => a.reduce((x, y) => x + y, 0);
const mean = (a) => (a.length ? sum(a) / a.length : NaN);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const logit = (p) => Math.log(clamp(p, 0.01, 0.99) / (1 - clamp(p, 0.01, 0.99)));
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const r4 = (x) => Math.round(x * 1e4) / 1e4;
export const calName = (s) =>
  String(s || '')
    .normalize('NFD')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/ (jr|sr|ii|iii|iv|v)$/, '');
const TEAM_ALIAS = { 'la clippers': 'los angeles clippers' };
export const calTeam = (s) => TEAM_ALIAS[calName(s)] || calName(s);
// Temporada de la NBA (por su último año) de una fecha en segundos.
export const seasonOf = (t) => {
  const d = new Date(t * 1000);
  return d.getUTCFullYear() + (d.getUTCMonth() >= 7 ? 1 : 0);
};

// ---- Historia de cada jugador y equipo ----

const push = (a, x, max) => {
  a.push(x);
  if (a.length > max) a.shift();
};

function addPlayerGame(H, { name, team, t, y, k, start, row }) {
  H.name = name;
  Object.assign(H, { team, t, k });
  for (let i = 0; i < NCOL; i++) {
    H.s98[i] = H.s98[i] * 0.98 + row[i];
    H.s93[i] = H.s93[i] * 0.93 + row[i];
  }
  H.n++;
  push(H.rows, row, 25);
  push(H.starts, start ? 1 : 0, 10);
  push(H.games, [team, k], 10);
  if (H.y !== y) Object.assign(H, { y, ny: 0, sy: 0 });
  H.ny++;
  H.sy += row[MIN];
  H.p = null; // el perfil se rehace cuando se pide
}

// Lo que se usa de un jugador después de su último partido.
function playerProfile(H) {
  if (H.p) return H.p;
  const { rows, starts } = H;
  const tail = (k) => rows.slice(-k);
  const col = (R, i) => mean(R.map((r) => r[i]));
  const [r3, r5, r10, r15] = [3, 5, 10, 15].map(tail);
  const m98 = Math.max(1, H.s98[MIN]);
  const m93 = Math.max(1, H.s93[MIN]);
  const m10 = col(r10, MIN);
  const per36 = (i) => (H.s98[i] / m98) * 36;
  const s = {};
  for (const i of BASE) {
    const m25 = col(rows, i);
    s[i] = [col(r5, i), col(r10, i), m25, Math.sqrt(Math.max(0, mean(rows.map((r) => r[i] ** 2)) - m25 ** 2)), rows.at(-1)[i], mean(r15.map((r) => (r[i] === 0 ? 1 : 0)))];
  }
  H.p = {
    id: H.id,
    name: H.name,
    team: H.team,
    t: H.t,
    k: H.k,
    n: H.n,
    pm: 0.5 * col(r5, MIN) + 0.5 * col(r15, MIN),
    m3: col(r3, MIN),
    m10,
    m25: col(rows, MIN),
    last: rows.at(-1)[MIN],
    sdm: Math.sqrt(Math.max(0, mean(r10.map((r) => r[MIN] ** 2)) - m10 ** 2)),
    st: starts.at(-1),
    st5: mean(starts.slice(-5)),
    st10: mean(starts),
    y: H.y,
    ny: H.ny,
    my: H.sy / H.ny,
    u: [PTS, FGA, REB, AST, OREB, DREB, BLK].map((i) => col(r15, i)),
    ast10: col(r10, AST),
    pts10: col(r10, PTS),
    big: sigmoid(1.1 * (per36(OREB) - 1.5) + (per36(BLK) - 0.7) - 0.28 * (per36(TPA) - 5) - 0.35 * (per36(AST) - 3.2)),
    // Ritmo por minuto: con memoria larga (0.98 por partido) y corta (0.93).
    r: Object.fromEntries(RATED.map((i) => [i, [H.s98[i] / m98, H.s93[i] / m93]])),
    s,
    g: H.games.filter(([team]) => team === H.team).map(([, k]) => k),
  };
  return H.p;
}

// Temporada nueva: la fuerza de un equipo vuelve en parte al promedio.
const powerOf = (T, y) => (T ? T.pw * (T.y === y ? 1 : 0.7) : 0);

function teamProfile(T) {
  const avg = (list, idx) => idx.map((i) => (list.length >= 4 ? mean(list.map((v) => v[i])) : NaN));
  return { id: T.id, name: T.name, n: T.n, times: [...T.times], pw: T.pw, y: T.y, own: avg(T.own, [TPA, FGA, TOV, OREB]), opp: avg(T.opp, [BLK, STL, TOV, FTA]) };
}

// Recorre partidos en orden y mantiene lo que se sabe de cada jugador y equipo.
export class CalHistory {
  constructor() {
    this.players = new Map();
    this.teams = new Map();
  }
  team(id) {
    if (!this.teams.has(id)) this.teams.set(id, { id, name: '', n: 0, times: [], own: [], opp: [], pw: 0, y: 0 });
    return this.teams.get(id);
  }
  // g: un partido de data/historico/nba; y: su temporada.
  add(g, y) {
    const sides = [g.h, g.a].map((team, i) => ({ id: String(team[0]), name: team[2], rows: g.p[i].filter((p) => p[3] > 0) }));
    // Solo los 30 equipos (en ESPN, 1 a 30): el juego de las estrellas no cuenta.
    if (sides.some((s) => s.rows.length < 5 || !(Number(s.id) >= 1 && Number(s.id) <= 30))) return;
    const totals = sides.map(({ rows }) => {
      const v = Array.from({ length: NCOL }, (_, i) => sum(rows.map((p) => Number(p[3 + i]) || 0)));
      return v.map((x) => (x * 240) / Math.max(1, v[MIN]));
    });
    const [h, a] = sides.map((s) => this.team(s.id));
    for (const T of [h, a]) if (T.y !== y) Object.assign(T, { pw: T.y ? T.pw * 0.7 : 0, y });
    const miss = 0.055 * (totals[0][PTS] - totals[1][PTS] - (h.pw - a.pw + 2.4));
    h.pw += miss;
    a.pw -= miss;
    sides.forEach((s, i) => {
      const T = this.team(s.id);
      for (const p of s.rows) {
        const id = String(p[0]);
        if (!this.players.has(id)) this.players.set(id, { id, n: 0, s98: new Array(NCOL).fill(0), s93: new Array(NCOL).fill(0), rows: [], starts: [], games: [], y: 0, ny: 0, sy: 0, p: null });
        addPlayerGame(this.players.get(id), { name: p[1], team: s.id, t: g.t, y, k: T.n, start: p[2], row: Array.from({ length: NCOL }, (_, j) => Number(p[3 + j]) || 0) });
      }
      T.name = s.name;
      T.n++;
      push(T.times, g.t, 6);
      push(T.own, totals[i], 25);
      push(T.opp, totals[1 - i], 25);
    });
  }
  profile(id) {
    const H = this.players.get(String(id));
    return H?.n ? playerProfile(H) : null;
  }
  teamProfile(id) {
    const T = this.teams.get(String(id));
    return T?.n ? teamProfile(T) : null;
  }
  // Jugadores que siguen en el equipo: su último partido fue con él, en los últimos 10.
  roster(id) {
    const T = this.teams.get(String(id));
    if (!T) return [];
    return [...this.players.values()].filter((H) => H.team === String(id) && H.k >= T.n - 10).map(playerProfile);
  }
}

// ---- Variables ----

// Partidos seguidos que lleva sin jugar y parte de los últimos 10 de su equipo que jugó.
export const missedOf = (p, T) => (p.team === T.id ? T.n - 1 - p.k : 0);
const presence = (p, T) => (p.team === T.id ? p.g.filter((k) => k >= T.n - 10).length / Math.max(1, Math.min(10, T.n)) : 0);

// Sumas de un equipo para hoy: quién está y quién falta. list: [{ p: perfil, out }].
export function teamToday(T, list) {
  const S = { T, in: new Map(), sumIn: 0, retMin: 0, mins: [], newMin: 0, newSt: 0, newPts: 0, newAst: 0, newBig: 0, totOut: 0, out: new Map() };
  for (const { p, out } of list) {
    const pres = presence(p, T);
    if (out) {
      S.out.set(p.id, p);
      S.newMin += p.pm * pres;
      S.newSt += p.st5 * pres;
      S.newPts += p.pts10 * pres;
      S.newAst += p.ast10 * pres;
      S.newBig += p.pm * pres * p.big;
      if (p.pm >= 12) S.totOut += p.pm;
    } else {
      S.in.set(p.id, p);
      S.sumIn += p.pm;
      S.retMin += p.pm * (1 - pres);
      S.mins.push(p.pm);
    }
  }
  return S;
}

// Vuelta de una ausencia de 3 partidos o más: [cuántos faltó, cuántos lleva desde que volvió].
function comeback(p, T, missed) {
  if (missed >= 3) return [Math.min(30, missed), 0];
  const g = p.team === T.id ? p.g : [];
  for (let i = g.length - 1; i > 0; i--) {
    const gap = g[i] - g[i - 1] - 1;
    if (gap >= 3) return [Math.min(30, gap), g.length - i];
  }
  return [0, 10];
}

// Lo que comparten las variables de un jugador hoy. me, opp: teamToday; t: hora en segundos.
export function gameContext(p, me, opp, { t, home, y = seasonOf(t) }) {
  const { T } = me;
  const pres = presence(p, T);
  const isOut = me.out.has(p.id);
  // Quien juega hoy cuenta como disponible aunque el parte dijera otra cosa.
  const w = p.pm;
  const known = me.in.has(p.id);
  const less = (v, x) => v - (isOut ? x * pres : 0);
  const missed = missedOf(p, T);
  const [backN, backG] = comeback(p, T, missed);
  const lastTeam = T.times.at(-1) ?? t - 6 * DAY;
  return {
    missed,
    days: Math.min(60, (t - p.t) / DAY),
    backN,
    backG,
    eq10: p.team === T.id ? p.g.length : 0,
    rest: Math.min(8, (t - lastTeam) / DAY),
    g4: T.times.filter((x) => t - x < 4.2 * DAY).length,
    home: home ? 1 : 0,
    exm: (powerOf(home ? T : opp.T, y) - powerOf(home ? opp.T : T, y) + 2.4) * (home ? 1 : -1),
    sumIn: me.sumIn + (known ? 0 : w),
    nIn: me.in.size + (known ? 0 : 1),
    rk: me.mins.filter((x) => x > w).length,
    newMin: less(me.newMin, w),
    newSt: less(me.newSt, p.st5),
    newPts: less(me.newPts, p.pts10),
    newAst: less(me.newAst, p.ast10),
    newBig: less(me.newBig, w * p.big),
    retMin: me.retMin - (known ? w * (1 - pres) : 0),
    totOut: me.totOut - (isOut && w >= 12 ? w : 0),
    nTemp: p.y === y ? p.ny : 0,
    myTemp: p.y === y ? p.my : NaN,
    da: opp.T.opp.map((x) => x ?? NaN),
    oo: opp.T.own.map((x) => x ?? NaN),
    opNewMin: opp.newMin,
  };
}

export const minVars = (p, c) => [p.pm, p.m3, p.m10, p.m25, p.last, p.sdm, p.st, p.st5, p.st10, Math.min(400, p.n), c.myTemp, p.u[0], p.u[1], p.u[2], p.u[3], c.missed, c.days, c.rk, c.sumIn, c.nIn, c.newMin, c.newSt, c.newPts, c.newBig, c.retMin, c.rest, c.g4, c.home, c.exm, p.big, c.nTemp, c.backN, c.backG, c.eq10, c.totOut];

// Lo esperado en una o más columnas con los minutos dados.
export const expected = (p, cols, minutes) => sum(cols.map((i) => 0.55 * p.r[i][0] + 0.45 * p.r[i][1])) * minutes;

// Variables de un mercado sin la línea (las dos primeras se ponen con withLine).
export function statVars(p, c, stat, minutes) {
  const cols = CAL_STATS[stat];
  const e = expected(p, cols, minutes);
  const r98 = sum(cols.map((i) => p.r[i][0]));
  const r93 = sum(cols.map((i) => p.r[i][1]));
  const s = [0, 1, 2, 3, 4, 5].map((j) => (j === 3 ? Math.sqrt(sum(cols.map((i) => p.s[i][3] ** 2))) : j === 5 ? mean(cols.map((i) => p.s[i][5])) : sum(cols.map((i) => p.s[i][j]))));
  const fta = p.r[FTA][0];
  return [NaN, NaN, e, (0.5 * r98 + 0.5 * r93) * p.pm, r98 * 36, r93 * 36, ...s, minutes, fta * 36, (p.r[FTM][0] * 720 + 2.31) / (fta * 720 + 3), p.pm, p.m25, p.sdm, Math.min(400, p.n), p.u[2], p.u[4], p.u[5], p.u[3], p.u[0], p.u[1], p.u[6], c.home, c.exm, c.newBig, c.newAst, c.newMin, p.big, ...c.da, c.oo[0], c.oo[1], c.oo[2], c.oo[3], c.opNewMin, c.nTemp, c.sumIn];
}
export const withLine = (x, line) => [line, x[2] - line, ...x.slice(2)];

// Probabilidad propia de pasar cada línea. model: { min, modelos }; x: statVars.
export const ownMinutes = (model, p, c) => treesRaw(model.min, minVars(p, c));
export const ownOver = (model, stat, x, line) => sigmoid(treesRaw(model.modelos[stat], withLine(x, line)));

// ---- Lo que dice la casa ----

// Probabilidad de Más sin el margen, con las dos cuotas de la misma línea.
export const fairOver = (over, under) => (over > 1 && under > 1 ? 1 / over / (1 / over + 1 / under) : null);

// Media que hace que pasar la línea tenga la probabilidad q (binomial negativa con la
// varianza de cada estadística: a·media + b·media²).
export function impliedMean(q, line, [a, b]) {
  let lo = 0.01;
  let hi = Math.max(line * 3 + 3, 5);
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (overProbability(m, Math.max(a * m + b * m * m, m * 1.02), line) > q) hi = m;
    else lo = m;
  }
  return (lo + hi) / 2;
}

// Minutos que la casa da por hechos frente a los nuestros, en logaritmo: promedio de
// (media que implica su cuota / lo que esperamos) en sus mercados finos. fine: [{ stat,
// line, q }]. null sin ninguno.
export function houseMinutes(p, minutes, fine, variance) {
  const out = [];
  for (const { stat, line, q } of fine) {
    const e = expected(p, FINE_STATS[stat], minutes);
    if (q != null && e > 0.5) out.push(Math.log(impliedMean(q, line, variance[stat]) / e));
  }
  return out.length ? mean(out) : null;
}

// ---- Calibración ----

const STATS = Object.keys(CAL_STATS);
// Punto de partida de los pesos y cuánto se pueden alejar sin datos (desvíos).
const PRIOR = { a: 0.12, b: 0.3, c: 0.3, B: [1, 0.3], C: [0.6, 0.4], K: [0.4, 0.4] };

// z: probabilidad calibrada de Más, en logit. s: houseMinutes.
const mixTerms = (q, p, s, m0) => {
  const lq = logit(q);
  return [1, lq, logit(p) - lq, s == null ? 0 : clamp(s - m0, -0.35, 0.35)];
};
export function mixOver(w, stat, q, p, s) {
  const x = mixTerms(q, p, s, w.m0);
  return sigmoid(w.a[stat] * x[0] + w.b[stat] * x[1] + w.c[stat] * x[2] + w.k * x[3]);
}

// Resuelve A·x = v (simétrica y definida positiva).
function solve(A, v) {
  const n = v.length;
  const M = A.map((r, i) => [...r, v[i]]);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const f = M[j][i] / M[i][i];
      if (f) for (let k = i; k <= n; k++) M[j][k] -= f * M[i][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) x[i] = (M[i][n] - sum(M[i].slice(i + 1, n).map((c, k) => c * x[i + 1 + k]))) / M[i][i];
  return x;
}

// Ajusta los pesos con líneas resueltas: rows = [{ stat, q, p, s, won }] (won: pasó la
// línea). Cada mercado tiene los suyos, acercados al promedio de todos (Newton).
export function fitMix(rows) {
  const n = STATS.length;
  const N = 3 * n + 3; // a, b y c de cada mercado, sus promedios B y C, y K
  const [iB, iC, iK] = [3 * n, 3 * n + 1, 3 * n + 2];
  const known = rows.filter((r) => r.s != null).map((r) => r.s);
  const m0 = known.length ? mean(known) : 0;
  const data = rows.map((r) => ({ m: STATS.indexOf(r.stat), x: mixTerms(r.q, r.p, r.s, m0), y: r.won ? 1 : 0 })).filter((r) => r.m >= 0);
  const t = [...new Array(n).fill(0), ...new Array(n).fill(PRIOR.B[0]), ...new Array(n).fill(PRIOR.C[0]), PRIOR.B[0], PRIOR.C[0], PRIOR.K[0]];
  for (let it = 0; it < 25; it++) {
    const g = new Array(N).fill(0);
    const H = Array.from({ length: N }, () => new Array(N).fill(0));
    for (const { m, x, y } of data) {
      const idx = [m, n + m, 2 * n + m, iK];
      const p = sigmoid(sum(idx.map((i, j) => t[i] * x[j])));
      idx.forEach((i, j) => {
        g[i] += (p - y) * x[j];
        idx.forEach((l, k) => (H[i][l] += p * (1 - p) * x[j] * x[k]));
      });
    }
    const pull = (i, at, sd) => {
      g[i] += (t[i] - at) / sd ** 2;
      H[i][i] += 1 / sd ** 2;
    };
    for (let m = 0; m < n; m++) {
      pull(m, 0, PRIOR.a);
      for (const [i, G, sd] of [[n + m, iB, PRIOR.b], [2 * n + m, iC, PRIOR.c]]) {
        const d = (t[i] - t[G]) / sd ** 2;
        g[i] += d;
        g[G] -= d;
        H[i][i] += 1 / sd ** 2;
        H[G][G] += 1 / sd ** 2;
        H[i][G] -= 1 / sd ** 2;
        H[G][i] -= 1 / sd ** 2;
      }
    }
    pull(iB, ...PRIOR.B);
    pull(iC, ...PRIOR.C);
    pull(iK, ...PRIOR.K);
    const step = solve(H, g);
    step.forEach((d, i) => (t[i] -= d));
    if (Math.max(...step.map(Math.abs)) < 1e-7) break;
  }
  const by = (o) => Object.fromEntries(STATS.map((s, m) => [s, r4(t[o + m])]));
  return { a: by(0), b: by(n), c: by(2 * n), k: r4(t[iK]), m0: r4(m0), n: data.length };
}

// ---- Estado diario y parte de lesionados ----

const short = (x) => (Number.isFinite(x) ? Number(x.toPrecision(6)) : null);
const pack = (v) => (Array.isArray(v) ? v.map(pack) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pack(x)])) : typeof v === 'number' ? (Number.isInteger(v) ? v : short(v)) : v);

// Lo que necesita la página de cada jugador y equipo, con los partidos hasta ayer.
export function calState(H, { now = Date.now() } = {}) {
  const teams = [...H.teams.values()].map(teamProfile);
  const hasta = Math.max(...teams.map((T) => T.times.at(-1)));
  // Con MIN_GAMES o más y, aunque lleven menos, los del plantel: cuentan en el reparto de minutos.
  const active = (p) => p.k >= (H.teams.get(p.team)?.n ?? Infinity) - 10;
  const players = [...H.players.values()].filter((p) => (p.n >= MIN_GAMES && p.t > hasta - 300 * DAY) || active(p)).map(playerProfile);
  return { v: 1, generado: new Date(now).toISOString(), hasta, equipos: pack(teams), jugadores: pack(players) };
}

// Bajas del parte de ESPN: { jugador (id de ESPN): hora del aviso (s) }. Solo las seguras:
// ESPN también pone "Out" a quien está en duda, con la marca GTD (se decide antes del partido).
export function parseInjuries(json) {
  const out = {};
  for (const t of json?.injuries || []) for (const i of t.injuries || []) {
    const id = /\/id\/(\d+)/.exec((i.athlete?.links || []).map((l) => l.href).join(' '))?.[1];
    if (id && /^(out|suspen)/i.test(i.status || '') && i.details?.fantasyStatus?.description !== 'GTD') out[id] = Date.parse(i.date) / 1000 || 0;
  }
  return out;
}

// ---- Las apuestas del día ----

// Probabilidades calibradas de las líneas de un partido.
//   game: { home, away (perfiles de equipo), players: perfiles, start (s) }
//   lines: [{ stat, player, line, at: [más, menos], be: [más, menos] }] con todos los
//     mercados de jugador del partido (los finos dan los minutos de la casa)
//   injuries: parseInjuries (opcional)
// Devuelve [{ ...línea, id, over, own, q, minutes, house, out }]; over: calibrada de Más;
// out: de baja en el parte (no se apuesta).
export function gameLines({ home, away, players, start }, lines, model, weights, { injuries = {} } = {}) {
  const byName = new Map();
  for (const p of players) {
    const k = calName(p.name);
    const old = byName.get(k);
    const mine = (x) => x.team === home.id || x.team === away.id;
    if (!old || (mine(p) && !mine(old)) || (mine(p) === mine(old) && p.t > old.t)) byName.set(k, p);
  }
  const groups = new Map(); // id -> { p, side, soft, fine }
  for (const l of lines) {
    const p = byName.get(calName(l.player));
    if (!p) continue;
    if (!groups.has(p.id)) groups.set(p.id, { p, side: p.team === home.id ? 'home' : p.team === away.id ? 'away' : l.side, soft: [], fine: [] });
    const g = groups.get(p.id);
    if (CAL_STATS[l.stat]) g.soft.push(l);
    if (FINE_STATS[l.stat]) g.fine.push({ stat: l.stat, line: l.line, q: fairOver(...(l.be || [])) ?? fairOver(...(l.at || [])) });
  }
  // Quién está y quién falta. Sin línea, falta quien está de baja o quien ya faltó al último
  // partido. Con línea, juega, salvo que lo dieran de baja en las últimas 24 horas (la cuota
  // puede ser de antes del aviso; una baja más vieja es que ESPN todavía no la quitó).
  const gone = (p, T) => (groups.has(p.id) ? injuries[p.id] > start - DAY : p.id in injuries || missedOf(p, T) >= 1);
  const today = (T, side) => {
    const list = new Map(players.filter((p) => p.team === T.id && p.k >= T.n - 10).map((p) => [p.id, p]));
    for (const g of groups.values()) if (g.side === side) list.set(g.p.id, g.p);
    return teamToday(T, [...list.values()].map((p) => ({ p, out: gone(p, T) })));
  };
  const S = { home: today(home, 'home'), away: today(away, 'away') };
  const out = [];
  for (const { p, side, soft, fine } of groups.values()) {
    if (!soft.length || !S[side] || p.n < MIN_GAMES) continue;
    const c = gameContext(p, S[side], S[side === 'home' ? 'away' : 'home'], { t: start, home: side === 'home' });
    const minutes = ownMinutes(model, p, c);
    if (minutes < MIN_MINUTES) continue;
    const house = houseMinutes(p, minutes, fine, model.var);
    const vars = {};
    for (const l of soft) {
      const q = fairOver(...(l.be || []));
      if (q == null) continue;
      vars[l.stat] ??= statVars(p, c, l.stat, minutes);
      const own = ownOver(model, l.stat, vars[l.stat], l.line);
      out.push({ ...l, id: p.id, own, q, minutes, house, over: weights ? mixOver(weights, l.stat, q, own, house) : null, out: p.id in injuries });
    }
  }
  return out;
}

// Las mejores del día entre las líneas ya calculadas: cuota de CAL_MIN_ODDS o más y
// CAL_MIN_P o más, una por jugador (sus mercados se parecen: ganan o pierden juntos).
export function bestOfDay(lines, { top = CAL_TOP, minP = CAL_MIN_P, minOdds = CAL_MIN_ODDS } = {}) {
  const all = [];
  for (const l of lines) {
    if (l.out) continue;
    for (const [i, sel] of ['over', 'under'].entries()) {
      const p = sel === 'over' ? l.over : 1 - l.over;
      const odds = l.be[i];
      if (p >= minP && odds >= minOdds) all.push({ ...l, sel, p, odds, fair: sel === 'over' ? l.q : 1 - l.q });
    }
  }
  all.sort((a, b) => b.p - a.p);
  const seen = new Set();
  const out = [];
  for (const b of all) {
    const k = `${b.ev}|${b.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(b);
    if (out.length === top) break;
  }
  return out;
}

const MARKET = /^OU\.pl_([^#]+)#(.+)$/;

// Las apuestas de la sección entre las opciones de un análisis (los dos lados de cada
// línea, con las cuotas de cada casa): [{ c: candidata, p: calibrada, q: la de la casa sin
// margen, odds, source, min: minutos esperados }], de mayor a menor probabilidad.
export function calibradasPicks(candidates, events, state, model, { now = Date.now(), injuries = {} } = {}) {
  if (!state?.jugadores || !state.pesos || !model?.modelos) throw new Error('faltan los datos del modelo');
  if (now - Date.parse(state.generado) > CAL_MAX_AGE_MS) throw new Error(`los datos de los jugadores son del ${state.generado.slice(0, 10)}: el flujo "Archivo diario" no corrió`);
  const games = new Map();
  for (const c of candidates) {
    const m = MARKET.exec(c.market || '');
    if (!m || !(CAL_STATS[m[1]] || FINE_STATS[m[1]]) || c.line == null || !(Number(c.start) > now) || !isNba(events[c.eventId])) continue;
    if (!games.has(c.eventId)) games.set(c.eventId, new Map());
    const lines = games.get(c.eventId);
    const k = `${c.market}|${c.line}`;
    if (!lines.has(k)) lines.set(k, { ev: c.eventId, stat: m[1], player: m[2], side: c.pl?.side, line: c.line, start: Number(c.start) / 1000, at: [], be: [], sides: {} });
    const l = lines.get(k);
    const i = c.sel === 'over' ? 0 : 1;
    l.at[i] = c.prices?.apuestatotal;
    l.be[i] = c.prices?.betano;
    l.sides[c.sel] = c;
  }
  const teams = new Map(state.equipos.map((T) => [calTeam(T.name), T]));
  const all = [];
  let offered = 0;
  for (const [id, lines] of games) {
    const [home, away] = [events[id].home, events[id].away].map((name) => teams.get(calTeam(name)));
    const list = [...lines.values()];
    offered += list.filter((l) => CAL_STATS[l.stat] && fairOver(...l.be) != null).length;
    if (home && away) all.push(...gameLines({ home, away, players: state.jugadores, start: list[0].start }, list, model, state.pesos, { injuries }));
  }
  if (games.size && !offered) throw new Error('este análisis no trae cuotas de Betano de estos mercados');
  return bestOfDay(all).map((b) => ({ c: b.sides[b.sel], p: r4(b.p), q: r4(b.fair), odds: b.odds, source: 'betano', min: Math.round(b.minutes) }));
}
