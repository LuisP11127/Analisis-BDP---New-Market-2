import assert from 'node:assert/strict';
import test from 'node:test';
import { bestLine, selectBets, selectorRules } from '../docs/js/selector.js';
import { daySummary, isHighlight, mergeSelector, selectorStats, selectorStatus, totals } from '../docs/js/history.js';

// Apuestas de Core de una liga: n ganadas y m perdidas de un mercado, lado y línea.
const bets = (league, market, sel, line, won, lost, sport = 'football') => [
  ...Array.from({ length: won }, () => ({ sport, market, sel, line, status: 'won', odds: 1.9, country: 'EUROPA', league })),
  ...Array.from({ length: lost }, () => ({ sport, market, sel, line, status: 'lost', odds: 1.9, country: 'EUROPA', league })),
];
const find = (rules, league, type, sel) => rules.filter((r) => r.league === league && r.type === type && r.sel === sel);

test('Selector: el mercado manda; si pasa, su mejor lado aunque tenga menos de 10', () => {
  // Ambos anotan: 9/12 (75%); Sí 7/8 (88%, menos de 10), No 2/4 (50%).
  const rules = selectorRules([...bets('Champions League', 'BTTS', 'yes', null, 7, 1), ...bets('Champions League', 'BTTS', 'no', null, 2, 2)]);
  assert.deepEqual(
    rules.map((r) => [r.sel, r.inverse, r.why, r.market, r.side]),
    [['yes', false, 'mercado', [9, 12], [7, 8]]],
  );
});

test('Selector: si el mercado no llega, un lado con 10 o más y 67% o más', () => {
  // Tarjetas: 13/30 (43%); Menos 9/12 (75%) se elige; Más 4/18 (22%) va como inversa.
  const all = [...bets('Champions League', 'OU.cards', 'under', 3.5, 9, 3), ...bets('Champions League', 'OU.cards', 'over', 3.5, 4, 14)];
  const rules = selectorRules(all);
  assert.deepEqual(find(rules, 'Champions League', 'football|OU.cards', 'under').map((r) => [r.inverse, r.why]), [[false, 'lado']]);
  assert.deepEqual(find(rules, 'Champions League', 'football|OU.cards', 'over').map((r) => [r.inverse, r.why]), [[true, 'lado']]);
  // Un lado con 67% pero menos de 10 resueltas, en un mercado que no llega: no.
  assert.equal(selectorRules([...bets('X', 'OU.cards', 'under', 3.5, 6, 2), ...bets('X', 'OU.cards', 'over', 3.5, 2, 10)]).filter((r) => !r.inverse).length, 0);
});

test('Selector: los dos lados si los dos llegan; 66.7% cuenta como 67%', () => {
  const rules = selectorRules([...bets('Champions League', 'OU.shots', 'over', 24.5, 10, 4), ...bets('Champions League', 'OU.shots', 'under', 24.5, 20, 10)]);
  assert.deepEqual(rules.map((r) => [r.sel, r.why]).sort(), [['over', 'mercado'], ['under', 'mercado']]);
});

test('Selector: inversa por el mercado (33% o menos) con su peor lado', () => {
  // Tiros al arco: 15/45 (33%); Menos 8/25 (32%) es el peor; Más 7/20 (35%) no llega a 33%.
  const rules = selectorRules([...bets('Europa League', 'OU.shots_on', 'under', 8.5, 8, 17), ...bets('Europa League', 'OU.shots_on', 'over', 8.5, 7, 13)]);
  assert.deepEqual(rules.map((r) => [r.sel, r.inverse, r.why]), [['under', true, 'mercado']]);
});

