// Especial NBA (sección del Selector): tapones, robos, robos + tapones y tiros libres
// (intentados y anotados) de jugadores de la NBA. Son eventos raros y agrupados: quien
// promedia casi un tiro libre no tira ninguno en más de la mitad de sus partidos. Un modelo
// de árboles entrenado con 12 temporadas (scripts/historico/especial-nba-entrenar.py) da la
// probabilidad de cada línea, y se eligen las de ESPECIAL_MIN_P o más con cuota de
// ESPECIAL_MIN_ODDS o más. Es un extra: no quita ni cambia nada de las otras secciones ni
// de los niveles.
//
// Lo que se sabe de cada jugador y equipo lo prepara cada día el flujo "Archivo diario"
// (scripts/historico/especial-nba.mjs → buildState). Las variables, y su orden, son las
// mismas del entrenamiento.

export const ESPECIAL_MIN_P = 0.68;
export const ESPECIAL_MIN_ODDS = 1.5;
export const ESPECIAL_SINCE = '2026-12-23';
// Con datos más viejos que esto no se elige nada (el flujo diario no corrió).
export const ESPECIAL_MAX_AGE_MS = 3 * 864e5;
const MIN_GAMES = 8;
const WINDOW = 80;
// Estadística -> columnas de cada jugador en data/historico/nba, desde los minutos.
export const ESPECIAL_STATS = { fta: [14], ftm: [10], blk: [6], stl: [5], sb: [5, 6] };
const KS = Object.keys(ESPECIAL_STATS);

export const especialName = (s) =>
  String(s || '')
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z ]/g, '')
    .trim();
const TEAM_ALIAS = { 'la clippers': 'los angeles clippers' };
const teamName = (s) => TEAM_ALIAS[especialName(s)] || especialName(s);

const sum = (a) => a.reduce((x, y) => x + y, 0);
const mean = (a) => sum(a) / a.length;
const r5 = (x) => Math.round(x * 1e5) / 1e5;
const valueOf = (box, k) => sum(ESPECIAL_STATS[k].map((i) => box[i]));

// Un jugador con sus partidos en orden (cada uno desde los minutos) y si fue titular:
// { c: minutos y uso, s: { estadística: [M10, M25, ritmo largo, ritmo reciente, ceros en 15,
// ceros, uno o menos] } }.
export function playerState(games, starts) {
  const H = games.slice(-WINDOW);
  const n = H.length;
  const mins = H.map((g) => g[0]);
  const tail = (a, k) => a.slice(-k);
  const m10 = tail(mins, 10);
  const avg = mean(m10);
  const c = [
    0.5 * mean(tail(mins, 5)) + 0.5 * mean(tail(mins, 15)),
    mean(tail(mins, 3)),
    avg,
    mins[n - 1],
    Math.sqrt(mean(m10.map((x) => (x - avg) ** 2))),
    starts[starts.length - 1],
    n,
    ...[12, 13, 2, 3, 14].map((i) => mean(tail(H, 15).map((g) => g[i]))),
    sum(tail(starts, 5)) / 5,
  ].map(r5);
  const s = {};
  for (const k of KS) {
    const v = H.map((g) => valueOf(g, k));
    const rate = (d) => {
      const w = v.map((_, i) => d ** (n - 1 - i));
      return sum(v.map((x, i) => x * w[i])) / Math.max(1, sum(mins.map((x, i) => x * w[i])));
    };
    const share = (a, f) => a.filter(f).length / a.length;
    s[k] = [mean(tail(v, 10)), mean(tail(v, 25)), rate(0.98), rate(0.93), share(tail(v, 15), (x) => x === 0), share(v, (x) => x === 0), share(v, (x) => x <= 1)].map((x) => Math.round(x * 1e7) / 1e7);
  }
  return { c, s };
}

// Estado de todos los jugadores y equipos con los partidos jugados (data/historico/nba):
// { v, generado, hasta, equipos: { nombre: { t: último partido (s), oa: lo que permitió por
// 240 min en sus últimos 25 } }, jugadores: { nombre: playerState } }.
export function buildState(games, { now = Date.now() } = {}) {
  const hist = new Map(); // id -> { name, team, games, starts }
  const allow = new Map();
  const teams = new Map();
  const sorted = [...games].sort((a, b) => a.t - b.t);
  for (const g of sorted) {
    for (const s of [0, 1]) {
      const [me, opp] = s === 0 ? [g.h, g.a] : [g.a, g.h];
      const played = g.p[s].filter((p) => p[3]);
      if (played.length) {
        const min = Math.max(1, sum(played.map((p) => p[3])));
        if (!allow.has(opp[0])) allow.set(opp[0], []);
        allow.get(opp[0]).push(KS.map((k) => (sum(played.map((p) => valueOf(p.slice(3), k))) / min) * 240));
      }
      for (const p of played) {
        if (!hist.has(p[0])) hist.set(p[0], { games: [], starts: [] });
        const x = hist.get(p[0]);
        Object.assign(x, { name: p[1], t: g.t });
        x.games.push(p.slice(3));
        x.starts.push(p[2] || 0);
      }
      teams.set(me[0], { name: me[2], t: g.t });
    }
  }
  const hasta = sorted.at(-1)?.t || 0;
  const equipos = {};
  for (const [id, { name, t }] of teams) {
    const list = (allow.get(id) || []).slice(-25);
    equipos[teamName(name)] = { t, oa: list.length >= 5 ? KS.map((_, j) => r5(mean(list.map((v) => v[j])))) : null };
  }
  const jugadores = {};
  // Dos jugadores con el mismo nombre: queda el que jugó último.
  for (const x of [...hist.values()].sort((a, b) => a.t - b.t)) if (x.games.length >= MIN_GAMES && x.t > hasta - 400 * 86400) jugadores[especialName(x.name)] = playerState(x.games, x.starts);
  return { v: 1, generado: new Date(now).toISOString(), hasta, equipos, jugadores };
}

