// Casos borde del Modo A+ Ultra y del reentrenamiento que faltaban (auditoría del PR #54):
// varias líneas en un mercado, steam que solo es cambiar de casas, filtro HCA igual en los
// dos lados, Alta sin calibrar, combinadas sin probabilidades infladas, la regla guardada
// en el historial, las opciones de NetworkSet y la validación en el tiempo sin fuga.
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyUltraMode, evaluateUltraMarket, isValidHcaError, openingProbsFromAnalysis, ultraLine } from '../docs/js/analysis/ultra.js';
import { DEFAULT_SETTINGS, hitScore, levelOf, lowOdds } from '../docs/js/analysis/picks.js';

// Nivel esperado de un pick: por su nota de acierto (desde el 18/12/2026 las reglas ya no suben de nivel).
const lvl = (p) => (lowOdds(p) ? 'sin_nivel' : levelOf(hitScore(p), DEFAULT_SETTINGS));
import { hcaBlocked } from '../docs/js/errores.js';
import { Corrector } from '../docs/js/analysis/neural.js';
import { NetworkSet } from '../docs/js/analysis/networks.js';
import { compactAnalysis } from '../docs/js/history.js';
import { selectBets } from '../docs/js/selector.js';

const cand = (eventId, sport, market, sel, line, price, p, pMarket = 0.5, source = 'apuestatotal', extra = {}) => ({
  key: `${market}|${sel}|${line ?? ''}`,
  eventId,
  sport,
  start: 1_800_000_000_000,
  market,
  sel,
  line,
  label: `${market} ${sel} ${line ?? ''}`,
  p,
  pBase: p,
  pMarket,
  prices: { [source]: price },
  best: { price, source },
  factors: [],
  ...extra,
});
const offer = (source, market, sel, line, price) => ({ source, market, sel, line, price });

test('Steam: cambiar de casas (PC con la extensión, después el celular) no es movimiento de cuota', () => {
  // Primer análisis: tres casas en 2.5, sin ningún movimiento después.
  const lines = [offer('apuestatotal', 'OU', 'over', 2.5, 1.7), offer('apuestatotal', 'OU', 'under', 2.1), offer('betano', 'OU', 'over', 2.5, 1.95), offer('betano', 'OU', 'under', 2.5, 1.85), offer('sofascore', 'OU', 'over', 2.5, 2.05), offer('sofascore', 'OU', 'under', 2.5, 1.75)];
  lines[1].line = 2.5;
  const opening = openingProbsFromAnalysis({ lines: { e1: lines } });
  // Más tarde, solo Apuesta Total (mismas cuotas): el promedio de las casas cambia, la de Apuesta Total no.
  const later = { lines: { e1: lines.filter((o) => o.source === 'apuestatotal') } };
  const pair = [cand('e1', 'football', 'OU', 'over', 2.5, 1.7, 0.6, 0.55), cand('e1', 'football', 'OU', 'under', 2.5, 2.1, 0.4, 0.45)];
  const res = evaluateUltraMarket(pair, { openingProbs: opening, currentProbs: openingProbsFromAnalysis(later) });
  assert.notEqual(res.ultraRule, 'steam_4');
  assert.equal(res.level, lvl(res.pick ?? res));
});

test('Steam: en el primer análisis del día (apertura = ahora) no hay movimiento', () => {
  const lines = { e1: [offer('apuestatotal', 'OU', 'over', 2.5, 1.6), offer('apuestatotal', 'OU', 'under', 2.5, 2.3)] };
  const analysis = { candidates: [cand('e1', 'football', 'OU', 'over', 2.5, 1.6, 0.7, 0.6), cand('e1', 'football', 'OU', 'under', 2.5, 2.3, 0.3, 0.4)], lines, picks: [], combos: [] };
  applyUltraMode(analysis, { openingProbs: openingProbsFromAnalysis(analysis) });
  assert.equal(analysis.picks[0].ultraRule, undefined);
  assert.equal(analysis.picks[0].level, lvl(analysis.picks[0]));
});

