import assert from 'node:assert/strict';
import test from 'node:test';
import { bothHouses } from '../docs/js/analysis/markets.js';
import { mergeHouses } from '../docs/js/history.js';
import { followBets, houseRows } from '../scripts/historico/casas.mjs';

const offer = (source, market, sel, line, price) => ({ source, market, sel, line, price });

test('bothHouses: solo las líneas que las dos casas tienen con sus dos lados', () => {
  const offers = [
    offer('apuestatotal', 'OU', 'over', 2.5, 1.9),
    offer('apuestatotal', 'OU', 'under', 2.5, 1.9),
    offer('betano', 'OU', 'over', 2.5, 2.05),
    offer('betano', 'OU', 'under', 2.5, 1.78),
    // Solo en una casa
    offer('apuestatotal', 'OU', 'over', 3.5, 3.1),
    offer('apuestatotal', 'OU', 'under', 3.5, 1.35),
    // Línea entera: no
    offer('apuestatotal', 'OU', 'over', 2, 1.5),
    offer('apuestatotal', 'OU', 'under', 2, 2.5),
    offer('betano', 'OU', 'over', 2, 1.5),
    offer('betano', 'OU', 'under', 2, 2.5),
    // Betano con un solo lado
    offer('apuestatotal', 'BTTS', 'yes', null, 1.8),
    offer('apuestatotal', 'BTTS', 'no', null, 1.95),
    offer('betano', 'BTTS', 'yes', null, 1.8),
    // Cuotas de referencia (Sofascore): no se comparan
    offer('sofascore', 'HCP', 'home', -0.5, 1.9),
    offer('sofascore', 'HCP', 'away', -0.5, 1.9),
    // Margen fuera de lo normal en una casa: dos mercados distintos mezclados
    offer('apuestatotal', 'HCP', 'home', 0.5, 1.2),
    offer('apuestatotal', 'HCP', 'away', 0.5, 1.4),
    offer('betano', 'HCP', 'home', 0.5, 1.5),
    offer('betano', 'HCP', 'away', 0.5, 2.6),
  ];
  assert.deepEqual(bothHouses(offers), { OU: [[2.5, 1.9, 1.9, 2.05, 1.78]] });
  assert.deepEqual(bothHouses(offers, (o) => o.market !== 'OU'), {});
});

test('mergeHouses: guarda las lecturas de antes del inicio y la más nueva de cada partido', () => {
  const k = { OU: [[2.5, 1.9, 1.9, 2.05, 1.78]] };
  const result = (created, houses) => ({
    created,
    houses,
    events: { a: { start: Date.parse('2026-10-26T20:00:00Z') }, b: { start: Date.parse('2026-10-26T12:00:00Z') } },
  });
  const first = mergeHouses(undefined, result('2026-10-26T15:00:00Z', { a: k, b: k }));
  assert.deepEqual(first, { orden: ['apuestatotal', 'betano'], partidos: { a: { t: Date.parse('2026-10-26T15:00:00Z') / 1000, k } } });
  const k2 = { OU: [[2.5, 1.85, 1.95, 2, 1.8]] };
  const second = mergeHouses(first, result('2026-10-26T18:00:00Z', { a: k2 }));
  assert.deepEqual(second.partidos.a.k, k2);
  // Una lectura más vieja no pisa la nueva; sin cambios, lo mismo de antes.
  assert.equal(mergeHouses(second, result('2026-10-26T16:00:00Z', { a: k })), second);
  assert.equal(mergeHouses(second, { created: '2026-10-26T16:00:00Z', events: {} }), second);
});

test('houseRows y followBets: líneas con resultado y apuestas cuando las casas no coinciden', () => {
  const day = {
    analyses: [{ events: { 'fs:1': { sport: 'football', start: Date.parse('2026-10-26T20:00:00Z') } } }],
    casas: {
      orden: ['apuestatotal', 'betano'],
      partidos: { 'fs:1': { t: 1, k: { OU: [[2.5, 1.9, 1.9, 2.2, 1.65], [3.5, 3, 1.38, 3, 1.38]], BTTS: [[null, 1.8, 1.95, 1.8, 1.95]] } } },
    },
  };
  const match = { id: 'fs:1', st: 'FT', g: [2, 1], ls: [[1, 0], [1, 1]] };
  const { order, rows } = houseRows(day, (sport, id) => (sport === 'football' && id === 'fs:1' ? match : null));
  assert.deepEqual(order, ['apuestatotal', 'betano']);
  assert.deepEqual(rows.map((r) => [r.market, r.y]), [['OU', 1], ['OU', 0], ['BTTS', 1]]);
  assert.ok(Math.abs(rows[0].p[0] - 0.5) < 1e-9 && rows[0].p[1] < 0.45);
  // Solo la línea 2.5 tiene diferencia: Apuesta Total ve el Más más probable que Betano → Más en Betano a 2.2 (ganó).
  assert.deepEqual(followBets(rows, 0, 1, 0.03).map((b) => [b.price, b.won]), [[2.2, true]]);
  // Al revés: Betano ve el Menos más probable → Menos en Apuesta Total a 1.9 (perdió).
  assert.deepEqual(followBets(rows, 1, 0, 0.03).map((b) => [b.price, b.won]), [[1.9, false]]);
});