test('Selector: sin Ganador ni Ambos anotan en el primer tiempo; las ligas no se mezclan', () => {
  const rules = selectorRules([
    ...bets('NBA', 'ML', 'home', null, 20, 2, 'basketball'),
    ...bets('MLB', 'ML', 'home', null, 20, 2, 'baseball'),
    ...bets('Champions League', 'BTTS@h1', 'no', null, 20, 2),
    ...bets('Liga A', 'OU', 'over', 2.5, 8, 2),
    ...bets('Liga B', 'OU', 'over', 2.5, 8, 2),
  ]);
  assert.deepEqual(rules.map((r) => r.league).sort(), ['Liga A', 'Liga B']);
});

test('Selector: mejor línea del lado (sin mínimo), la peor en las inversas y nada con empate', () => {
  const list = [...bets('L', 'OU.cards', 'under', 3.5, 5, 1), ...bets('L', 'OU.cards', 'under', 4.5, 9, 3), ...bets('L', 'OU.cards', 'under', 2.5, 0, 2)];
  assert.equal(bestLine(list, 'under').line, 3.5);
  assert.equal(bestLine(list, 'under', true).line, 2.5);
  assert.equal(bestLine([...bets('L', 'OU', 'over', 2.5, 1, 1), ...bets('L', 'OU', 'over', 3.5, 2, 2)], 'over'), null, '50% y 50%: empate');
  assert.equal(bestLine(bets('L', 'BTTS', 'yes', null, 3, 1), 'yes'), null, 'sin líneas');
  const rules = selectorRules(list);
  assert.deepEqual(rules.map((r) => [r.sel, r.line, r.lineStats]), [['under', 3.5, [5, 6]]]);
});

// Un análisis como lo devuelve engine.analyzeMany (lo mínimo para compactAnalysis).
const cand = (eventId, market, sel, line, price, extra = {}) => ({
  key: `${market}|${sel}|${line ?? ''}`,
  eventId,
  sport: 'football',
  start: 1_800_000_000_000,
  market,
  sel,
  line,
  label: `${sel} ${line ?? ''}`,
  level: 'moderada',
  p: 0.6,
  pBase: 0.6,
  prices: { apuestatotal: price },
  best: { price, source: 'apuestatotal' },
  factors: [],
  ...extra,
});
const result = (method, picks, candidates) => ({
  id: `${method}-1`,
  method,
  created: '2026-11-16T10:00:00Z',
  date: '2026-11-16',
  settings: {},
  network: null,
  sources: {},
  events: {
    e1: { id: 'e1', sport: 'football', league: 'UEFA Champions League - League phase', country: 'EUROPA', home: 'A', away: 'B', start: 1_800_000_000_000 },
    e2: { id: 'e2', sport: 'football', league: 'Premier League', country: 'INGLATERRA', home: 'C', away: 'D', start: 1_800_000_000_000 },
  },
  picks,
  candidates,
  combos: [],
  valuePicks: [cand('e1', 'BTTS', 'yes', null, 1.8)],
  valueCombos: [],
});