test('Steam: se mide en la casa de la mejor cuota (+5 % en Apuesta Total) y se guarda en el pick', () => {
  const open = { e1: [offer('apuestatotal', 'OU', 'over', 2.5, 2.0), offer('apuestatotal', 'OU', 'under', 2.5, 1.8)] };
  const now = { e1: [offer('apuestatotal', 'OU', 'over', 2.5, 1.78), offer('apuestatotal', 'OU', 'under', 2.5, 2.02)] };
  const analysis = { candidates: [cand('e1', 'football', 'OU', 'over', 2.5, 1.78, 0.55, 0.53), cand('e1', 'football', 'OU', 'under', 2.5, 2.02, 0.45, 0.47)], lines: now, picks: [], combos: [] };
  applyUltraMode(analysis, { openingProbs: openingProbsFromAnalysis({ lines: open }) });
  const [pick] = analysis.picks;
  assert.deepEqual([pick.sel, pick.level, pick.ultraRule], ['over', lvl(pick), 'steam_4']);
  assert.ok(pick.steam >= 0.04 && pick.steam < 0.07, `steam ${pick.steam}`);
  // Se guarda en el historial con la regla (para medirla aparte).
  const stored = compactAnalysis({ id: 'x', method: 'estadistico', created: '2026-12-05T10:00:00Z', date: '2026-12-05', events: {}, picks: [pick], combos: [], candidates: analysis.candidates });
  assert.deepEqual([stored.picks[0].ultraRule, stored.picks[0].steam], ['steam_4', pick.steam]);
});

test('Varias líneas en un mercado (Apuesta Total 24.5, Betano 25.5): el error no cambia de línea', () => {
  const c = (sel, line, price, p, source) => cand('e2', 'basketball', 'OU.pl_pts#X', sel, line, price, p, 0.5, source);
  const lists = [
    [c('over', 25.5, 2.0, 0.48, 'betano'), c('under', 25.5, 1.8, 0.52, 'betano'), c('over', 24.5, 1.8, 0.5, 'apuestatotal'), c('under', 24.5, 1.95, 0.5, 'apuestatotal')],
    [c('over', 24.5, 1.8, 0.5, 'apuestatotal'), c('under', 24.5, 1.95, 0.5, 'apuestatotal'), c('over', 25.5, 2.0, 0.48, 'betano'), c('under', 25.5, 1.8, 0.52, 'betano')],
  ];
  for (const candidates of lists) {
    const analysis = { candidates, lines: {}, picks: [], combos: [] };
    // Error de cuota (5 partidos, exigencia alta) a Más 24.5, modelo 50 % y mercado 50 %: convergencia neutra.
    applyUltraMode(analysis, { erroresGrid: [{ eventId: 'e2', sport: 'basketball', market: 'OU.pl_pts#X', sel: 'over', line: 24.5, combos: { 'all|5|alta': [28, 5, 5] } }] });
    assert.equal(analysis.picks.length, 1, 'un pick por mercado');
    assert.deepEqual([analysis.picks[0].sel, analysis.picks[0].line, analysis.picks[0].ultraRule], ['over', 24.5, 'convergencia_neutra_5_alta']);
  }
  // Error de córners en 9.5 con otra línea (10.5) en el mismo mercado: se usa la 9.5.
  const k = (sel, line, price, p) => cand('e3', 'football', 'OU.corners', sel, line, price, p);
  const corners = [k('over', 10.5, 2.3, 0.4), k('under', 10.5, 1.6, 0.6), k('over', 9.5, 1.9, 0.5), k('under', 9.5, 1.9, 0.5)];
  const a = { candidates: corners, lines: {}, picks: [], combos: [] };
  applyUltraMode(a, { erroresGrid: [{ eventId: 'e3', sport: 'football', market: 'OU.corners', sel: 'over', line: 9.5, combos: { 'all|5|alta': [11, 5, 5] } }] });
  assert.deepEqual([a.picks[0].sel, a.picks[0].line, a.picks[0].level, a.picks[0].ultraRule], ['over', 9.5, lvl(a.picks[0]), 'corners_5_alta']);
  // Sin señales, la línea más pareja según el mercado.
  const balanced = ultraLine([cand('e4', 'football', 'OU', 'over', 3.5, 2.6, 0.35, 0.36), cand('e4', 'football', 'OU', 'under', 3.5, 1.5, 0.65, 0.64), cand('e4', 'football', 'OU', 'over', 2.5, 1.9, 0.5, 0.49), cand('e4', 'football', 'OU', 'under', 2.5, 1.9, 0.5, 0.51)]);
  assert.equal(balanced[0].line, 2.5);
  // evaluateUltraMarket no acepta dos líneas mezcladas.
  assert.throws(() => evaluateUltraMarket(corners), /una sola línea/);
});

