// Motor "Modo A+ Ultra" (Misma Línea, Total Sin Bajas de máxima precisión):
// Mantiene activos todos los mercados (ninguno se borra), pero promueve a
// Sin Bajas (Alta / Moderada-alta) únicamente las selecciones con convergencia
// real verificada sobre la línea más pareja, enviando las demás (~50/50) a Baja.
//
// Reglas validadas en caminata cronológica (walk-forward 46 días, 0 fuga temporal):
//  - Excluye ML (Ganador) y BTTS@h1 (Ambos anotan 1.er tiempo) de Sin Bajas.
//  - Nivel Alta:
//      1) Steam real >= +4 % (movimiento de cuota desde apertura) + apoyo del modelo (>= 52 %).
//      2) Trampa 10/10 en sensibilidad baja (all|5|baja con hits === of >= 10 sin all|5|alta):
//         se invierte al lado contrario si su cuota es >= 1.65.
//      3) Fútbol OU Menos con error all|10|media y cuota >= 1.62.
//      4) Jugadores 5 Inversa (del Selector) con cuota contraria >= 1.72.
//  - Nivel Moderada-alta:
//      5) Córners de fútbol (OU.corners, OU.corners@h1, HCP.corners) con error all|5|alta
//         y modelo >= 47 %.
//      6) Convergencia neutra all|5|alta (resto de mercados salvo OU.cards, ML y BTTS@h1):
//         modelo entre 47 % y 53 %, mercado >= 50 % y filtro HCA válido en básquet HCP.
//  - Nivel Baja:
//      El resto de selecciones cae a Baja usando el lado con mayor probabilidad fusionada
//      50/50 entre modelo y mercado (mejora también el acierto dentro de Baja).
import { clamp, groupBy, logit, sigmoid } from '../util.js';
import { buildCombos, DEFAULT_SETTINGS, lowOdds, MIN_LEVEL_ODDS, NO_LEVEL } from './picks.js';

export const ULTRA_EXCLUDED_MARKETS = new Set(['ML', 'BTTS@h1']);
export const ULTRA_CORNER_MARKETS = new Set(['OU.corners', 'OU.corners@h1', 'HCP.corners']);
export const ULTRA_EXCLUDED_CONV_MARKETS = new Set(['OU.cards', 'ML', 'BTTS@h1']);

// Filtro de ventaja de localía (HCA) en errores de hándicap de básquet:
// los errores de local sin margen real tras encogimiento (0.65) caen por debajo de 45 %.
export function isValidHcaError(e) {
  if (!e) return false;
  if (e.sport === 'basketball' && e.market === 'HCP' && e.sel === 'home' && e.line != null) {
    const avg = e.avg5A ?? e.avg ?? e.combos?.['all|5|alta']?.[0] ?? e.combos?.['all|10|media']?.[0];
    if (Number.isFinite(avg) && avg * 0.65 + e.line < 3.0) return false;
  }
  return true;
}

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
    map.set(`${e.eventId}|${e.market}|${e.line ?? ''}`, {
      sport: e.sport,
      market: e.market,
      line: e.line,
      sel: e.sel,
      in5A,
      in10M,
      is10of10Baja,
      avg5A,
      combos,
    });
  }
  return map;
}

// Índice de apuestas inversas de "Jugadores 5" del Selector por "eventId|market|line".
export function indexPlayer5Inverses(selectorRun) {
  const map = new Map();
  for (const b of selectorRun?.jugadores5 || []) {
    if (!b?.inv) continue;
    map.set(`${b.eventId}|${b.market}|${b.line ?? ''}`, b);
  }
  return map;
}