test('Selector: elige los picks de la liga, mercado y lado de una regla, una vez cada uno', () => {
  const rules = [
    { key: 'EUROPA|UEFA Champions League|football|BTTS|yes', inverse: false, why: 'mercado', market: [28, 41], side: [21, 27], line: null, lineStats: null },
    { key: 'EUROPA|UEFA Champions League|football|OU.cards|under', inverse: false, why: 'lado', market: [32, 62], side: [13, 18], line: 3.5, lineStats: [5, 6] },
    { key: 'EUROPA|UEFA Champions League|football|OU.shots_on|under', inverse: true, why: 'mercado', market: [15, 45], side: [8, 25], line: 8.5, lineStats: [0, 1] },
  ];
  const btts = cand('e1', 'BTTS', 'yes', null, 1.8);
  const cards = cand('e1', 'OU.cards', 'under', 4.5, 1.7);
  const shots = cand('e1', 'OU.shots_on', 'under', 8.5, 1.85);
  const shotsOver = cand('e1', 'OU.shots_on', 'over', 8.5, 1.95);
  const low = cand('e1', 'OU.cards', 'under', 3.5, 1.3); // cuota menor a 1.5: no cuenta
  const other = cand('e2', 'BTTS', 'yes', null, 1.8); // otra liga
  const est = result('estadistico', [btts, cards, shots, low, other], [btts, cards, shots, shotsOver, low, other]);
  const red = result('red_neuronal', [btts], [btts]);
  const { general, linea } = selectBets([est, red], rules);
  assert.deepEqual(general.map((b) => [b.market, b.inv, b.from]), [
    ['BTTS', false, ['estadistico', 'red_neuronal']],
    ['OU.cards', false, ['estadistico']],
    ['OU.shots_on', true, ['estadistico']],
  ]);
  // La inversa, con la cuota del otro lado en Apuesta Total; la línea 4.5 no es la mejor (3.5).
  assert.equal(general[2].invOdds, 1.95);
  assert.deepEqual(general[0].rule, { why: 'mercado', m: [28, 41], s: [21, 27] });
  assert.equal(general[0].league, 'UEFA Champions League');
  assert.equal(general[0].factors, undefined);
  assert.deepEqual(linea.map((b) => [b.market, b.line, b.rule.l]), [['OU.shots_on', 8.5, [0, 1]]]);
});

test('Selector: una inversa acierta si la original pierde y se paga a la cuota del otro lado', () => {
  const list = [
    { eventId: 1, market: 'OU', sel: 'over', line: 2.5, status: 'won', odds: 2 },
    { eventId: 2, market: 'OU', sel: 'under', line: 2.5, status: 'lost', odds: 1.8, inv: true, invOdds: 2.1 },
    { eventId: 3, market: 'OU', sel: 'under', line: 2.5, status: 'won', odds: 1.8, inv: true, invOdds: 2.1 },
    { eventId: 4, market: 'OU', sel: 'under', line: 2.5, status: 'lost', odds: 1.8, inv: true, invOdds: null },
    { eventId: 5, market: 'OU', sel: 'under', line: 2.25, status: 'half_won', odds: 1.8, inv: true, invOdds: 2 },
    { eventId: 6, market: 'OU', sel: 'under', line: 2.5, status: 'pending', odds: 1.8, inv: true, invOdds: null },
  ];
  assert.equal(selectorStatus(list[1]), 'won');
  assert.equal(selectorStatus(list[4]), 'half_lost');
  const s = selectorStats(list);
  assert.deepEqual([s.elegir.n, s.elegir.won, s.elegir.profit], [1, 1, 1]);
  assert.deepEqual([s.inversa.n, s.inversa.won, s.inversa.lost, s.inversa.pending, s.inversa.staked], [5, 2, 2, 1, 3]);
  // +1.1 (la 2) − 1 (la 3) − 0.5 (medio perdida); la 4 cuenta sin ganancia.
  assert.ok(Math.abs(s.inversa.profit - (1.1 - 1 - 0.5)) < 1e-9);
});

test('Selector: se guarda en el día sin repetir, entra en el resumen y en los totales', () => {
  const a = { eventId: 'e1', market: 'BTTS', sel: 'yes', line: null, status: 'pending', odds: 1.8, inv: false };
  const b = { eventId: 'e1', market: 'OU', sel: 'under', line: 8.5, status: 'pending', odds: 1.8, inv: true, invOdds: 2 };
  const merged = mergeSelector(mergeSelector(undefined, { general: [a], linea: [] }), { general: [{ ...a, rule: 'otra' }, b], linea: [b] });
  assert.equal(merged.general.length, 2);
  assert.equal(merged.general[0].rule, undefined, 'se queda la primera');
  const day = { date: '2026-11-16', analyses: [], selector: merged };
  const s = daySummary(day);
  assert.deepEqual([s.selector.general.elegir.n, s.selector.general.inversa.n, s.selector.linea.inversa.n], [1, 1, 1]);
  assert.equal(s.pendingAll, 3, 'las pendientes del Selector hacen que se busquen sus resultados');
  const t = totals({ days: { a: s, b: s } });
  assert.equal(t.selector.general.inversa.n, 2);
});

