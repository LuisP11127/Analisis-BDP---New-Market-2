// Motor "Modo A+ Ultra" (Misma Línea, Total Sin Bajas de máxima precisión):
// Mantiene activos todos los mercados (ninguno se borra), pero promueve a
// Sin Bajas (Alta / Moderada-alta) únicamente las selecciones con alguna de estas
// señales sobre una misma línea, enviando las demás (~50/50) a Baja.
//
// Ojo: los umbrales salieron de ~46 días de historial; las reglas se guardan en cada pick
// (ultraRule) para medirlas aparte con los resultados que vengan.
//  - Excluye ML (Ganador) y BTTS@h1 (Ambos anotan 1.er tiempo) de Sin Bajas.
//  - Nivel Alta:
//      1) Steam >= +4 % en la MISMA casa (probabilidad sin margen de esa casa frente a la
//         del primer análisis del día de esa casa) + apoyo del modelo (>= 52 %).
//      2) Trampa 10/10 en sensibilidad baja (all|5|baja con hits === of >= 10 sin all|5|alta):
//         se invierte al lado contrario si su cuota es >= 1.65.
//      3) Fútbol OU Menos con error all|10|media y cuota >= 1.62.
//      (Jugadores 5 Inversa se quitó: 52.9 % en 17 apuestas, sin ventaja.)
//  - Nivel Moderada-alta:
//      4) Total de córners de fútbol (OU.corners) con el modelo entre 55 % y 60 % y cuota
//         >= 1.50. Es lo único de los niveles por probabilidad de antes que ganó en los
//         tres tramos del historial: 18/10–14/11 +5.3 % (130), 15/11–04/12 +4.0 % (74),
//         05/12–15/12 +20.9 % (44). Desde 60 % hay pocas apuestas y perdieron.
//  - Reglas que pasaron a Baja (siguen guardando ultraRule para medirlas):
//      - Córners con error all|5|alta (corners_5_alta): 89 apuestas, 47 %, ROI −16 %
//        del 5 al 15 de diciembre.
//      - Convergencia neutra all|5|alta (convergencia_neutra_5_alta): 106 apuestas, 47 %,
//        ROI −16 % en el mismo tramo.
//  - Nivel Baja:
//      El resto de selecciones cae a Baja usando el lado con mayor probabilidad fusionada
//      50/50 entre modelo y mercado.
//  - Un mercado sin calibrar no llega a Alta (queda en Moderada-alta, como en levelOf).
import { clamp, groupBy, logit, sigmoid } from '../util.js';
import { hcaBlocked } from '../errores.js';
import { candidateKey, marketProbabilities } from './markets.js';
import { buildCombos, DEFAULT_SETTINGS, isCalibrated, lowOdds, marketKey, MIN_LEVEL_ODDS, NO_LEVEL } from './picks.js';

export const ULTRA_EXCLUDED_MARKETS = new Set(['ML', 'BTTS@h1']);
export const ULTRA_CORNER_MARKETS = new Set(['OU.corners', 'OU.corners@h1', 'HCP.corners']);
export const ULTRA_EXCLUDED_CONV_MARKETS = new Set(['OU.cards', 'ML', 'BTTS@h1']);
export const STEAM_MIN = 0.04;
// Regla 4: total de córners con el modelo en esta franja.
export const CORNERS_PROB = [0.55, 0.6];

// Filtro de ventaja de localía (HCA) en errores de hándicap de básquet: la misma regla
// que usan los errores de cuota (errores.hcaBlocked).
export function isValidHcaError(e) {
  if (!e) return false;
  const avg = e.avg5A ?? e.avg ?? e.combos?.['all|5|alta']?.[0] ?? e.combos?.['all|10|media']?.[0];
  return !hcaBlocked(e.sport, e.market, e.sel, e.line, avg);
}

const lineKeyOf = (eventId, market, line) => `${eventId}|${market}|${line ?? ''}`;

