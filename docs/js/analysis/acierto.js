// Selector 70 %: estima la probabilidad real de acierto de cada apuesta que lanza el
// análisis (picks de los dos métodos, "Con valor" y errores de cuota) cruzando lo que
// se sabe de ella, y se queda solo con las que pasan un umbral. Lo comparten el flujo
// "Archivo diario" (scripts/historico/selector.mjs lo reentrena cada día con los
// resultados nuevos y fija el umbral) y la pestaña Selector (que lo aplica al análisis).
//
// Qué cruza: la cuota (lo que cree la casa), la probabilidad del estadístico y la de la
// red neuronal, su diferencia con la casa, el nivel de confianza, el mercado y el lado,
// la liga, si salió como pick, con valor o error de cuota y en cuántas combinaciones lo
// marcó el error de cuota. Es una regresión logística que parte de la probabilidad de la
// cuota y aprende cuánto corregirla con cada dato; lo que no tiene suficientes apuestas
// (CAT_MIN) no entra y todo se acerca a "lo que dice la cuota" si no hay evidencia.
//
// El umbral no es fijo: cada día se elige el más bajo con el que, en los días ya
// jugados y prediciendo cada uno solo con los anteriores, lo seleccionado acertó el
// objetivo con margen (pickThreshold). Si los resultados empeoran, el umbral sube solo;
// si mejoran, baja y entran más apuestas.
import { baseMarket } from './selector.js';

export const TARGET = 0.7; // acierto que debe sostener lo seleccionado
export const MIN_ODDS = 1.1; // por debajo, la apuesta casi no paga: no se elige aunque sea muy probable
// Mercados que el selector no usa (ni para aprender ni para elegir). Ambos anotan en el
// 1.er tiempo: casi siempre es "No" a cuota muy baja, así que su acierto alto no dice
// nada de la selección y la infla.
export const EXCLUDED = ['football:BTTS@h1'];
export const usable = (b) => b.odds > 1 && !EXCLUDED.includes(`${b.sport}:${b.base || baseMarket(b.market)}`);
const CAT_MIN = 25; // apuestas para que una categoría tenga su propio peso
const L2 = 3;
const STEPS = 300;
const NUMS = 4;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const logit = (p) => {
  const x = clamp(p, 0.01, 0.99);
  return Math.log(x / (1 - x));
};
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const tier = (x, cuts) => {
  if (!Number.isFinite(x)) return 'na';
  const i = cuts.findIndex((c) => x < c);
  return i < 0 ? cuts.length : i;
};
const P_CUTS = [0.52, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8];
const groupOf = (base) => (/^OU\.pl_/.test(base) ? 'OU.pl' : base);

// Datos de una apuesta (de selector.dayBets): categorías y números.
export function features(b) {
  const base = b.base || baseMarket(b.market);
  const g = groupOf(base);
  const implied = clamp(1 / b.odds, 0.02, 0.98);
  const p = b.pE ?? b.pR ?? null;
  const cats = [`m~${b.sport}~${g}~${b.side}`, `or~${b.or || '-'}`, `rep~${b.rep || '0'}`, `lv~${b.lv || '-'}`, `p~${g}~${tier(p, P_CUTS)}`];
  if (g !== base) cats.push(`s~${base}~${b.side}`);
  if (b.lg) cats.push(`lg~${b.lg}~${g}~${b.side}`);
  // La red neuronal corrigió al estadístico (solo pasa en los mercados con red entrenada).
  if (b.pE != null && b.pR != null && Math.abs(b.pE - b.pR) > 0.01) cats.push(`red~${g}`);
  return { cats, nums: [logit(implied), b.pE != null ? logit(b.pE) : 0, b.pR != null ? logit(b.pR) : 0, p != null ? p - implied : 0] };
}

