// Puntaje de contexto del selector: ordena las apuestas solo por su contexto (mercado,
// lado, margen de la casa, línea, liga, equipo, jugador, movimiento de la cuota), sin la
// probabilidad del modelo ni el nivel de confianza. Lo comparten el flujo "Archivo
// diario" (scripts/historico/selector.mjs lo ajusta y lo valida cada día) y la pestaña
// Selector (que puntúa las líneas del día).
//
// El puntaje de una apuesta es la ganancia esperada a 1 u (ROI) que tuvieron las
// apuestas con su mismo contexto. Se arma por niveles, en orden: cada nivel explica lo
// que quedó sin explicar por los anteriores, y cada casilla (una liga, un equipo...) se
// acerca a cero según cuántas apuestas tiene: efecto = suma de lo que quedó / (apuestas + K).
//
// K no se fija a mano: sale de cuánto varían de verdad las casillas de ese nivel, medido
// solo entre partidos distintos (las apuestas de un mismo partido se mueven juntas y no
// cuentan como evidencia separada). Si las casillas no se distinguen del azar, el nivel
// queda en cero. Además un nivel solo entra en el puntaje cuando, en días que no se
// usaron para ajustarlo, su efecto acertó la dirección de lo que quedaba sin explicar
// (ver levelGains y scripts/historico/selector.mjs, contextWalk).
import { acceptsOffer } from './picks.js';
import { balancedLines, selectionLabel } from './markets.js';
import { baseMarket, bucket, leagueKey, noVig, sidesOf } from './selector.js';
import { sportOf } from '../sports.js';

// En el orden en que se ajustan. El primero (mercado y lado) siempre está en el puntaje.
export const LEVELS = [
  { id: 'ms', name: 'Mercado y lado' },
  { id: 'st', name: 'Estadística del jugador y lado' },
  { id: 'vb', name: 'Margen de la casa en la línea' },
  { id: 'q', name: 'Probabilidad de la casa' },
  { id: 'ln', name: 'Línea' },
  { id: 'mv', name: 'Movimiento de la cuota' },
  { id: 'ct', name: 'País' },
  { id: 'lg', name: 'Liga' },
  { id: 'tm', name: 'Equipo' },
  { id: 'pl', name: 'Jugador' },
];
export const BASE_LEVEL = 'ms';
export const levelName = (id) => LEVELS.find((l) => l.id === id)?.name || id;
// Partes de las mejores apuestas que se siguen: el 2 %, 5 %, 10 % y 25 % de mayor puntaje.
export const BANDS = [0.02, 0.05, 0.1, 0.25];

const Q_CUTS = [0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.75];
const VIG_CUTS = [0.06, 0.08, 0.1, 0.12, 0.15];
const PLAYER_LINE = [2, 4, 6, 8, 10, 13, 16, 20, 25, 30, 40];
const MOVE = 0.015; // cambio de la probabilidad de la casa que cuenta como movimiento
const MOVE_GAP = 3600; // segundos entre la primera lectura y la última para que cuente
const isPlayer = (base) => /^OU\.pl_/.test(base);
const groupOf = (base) => (isPlayer(base) ? 'OU.pl' : base);
const signed = (line, cuts) => (line > 0 ? 1 : -1) * bucket(Math.abs(line), cuts);

// Tramo de la línea: la línea tal cual en el fútbol y el béisbol; en el básquet y en
// los de jugador hay demasiadas líneas distintas y van por rangos.
export function lineKey(sport, base, line) {
  if (line == null) return null;
  if (isPlayer(base)) return bucket(line, PLAYER_LINE);
  if (sport === 'basketball') {
    if (base === 'OU') return Math.floor(line / 10);
    if (base === 'OU@h1') return Math.floor(line / 5);
    if (base === 'HCP') return signed(line, [3, 6, 9, 12]);
    if (base === 'HCP@h1') return signed(line, [1.5, 3.5, 5.5]);
  }
  return line;
}