// Índice de errores de cuota por "eventId|market|line" a partir de erroresGrid (18 combinaciones).
export function indexErrorsGrid(erroresGrid = []) {
  const map = new Map();
  for (const e of erroresGrid || []) {
    if (!e) continue;
    const combos = e.combos || null;
    const in5A = Boolean(combos?.['all|5|alta']);
    const in10M = Boolean(combos?.['all|10|media']) || !combos;
    const c5b = combos?.['all|5|baja'];
    const is10of10Baja = Boolean(c5b && c5b[2] >= 10 && c5b[1] === c5b[2] && !in5A);
    const avg5A = combos?.['all|5|alta']?.[0] ?? combos?.['all|10|media']?.[0] ?? e.avg ?? null;
    map.set(lineKeyOf(e.eventId, e.market, e.line), { sport: e.sport, market: e.market, line: e.line, sel: e.sel, in5A, in10M, is10of10Baja, avg5A, combos });
  }
  return map;
}

// Probabilidad sin margen de cada selección en CADA casa, con la misma función del motor
// (markets.marketProbabilities): Map("eventId|casa|market|sel|line" -> p). Sirve para la
// apertura (lo del primer análisis del día) y para lo de ahora: comparar casa con casa
// evita un "movimiento" que solo es cambiar de casas (p. ej. sin la extensión en el celular).
export function openingProbsFromAnalysis(analysis) {
  const out = new Map();
  for (const [eventId, list] of Object.entries(analysis?.lines || {})) {
    for (const source of new Set((list || []).map((o) => o.source))) {
      for (const [k, p] of marketProbabilities(list.filter((o) => o.source === source))) out.set(`${eventId}|${source}|${k}`, p);
    }
  }
  return out;
}

// Probabilidad fusionada 50/50 en escala logit entre modelo (o RN) y probabilidad implícita del mercado.
export function fusedProb(c) {
  const pm = clamp(c.p ?? c.pBase ?? 0.5, 0.005, 0.995);
  if (!Number.isFinite(c.pMarket) || c.pMarket <= 0.01 || c.pMarket >= 0.99) return pm;
  return sigmoid(0.5 * logit(pm) + 0.5 * logit(clamp(c.pMarket, 0.01, 0.99)));
}

const priceOf = (c) => (Number.isFinite(c?.best?.price) ? c.best.price : Number.isFinite(c?.odds) ? c.odds : 0);
const bestFused = (list) => list.reduce((a, b) => (fusedProb(b) > fusedProb(a) || (fusedProb(b) === fusedProb(a) && priceOf(b) > priceOf(a)) ? b : a));

// Una sola línea por mercado: la del error de cuota si hay; si no, la más pareja según el
// mercado (pMarket más cerca de 50 %). Con dos casas en líneas distintas, las reglas nunca
// mezclan selecciones de dos líneas.
export function ultraLine(list, { errIndex = null } = {}) {
  const lines = [...groupBy(list, (c) => String(c.line ?? '')).values()];
  if (lines.length === 1) return lines[0];
  const flagged = lines.find((l) => errIndex?.has(lineKeyOf(l[0].eventId, l[0].market, l[0].line)));
  if (flagged) return flagged;
  const balance = (l) => Math.min(...l.map((c) => Math.abs((Number.isFinite(c.pMarket) ? c.pMarket : 0.5) - 0.5)));
  return lines.reduce((a, b) => (balance(b) < balance(a) ? b : a));
}

