// Pruebas del motor Modo A+ Ultra (Misma Línea, Sin Bajas de máxima precisión)
// y de las mejoras estadísticas asociadas (H1 por liga en básquet, HCA, invOdds Betano).
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyUltraMode, evaluateUltraMarket, isValidHcaError, openingProbsFromAnalysis } from '../docs/js/analysis/ultra.js';
import { DEFAULT_SETTINGS, hitScore, levelOf, lowOdds } from '../docs/js/analysis/picks.js';

// Nivel esperado de un pick: por su nota de acierto (desde el 18/12/2026 las reglas ya no suben de nivel).
const lvl = (p) => (lowOdds(p) ? 'sin_nivel' : levelOf(hitScore(p), DEFAULT_SETTINGS));
import { simParams } from '../docs/js/analysis/simulate.js';
import { selectBets } from '../docs/js/selector.js';

const mkCand = (eventId, sport, market, sel, line, price, p, pMarket, extra = {}) => ({
  key: `${market}|${sel}|${line ?? ''}`,
  eventId,
  sport,
  start: 1_800_000_000_000,
  market,
  sel,
  line,
  p,
  pBase: p,
  pMarket,
  prices: { apuestatotal: price },
  best: { price, source: 'apuestatotal' },
  factors: [],
  ...extra,
});

test('Modo A+ Ultra: excluye ML y BTTS@h1 de Sin Bajas aunque tengan señales fuertes', () => {
  const mlPair = [
    mkCand('e1', 'basketball', 'ML', 'home', null, 1.75, 0.78, 0.62),
    mkCand('e1', 'basketball', 'ML', 'away', null, 2.05, 0.22, 0.38),
  ];
  const open = new Map([['e1|ML|home|', 0.52]]); // +10% steam, pero ML está excluido
  const rMl = evaluateUltraMarket(mlPair, { openingProbs: open });
  assert.equal(rMl.level, lvl(rMl.pick ?? rMl));
  assert.equal(rMl.ultraRule, null);

  const bttsH1 = [
    mkCand('e2', 'football', 'BTTS@h1', 'no', null, 1.65, 0.72, 0.60),
    mkCand('e2', 'football', 'BTTS@h1', 'yes', null, 2.15, 0.28, 0.40),
  ];
  const rB = evaluateUltraMarket(bttsH1, { openingProbs: new Map([['e2|BTTS@h1|no|', 0.50]]) });
  assert.equal(rB.level, lvl(rB.pick ?? rB));
});

test('Modo A+ Ultra: Steam >= +4% con apoyo del modelo (>=52%) promueve a Alta', () => {
  const pair = [
    mkCand('e1', 'football', 'OU', 'over', 2.5, 1.78, 0.54, 0.56),
    mkCand('e1', 'football', 'OU', 'under', 2.5, 1.98, 0.46, 0.44),
  ];
  // Apertura y ahora en la misma casa (la de la mejor cuota): +5 % de steam.
  const open = new Map([['e1|apuestatotal|OU|over|2.5', 0.51]]);
  const now = new Map([['e1|apuestatotal|OU|over|2.5', 0.56]]);
  const res = evaluateUltraMarket(pair, { openingProbs: open, currentProbs: now });
  assert.equal(res.level, lvl(res.pick ?? res));
  assert.equal(res.pick.sel, 'over');
  assert.equal(res.ultraRule, 'steam_4');
});

test('Modo A+ Ultra: trampa 10/10 en sensibilidad baja se invierte al lado contrario en Alta', () => {
  const pair = [
    mkCand('e1', 'football', 'OU', 'over', 2.5, 1.82, 0.52, 0.52),
    mkCand('e1', 'football', 'OU', 'under', 2.5, 1.92, 0.48, 0.48),
  ];
  const err = { sport: 'football', market: 'OU', line: 2.5, sel: 'over', in5A: false, in10M: false, is10of10Baja: true };
  const res = evaluateUltraMarket(pair, { err });
  assert.equal(res.level, lvl(res.pick ?? res));
  assert.equal(res.pick.sel, 'under');
  assert.equal(res.ultraRule, 'trampa_10_10_inv');
});