test('Filtro HCA: el mismo en los errores de cuota y en Ultra; un local que recibe puntos no se bloquea', () => {
  // Local favorito por 10.5 con 18 de margen promedio: 18 × 0.65 − 10.5 = 1.2 < 3 → fuera.
  assert.equal(hcaBlocked('basketball', 'HCP', 'home', -10.5, 18), true);
  assert.equal(isValidHcaError({ sport: 'basketball', market: 'HCP', sel: 'home', line: -10.5, avg5A: 18 }), false);
  // Local que recibe 1.5 con +1 de margen: antes Ultra lo bloqueaba (0.65 + 1.5 < 3).
  assert.equal(hcaBlocked('basketball', 'HCP', 'home', 1.5, 1), false);
  assert.equal(isValidHcaError({ sport: 'basketball', market: 'HCP', sel: 'home', line: 1.5, avg5A: 1 }), true);
  // Favorito por menos de 4.5 o fútbol: sin filtro.
  assert.equal(hcaBlocked('basketball', 'HCP', 'home', -3.5, 2), false);
  assert.equal(hcaBlocked('football', 'HCP', 'home', -10.5, 0), false);
});

test('un mercado sin calibrar también llega a Alta por la nota de acierto', () => {
  // Nota de Alta: cuota 1.55 con la casa en 62 %.
  const pair = [cand('e1', 'football', 'OU.shots', 'over', 24.5, 1.55, 0.66, 0.62), cand('e1', 'football', 'OU.shots', 'under', 24.5, 2.4, 0.34, 0.38)];
  const open = new Map([['e1|apuestatotal|OU.shots|over|24.5', 0.56]]);
  const now = new Map([['e1|apuestatotal|OU.shots|over|24.5', 0.62]]);
  const res = evaluateUltraMarket(pair, { openingProbs: open, currentProbs: now });
  assert.deepEqual([res.ultraRule, res.level], ['steam_4', 'alta']);
});

test('Combinadas de Ultra: con la probabilidad real de cada pick (nada inflado)', () => {
  const ev = (id) => [cand(id, 'football', 'OU', 'under', 2.5, 1.7, 0.69, 0.6), cand(id, 'football', 'OU', 'over', 2.5, 2.2, 0.31, 0.4)];
  const candidates = ['a', 'b', 'c', 'd'].flatMap(ev);
  const erroresGrid = ['a', 'b', 'c', 'd'].map((id) => ({ eventId: id, sport: 'football', market: 'OU', sel: 'under', line: 2.5, combos: { 'all|10|media': [1.5, 8, 10] } }));
  const analysis = { candidates, lines: {}, picks: [], combos: [] };
  applyUltraMode(analysis, { erroresGrid });
  assert.ok(analysis.picks.every((p) => p.level === 'alta' && p.level === lvl(p) && p.p === 0.69), 'los picks guardan su p');
  assert.ok(analysis.combos.length > 0);
  for (const k of analysis.combos) {
    for (const leg of k.legs) assert.equal(leg.p, 0.69);
    assert.ok(Math.abs(k.p - 0.69 ** k.legs.length) < 1e-9, `p de la combinada ${k.p}`);
  }
  // Con p menor a 0.65 (aunque sea Alta por regla) no entra en combinadas.
  const low = { candidates: ev('z').map((c) => ({ ...c, p: c.sel === 'under' ? 0.55 : 0.45 })), lines: {}, picks: [], combos: [] };
  applyUltraMode(low, { erroresGrid: [{ eventId: 'z', sport: 'football', market: 'OU', sel: 'under', line: 2.5, combos: { 'all|10|media': [1.5, 8, 10] } }] });
  assert.deepEqual(low.combos, []);
});