// Evalúa las selecciones de UNA línea de un mercado bajo las reglas Modo A+ Ultra.
// openingProbs / currentProbs: de openingProbsFromAnalysis (apertura y ahora, casa por casa).
// Devuelve { pick, level, ultraRule, reason, steam } o null si la lista está vacía.
export function evaluateUltraMarket(list, { err = null, openingProbs = null, currentProbs = null } = {}) {
  if (!list?.length) return null;
  const first = list[0];
  const { sport, market, eventId } = first;
  if (list.some((c) => (c.line ?? '') !== (first.line ?? ''))) throw new Error('evaluateUltraMarket: una sola línea por mercado (ultraLine)');
  const bySel = new Map(list.map((c) => [c.sel, c]));
  const otherOf = (sel) => list.find((c) => c.sel !== sel) || null;
  const modProb = (c) => clamp(c.p ?? c.pBase ?? 0.5, 0.001, 0.999);
  const mktProb = (c) => (Number.isFinite(c.pMarket) ? c.pMarket : 0.5);
  // Movimiento en la casa de la mejor cuota: lo de ahora frente a la apertura de esa casa.
  const steamOf = (c) => {
    const source = c.best?.source;
    if (!openingProbs || !currentProbs || !source) return 0;
    const k = `${eventId}|${source}|${candidateKey(c.market, c.sel, c.line)}`;
    const pOpen = openingProbs.get(k);
    const pNow = currentProbs.get(k);
    return Number.isFinite(pOpen) && Number.isFinite(pNow) ? pNow - pOpen : 0;
  };

  // Nivel final: cuota mínima 1.50 y, sin calibrar, Alta baja a Moderada-alta (como levelOf).
  const pack = (chosen, level, ultraRule, reason, steam = null) => ({
    pick: chosen,
    level: lowOdds(chosen) ? NO_LEVEL.id : level === 'alta' && !isCalibrated(chosen.sport, chosen.market) ? 'moderada_alta' : level,
    ultraRule,
    reason,
    steam,
  });

  // Exclusión explícita de ML (Ganador) y BTTS@h1 de Sin Bajas: siempre van a Baja (o sin_nivel).
  if (ULTRA_EXCLUDED_MARKETS.has(market)) return pack(bestFused(list), 'baja', null, null);

  // ---- PRIORIDAD 1: NIVEL ALTA ----
  // 1A. Steam fuerte (>= +4 % en la misma casa) + apoyo del modelo (>= 52 %).
  let bestSteam = null;
  for (const c of list) {
    const st = steamOf(c);
    if (st >= STEAM_MIN && modProb(c) >= 0.52 && priceOf(c) >= MIN_LEVEL_ODDS && (!bestSteam || st > bestSteam.st)) bestSteam = { c, st };
  }
  if (bestSteam) {
    const pct = (bestSteam.st * 100).toFixed(1);
    return pack(bestSteam.c, 'alta', 'steam_4', `Modo A+ Ultra (Alta): movimiento de cuota +${pct}% en ${bestSteam.c.best.source} con respaldo del modelo`, Math.round(bestSteam.st * 1000) / 1000);
  }

  // 1B. Trampa 10/10 en sensibilidad baja (all|5|baja con 100 % sin all|5|alta): invertir al lado contrario.
  if (err?.is10of10Baja) {
    const opp = otherOf(err.sel);
    if (opp && priceOf(opp) >= 1.65) return pack(opp, 'alta', 'trampa_10_10_inv', 'Modo A+ Ultra (Alta · Inversa): racha 10/10 sobre-reaccionada en sensibilidad baja');
  }

  // 1C. Fútbol OU Menos con señal all|10|media y cuota >= 1.62.
  if (sport === 'football' && market === 'OU' && err?.in10M && err.sel === 'under') {
    const under = bySel.get('under');
    if (under && priceOf(under) >= 1.62) return pack(under, 'alta', 'futbol_ou_under', 'Modo A+ Ultra (Alta): Menos goles con desajuste sostenido (10 partidos)');
  }

  // ---- PRIORIDAD 2: NIVEL MODERADA-ALTA ----
  // 2A. Total de córners de fútbol con el modelo entre 55 % y 60 % (el lado más probable).
  if (sport === 'football' && market === 'OU.corners') {
    const side = list.reduce((a, b) => (modProb(b) > modProb(a) ? b : a));
    const p = modProb(side);
    if (p >= CORNERS_PROB[0] && p < CORNERS_PROB[1] && priceOf(side) >= MIN_LEVEL_ODDS) {
      return pack(side, 'moderada_alta', 'corners_prob_55', `Modo A+ Ultra (Moderada-alta): total de córners con el modelo en ${Math.round(p * 100)} % (franja 55–60 %)`);
    }
  }

  // ---- REGLAS QUE PASARON A BAJA (se marcan para seguir midiéndolas) ----
  // Córners con error all|5|alta y modelo >= 47 %.
  if (sport === 'football' && ULTRA_CORNER_MARKETS.has(market) && err?.in5A) {
    const side = bySel.get(err.sel);
    if (side && modProb(side) >= 0.47 && priceOf(side) >= MIN_LEVEL_ODDS) return pack(side, 'baja', 'corners_5_alta', 'Modo A+ Ultra (Baja): desajuste de córners 5 partidos; la regla perdió del 5 al 15 de diciembre y ya no sube de nivel');
  }
  // Convergencia neutra all|5|alta (modelo 47–53 %, mercado >= 50 %, filtro HCA en básquet HCP, sin OU.cards).
  if (!ULTRA_EXCLUDED_CONV_MARKETS.has(market) && err?.in5A && isValidHcaError(err)) {
    const side = bySel.get(err.sel);
    if (side && modProb(side) >= 0.47 && modProb(side) < 0.53 && mktProb(side) >= 0.5 && priceOf(side) >= MIN_LEVEL_ODDS) {
      return pack(side, 'baja', 'convergencia_neutra_5_alta', 'Modo A+ Ultra (Baja): convergencia neutra con error 5 partidos; la regla perdió del 5 al 15 de diciembre y ya no sube de nivel');
    }
  }

  // ---- RESTO: NIVEL BAJA (conserva el 100 % de mercados con fusión 50/50 Modelo + Mercado) ----
  return pack(bestFused(list), 'baja', null, null);
}

