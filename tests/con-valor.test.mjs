// "Con valor": de cada mercado, la opción con más valor (probabilidad × cuota − 1) si
// llega al mínimo; se guarda y se sigue aparte de los picks, con sus combinadas.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCombos, DEFAULT_SETTINGS, selectPicks, selectValuePicks, valueBets } from '../docs/js/analysis/picks.js';
import { compactAnalysis, daySummary, latestByMethod, totals } from '../docs/js/history.js';

const cand = (eventId, market, sel, line, p, price, extra = {}) => ({
  key: `${market}|${sel}|${line ?? ''}`,
  eventId,
  sport: 'football',
  start: Date.UTC(2026, 9, 18, 18),
  market,
  sel,
  line,
  p,
  pBase: p,
  pMarket: extra.pMarket ?? null,
  best: { price, source: 'apuestatotal' },
  prices: { apuestatotal: price, ...(extra.prices || {}) },
  ev: p * price - 1,
  label: `${market} ${sel} ${line ?? ''}`,
});

// e1: Más 2.5 a 60 % y cuota 1.60 (valor −4 %) y Menos a 40 % y 2.70 (+8 %).
// e2: ambos marcan Sí 55 % a 1.95 (+7.25 %) y No 45 % a 1.80 (−19 %).
// e3: córners Más 52 % a 1.95 (+1.4 %: no llega al 3 %).
const candidates = [
  cand('e1', 'OU', 'over', 2.5, 0.6, 1.6),
  cand('e1', 'OU', 'under', 2.5, 0.4, 2.7, { pMarket: 0.36 }),
  cand('e2', 'BTTS', 'yes', null, 0.55, 1.95, { prices: { betano: 1.8 } }),
  cand('e2', 'BTTS', 'no', null, 0.45, 1.8),
  cand('e3', 'OU.corners', 'over', 9.5, 0.52, 1.95),
  cand('e3', 'OU.corners', 'under', 9.5, 0.48, 1.85),
];

test('Con valor: la opción con más valor de cada mercado, aunque sea la menos probable', () => {
  const value = selectValuePicks(candidates);
  assert.deepEqual(
    value.map((p) => [p.eventId, p.sel, Math.round(p.value * 1000) / 1000]),
    [
      ['e1', 'under', 0.08],
      ['e2', 'yes', 0.073],
    ],
  );
  // Los picks siguen siendo el lado más probable de cada mercado (no cambian).
  assert.deepEqual(selectPicks(candidates).map((p) => p.sel), ['over', 'yes', 'over']);
  // Con otro mínimo.
  assert.equal(selectValuePicks(candidates, { ...DEFAULT_SETTINGS, valueMin: 0.01 }).length, 3);
  assert.equal(selectValuePicks(candidates, { ...DEFAULT_SETTINGS, valueMin: 0.1 }).length, 0);
  // Los mercados apagados en los ajustes tampoco salen.
  assert.equal(selectValuePicks(candidates, { ...DEFAULT_SETTINGS, marketsOff: ['football:OU'] }).length, 1);
});

test('Con valor: nada con cuota mayor a 3 (si el otro lado tiene valor, sale ese)', () => {
  assert.equal(DEFAULT_SETTINGS.valueMaxOdds, 3);
  const list = [
    // Batacazo: Sí a 30 % y 4.50 (+35 %) frente a No a 70 % y 1.50 (+5 %).
    cand('e4', 'BTTS', 'yes', null, 0.3, 4.5),
    cand('e4', 'BTTS', 'no', null, 0.7, 1.5),
    // Justo en 3.00: entra.
    cand('e5', 'OU', 'under', 2.5, 0.36, 3, {}),
    cand('e5', 'OU', 'over', 2.5, 0.64, 1.4, {}),
  ];
  const value = selectValuePicks(list);
  assert.deepEqual(
    value.map((p) => [p.eventId, p.sel, p.best.price]),
    [
      ['e4', 'no', 1.5],
      ['e5', 'under', 3],
    ],
  );
  // Ajustes guardados antes (sin valueMaxOdds): se usa el de fábrica.
  const { valueMaxOdds: _x, ...old } = DEFAULT_SETTINGS;
  assert.deepEqual(selectValuePicks(list, old).map((p) => p.sel), ['no', 'under']);
});

test('Con valor: combinadas solo con apuestas que tienen valor en esa casa', () => {
  const value = selectValuePicks(candidates);
  const combos = buildCombos(value, { ...DEFAULT_SETTINGS, comboTargets: [5] }, ['apuestatotal', 'betano'], { valueMin: 0.03 });
  // En Apuesta Total: Menos 2.5 (2.70) × Sí (1.95) = 5.27. En Betano no: Sí a 1.80 no tiene valor.
  assert.deepEqual(
    combos.map((k) => [k.source, k.legs.map((l) => l.key).sort(), Math.round(k.odds * 100) / 100]),
    [['apuestatotal', ['BTTS|yes|', 'OU|under|2.5'], 5.27]],
  );
  // Las combinadas normales piden 70 % por selección: con estas no se arma ninguna.
  assert.deepEqual(buildCombos(value, { ...DEFAULT_SETTINGS, comboTargets: [5] }), []);
});

