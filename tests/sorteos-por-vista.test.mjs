// Sorteos de cada vista del detalle de cada día (Historial): entre las apuestas por jugar
// que cumplen lo elegido en la vista, guardados con lo elegido y sumados por tipo de
// sorteo en Random Bets.
import assert from 'node:assert/strict';
import test from 'node:test';
import { daySummary, drawKind, drawLabel, randomPool, totals } from '../docs/js/history.js';

const NOW = Date.UTC(2026, 9, 24, 12);
const LATER = NOW + 3 * 3600000;
const bet = (eventId, market, sel, line, odds, extra = {}) => ({ key: `${market}|${sel}|${line ?? ''}`, eventId, sport: 'football', start: LATER, match: `Local ${eventId} vs Visita ${eventId}`, market, sel, line, label: `${market} ${sel} ${line}`, status: 'pending', odds, source: 'apuestatotal', ...extra });
const analysis = (id, method, picks) => ({ id, method, created: '2026-10-24T10:00:00Z', events: {}, picks: picks.map((p) => ({ p: 0.6, ...p })), combos: [] });

const day = {
  date: '2026-10-24',
  analyses: [
    analysis('est-1', 'estadistico', [
      bet('e1', 'OU', 'over', 2.5, 1.8, { level: 'alta' }),
      bet('e2', 'BTTS', 'no', null, 1.9, { level: 'baja' }),
      bet('e3', 'OU', 'under', 220.5, 1.85, { level: 'moderada', sport: 'basketball' }),
      bet('e3', 'HCP', 'home', -4.5, 1.9, { level: 'moderada_alta', sport: 'basketball' }),
    ]),
    analysis('rn-1', 'red_neuronal', [bet('e1', 'OU', 'over', 2.5, 1.8, { level: 'moderada' }), bet('e4', 'OU.corners', 'under', 9.5, 1.7, { level: 'baja' })]),
  ],
  errores: [bet('e5', 'BTTS', 'yes', null, 2.1)],
  erroresGrid: [
    bet('e6', 'OU.corners', 'over', 8.5, 1.9, { combos: { 'all|10|media': [9.7, 8, 10], 'split|5|alta': [10.2, 5, 5] } }),
    bet('e7', 'OU.cards', 'under', 4.5, 1.8, { sport: 'football', combos: { 'all|10|media': [3.1, 9, 10] } }),
    bet('e8', 'OU', 'under', 230.5, 1.9, { sport: 'basketball', combos: { 'all|10|media': [220, 7, 10] } }),
  ],
};
const keys = (pool) => pool.map((b) => `${b.eventId}|${b.market}|${b.sel}`).sort();

test('sorteo de una vista: los picks del método, del nivel y del deporte elegidos', () => {
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'estadistico', level: 'todos', sport: 'todos' })), ['e1|OU|over', 'e2|BTTS|no', 'e3|HCP|home', 'e3|OU|under']);
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'estadistico', level: 'sinbaja', sport: 'basketball' })), ['e3|HCP|home', 'e3|OU|under']);
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'red_neuronal', level: 'baja' })), ['e4|OU.corners|under']);
  // Ambos: cada apuesta una vez, si algún método le dio ese nivel (e1: Alta en el estadístico).
  const ambos = randomPool(day, NOW, { view: 'ambos', level: 'alta' });
  assert.deepEqual(keys(ambos), ['e1|OU|over']);
  assert.deepEqual(ambos[0].from, ['estadistico']);
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'ambos', level: 'moderada' })), ['e1|OU|over', 'e3|OU|under']);
  // Sin errores de cuota (esos van en su vista o en el general).
  assert.ok(!randomPool(day, NOW, { view: 'ambos' }).some((b) => b.from.includes('errores')));
});