// Hacia dónde se movió la casa desde la primera lectura de la línea más pareja (open:
// [línea, lado 1, lado 2]) hasta la de ahora (now), visto desde un lado: 'up' si se movió
// a favor de ese lado (su cuota bajó o la línea se corrió hacia él), 'down' si en
// contra, 'flat' si casi no cambió. null si no hay las dos lecturas.
export function moveOf(market, side, now, open) {
  const sides = sidesOf(market);
  if (!sides || !now || !open) return null;
  const first = side === sides[0];
  const [l0, a0, b0] = open;
  const [l1, a1, b1] = now;
  if ((l0 ?? null) !== (l1 ?? null)) {
    // Más/Menos: la línea sube → hacia el Más. Hándicap (línea del local): baja → hacia el local.
    const towardFirst = /^OU/.test(market) ? l1 > l0 : l1 < l0;
    return towardFirst === first ? 'up' : 'down';
  }
  const d = noVig(a1, b1) - noVig(a0, b0);
  if (Math.abs(d) < MOVE) return 'flat';
  return d > 0 === first ? 'up' : 'down';
}

// ¿La primera lectura es bastante anterior a la última como para hablar de movimiento?
export const tracked = (firstAt, lastAt) => Number.isFinite(firstAt) && Number.isFinite(lastAt) && lastAt - firstAt >= MOVE_GAP;

// Apuesta con su contexto. odds / other: las dos cuotas de la línea en Apuesta Total;
// home / away: nombres de los equipos; move: moveOf o null.
export function contextBet({ date, ev, sport, country = '', league = '', market, side, line = null, odds, other, home = '', away = '', move = null }) {
  const base = baseMarket(market);
  const g = groupOf(base);
  const q = noVig(odds, other);
  const b = { date, ev, sport, market, base, g, side, line: line ?? null, odds, other, q };
  const lk = lineKey(sport, base, b.line);
  const teamSide = side === 'home' || side === 'away';
  // De cada equipo: el lado tal cual en los totales; en hándicap y ganador, si la apuesta va con él o en contra.
  const rel = (team) => (teamSide ? ((side === 'home') === (team === home) ? 'con' : 'contra') : side);
  b.keys = {
    ms: [`${sport}~${g}~${side}`],
    st: isPlayer(base) ? [`${sport}~${base}~${side}`] : [],
    vb: [`${sport}~${g}~${bucket(1 / odds + 1 / other - 1, VIG_CUTS)}`],
    q: [`${sport}~${g}~${side}~${bucket(q, Q_CUTS)}`],
    ln: lk == null ? [] : [`${sport}~${base}~${side}~${lk}`],
    mv: move ? [`${sport}~${g}~${move}`] : [],
    ct: country ? [`${country}~${g}~${side}`] : [],
    lg: league ? [`${leagueKey(country, league)}~${g}~${side}`] : [],
    tm: isPlayer(base) ? [] : [home, away].filter(Boolean).map((t) => `${sport}~${t}~${g}~${rel(t)}`),
    pl: isPlayer(base) ? [`${market.split('#')[1] || ''}~${base}~${side}`] : [],
  };
  return b;
}

const profit = (b) => (b.win ? b.odds - 1 : -1);