test('Con valor: cada casa arma sus combinadas con todas las opciones que tienen valor en ella', () => {
  // En Betano el No de ambos marcan paga 2.35 (+5.75 %); "Con valor" se queda con el Sí
  // (+7.25 % en Apuesta Total), pero en Betano la combinada es Menos 2.5 × No.
  const both = candidates.map((c) => (c.eventId === 'e1' && c.sel === 'under' ? { ...c, prices: { ...c.prices, betano: 2.7 } } : c.eventId === 'e2' && c.sel === 'no' ? { ...c, prices: { ...c.prices, betano: 2.35 } } : c));
  const { valuePicks, valueCombos } = valueBets(both, { ...DEFAULT_SETTINGS, comboTargets: [5] });
  assert.deepEqual(valuePicks.map((p) => p.sel), ['under', 'yes']);
  assert.deepEqual(
    valueCombos.map((k) => [k.source, k.legs.map((l) => l.key).sort()]),
    [
      ['apuestatotal', ['BTTS|yes|', 'OU|under|2.5']],
      ['betano', ['BTTS|no|', 'OU|under|2.5']],
    ],
  );
});

test('Con valor: se guarda con el análisis y se sigue aparte de los picks', () => {
  const events = { e1: { home: 'A', away: 'B' }, e2: { home: 'C', away: 'D' }, e3: { home: 'E', away: 'F' } };
  const picks = selectPicks(candidates);
  const valuePicks = selectValuePicks(candidates);
  const valueCombos = buildCombos(valuePicks, { ...DEFAULT_SETTINGS, comboTargets: [5] }, undefined, { valueMin: 0.03 });
  const stored = compactAnalysis({ id: 'est-1', method: 'estadistico', created: '2026-10-18T10:00:00Z', date: '2026-10-18', settings: DEFAULT_SETTINGS, events, candidates, picks, combos: [], valuePicks, valueCombos });
  assert.deepEqual(
    stored.valuePicks.map((p) => [p.eventId, p.label, p.odds, p.value, p.pMarket, p.status]),
    [
      ['e1', 'OU under 2.5', 2.7, 0.08, 0.36, 'pending'],
      ['e2', 'BTTS yes ', 1.95, 0.0725, null, 'pending'],
    ],
  );
  assert.equal(stored.valueCombos[0].legs.length, 2);
  // Resultados: Menos 2.5 ganó, Sí perdió; la combinada perdió.
  stored.valuePicks[0].status = 'won';
  stored.valuePicks[1].status = 'lost';
  stored.valueCombos[0].status = 'lost';
  const day = { date: '2026-10-18', analyses: [stored] };
  const m = daySummary(day).methods.estadistico;
  assert.deepEqual([m.valor.won, m.valor.lost, Math.round(m.valor.profit * 100) / 100, m.valorCombos.lost], [1, 1, 0.7, 1]);
  assert.equal(m.n + m.byLevel.baja.n, 3, 'los picks cuentan aparte (1 moderada y 2 de Baja)');
  assert.equal(totals({ days: { '2026-10-18': daySummary(day), '2026-10-19': daySummary(day) } }).methods.estadistico.valor.won, 2);
});

test('Con valor: si se vuelve a analizar el partido, vale lo último (aunque ya no tenga valor)', () => {
  const first = { id: 'a', method: 'estadistico', created: '2026-10-18T10:00:00Z', picks: [{ eventId: 'e1', key: 'OU|over|2.5', market: 'OU', sport: 'football', status: 'pending' }], combos: [], valuePicks: [{ eventId: 'e1', key: 'OU|under|2.5', market: 'OU', sport: 'football', status: 'pending', odds: 2.7, value: 0.08 }] };
  const again = { id: 'b', method: 'estadistico', created: '2026-10-18T15:00:00Z', picks: [{ eventId: 'e1', key: 'OU|over|2.5', market: 'OU', sport: 'football', status: 'pending' }], combos: [], valuePicks: [] };
  const m = latestByMethod({ analyses: [first, again] }).get('estadistico');
  assert.equal(m.valuePicks.size, 0);
  assert.equal(latestByMethod({ analyses: [first] }).get('estadistico').valuePicks.size, 1);
});

test('mercados sin calibrar: no llegan a Alta y no entran en "Con valor" ni en las combinadas', async () => {
  const { isCalibrated, levelOf } = await import('../docs/js/analysis/picks.js');
  assert.deepEqual(
    [isCalibrated('football', 'OU'), isCalibrated('football', 'HCP.corners'), isCalibrated('basketball', 'OU.pl_pts#LeBron James'), isCalibrated('baseball', 'HCP'), isCalibrated('baseball', 'ML')],
    [true, false, false, false, true],
  );
  assert.deepEqual([levelOf(0.85), levelOf(0.85, DEFAULT_SETTINGS, false), levelOf(0.75, DEFAULT_SETTINGS, false)], ['alta', 'moderada_alta', 'moderada_alta']);
  // Hándicap de córners al 85 % y con valor: el pick sale con el nivel de su nota de acierto
  // (Moderada con los cortes 63 / 60 / 57.5: la cuota 1.9 pesa más que el 85 % del modelo),
  // fuera de "Con valor" y de las combinadas.
  const hcp = [cand('e9', 'HCP.corners', 'home', -1.5, 0.85, 1.9), cand('e9', 'HCP.corners', 'away', -1.5, 0.15, 1.9)].map((c) => ({ ...c, ev: c.p * 1.9 - 1 }));
  const [pick] = selectPicks(hcp);
  assert.deepEqual([pick.sel, pick.level], ['home', 'moderada']);
  assert.deepEqual(selectValuePicks(hcp), []);
  const strong = [cand('e7', 'OU', 'over', 2.5, 0.8, 1.6), cand('e8', 'BTTS', 'yes', null, 0.8, 1.6)];
  assert.equal(buildCombos([...strong, ...hcp], { ...DEFAULT_SETTINGS, comboTargets: [2.5] }).every((k) => k.legs.every((l) => l.eventId !== 'e9')), true);
  assert.ok(buildCombos(strong, { ...DEFAULT_SETTINGS, comboTargets: [2.5] }).length > 0);
});