test('sorteo de una vista: nivel de confianza, lado (vs) y tipo de mercado', () => {
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'nivel', method: 'red_neuronal', level: 'moderada' })), ['e1|OU|over']);
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'vs', method: 'estadistico', side: 'under', level: 'todos' })), ['e3|OU|under']);
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'vs', method: 'estadistico', side: 'todos', level: 'todos', sport: 'basketball' })), ['e3|HCP|home', 'e3|OU|under']);
  // Por tipo de mercado: los picks y los errores de cuota de ese tipo.
  const btts = randomPool(day, NOW, { view: 'mercado', type: 'football|BTTS' });
  assert.deepEqual(keys(btts), ['e2|BTTS|no', 'e5|BTTS|yes']);
  assert.deepEqual(btts.find((b) => b.eventId === 'e5').from, ['errores']);
});

test('sorteo de una vista: errores de cuota de una de las 18 combinaciones y su deporte', () => {
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'errores', combo: 'all|10|media' })), ['e6|OU.corners|over', 'e7|OU.cards|under', 'e8|OU|under']);
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'errores', combo: 'all|10|media', sport: 'basketball' })), ['e8|OU|under']);
  assert.deepEqual(keys(randomPool(day, NOW, { view: 'errores', combo: 'split|5|alta' })), ['e6|OU.corners|over']);
  assert.deepEqual(randomPool(day, NOW, { view: 'errores', combo: 'split|15|baja' }), []);
  // El general sigue igual: los picks de los dos métodos y los errores elegidos (no los de las 18).
  assert.deepEqual(keys(randomPool(day, NOW)), ['e1|OU|over', 'e2|BTTS|no', 'e3|HCP|home', 'e3|OU|under', 'e4|OU.corners|under', 'e5|BTTS|yes']);
});

test('sorteo de una vista: lo elegido en palabras y por tipo de sorteo en el resumen', () => {
  assert.equal(drawLabel({ view: 'errores', combo: 'split|5|alta', sport: 'basketball' }), 'Errores de cuota · Últimos 5 · Exigencia Alta · Lugar: Local / Visita · Básquet');
  assert.equal(drawLabel({ view: 'vs', method: 'red_neuronal', side: 'under', level: 'sinbaja' }), 'vs · Red neuronal · Menos · Sin Baja');
  assert.equal(drawLabel({ view: 'nivel', method: 'estadistico', level: 'moderada_alta' }), 'Nivel de confianza · Estadístico · Moderada-alta');
  assert.equal(drawLabel({ view: 'mercado', type: 'football|BTTS' }), 'Por tipo de mercado · Fútbol: Ambos equipos anotan');
  assert.equal(drawLabel(null), 'General');
  assert.equal(drawKind({}), 'general');
  assert.equal(drawKind({ scope: { view: 'errores' } }), 'errores');
  const won = (b) => ({ ...b, status: 'won', from: ['errores'] });
  const lost = (b) => ({ ...b, status: 'lost', from: ['estadistico'] });
  const settled = {
    ...day,
    random: [
      { id: 'rb-1', created: '2026-10-24T11:00:00Z', asked: 1, pool: 6, bets: [lost(day.analyses[0].picks[0])] },
      { id: 'rb-2', created: '2026-10-24T11:05:00Z', asked: 2, pool: 3, scope: { view: 'errores', combo: 'all|10|media' }, label: 'x', bets: [won(day.erroresGrid[0]), won(day.erroresGrid[1])] },
    ],
  };
  const s = daySummary(settled);
  assert.deepEqual([s.random.n, s.random.won, s.random.draws], [3, 2, 2]);
  assert.deepEqual([s.random.byKind.general.lost, s.random.byKind.errores.won], [1, 2]);
  // Un resumen de antes (sin byKind) cuenta todo como el general.
  const old = { ...s, random: { ...s.random, byKind: undefined } };
  const t = totals({ days: { '2026-10-24': s, '2026-10-23': old } });
  assert.deepEqual([t.random.byKind.general.n, t.random.byKind.errores.n], [1 + 3, 2]);
});