test('Modo A+ Ultra: Córners 5|alta y Convergencia Neutra 5|alta quedan en Baja con su regla marcada', () => {
  // Perdieron del 5 al 15 de diciembre (ROI −16 %): siguen marcadas para medirlas.
  const corPair = [
    mkCand('e1', 'football', 'OU.corners', 'over', 9.5, 1.9, 0.49, 0.48),
    mkCand('e1', 'football', 'OU.corners', 'under', 9.5, 1.8, 0.51, 0.52),
  ];
  const rCor = evaluateUltraMarket(corPair, { err: { sport: 'football', market: 'OU.corners', line: 9.5, sel: 'over', in5A: true } });
  assert.equal(rCor.level, lvl(rCor.pick ?? rCor));
  assert.equal(rCor.pick.sel, 'over');
  assert.equal(rCor.ultraRule, 'corners_5_alta');

  // OU.cards NO entra en Convergencia Neutra (50% moneda al aire)
  const cardPair = [
    mkCand('e1', 'football', 'OU.cards', 'over', 4.5, 1.8, 0.50, 0.52),
    mkCand('e1', 'football', 'OU.cards', 'under', 4.5, 1.9, 0.50, 0.48),
  ];
  const rCard = evaluateUltraMarket(cardPair, { err: { sport: 'football', market: 'OU.cards', line: 4.5, sel: 'over', in5A: true } });
  assert.equal(rCard.level, lvl(rCard.pick ?? rCard));

  // Básquet HCP local sin margen real tras encogimiento HCA es bloqueado
  assert.equal(isValidHcaError({ sport: 'basketball', market: 'HCP', sel: 'home', line: -10.5, avg5A: 18 }), false);
  assert.equal(isValidHcaError({ sport: 'basketball', market: 'HCP', sel: 'away', line: -10.5, avg5A: 2 }), true);
  const hcpPair = [
    mkCand('e2', 'basketball', 'HCP', 'home', -6.5, 1.82, 0.50, 0.52),
    mkCand('e2', 'basketball', 'HCP', 'away', -6.5, 1.88, 0.50, 0.48),
  ];
  const rHcpBad = evaluateUltraMarket(hcpPair, { err: { sport: 'basketball', market: 'HCP', line: -6.5, sel: 'home', in5A: true, avg5A: 12 } });
  assert.equal(rHcpBad.level, lvl(rHcpBad.pick ?? rHcpBad));
  const rHcpGood = evaluateUltraMarket(hcpPair, { err: { sport: 'basketball', market: 'HCP', line: -6.5, sel: 'home', in5A: true, avg5A: 16 } });
  assert.equal(rHcpGood.level, lvl(rHcpGood.pick ?? rHcpGood));
  assert.equal(rHcpGood.ultraRule, 'convergencia_neutra_5_alta');
});

test('Modo A+ Ultra: total de córners con el modelo entre 55 % y 60 % marca su señal (el nivel lo da la nota)', () => {
  const pair = (pOver, price = 1.9, market = 'OU.corners') => [
    mkCand('e1', 'football', market, 'over', 9.5, price, pOver, 0.5),
    mkCand('e1', 'football', market, 'under', 9.5, 1.9, 1 - pOver, 0.5),
  ];
  const r = evaluateUltraMarket(pair(0.57));
  assert.deepEqual([r.pick.sel, r.level, r.ultraRule], ['over', lvl(r.pick), 'corners_prob_55']);
  const rUnder = evaluateUltraMarket(pair(0.42));
  assert.deepEqual([rUnder.pick.sel, rUnder.level, rUnder.ultraRule], ['under', lvl(rUnder.pick), 'corners_prob_55']);
  // Fuera de la franja, con cuota baja o en otro mercado de córners: no sube.
  { const r0 = evaluateUltraMarket(pair(0.62)); assert.equal(r0.level, lvl(r0.pick)); }
  { const r0 = evaluateUltraMarket(pair(0.53)); assert.equal(r0.level, lvl(r0.pick)); }
  assert.notEqual(evaluateUltraMarket(pair(0.57, 1.45)).ultraRule, 'corners_prob_55');
  { const r0 = evaluateUltraMarket(pair(0.57, 1.9, 'OU.corners@h1')); assert.equal(r0.level, lvl(r0.pick)); }
  // Va antes que la regla de córners con error (que ya no sube).
  const rBoth = evaluateUltraMarket(pair(0.57), { err: { sport: 'football', market: 'OU.corners', line: 9.5, sel: 'over', in5A: true } });
  assert.deepEqual([rBoth.level, rBoth.ultraRule], [lvl(rBoth.pick), 'corners_prob_55']);
});