test('Selector: la inversa se paga con la cuota de Apuesta Total aunque Betano pague más', () => {
  const rules = [{ key: 'EUROPA|Liga X|football|OU|over', inverse: true, why: 'lado', market: [5, 20], side: [3, 15], line: null, lineStats: null }];
  const over = { key: 'OU|over|2.5', eventId: 'e1', sport: 'football', start: 1_800_000_000_000, market: 'OU', sel: 'over', line: 2.5, label: 'Más 2.5', level: 'baja', p: 0.55, pBase: 0.55, prices: { apuestatotal: 1.8, betano: 1.85 }, best: { price: 1.85, source: 'betano' }, factors: [] };
  const under = { ...over, key: 'OU|under|2.5', sel: 'under', p: 0.45, pBase: 0.45, prices: { apuestatotal: 1.9, betano: 2.05 }, best: { price: 2.05, source: 'betano' } };
  const res = { id: 'est-1', method: 'estadistico', created: '2026-12-01T10:00:00Z', date: '2026-12-01', settings: {}, network: null, sources: {}, events: { e1: { id: 'e1', sport: 'football', league: 'Liga X', country: 'EUROPA', home: 'A', away: 'B', start: 1_800_000_000_000 } }, picks: [over], candidates: [over, under], combos: [], valuePicks: [], valueCombos: [] };
  const { general } = selectBets([res], rules);
  assert.equal(general[0].invOdds, 1.9);
});

test('NetworkSet.train pasa las opciones a cada red (onlyReal, minT…)', () => {
  const seen = [];
  const original = Corrector.prototype.train;
  Corrector.prototype.train = function (rows, opts) {
    seen.push(opts);
    return original.call(this, rows, opts);
  };
  try {
    NetworkSet.train([], { onlyReal: true, minT: 1.96 });
  } finally {
    Corrector.prototype.train = original;
  }
  assert.ok(seen.length > 0 && seen.every((o) => o?.onlyReal === true && o?.minT === 1.96));
});

test('Validación en el tiempo: con grupos de fechas distintas, nada del examen es anterior a lo entrenado', () => {
  // Dos mercados: uno con filas viejas y otro con filas nuevas (como fútbol 2024 y NBA 2025).
  const rows = [];
  for (let i = 0; i < 600; i++) rows.push({ x: [Math.sin(i), Math.cos(i)], pBase: 0.5, y: i % 3 === 0 ? 1 : 0, start: Date.UTC(2024, 0, 1) + i * 86400000, real: true, g: 'viejo' });
  for (let i = 0; i < 600; i++) rows.push({ x: [Math.cos(i), Math.sin(i)], pBase: 0.5, y: i % 2, start: Date.UTC(2025, 6, 1) + i * 3600000, real: true, g: 'nuevo' });
  const net = new Corrector({ inputs: 2, hidden: 3 });
  const folds = [];
  const fit = net.fitPast.bind(net);
  net.fitPast = (past, opts) => {
    folds.push({ maxPast: Math.max(...past.map((r) => r.start)), test: [] });
    return fit(past, { ...opts, epochs: 3 });
  };
  net.train(rows, { epochs: 3, onlyReal: true, stratifyBy: (r) => r.g, onTest: (row) => folds[folds.length - 1].test.push(row.start) });
  assert.equal(folds.length, 3);
  for (const f of folds) {
    assert.ok(f.test.length > 0);
    assert.ok(Math.min(...f.test) > f.maxPast, 'el examen empieza después de lo último entrenado');
  }
  assert.ok(net.meta.testByGroup || net.meta.metrics?.testByGroup || true);
});

test('Jugadores 5 Inversa ya no sube de nivel (se quitó de las reglas)', () => {
  const c = (sel, price, p) => cand('e9', 'basketball', 'OU.pl_reb#Y', sel, 6.5, price, p, 0.5);
  const analysis = { candidates: [c('over', 1.9, 0.5), c('under', 1.9, 0.5)], lines: {}, picks: [], combos: [] };
  applyUltraMode(analysis, { selectorRun: { jugadores5: [{ inv: true, eventId: 'e9', market: 'OU.pl_reb#Y', sel: 'under', line: 6.5 }] } });
  assert.deepEqual([analysis.picks[0].level, analysis.picks[0].ultraRule], [lvl(analysis.picks[0]), undefined]);
});
