// Niveles de confianza, mercados analizados (con su red especializada) y combinadas.
import { clamp, groupBy, logit, sigmoid } from '../util.js';

// Baja: menos de "moderada". Se muestra y se guarda en su propia fila, sin
// sumarse a los totales de los otros niveles.
export const LEVELS = [
  { id: 'alta', name: 'Alta' },
  { id: 'moderada_alta', name: 'Moderada-alta' },
  { id: 'moderada', name: 'Moderada' },
  { id: 'baja', name: 'Baja' },
];
export const MAIN_LEVELS = LEVELS.filter((l) => l.id !== 'baja');
// Cuota mínima para tener nivel de confianza y contar en las estadísticas (11/11/2026:
// las de cuota más baja aciertan mucho pero no ganan e inflan los porcentajes). Las de
// menos se siguen mostrando y guardando, sin nivel ("sin_nivel"); también las combinadas
// piden al menos esta cuota en cada selección.
export const MIN_LEVEL_ODDS = 1.5;
export const NO_LEVEL = { id: 'sin_nivel', name: 'Sin nivel' };
const priceOf = (b) => (Number.isFinite(b?.best?.price) ? b.best.price : Number.isFinite(b?.odds) ? b.odds : b?.price);
export const lowOdds = (b) => Number.isFinite(priceOf(b)) && priceOf(b) < MIN_LEVEL_ODDS;

// Mercados que se analizan: solo estos, con líneas .5 (dos resultados posibles,
// sin devolución) y, en cada casa, la línea con menos diferencia entre sus dos
// cuotas (markets.balancedLines). market: identificador del catálogo ('OU.player'
// reúne los Más/Menos de jugador: OU.pl_pts#Nombre, OU.pl_reb#Nombre...).
// range: líneas posibles; las de fuera son de otro mercado mal leído (p. ej. los
// 24.5 puntos de un jugador no son el total del partido). net: su red especializada,
// una por mercado (el primer tiempo no comparte red con el partido completo). Los
// de jugador no tienen una sola: hay una red por estadística (networks.PLAYER_NETWORKS).
// calibrated: la probabilidad del mercado se ajustó (o se comprobó) frente a las
// líneas reales de la casa. Los demás solo se probaron con líneas simuladas (la
// media reciente, más fáciles de ganar que las de la casa): su probabilidad puede
// estar inflada, así que no llegan a Alta y no entran en "Con valor" ni en las
// combinadas hasta calibrarlos con resultados reales (CALIBRATION_RESULTS).
export const MARKETS = [
  { sport: 'football', market: 'OU', name: 'Goles totales Más/Menos', range: [0.5, 7.5], net: 'Football_Goals_Model', calibrated: true },
  { sport: 'football', market: 'BTTS', name: 'Ambos equipos anotan', net: 'Football_BTTS_Model', calibrated: true },
  { sport: 'football', market: 'BTTS@h1', name: 'Ambos equipos anotan en el primer tiempo', net: 'Football_BTTSH1_Model', calibrated: false },
  { sport: 'football', market: 'HCP', name: 'Hándicap de goles', range: [-5.5, 5.5], net: 'Football_Handicap_Model', calibrated: false },
  { sport: 'football', market: 'OU.corners', name: 'Más/Menos córners', range: [3.5, 18.5], net: 'Football_Corners_Model', calibrated: true },
  { sport: 'football', market: 'HCP.corners', name: 'Hándicap de córners', range: [-9.5, 9.5], net: 'Football_CornersHandicap_Model', calibrated: false },
  { sport: 'football', market: 'OU.cards', name: 'Total de tarjetas', range: [0.5, 12.5], net: 'Football_Cards_Model', calibrated: true },
  { sport: 'football', market: 'OU.shots_on', name: 'Tiros al arco', range: [2.5, 22.5], net: 'Football_ShotsOnTarget_Model', calibrated: false },
  { sport: 'football', market: 'OU.shots', name: 'Remates totales', range: [8.5, 45.5], net: 'Football_Shots_Model', calibrated: false },
  { sport: 'football', market: 'OU.corners@h1', name: 'Córners en el primer tiempo Más/Menos', range: [0.5, 10.5], net: 'Football_CornersH1_Model', calibrated: false },
  { sport: 'basketball', market: 'ML', name: 'Ganador (incluye prórroga)', net: 'Basketball_Winner_Model', calibrated: false },
  { sport: 'basketball', market: 'OU', name: 'Total de puntos', range: [80.5, 300.5], net: 'Basketball_Totals_Model', calibrated: true },
  { sport: 'basketball', market: 'HCP', name: 'Hándicap', range: [-75.5, 75.5], net: 'Basketball_Handicap_Model', calibrated: true },
  { sport: 'basketball', market: 'OU.player', name: 'Jugador: Más/Menos (puntos, rebotes, asistencias, triples...)', range: [0.5, 80.5], net: null, calibrated: false },
  { sport: 'basketball', market: 'HCP@h1', name: 'Primer tiempo: hándicap', range: [-40.5, 40.5], net: 'Basketball_HandicapH1_Model', calibrated: true },
  { sport: 'basketball', market: 'OU@h1', name: 'Primer tiempo: total de puntos', range: [40.5, 160.5], net: 'Basketball_TotalsH1_Model', calibrated: true },
  { sport: 'baseball', market: 'ML', name: 'Ganador', net: 'Baseball_Winner_Model', calibrated: true },
  { sport: 'baseball', market: 'HCP', name: 'Hándicap (run line)', range: [-5.5, 5.5], net: 'Baseball_RunLine_Model', calibrated: false },
  { sport: 'baseball', market: 'OU', name: 'Total de carreras', range: [3.5, 22.5], net: 'Baseball_Totals_Model', calibrated: true },
].map((m) => ({ ...m, id: `${m.sport}:${m.market}` }));