test('applyUltraMode: conserva todos los mercados (ninguno se borra) y les da nivel por la nota de acierto', () => {
  const candidates = [
    mkCand('e1', 'football', 'OU', 'over', 2.5, 1.95, 0.48, 0.47),
    mkCand('e1', 'football', 'OU', 'under', 2.5, 1.75, 0.52, 0.53),
    mkCand('e1', 'football', 'OU.cards', 'over', 4.5, 1.85, 0.55, 0.51),
    mkCand('e1', 'football', 'OU.cards', 'under', 4.5, 1.85, 0.45, 0.49),
    mkCand('e2', 'basketball', 'ML', 'home', null, 1.65, 0.75, 0.58),
    mkCand('e2', 'basketball', 'ML', 'away', null, 2.2, 0.25, 0.42),
  ];
  const analysis = { candidates, picks: [], combos: [], lines: {} };
  const erroresGrid = [
    { eventId: 'e1', sport: 'football', market: 'OU', sel: 'under', line: 2.5, combos: { 'all|10|media': [1.8, 8, 10] } },
  ];
  applyUltraMode(analysis, { erroresGrid, openingProbs: openingProbsFromAnalysis(analysis) });
  assert.equal(analysis.picks.length, 3, 'se mantienen los 3 mercados sin borrar ninguno');
  const byMkt = Object.fromEntries(analysis.picks.map((p) => [p.market, p]));
  assert.equal(byMkt.OU.level, lvl(byMkt.OU));
  assert.equal(byMkt.OU.sel, 'under');
  assert.equal(byMkt.OU.ultraRule, 'futbol_ou_under');
  assert.equal(byMkt['OU.cards'].level, lvl(byMkt['OU.cards']));
  assert.equal(byMkt.ML.level, lvl(byMkt.ML));
});

test('simParams básquet: proporción real del 1.er tiempo por liga (NCAA 0.474, NBA 0.500, resto 0.507)', () => {
  const model = { expected: { home: 80, away: 76, total: 156, sdMargin: 12, sdTotal: 18 } };
  const ncaa = simParams({ sport: 'basketball', country: 'ESTADOS UNIDOS', league: 'NCAA' }, {}, model);
  const nba = simParams({ sport: 'basketball', country: 'ESTADOS UNIDOS', league: 'NBA' }, {}, model);
  const fiba = simParams({ sport: 'basketball', country: 'ESPAÑA', league: 'ACB' }, {}, model);
  assert.equal(ncaa.h1Share, 0.474);
  assert.equal(nba.h1Share, 0.5);
  assert.equal(fiba.h1Share, 0.507);
});

test('Selector: invOdds usa Betano cuando Apuesta Total no ofrece la línea', () => {
  const rules = [{ key: 'EUROPA|Liga X|football|OU|over', inverse: true, why: 'lado', market: [5, 20], side: [3, 15], line: null, lineStats: null }];
  const over = { key: 'OU|over|2.5', eventId: 'e1', sport: 'football', start: 1_800_000_000_000, market: 'OU', sel: 'over', line: 2.5, label: 'Más 2.5', level: 'baja', p: 0.55, pBase: 0.55, prices: { betano: 1.85 }, best: { price: 1.85, source: 'betano' }, factors: [] };
  const under = { ...over, key: 'OU|under|2.5', sel: 'under', p: 0.45, pBase: 0.45, prices: { betano: 1.98 }, best: { price: 1.98, source: 'betano' } };
  const res = { id: 'est-1', method: 'estadistico', created: '2026-12-01T10:00:00Z', date: '2026-12-01', settings: {}, network: null, sources: {}, events: { e1: { id: 'e1', sport: 'football', league: 'Liga X', country: 'EUROPA', home: 'A', away: 'B', start: 1_800_000_000_000 } }, picks: [over], candidates: [over, under], combos: [], valuePicks: [], valueCombos: [] };
  const { general } = selectBets([res], rules);
  assert.equal(general.length, 1);
  assert.equal(general[0].invOdds, 1.98);
});
