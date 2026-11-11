// Cuota final de cada apuesta (CLV): búsqueda en el archivo diario, guardado en el día,
// filas de Core y sus números.
import assert from 'node:assert/strict';
import test from 'node:test';
import { addClosing, closingOdds, clvOf } from '../scripts/historico/cierre.mjs';
import { clvBeatOf, clvOf as coreClv, coreBets, coreStats } from '../docs/js/core.js';
import { coreEntry } from '../docs/js/history.js';

const match = {
  id: 'fs:abc',
  k: {
    OU: [
      [2.5, 1.9, 1.9],
      [3.5, 2.6, 1.6],
    ],
    HCP: [[-4.5, 1.85, 1.95]],
    BTTS: [[null, 1.7, 2.1]],
    'OU.pl_pts#Nikola Jokić': [[27.5, 1.8, 2.0]],
  },
};
const bet = (market, sel, line, odds, extra = {}) => ({ key: `${market}|${sel}|${line ?? ''}`, eventId: 'fs:abc', sport: 'basketball', start: 1, market, sel, line, label: '', status: 'won', odds, source: 'apuestatotal', ...extra });

test('closingOdds: la misma línea y lado; jugadores por nombre; sin línea o de Betano, nada', () => {
  assert.equal(closingOdds(bet('OU', 'over', 2.5, 2.0), match), 1.9);
  assert.equal(closingOdds(bet('OU', 'under', 3.5, 1.6), match), 1.6);
  assert.equal(closingOdds(bet('HCP', 'away', -4.5, 2.0), match), 1.95, 'hándicap: la línea del local');
  assert.equal(closingOdds(bet('BTTS', 'no', null, 2.0), match), 2.1);
  assert.equal(closingOdds(bet('OU.pl_pts#Nikola Jokic', 'over', 27.5, 1.9), match), 1.8, 'el nombre con o sin tilde');
  assert.equal(closingOdds(bet('OU', 'over', 4.5, 2.0), match), null, 'la línea no está (se movió)');
  assert.equal(closingOdds(bet('OU', 'over', 2.5, 2.0, { source: 'betano' }), match), null);
  assert.equal(closingOdds(bet('OU.corners', 'over', 9.5, 2.0), match), null);
  assert.ok(Math.abs(clvOf({ odds: 2.0, cl: 1.9 }) - 0.0526) < 1e-3);
  assert.equal(clvOf({ odds: 2.0 }), null);
});

test('addClosing: picks, patas de combinadas y errores; lo que ya tiene cl no se toca; Core lo cuenta', () => {
  const day = {
    date: '2026-11-11',
    analyses: [
      {
        id: 'a',
        method: 'estadistico',
        created: '2026-11-11T10:00:00Z',
        events: { 'fs:abc': { id: 'fs:abc', sport: 'basketball', league: 'NBA', country: 'EE. UU.', home: 'A', away: 'B', start: 1 } },
        picks: [bet('OU', 'over', 2.5, 2.0, { level: 'baja', p: 0.55 }), bet('HCP', 'home', -4.5, 1.8, { level: 'baja', p: 0.52, cl: 1.7 })],
        combos: [{ id: 'k', source: 'apuestatotal', odds: 3, p: 0.3, status: 'won', legs: [{ ...bet('BTTS', 'yes', null, 1.75), price: 1.75 }] }],
        valuePicks: [],
      },
    ],
    errores: [bet('OU', 'under', 3.5, 1.55)],
  };
  const archive = new Map([['fs:abc', match]]);
  assert.equal(addClosing(day, archive), 3);
  assert.equal(day.analyses[0].picks[0].cl, 1.9);
  assert.equal(day.analyses[0].picks[1].cl, 1.7, 'ya tenía: no se toca');
  assert.equal(day.analyses[0].combos[0].legs[0].cl, 1.7);
  assert.equal(day.errores[0].cl, 1.6);
  assert.equal(addClosing(day, archive), 0, 'otra vez: nada nuevo');
  // Core: la cuota final va al final de la fila; CLV medio y cuántas le ganaron.
  const bets = coreBets({ [day.date]: coreEntry(day) });
  const picks = bets.filter((b) => b.origin === 'picks');
  assert.deepEqual(picks.map((b) => b.cl).sort(), [1.7, 1.9]);
  const s = coreStats(picks);
  assert.equal(s.clvN, 2);
  assert.ok(Math.abs(coreClv(s) - (2 / 1.9 - 1 + 1.8 / 1.7 - 1) / 2) < 1e-9);
  assert.equal(clvBeatOf(s), 1);
  const err = coreStats(bets.filter((b) => b.origin === 'errores'));
  assert.ok(coreClv(err) < 0, '1.55 frente a 1.60: peor que la cuota final');
  assert.equal(clvBeatOf(err), 0);
});