// Resultados reales (apuestas resueltas en el Historial) con los que se puede
// calibrar un mercado sin calibrar.
export const CALIBRATION_RESULTS = 300;

const BY_ID = new Map(MARKETS.map((m) => [m.id, m]));
export const isPlayerMarket = (market) => /^OU\.pl_/.test(String(market));
// Mercado de la lista al que pertenece una selección ("basketball:OU.player" para los de jugador).
// Solo en los de jugador se quita el '#nombre': 'BTTS#2' (ambos anotan 2+) es otro mercado.
export const marketKey = (sport, market) => `${sport}:${isPlayerMarket(market) ? 'OU.player' : String(market)}`;
export const marketInfo = (sport, market) => BY_ID.get(marketKey(sport, market)) || null;
// Calibración con el archivo diario (docs/data/modelo/calibracion.json,
// scripts/historico/calibracion.mjs): la de los mercados sin calibrar que llegaron a
// CALIBRATION_RESULTS resultados con la línea real de la casa y la recalibración
// semanal de los demás.
let archiveCalibration = {};
export function setCalibration(json) {
  archiveCalibration = json?.markets || {};
}
// Con una pendiente t tan baja (≤ NO_SKILL_T) la calibración deja casi la misma
// probabilidad en todos los partidos: el modelo no distingue nada en ese mercado. Así
// pasó en el hándicap de básquet (t 0.05): ~48 % al local siempre, todas las apuestas a
// la visita y 43.9 % de aciertos del 5 al 15 de diciembre. Ese mercado usa la
// probabilidad de las casas (noSkillMarket) en vez de aplicar la calibración.
export const NO_SKILL_T = 0.1;
const archiveEntry = (sport, market) => (marketInfo(sport, market) ? archiveCalibration[marketKey(sport, market)] : null);
// { t, shift, n... } de un mercado con calibración del archivo que se usa, o null.
export function liveCalibration(sport, market) {
  const c = archiveEntry(sport, market);
  return c?.apply && Number.isFinite(c.t) && c.t > NO_SKILL_T ? c : null;
}
// ¿El archivo dice que el modelo no tiene señal en este mercado?
export function noSkillMarket(sport, market) {
  const c = archiveEntry(sport, market);
  return Boolean(c?.apply && Number.isFinite(c.t) && c.t <= NO_SKILL_T);
}
// Resultados del archivo diario de un mercado (para contar hacia los que hacen falta).
export const archiveResults = (sport, market) => archiveCalibration[marketKey(sport, market)]?.n ?? null;
// ¿La probabilidad del mercado está calibrada con las líneas reales de la casa?
export const isCalibrated = (sport, market) => Boolean(marketInfo(sport, market)?.calibrated || liveCalibration(sport, market));
// ¿El mercado (identificador del catálogo) se analiza en ese deporte?
export const marketsOf = (sport) => ({ has: (market) => Boolean(marketInfo(sport, market)) });