// Aplica Modo A+ Ultra a un análisis ya calculado (reclasificando picks y combinadas sin borrar mercados).
// openingProbs: la apertura de cada casa (openingProbsFromAnalysis del primer análisis del día).
export function applyUltraMode(analysis, { erroresGrid = [], openingProbs = null, settings = DEFAULT_SETTINGS } = {}) {
  if (!analysis?.candidates?.length) return analysis;
  const errIndex = indexErrorsGrid(erroresGrid);
  const currentProbs = openingProbsFromAnalysis(analysis);
  const off = new Set(settings?.marketsOff || []);

  // Por partido + mercado; dentro, una sola línea (ultraLine).
  const byMarket = groupBy(
    analysis.candidates.filter((c) => c.best && !off.has(marketKey(c.sport, c.market))),
    (c) => `${c.eventId}|${c.market}`,
  );

  const picks = [];
  const promoted = [];
  for (const all of byMarket.values()) {
    const list = ultraLine(all, { errIndex });
    const k = lineKeyOf(list[0].eventId, list[0].market, list[0].line);
    const res = evaluateUltraMarket(list, { err: errIndex.get(k) || null, openingProbs, currentProbs });
    if (!res) continue;
    const baseFactors = Array.isArray(res.pick.factors) ? res.pick.factors.filter((f) => !String(f).startsWith('Modo A+ Ultra')) : [];
    const pick = {
      ...res.pick,
      level: res.level,
      ...(res.ultraRule ? { ultraRule: res.ultraRule, factors: [...baseFactors, res.reason] } : { factors: baseFactors }),
      ...(res.steam != null ? { steam: res.steam } : {}),
    };
    picks.push(pick);
    if (res.level === 'alta' || res.level === 'moderada_alta') promoted.push(pick);
  }

  picks.sort((a, b) => (a.start || 0) - (b.start || 0) || String(a.eventId).localeCompare(String(b.eventId)) || String(a.market).localeCompare(String(b.market)));
  analysis.picks = picks;
  analysis.ultra = true;
  // Combinadas solo con los picks promovidos y con su probabilidad real (la del modelo):
  // la combinada guarda el producto de esas p, así que no se infla nada.
  analysis.combos = promoted.length ? buildCombos(promoted, { ...settings, comboMinProb: Math.min(settings?.comboMinProb ?? 0.7, 0.65), comboMaxLegs: Math.min(settings?.comboMaxLegs ?? 4, 4) }) : [];
  return analysis;
}