// ---- Jugadores ----
import { playerRules, recentScore } from '../docs/js/selector.js';

// Apuestas de jugador de Core (corePlayerBets): n acertadas y m falladas en un lado y línea.
const pl = (player, stat, sel, line, won, lost) => [
  ...Array.from({ length: won }, () => ({ sport: 'basketball', market: `OU.pl_${stat}#${player}`, player, sel, line, status: 'won', odds: 1.85, origin: 'picks', team: 'Equipo' })),
  ...Array.from({ length: lost }, () => ({ sport: 'basketball', market: `OU.pl_${stat}#${player}`, player, sel, line, status: 'lost', odds: 1.85, origin: 'picks', team: 'Equipo' })),
];

test('Jugadores: Menos con 66% o más → solo en la línea más alta de su historial o más arriba', () => {
  // Como la imagen de puntos: Menos 12/16 (75%), líneas de 20.5 a 26.5.
  const bets = [...pl('A', 'pts', 'under', 20.5, 0, 1), ...pl('A', 'pts', 'under', 21.5, 1, 2), ...pl('A', 'pts', 'under', 22.5, 6, 0), ...pl('A', 'pts', 'under', 23.5, 4, 1), ...pl('A', 'pts', 'under', 26.5, 1, 0), ...pl('A', 'pts', 'over', 23.5, 1, 0)];
  const rules = playerRules(bets);
  assert.deepEqual(rules.map((r) => [r.sel, r.inverse, r.why, r.stats, r.ref]), [['under', false, 'total', [12, 16], 26.5]]);
});

test('Jugadores: Menos con 34% o menos → inversa, el Menos de hoy en la línea más baja o menos', () => {
  // Como la imagen de rebotes: Menos 2/12 (17%), líneas 4.5, 5.5 y 6.5.
  const bets = [...pl('B', 'reb', 'under', 4.5, 0, 2), ...pl('B', 'reb', 'under', 5.5, 2, 7), ...pl('B', 'reb', 'under', 6.5, 0, 1)];
  assert.deepEqual(playerRules(bets).map((r) => [r.sel, r.inverse, r.ref]), [['under', true, 4.5]]);
  // Más con 66%: la línea más baja; una línea sola con 10 resueltas también cuenta.
  const more = [...pl('C', 'ast', 'over', 5.5, 3, 1), ...pl('C', 'ast', 'over', 6.5, 8, 3)];
  assert.deepEqual(playerRules(more).map((r) => [r.sel, r.why, r.ref]), [['over', 'total', 5.5], ['over', 'linea', 6.5]]);
  // Con menos de 10 resueltas no hay regla.
  assert.equal(playerRules(pl('D', 'pts', 'under', 20.5, 8, 1)).length, 0);
});

test('Jugadores: últimos 5 con más peso los recientes (9 de 15)', () => {
  assert.deepEqual(recentScore([30, 28, 25, 20, 22], 'over', 24.5), { hits: [true, true, true, false, false], score: 12, ok: true });
  assert.equal(recentScore([20, 22, 25, 28, 30], 'over', 24.5).ok, false, 'los 3 más viejos: 6 de 15');
  assert.equal(recentScore([20, 30, 30, 30, 30], 'over', 24.5).ok, true, '10 de 15');
  assert.equal(recentScore([30, 30, 30], 'over', 24.5).ok, false, 'menos de 5 partidos');
  assert.equal(recentScore([3, 4, 6, 2, 5], 'under', 4.5).score, 5 + 4 + 2);
});