// ¿La oferta es de un mercado analizado y su línea es posible para ese mercado?
export function acceptsOffer(sport, market, line) {
  const info = marketInfo(sport, market);
  if (!info) return false;
  if (!info.range || line == null) return true;
  return line >= info.range[0] && line <= info.range[1];
}

// Los ajustes eligen cuáles de los mercados analizados pueden salir en picks y
// combinadas (se guardan los apagados: un mercado nuevo sale encendido).
const allowedMarket = (c, s) => !(s.marketsOff || []).includes(marketKey(c.sport, c.market));

export const DEFAULT_SETTINGS = {
  // Nota de acierto mínima de cada nivel (hitScore: cuota, modelo y lado de la apuesta).
  // Desde el 19/12/2026, 63 / 60 / 57.5 (antes 61 / 57.5 / 54): con el historial desde el 18/10,
  // Alta 65 % (unas 4 por día), Moderada-alta 59 % y Moderada 59 % (antes 61.5 / 58.5 / 55.5 %).
  alta: 0.63,
  moderadaAlta: 0.6,
  moderada: 0.575,
  minOdds: 1.5, // combinadas: no entran selecciones con cuota más baja (nunca menos de MIN_LEVEL_ODDS)
  comboTargets: [5, 10], // cuota mínima de cada combinada
  comboMinProb: 0.7, // probabilidad mínima de cada selección de una combinada
  comboMaxLegs: 8,
  valueMin: 0.03, // "Con valor": valor mínimo (probabilidad × cuota − 1) de cada apuesta
  // "Con valor": cuota máxima. Del 18/10 al 11/11 las de más de 3 acertaron 33 de 209
  // (ROI −25 %; las de más de 4, −46 %): casi siempre batacazos que no salen.
  valueMaxOdds: 3,
  marketsOff: [], // mercados de la lista que no salen en picks ni combinadas
  betanoAllMarkets: true, // abrir la página de cada partido en Betano (todos los mercados; más lento)
};
// Partidos cuya página de Betano se abre en cada análisis (para todos los mercados).
export const BETANO_PAGES = 40;

export const BOOKMAKERS = { apuestatotal: 'Apuesta Total', betano: 'Betano', sofascore: 'Sofascore (referencia)' };

// Nota de acierto: probabilidad de acertar de una apuesta según la cuota sin margen de
// la casa, el modelo y el lado de la apuesta. Regresión logística ajustada con las
// 40 838 apuestas con cuota >= 1.5 del historial (18/10–15/12, método estadístico). La
// cuota pesa más que el modelo (el modelo corrige ~20 % hacia lo suyo). Lados con sesgo
// constante en los tres tramos: en básquet el Más del total pierde y el Menos gana más
// de lo que dice la cuota; el local (ganador y hándicap) pierde; en jugadores, el Más y
// las líneas bajas (<= 2.5) pierden un poco. Probada con tramos que no vio: acierto por
// nivel 61 % / 57–60 % / 54–56 % / 50 % (Alta / Moderada-alta / Moderada / Baja).
export const HIT_SCORE = { base: 0.051, house: 1.168, model: 0.201, basketOver: -0.275, basketUnder: 0.169, basketHome: -0.245, playerOver: -0.127, playerLowLine: -0.076 };
const BASKET_TOTALS = new Set(['OU', 'OU@h1']);
const BASKET_SIDES = new Set(['ML', 'HCP', 'HCP@h1']);
export function hitScore(c) {
  const w = HIT_SCORE;
  const p = clamp(c.p ?? c.pBase ?? 0.5, 0.001, 0.999);
  const price = priceOf(c);
  const q = Number.isFinite(c.pMarket) && c.pMarket > 0.01 && c.pMarket < 0.99 ? c.pMarket : Number.isFinite(price) && price > 1 ? clamp(1 / price / 1.05, 0.01, 0.99) : p;
  const player = /^OU\.pl_/.test(String(c.market));
  let z = w.base + w.house * logit(q) + w.model * (logit(p) - logit(q));
  if (c.sport === 'basketball' && BASKET_TOTALS.has(c.market)) z += c.sel === 'over' ? w.basketOver : c.sel === 'under' ? w.basketUnder : 0;
  if (c.sport === 'basketball' && BASKET_SIDES.has(c.market) && c.sel === 'home') z += w.basketHome;
  if (player && c.sel === 'over') z += w.playerOver;
  if (player && Number.isFinite(c.line) && c.line <= 2.5) z += w.playerLowLine;
  return sigmoid(z);
}
export const hitFactor = (score) => `Nota de acierto: ${Math.round(score * 1000) / 10} % (cuota sin margen, modelo y lado de la apuesta)`;