// Probabilidad implícita limpia (sin margen de casa) de las líneas de apertura:
// Map("eventId|market|sel|line" -> pOpen). Acepta `analysis.lines` o `analysis.candidates`.
export function openingProbsFromAnalysis(analysis) {
  const out = new Map();
  if (!analysis) return out;
  for (const [eventId, list] of Object.entries(analysis.lines || {})) {
    for (const pair of groupBy(list || [], (o) => `${o.source}|${o.market}|${o.line ?? ''}`).values()) {
      if (pair.length !== 2 || !(pair[0].price > 1 && pair[1].price > 1)) continue;
      const ov = 1 / pair[0].price + 1 / pair[1].price;
      for (const o of pair) {
        const k = `${eventId}|${o.market}|${o.sel}|${o.line ?? ''}`;
        const p = (1 / o.price) / ov;
        const prev = out.get(k);
        out.set(k, prev == null ? p : (prev + p) / 2);
      }
    }
  }
  for (const c of analysis.candidates || []) {
    if (!Number.isFinite(c.pMarket)) continue;
    const k = `${c.eventId}|${c.market}|${c.sel}|${c.line ?? ''}`;
    if (!out.has(k)) out.set(k, c.pMarket);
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

// Evalúa las selecciones de un mismo mercado (una línea) bajo las reglas Modo A+ Ultra.
// Devuelve { pick, level, ultraRule, reason } o null si la lista está vacía.
export function evaluateUltraMarket(list, { err = null, openingProbs = null, pl5Inv = null } = {}) {
  if (!list?.length) return null;
  const first = list[0];
  const { sport, market, eventId, line } = first;
  const bySel = new Map(list.map((c) => [c.sel, c]));
  const otherOf = (sel) => list.find((c) => c.sel !== sel) || null;
  const modProb = (c) => clamp(c.p ?? c.pBase ?? 0.5, 0.001, 0.999);
  const mktProb = (c) => (Number.isFinite(c.pMarket) ? c.pMarket : 0.5);
  const steamOf = (c) => {
    if (!openingProbs || !Number.isFinite(c.pMarket)) return 0;
    const pOpen = openingProbs.get(`${eventId}|${market}|${c.sel}|${line ?? ''}`);
    return Number.isFinite(pOpen) ? c.pMarket - pOpen : 0;
  };

  // Helper para empaquetar el resultado final con su nivel real (respetando cuota mínima 1.50).
  const pack = (chosen, level, ultraRule, reason) => ({
    pick: chosen,
    level: lowOdds(chosen) ? NO_LEVEL.id : level,
    ultraRule,
    reason,
  });

  // Exclusión explícita de ML (Ganador) y BTTS@h1 de Sin Bajas: siempre van a Baja (o sin_nivel).
  if (ULTRA_EXCLUDED_MARKETS.has(market)) {
    const best = list.reduce((a, b) => (fusedProb(b) > fusedProb(a) || (fusedProb(b) === fusedProb(a) && priceOf(b) > priceOf(a)) ? b : a));
    return pack(best, 'baja', null, null);
  }

  // ---- PRIORIDAD 1: NIVEL ALTA ----
  // 1A. Steam fuerte (>= +4 % de movimiento de probabilidad implícita desde apertura) + apoyo del modelo (>= 52 %).
  let bestSteam = null;
  for (const c of list) {
    const st = steamOf(c);
    if (st >= 0.04 && modProb(c) >= 0.52 && priceOf(c) >= MIN_LEVEL_ODDS) {
      if (!bestSteam || st > bestSteam.st) bestSteam = { c, st };
    }
  }
  if (bestSteam) {
    const pct = (bestSteam.st * 100).toFixed(1);
    return pack(bestSteam.c, 'alta', 'steam_4', `Modo A+ Ultra (Alta): movimiento real de cuota +${pct}% con respaldo del modelo`);
  }

  // 1B. Trampa 10/10 en sensibilidad baja (all|5|baja con 100 % sin all|5|alta): invertir al lado contrario.
  if (err?.is10of10Baja) {
    const opp = otherOf(err.sel);
    if (opp && priceOf(opp) >= 1.65) {
      return pack(opp, 'alta', 'trampa_10_10_inv', 'Modo A+ Ultra (Alta · Inversa): racha 10/10 sobre-reaccionada en sensibilidad baja');
    }
  }

  // 1C. Fútbol OU Menos con señal all|10|media y cuota >= 1.62.
  if (sport === 'football' && market === 'OU' && err?.in10M && err.sel === 'under') {
    const under = bySel.get('under');
    if (under && priceOf(under) >= 1.62) {
      return pack(under, 'alta', 'futbol_ou_under', 'Modo A+ Ultra (Alta): Menos goles con desajuste sostenido (10 partidos)');
    }
  }

  // 1D. Jugadores 5 Inversa (del Selector) con cuota contraria >= 1.72.
  if (pl5Inv) {
    const opp = otherOf(pl5Inv.sel);
    if (opp && priceOf(opp) >= 1.72) {
      return pack(opp, 'alta', 'jugadores5_inversa', 'Modo A+ Ultra (Alta · Inversa): sesgo histórico de jugador confirmado en últimos 5');
    }
  }

  // ---- PRIORIDAD 2: NIVEL MODERADA-ALTA ----
  // 2A. Córners de fútbol (OU.corners, OU.corners@h1, HCP.corners) con error all|5|alta y modelo >= 47 %.
  if (sport === 'football' && ULTRA_CORNER_MARKETS.has(market) && err?.in5A) {
    const side = bySel.get(err.sel);
    if (side && modProb(side) >= 0.47 && priceOf(side) >= MIN_LEVEL_ODDS) {
      return pack(side, 'moderada_alta', 'corners_5_alta', 'Modo A+ Ultra (Moderada-alta): desajuste de córners 5 partidos (exigencia alta)');
    }
  }

  // 2B. Convergencia neutra all|5|alta (modelo 47–53 %, mercado >= 50 %, filtro HCA en básquet HCP, sin OU.cards).
  if (!ULTRA_EXCLUDED_CONV_MARKETS.has(market) && err?.in5A && isValidHcaError(err)) {
    const side = bySel.get(err.sel);
    if (side && modProb(side) >= 0.47 && modProb(side) < 0.53 && mktProb(side) >= 0.50 && priceOf(side) >= MIN_LEVEL_ODDS) {
      return pack(side, 'moderada_alta', 'convergencia_neutra_5_alta', 'Modo A+ Ultra (Moderada-alta): convergencia neutra con error 5 partidos (alta)');
    }
  }

  // ---- RESTO: NIVEL BAJA (conserva el 100 % de mercados con fusión 50/50 Modelo + Mercado) ----
  const fallback = list.reduce((a, b) => (fusedProb(b) > fusedProb(a) || (fusedProb(b) === fusedProb(a) && priceOf(b) > priceOf(a)) ? b : a));
  return pack(fallback, 'baja', null, null);
}

// Aplica Modo A+ Ultra a un análisis ya calculado (reclasificando picks y combinadas sin borrar mercados).
export function applyUltraMode(analysis, { erroresGrid = [], openingProbs = null, selectorRun = null, settings = DEFAULT_SETTINGS } = {}) {
  if (!analysis?.candidates?.length) return analysis;
  const errIndex = indexErrorsGrid(erroresGrid);
  const pl5Index = indexPlayer5Inverses(selectorRun);
  const off = new Set(settings?.marketsOff || []);

  // Agrupar candidatos por partido + mercado (conservando orden de picks existente).
  const byMarket = groupBy(
    analysis.candidates.filter((c) => c.best && !off.has(`${c.sport}:${/^OU\.pl_/.test(c.market) ? 'OU.player' : c.market}`)),
    (c) => `${c.eventId}|${c.market}`,
  );

  const picks = [];
  const ultraCandidates = [];
  for (const list of byMarket.values()) {
    const lineKey = `${list[0].eventId}|${list[0].market}|${list[0].line ?? ''}`;
    const res = evaluateUltraMarket(list, {
      err: errIndex.get(lineKey) || null,
      openingProbs,
      pl5Inv: pl5Index.get(lineKey) || null,
    });
    if (!res) continue;
    const baseFactors = Array.isArray(res.pick.factors) ? res.pick.factors.filter((f) => !String(f).startsWith('Modo A+ Ultra')) : [];
    const pick = {
      ...res.pick,
      level: res.level,
      ...(res.ultraRule ? { ultraRule: res.ultraRule, factors: [...baseFactors, res.reason] } : { factors: baseFactors }),
    };
    picks.push(pick);
    if (res.level === 'alta' || res.level === 'moderada_alta') {
      ultraCandidates.push({ ...pick, p: Math.max(pick.p ?? 0.5, res.level === 'alta' ? 0.72 : 0.67) });
    }
  }

  picks.sort((a, b) => (a.start || 0) - (b.start || 0) || String(a.eventId).localeCompare(String(b.eventId)) || String(a.market).localeCompare(String(b.market)));
  analysis.picks = picks;
  analysis.ultra = true;
  // Reconstruir combinadas usando únicamente los picks promovidos por Modo A+ Ultra (máxima precisión).
  if (ultraCandidates.length) {
    analysis.combos = buildCombos(ultraCandidates, { ...settings, comboMinProb: 0.65, comboMaxLegs: Math.min(settings?.comboMaxLegs ?? 4, 4) });
  } else {
    analysis.combos = [];
  }
  return analysis;
}