// Ajusta los niveles con las apuestas resueltas (b.win 1 o 0). on: niveles que están en
// el puntaje (los demás se ajustan igual, sobre lo que dejaron los que sí están, para
// poder medir si convendría sumarlos). Devuelve { mean, levels: [{ id, cells: Map, sd,
// K, count }] }: sd es cuánto varía de verdad el ROI entre las casillas del nivel.
export function fitContext(bets, on = new Set([BASE_LEVEL])) {
  const list = bets.filter((b) => b.win === 0 || b.win === 1).sort((a, b) => (a.ev < b.ev ? -1 : a.ev > b.ev ? 1 : 0));
  const mean = list.length ? list.reduce((s, b) => s + profit(b), 0) / list.length : 0;
  const pred = new Float64Array(list.length).fill(mean);
  const levels = [];
  for (const { id } of LEVELS) {
    // Por casilla: suma y número; por casilla y partido (los partidos vienen seguidos),
    // la suma de cuadrados para quitar lo que aporta cada partido consigo mismo.
    const C = new Map();
    const flush = (c) => {
      c.s2 += c.cs * c.cs;
      c.n2 += c.cn * c.cn;
    };
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      const r = profit(b) - pred[i];
      for (const k of b.keys[id]) {
        let c = C.get(k);
        if (!c) C.set(k, (c = { s: 0, n: 0, s2: 0, n2: 0, cur: null, cs: 0, cn: 0 }));
        if (c.cur !== b.ev) {
          flush(c);
          c.cur = b.ev;
          c.cs = 0;
          c.cn = 0;
        }
        c.cs += r;
        c.cn++;
        c.s += r;
        c.n++;
      }
    }
    let num = 0;
    let den = 0;
    let within = 0;
    let n = 0;
    for (const c of C.values()) {
      flush(c);
      num += c.s * c.s - c.s2;
      den += c.n * c.n - c.n2;
      within += c.s2;
      n += c.n;
    }
    // Varianza real entre casillas: productos entre partidos distintos de la misma casilla.
    const tau2 = den > 0 ? num / den : 0;
    const K = tau2 > 0 && n ? within / n / tau2 : Infinity;
    const cells = new Map();
    if (Number.isFinite(K)) for (const [k, c] of C) cells.set(k, c.s / (c.n + K));
    if (on.has(id) && cells.size) for (let i = 0; i < list.length; i++) for (const k of list[i].keys[id]) pred[i] += cells.get(k) || 0;
    levels.push({ id, cells, sd: Math.sqrt(Math.max(0, tau2)), K, count: C.size });
  }
  return { mean, levels };
}

const effect = (level, b) => {
  let e = 0;
  for (const k of b.keys[level.id]) e += level.cells.get(k) || 0;
  return e;
};

// Puntaje de una apuesta (ROI esperado) con los niveles que están en el puntaje, y lo que
// aporta cada uno: { score, parts: [{ id, e }] }.
export function scoreContext(model, b, on = new Set([BASE_LEVEL])) {
  let score = model.mean;
  const parts = [];
  for (const level of model.levels) {
    if (!on.has(level.id)) continue;
    const e = effect(level, b);
    if (e) parts.push({ id: level.id, e });
    score += e;
  }
  return { score, parts };
}

// ¿El efecto de cada nivel acierta lo que quedó sin explicar en unas apuestas ya
// resueltas que no se usaron para ajustar? Por nivel: { lin, lin2 }, la suma por
// partido de efecto × (resultado − predicción de los niveles que están) y la de sus
// cuadrados: lin / √lin2 es cuántos errores estándar hay de evidencia de que el nivel
// predice en la dirección correcta. Cada nivel se mide en su lugar.
export function levelGains(model, bets, on = new Set([BASE_LEVEL])) {
  const out = Object.fromEntries(LEVELS.map((l) => [l.id, { lin: 0, lin2: 0 }]));
  const byEvent = new Map();
  for (const b of bets) (byEvent.get(b.ev) || byEvent.set(b.ev, []).get(b.ev)).push(b);
  for (const list of byEvent.values()) {
    const x = Object.fromEntries(LEVELS.map((l) => [l.id, 0]));
    for (const b of list) {
      const y = profit(b);
      let s = model.mean;
      for (const level of model.levels) {
        const e = effect(level, b);
        x[level.id] += e * (y - s);
        if (on.has(level.id)) s += e;
      }
    }
    for (const { id } of LEVELS) {
      out[id].lin += x[id];
      out[id].lin2 += x[id] * x[id];
    }
  }
  return out;
}

