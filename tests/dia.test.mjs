// Panel del día del Historial: por cuánto falló cada apuesta, lo que está en juego, en qué no
// coincidieron los métodos y el análisis guardado como lo muestra la pestaña Análisis.
import test from 'node:test';
import assert from 'node:assert/strict';
import { disagreements, expandAnalysis, lastAnalyses, lastDays, lostBets, missOf, openBets } from '../docs/js/history.js';
import { amountOf } from '../docs/js/analysis/outcomes.js';

const NOW = Date.parse('2026-12-22T20:00:00Z');
const H = 3600e3;
const bet = (o) => ({ key: `${o.market}|${o.sel}|${o.line ?? ''}`, eventId: 'e1', sport: 'football', start: NOW - 6 * H, label: 'x', odds: 1.8, p: 0.6, level: 'moderada', status: 'lost', ...o });
const day = (est, rn = []) => ({ analyses: [{ method: 'estadistico', created: '1', picks: est, combos: [] }, { method: 'red_neuronal', created: '1', picks: rn, combos: [] }] });

test('amountOf: jugador, total, equipo y hándicap; nada si no jugó o no hay línea', () => {
  const rec = { sport: 'basketball', state: 'finalizado', final: [101, 95], players: { 'Ana Paz': { blk: 1 } } };
  assert.equal(amountOf('OU', rec), 196);
  assert.equal(amountOf('HCP', rec), 6);
  assert.equal(amountOf('ML', rec), null);
  assert.equal(amountOf('OU.corners', { sport: 'football', state: 'finalizado', final: [1, 0] }), null);
});

test('missOf: usa el dato guardado o, si no, el marcador; el hándicap, del lado apostado', () => {
  assert.deepEqual(missOf(bet({ market: 'OU.pl_blk#Ana Paz', sel: 'under', line: 0.5, real: 1 })), { real: 1, gap: 0.5, margin: false });
  assert.deepEqual(missOf(bet({ market: 'OU', sel: 'under', line: 2.5, score: { home: 3, away: 1 } })), { real: 4, gap: 1.5, margin: false });
  // Visita +1.5 (línea del local −1.5) y ganó el local por 3: diferencia −3, falló por 1.5.
  assert.deepEqual(missOf(bet({ market: 'HCP', sel: 'away', line: -1.5, score: { home: 3, away: 0 } })), { real: -3, gap: 1.5, margin: true });
  assert.equal(missOf(bet({ market: 'OU.corners', sel: 'over', line: 9.5, score: { home: 1, away: 0 } })), null);
  assert.equal(missOf(bet({ market: 'BTTS', sel: 'yes', score: { home: 1, away: 0 } })), null);
});

test('lostBets: con nivel, una vez cada una y de Alta a Moderada; sin Baja ni cuotas menores a 1.5', () => {
  const list = [bet({ market: 'OU', sel: 'over', line: 2.5 }), bet({ market: 'BTTS', sel: 'yes', level: 'alta' }), bet({ market: '1X2', sel: 'home', level: 'baja' }), bet({ market: 'DC', sel: '1X', level: 'alta', odds: 1.3 })];
  assert.deepEqual(lostBets(day(list, list)).map((b) => b.market), ['BTTS', 'OU']);
});

test('openBets: en juego, por empezar y las que ya deberían tener resultado', () => {
  const p = (eventId, h) => bet({ eventId, market: 'OU', sel: 'over', line: 2.5, status: 'pending', start: NOW + h * H });
  const r = openBets(day([p('a', -1), p('b', 2), p('c', -5), p('d', 1)]), NOW);
  assert.deepEqual([r.live, r.next, r.late].map((l) => l.map((b) => b.eventId).join()), ['a', 'd,b', 'c']);
});

test('disagreements: otro lado del mismo mercado, y nivel con uno solo', () => {
  const same = { market: 'BTTS', sel: 'yes' };
  const r = disagreements(day([bet({ market: 'OU', sel: 'over', line: 2.5 }), bet(same), bet({ market: 'OU.corners', sel: 'over', line: 9.5 })], [bet({ market: 'OU', sel: 'under', line: 2.5 }), bet({ ...same, level: 'baja' }), bet({ market: 'OU.corners', sel: 'over', line: 9.5 })]));
  assert.deepEqual(r.opposite.map((g) => [g.estadistico.sel, g.red_neuronal.sel]), [['over', 'under']]);
  assert.deepEqual([r.only.estadistico.length, r.only.red_neuronal.length, r.both.length], [1, 0, 1]);
});

test('lastDays: 7 días hasta el elegido, vacíos los que no tienen análisis', () => {
  const days = lastDays({ days: { '2026-12-20': { methods: { estadistico: { byLevel: { alta: { won: 1 } } } } } } }, '2026-12-21', 'estadistico');
  assert.deepEqual([days.length, days[0].date, days[5].levels.alta.won, days[6].levels], [7, '2026-12-15', 1, {}]);
});

test('el análisis guardado vuelve con la forma de la pestaña Análisis, y gana el último de cada método', () => {
  const a = expandAnalysis({ method: 'estadistico', picks: [bet({ market: 'OU', sel: 'over', line: 2.5, source: 'betano' })], valuePicks: [bet({ market: 'BTTS', sel: 'yes', value: 0.1 })] });
  assert.deepEqual(a.picks[0].best, { price: 1.8, source: 'betano', reference: false });
  assert.ok(Math.abs(a.picks[0].ev - 0.08) < 1e-9);
  assert.equal(a.valuePicks[0].ev, 0.1);
  assert.equal(a.candidates.length, 2);
  assert.ok(a.saved && a.fromHistory);
  const last = lastAnalyses({ analyses: [{ method: 'estadistico', created: '2', id: 'b', picks: [] }, { method: 'estadistico', created: '1', id: 'a', picks: [] }, { method: 'red_unica', created: '3', picks: [] }] });
  assert.deepEqual([last.estadistico.id, last.red_neuronal], ['b', null]);
});