// Variables de una línea, en el orden del entrenamiento.
export function features(state, { player, stat, line, home, away, side, start }) {
  const p = state.jugadores[especialName(player)];
  if (!p) return null;
  const [me, opp] = (side === 'home' ? [home, away] : [away, home]).map((t) => state.equipos[teamName(t)]);
  const [m10, m25, rl, rw, z15, za, l1] = p.s[stat];
  const [pm, min3, min10, last, sd, starter, n, ...use] = p.c;
  const e = (0.5 * rw + 0.5 * rl) * pm;
  const at = start / 1000;
  const rest = Math.min(8, (at - (me?.t ?? at - 6e5)) / 86400);
  return [line, e, e - line, m10 - line, m25 - line, rl * 36, rw * 36, z15, za, l1, opp?.oa ? opp.oa[KS.indexOf(stat)] : NaN, pm, min3, min10, last, sd, starter, side === 'home' ? 1 : 0, rest, n, ...use];
}

// Suma de los árboles de LightGBM ya compactados.
export function treesRaw(trees, x) {
  let raw = 0;
  for (const t of trees) {
    let i = 0;
    do {
      let v = x[t.f[i]];
      const missing = (t.d[i] >> 2) & 3; // 0: no hay, 2: NaN
      let left;
      if (Number.isNaN(v) && missing === 2) left = Boolean(t.d[i] & 2);
      else {
        if (Number.isNaN(v)) v = 0;
        left = v <= t.u[i];
      }
      i = left ? t.l[i] : t.r[i];
    } while (i >= 0);
    raw += t.v[-i - 1];
  }
  return raw;
}
// Probabilidad de pasar la línea (Más).
export const treesProb = (trees, x) => 1 / (1 + Math.exp(-treesRaw(trees, x)));

const STAT_RE = /^OU\.pl_([^#]+)#(.+)$/;
const bestPrice = (c) => Math.max(...['apuestatotal', 'betano'].map((s) => (c?.prices?.[s] > 1 ? c.prices[s] : 0)));
const sourceOf = (c) => ((c.prices.apuestatotal || 0) >= (c.prices.betano || 0) ? 'apuestatotal' : 'betano');
export const isNba = (ev) => /^NBA\b/i.test(ev?.league || '') && !/summer|verano|pre-?temporada|preseason/i.test(ev.league);

// Las apuestas de la sección entre las opciones del análisis (las dos selecciones de cada
// línea): [{ ...candidata, p, q, odds, source, main }], de mayor a menor probabilidad. main:
// la principal de cada jugador en el partido (sus tapones y robos + tapones suelen ganar o
// perder juntos). q: la de las casas, sin su margen.
export function especialPicks(candidates, events, state, model, { now = Date.now() } = {}) {
  if (!state?.jugadores || !model?.modelos) throw new Error('faltan los datos del modelo');
  if (now - Date.parse(state.generado) > ESPECIAL_MAX_AGE_MS) throw new Error(`los datos de los jugadores son del ${state.generado.slice(0, 10)}: el flujo "Archivo diario" no corrió`);
  const lines = new Map();
  for (const c of candidates) {
    const m = STAT_RE.exec(c.market || '');
    if (!m || !ESPECIAL_STATS[m[1]] || c.line == null || !(Number(c.start) > now) || !isNba(events[c.eventId])) continue;
    const k = `${c.eventId}|${c.market}|${c.line}`;
    if (!lines.has(k)) lines.set(k, { stat: m[1], player: m[2], sides: {} });
    lines.get(k).sides[c.sel] = c;
  }
  const out = [];
  for (const { stat, player, sides } of lines.values()) {
    const any = sides.over || sides.under;
    const ev = events[any.eventId];
    const x = features(state, { player, stat, line: any.line, home: ev.home, away: ev.away, side: any.pl?.side, start: Number(any.start) });
    if (!x) continue;
    const over = treesProb(model.modelos[stat], x);
    const qs = ['apuestatotal', 'betano'].map((s) => [sides.over?.prices?.[s], sides.under?.prices?.[s]]).filter(([a, b]) => a > 1 && b > 1).map(([a, b]) => 1 / a / (1 / a + 1 / b));
    for (const [sel, c] of Object.entries(sides)) {
      const p = sel === 'over' ? over : 1 - over;
      const odds = bestPrice(c);
      if (p < ESPECIAL_MIN_P || odds < ESPECIAL_MIN_ODDS) continue;
      const q = qs.length ? mean(qs) : null;
      out.push({ c, p: Math.round(p * 1e4) / 1e4, q: q == null ? null : Math.round((sel === 'over' ? q : 1 - q) * 1e4) / 1e4, odds, source: sourceOf(c) });
    }
  }
  out.sort((a, b) => b.p - a.p);
  const seen = new Set();
  for (const b of out) {
    const k = `${b.c.eventId}|${STAT_RE.exec(b.c.market)[2]}`;
    b.main = !seen.has(k);
    seen.add(k);
  }
  return out;
}