// Nivel de confianza por la nota de acierto (hitScore). calibrated: false no llega a Alta
// (ya no se usa con la nota; se deja para otras probabilidades).
export function levelOf(p, s = DEFAULT_SETTINGS, calibrated = true) {
  if (p >= s.alta) return calibrated ? 'alta' : 'moderada_alta';
  if (p >= s.moderadaAlta) return 'moderada_alta';
  if (p >= s.moderada) return 'moderada';
  return 'baja';
}

const marketOrder = (c) => {
  const i = MARKETS.findIndex((m) => m.id === marketKey(c.sport, c.market));
  return i < 0 ? MARKETS.length : i;
};

// Todos los mercados de cada partido: por cada uno (y cada jugador), la
// selección más probable de su línea con su nivel de confianza, también Baja,
// aunque no tenga valor o su cuota sea muy baja: cada mercado tiene su apuesta
// (y su resultado alimenta la red de ese mercado). La cuota mínima solo cuenta
// en las combinadas.
export function selectPicks(candidates, s = DEFAULT_SETTINGS) {
  const picks = [];
  for (const list of groupBy(
    candidates.filter((c) => c.best && allowedMarket(c, s)),
    (c) => `${c.eventId}|${c.market}`,
  ).values()) {
    const best = list.reduce((a, b) => (b.p > a.p || (b.p === a.p && b.best.price > a.best.price) ? b : a));
    // Con cuota menor a MIN_LEVEL_ODDS: se muestra, sin nivel (no cuenta en las estadísticas).
    const hit = hitScore(best);
    // La nota se apoya sobre todo en la cuota: un mercado sin calibrar también llega a Alta
    // (con la regla de antes, las de Alta sin calibrar acertaban más que las calibradas).
    picks.push({ ...best, hit: Math.round(hit * 1000) / 1000, level: lowOdds(best) ? NO_LEVEL.id : levelOf(hit, s) });
  }
  return picks.sort((a, b) => (a.start || 0) - (b.start || 0) || String(a.eventId).localeCompare(String(b.eventId)) || marketOrder(a) - marketOrder(b) || b.p - a.p);
}

// "Con valor": por cada mercado de cada partido (y cada jugador), la opción con más
// valor (probabilidad × mejor cuota − 1), si llega al mínimo de los ajustes. Puede ser
// el lado menos probable (p. ej. 45 % a cuota 2.50). Se siguen aparte de los picks.
// Solo mercados calibrados: en los demás la probabilidad puede estar inflada y el
// valor también. Las opciones con cuota mayor a valueMaxOdds no entran (si el otro lado
// del mercado tiene valor, sale ese).
export function selectValuePicks(candidates, s = DEFAULT_SETTINGS) {
  const min = s.valueMin ?? DEFAULT_SETTINGS.valueMin;
  const maxOdds = s.valueMaxOdds ?? DEFAULT_SETTINGS.valueMaxOdds;
  const out = [];
  for (const list of groupBy(
    candidates.filter((c) => c.best && c.best.price <= maxOdds && allowedMarket(c, s) && isCalibrated(c.sport, c.market) && Number.isFinite(c.ev)),
    (c) => `${c.eventId}|${c.market}`,
  ).values()) {
    const best = list.reduce((a, b) => (b.ev > a.ev ? b : a));
    if (best.ev >= min) out.push({ ...best, level: levelOf(hitScore(best), s), value: best.ev });
  }
  return out.sort((a, b) => (a.start || 0) - (b.start || 0) || String(a.eventId).localeCompare(String(b.eventId)) || b.value - a.value);
}

// "Con valor" de un análisis: la opción con más valor de cada mercado y las combinadas
// de cada casa con todas las opciones que tienen valor en ella (aunque en la lista quede
// el otro lado del mercado porque en la otra casa vale más).
export function valueBets(candidates, s = DEFAULT_SETTINGS) {
  return { valuePicks: selectValuePicks(candidates, s), valueCombos: buildCombos(candidates, s, undefined, { valueMin: s.valueMin ?? DEFAULT_SETTINGS.valueMin }) };
}