// Entrena con las apuestas resueltas (b.win 1 o 0). Devuelve { cats: { nombre: peso },
// nums: [pesos], bias, n }.
export function train(bets) {
  const rows = bets.filter((b) => (b.win === 0 || b.win === 1) && usable(b)).map((b) => ({ f: features(b), y: b.win }));
  const count = new Map();
  for (const r of rows) for (const c of r.f.cats) count.set(c, (count.get(c) || 0) + 1);
  const names = [...count].filter(([, n]) => n >= CAT_MIN).map(([c]) => c);
  const index = new Map(names.map((c, i) => [c, i]));
  const C = names.length;
  const D = C + NUMS + 1;
  const idx = rows.map((r) => r.f.cats.map((c) => index.get(c)).filter((i) => i != null));
  // Parte de "lo que dice la cuota": peso 1 a su logit y 0 a lo demás.
  const prior = new Float64Array(D);
  prior[C] = 1;
  const w = Float64Array.from(prior);
  const m = new Float64Array(D);
  const v = new Float64Array(D);
  const g = new Float64Array(D);
  const n = rows.length || 1;
  for (let t = 1; t <= STEPS; t++) {
    g.fill(0);
    for (let i = 0; i < rows.length; i++) {
      const { nums } = rows[i].f;
      let z = w[D - 1];
      for (const j of idx[i]) z += w[j];
      for (let k = 0; k < NUMS; k++) z += w[C + k] * nums[k];
      const e = sigmoid(z) - rows[i].y;
      for (const j of idx[i]) g[j] += e;
      for (let k = 0; k < NUMS; k++) g[C + k] += e * nums[k];
      g[D - 1] += e;
    }
    for (let j = 0; j < D; j++) {
      const grad = g[j] / n + (j < D - 1 ? (L2 * (w[j] - prior[j])) / n : 0);
      m[j] = 0.9 * m[j] + 0.1 * grad;
      v[j] = 0.999 * v[j] + 0.001 * grad * grad;
      w[j] -= (0.05 * (m[j] / (1 - 0.9 ** t))) / (Math.sqrt(v[j] / (1 - 0.999 ** t)) + 1e-8);
    }
  }
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  return { cats: Object.fromEntries(names.map((c, i) => [c, r4(w[i])])), nums: Array.from(w.slice(C, C + NUMS), r4), bias: r4(w[D - 1]), n: rows.length };
}

// Probabilidad de acierto estimada de una apuesta.
export function predict(model, b) {
  const f = features(b);
  let z = model.bias;
  for (const c of f.cats) z += model.cats[c] || 0;
  for (let k = 0; k < NUMS; k++) z += model.nums[k] * f.nums[k];
  return sigmoid(z);
}

// Acierto de una lista con su límite inferior (90 %, una cola), contando cada partido
// como una unidad (las apuestas de un mismo partido se mueven juntas).
export function hitStats(list) {
  const n = list.length;
  if (!n) return { n: 0, w: 0, hit: null, low: null };
  const w = list.reduce((s, b) => s + b.win, 0);
  const hit = w / n;
  const byEv = new Map();
  for (const b of list) {
    const e = byEv.get(b.ev) || byEv.set(b.ev, [0, 0]).get(b.ev);
    e[0] += b.win;
    e[1]++;
  }
  const se = Math.sqrt([...byEv.values()].reduce((s, [x, k]) => s + (x - k * hit) ** 2, 0)) / n;
  return { n, w, hit, low: hit - 1.2816 * se };
}

const GRID = Array.from({ length: 36 }, (_, i) => Math.round((0.6 + i * 0.01) * 100) / 100); // 0.60 … 0.95
const MIN_PICKED = 80; // apuestas seleccionadas en los días ya jugados para fiarse de un umbral
const EDGE = 0.05; // tramo justo por encima del umbral: lo más flojo que entra
const EDGE_MIN = 0.65; // acierto mínimo de ese tramo
export const START_THRESHOLD = 0.8; // mientras no haya días de prueba suficientes

// Umbral: el más bajo con el que lo seleccionado en los días de prueba ([{ p, bet }],
// cada apuesta predicha solo con días anteriores) acertó el objetivo con margen (límite
// inferior ≥ objetivo) y cuyo tramo más flojo (del umbral a umbral + 5 puntos) no baja
// de EDGE_MIN. Sin ninguno que cumpla, el más alto con apuestas suficientes o START_THRESHOLD.
export function pickThreshold(scored, target = TARGET) {
  let fallback = null;
  for (const t of GRID) {
    const picked = scored.filter((x) => x.p >= t).map((x) => x.bet);
    if (picked.length < MIN_PICKED) break;
    fallback = t;
    const all = hitStats(picked);
    const edge = hitStats(scored.filter((x) => x.p >= t && x.p < t + EDGE).map((x) => x.bet));
    if (all.low >= target && (edge.n < 20 || edge.hit >= EDGE_MIN)) return { threshold: t, ok: true };
  }
  return { threshold: Math.max(fallback ?? START_THRESHOLD, START_THRESHOLD), ok: false };
}