// De cada línea (los dos lados), el lado de mayor puntaje: [{ bet, score, parts }], de
// mayor a menor. Con el mismo puntaje (pasa mucho: varias líneas comparten contexto), va
// primero la de menor margen de la casa.
export function bestSides(model, bets, on) {
  const best = new Map();
  for (const b of bets) {
    const r = scoreContext(model, b, on);
    const k = `${b.ev}|${b.market}|${b.line ?? ''}`;
    const old = best.get(k);
    if (!old || r.score > old.score) best.set(k, { bet: b, ...r });
  }
  const vig = (b) => 1 / b.odds + 1 / b.other;
  return [...best.values()].sort((a, b) => b.score - a.score || vig(a.bet) - vig(b.bet) || (a.bet.ev < b.bet.ev ? -1 : 1));
}

// Las primeras de una lista ordenada que forman una parte (0.02 → el 2 % de mayor puntaje; al menos una).
export const topShare = (ranked, share) => ranked.slice(0, Math.max(1, Math.ceil(ranked.length * share)));
// La parte más exigente (BANDS) en que cae la posición i de n, o null.
export const bandOfRank = (i, n) => BANDS.find((f) => i < Math.max(1, Math.ceil(n * f))) ?? null;

// Para guardar: solo los niveles que están en el puntaje y las casillas que mueven algo.
export function packContext(model, on, min = 0.001) {
  const cells = {};
  for (const level of model.levels) {
    if (!on.has(level.id)) continue;
    cells[level.id] = Object.fromEntries([...level.cells].filter(([, e]) => Math.abs(e) >= min).map(([k, e]) => [k, Math.round(e * 1e4) / 1e4]));
  }
  return { mean: Math.round(model.mean * 1e4) / 1e4, cells };
}
// Lo guardado → modelo para scoreContext (con sus niveles como "on").
export function unpackContext(packed) {
  const on = new Set(Object.keys(packed?.cells || {}));
  const levels = LEVELS.filter((l) => on.has(l.id)).map((l) => ({ id: l.id, cells: new Map(Object.entries(packed.cells[l.id])) }));
  return { model: { mean: packed?.mean ?? 0, levels }, on };
}

// ---- En la página: las líneas del día ----

// Apuestas con contexto de los partidos por jugar de un día publicado (provider.loadDay):
// de cada mercado analizado, los dos lados de la línea más pareja de Apuesta Total.
// open: Map id → { t, k } con la primera lectura de cada mercado (si se publica).
export function dayContextBets(day, { now = Date.now(), wholeOk = () => false } = {}) {
  const out = [];
  const unit = sportOf(day.sport).unit;
  const lastAt = Math.round(Date.parse(day.generated) / 1000);
  for (const ev of day.events || []) {
    const offers = day.offers?.get(ev.id);
    if (!offers?.length || ev.state !== 'pendiente' || !(ev.start > now)) continue;
    const chosen = balancedLines(offers, (o) => acceptsOffer(ev.sport, o.market, o.line), { whole: (m) => wholeOk(ev.sport, m) }).filter((o) => o.source === 'apuestatotal');
    const first = day.open?.get(ev.id);
    for (const o of chosen) {
      const other = chosen.find((x) => x.market === o.market && (x.line ?? null) === (o.line ?? null) && x.sel !== o.sel);
      const sides = sidesOf(o.market);
      if (!other || !sides) continue;
      const row = o.sel === sides[0] ? [o.line ?? null, o.price, other.price] : [o.line ?? null, other.price, o.price];
      const move = first && tracked(first.t, lastAt) ? moveOf(o.market, o.sel, row, first.k?.[o.market] || row) : null;
      const b = contextBet({ date: day.date, ev: ev.id, sport: ev.sport, country: ev.category?.name, league: ev.tournament?.name, market: o.market, side: o.sel, line: o.line, odds: o.price, other: other.price, home: ev.home?.name, away: ev.away?.name, move });
      out.push(Object.assign(b, { label: selectionLabel(o, ev, unit), event: ev }));
    }
  }
  return out;
}