// Combinación de selecciones (máximo una por partido) que alcanza la cuota
// `target` con la mayor probabilidad conjunta. Mochila en escala logarítmica:
// coste = -log(p), peso = log(cuota) redondeado hacia abajo, así la cuota
// real nunca queda por debajo del objetivo.
export function bestCombo(options, target, maxLegs = 8) {
  const STEP = 0.002;
  const T = Math.ceil(Math.log(target) / STEP);
  const groups = [...groupBy(options, (o) => o.eventId).values()];
  const width = T + 1;
  let dp = new Float64Array((maxLegs + 1) * width).fill(Infinity);
  dp[0] = 0;
  const trace = [];
  for (const g of groups) {
    const next = dp.slice();
    const chosen = new Int16Array(dp.length).fill(-1);
    const from = new Int32Array(dp.length).fill(-1);
    for (let l = 0; l < maxLegs; l++) {
      for (let w = 0; w <= T; w++) {
        const cost = dp[l * width + w];
        if (cost === Infinity) continue;
        g.forEach((o, oi) => {
          const w2 = Math.min(T, w + Math.floor(Math.log(o.price) / STEP));
          const c2 = cost - Math.log(o.p);
          const idx = (l + 1) * width + w2;
          if (c2 < next[idx]) {
            next[idx] = c2;
            chosen[idx] = oi;
            from[idx] = l * width + w;
          }
        });
      }
    }
    trace.push({ g, chosen, from });
    dp = next;
  }
  let end = -1;
  for (let l = 1; l <= maxLegs; l++) {
    const idx = l * width + T;
    if (dp[idx] < Infinity && (end < 0 || dp[idx] < dp[end])) end = idx;
  }
  if (end < 0) return null;
  const legs = [];
  let idx = end;
  for (let gi = trace.length - 1; gi >= 0 && idx > 0; gi--) {
    const { g, chosen, from } = trace[gi];
    if (chosen[idx] >= 0) {
      legs.push(g[chosen[idx]]);
      idx = from[idx];
    }
  }
  return legs.reverse();
}

// Combinadas por casa de apuestas (una combinada se juega en una sola casa).
// Para cada cuota objetivo se dan hasta dos alternativas con partidos distintos.
// Solo con mercados calibrados (en los demás la probabilidad puede estar inflada).
// Con `valueMin` (combinadas "con valor"): en lugar de la probabilidad mínima, cada
// selección tiene que tener ese valor con la cuota de esa casa.
export function buildCombos(candidates, s = DEFAULT_SETTINGS, sources = ['apuestatotal', 'betano'], { valueMin = null } = {}) {
  const combos = [];
  const seen = new Set();
  const enough = (c, price) => (valueMin == null ? c.p >= s.comboMinProb : c.p * price - 1 >= valueMin);
  for (const source of sources) {
    const options = candidates
      .filter((c) => c.prices?.[source] >= Math.max(s.minOdds ?? MIN_LEVEL_ODDS, MIN_LEVEL_ODDS) && enough(c, c.prices[source]) && allowedMarket(c, s) && isCalibrated(c.sport, c.market))
      .map((c) => ({ key: c.key, eventId: c.eventId, p: c.p, price: c.prices[source] }));
    for (const target of s.comboTargets) {
      const used = new Set();
      for (let alt = 0; alt < 2; alt++) {
        const legs = bestCombo(
          options.filter((o) => !used.has(o.eventId)),
          target,
          s.comboMaxLegs,
        );
        if (!legs || legs.length < 2) break;
        legs.forEach((o) => used.add(o.eventId));
        const id = `${source}:${legs.map((o) => o.key + '@' + o.eventId).sort().join(',')}`;
        if (seen.has(id)) continue;
        seen.add(id);
        combos.push({
          id: `c${combos.length + 1}`,
          source,
          target,
          legs: legs.map((o) => ({ key: o.key, eventId: o.eventId, price: o.price, p: o.p })),
          odds: legs.reduce((x, o) => x * o.price, 1),
          p: legs.reduce((x, o) => x * o.p, 1),
        });
      }
    }
  }
  return combos.sort((a, b) => a.target - b.target || b.p - a.p);
}