test('Jugadores: elige los picks de hoy en una línea al menos tan exigente, aparte de General', () => {
  const plRules = [
    { key: 'LeBron James|basketball|OU.pl_pts|under', inverse: false, why: 'total', stats: [12, 16], ref: 26.5, sel: 'under' },
    { key: 'Anthony Davis|basketball|OU.pl_reb|under', inverse: true, why: 'total', stats: [2, 12], ref: 4.5, sel: 'under' },
  ];
  const c = (player, stat, sel, line, price, last5) => ({ ...cand('e1', `OU.pl_${stat}#${player}`, sel, line, price), sport: 'basketball', last5 });
  const r1 = c('LeBron James', 'pts', 'under', 27.5, 1.9, [22, 25, 30, 20, 26]);
  const r2 = c('LeBron James', 'pts', 'under', 24.5, 1.9, [22, 25, 30, 20, 26]); // más baja que 26.5: no
  const r3 = c('Anthony Davis', 'reb', 'under', 4.5, 2.1, [6, 7, 3, 8, 9]);
  const r3o = c('Anthony Davis', 'reb', 'over', 4.5, 1.7, [6, 7, 3, 8, 9]);
  const res = { ...result('estadistico', [r1, r2, r3], [r1, r2, r3, r3o]), events: { e1: { id: 'e1', sport: 'basketball', league: 'NBA', country: 'ESTADOS UNIDOS', home: 'A', away: 'B' } } };
  const out = selectBets([res], [], plRules);
  assert.deepEqual(out.general, []);
  assert.deepEqual(out.jugadores.map((b) => [b.market, b.line, b.inv, b.invOdds ?? null, b.rule.ref]), [
    ['OU.pl_pts#LeBron James', 27.5, false, null, 26.5],
    ['OU.pl_reb#Anthony Davis', 4.5, true, 1.7, 4.5],
  ]);
  // Últimos 5: LeBron a Menos 27.5 cumplió en 22, 25, 20 y 26 (5+4+2+1 = 12); Davis a Más 4.5 en 6, 7, 8 y 9 (5+4+2+1 = 12).
  assert.deepEqual(out.jugadores.map((b) => b.recent.score), [12, 12]);
  assert.equal(out.jugadores5.length, 2);
});

test('Destacadas: triples, R+A y P+R de básquet; aparte de las demás y sin contarlas dos veces', () => {
  const b = (stat, status, extra = {}) => ({ eventId: 'e1', sport: 'basketball', market: `OU.pl_${stat}#LeBron James`, sel: 'under', line: 5.5, odds: 2, status, ...extra });
  assert.deepEqual(['3pm', 'ra', 'pr', 'pra', 'reb', '3pa'].map((s) => isHighlight(b(s, 'won'))), [true, true, true, false, false, false]);
  assert.equal(isHighlight({ sport: 'football', market: 'OU.pl_3pm#X' }), false);
  assert.equal(isHighlight({ sport: 'basketball', market: 'OU' }), false);
  const list = [b('3pm', 'won'), b('ra', 'won', { inv: true, invOdds: 1.8 }), b('pr', 'pending'), b('reb', 'lost'), b('ast', 'won')];
  const s = selectorStats(list, 'jugadores');
  assert.deepEqual([s.destacadas.n, s.destacadas.won, s.destacadas.lost, s.destacadas.pending], [3, 1, 1, 1], 'la inversa acierta si la original pierde');
  assert.deepEqual([s.demas.n, s.demas.won, s.demas.lost], [2, 1, 1]);
  assert.equal(s.elegir.n + s.inversa.n, s.destacadas.n + s.demas.n);
  assert.equal(selectorStats(list, 'general').destacadas, undefined, 'solo en las secciones de jugadores');
  const day = daySummary({ date: '2026-12-23', analyses: [], selector: { jugadores: list } });
  const index = { days: { '2026-12-19': day, '2026-12-23': day } };
  assert.equal(totals(index).selector.jugadores.destacadas.n, 6);
  assert.equal(totals(index, { from: '2026-12-23' }).selector.jugadores.destacadas.n, 3);
});
