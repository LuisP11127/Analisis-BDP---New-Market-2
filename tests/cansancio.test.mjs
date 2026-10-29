import assert from 'node:assert/strict';
import test from 'node:test';
import { fatigueBets, fatigueOf, fatigueText, restDays } from '../docs/js/analysis/cansancio.js';
import { daySummary } from '../docs/js/history.js';

const DAY = 86400000;
const start = Date.parse('2026-10-29T23:30:00Z');
const nba = { id: 'fs:n1', sport: 'basketball', start, tournament: { name: 'NBA' }, category: { name: 'EE. UU.' }, home: { name: 'Boston Celtics' }, away: { name: 'Brooklyn Nets' } };
const games = (...days) => days.map((d) => ({ start: start - d * DAY }));

test('días de descanso: desde el último partido (1 = jugó ayer)', () => {
  assert.equal(restDays(games(1, 3, 5), start), 1);
  assert.equal(restDays(games(3, 5), start), 3);
  assert.equal(restDays([], start), null);
  // El partido de hoy mismo (o uno sin hora) no cuenta.
  assert.equal(restDays([{ start }, { start: null }, ...games(2)], start), 2);
});

test('se marca solo en la NBA, con el local que jugó ayer y la visita descansada (2+ días)', () => {
  assert.deepEqual(fatigueOf(nba, { lastHome: games(1, 2), lastAway: games(3, 4) }), { home: 1, away: 3, flag: true });
  assert.equal(fatigueOf(nba, { lastHome: games(1), lastAway: games(2) }).flag, false, 'la visita descansó 1 día');
  assert.equal(fatigueOf(nba, { lastHome: games(2), lastAway: games(4) }).flag, false, 'el local no jugó ayer');
  assert.equal(fatigueOf(nba, { lastHome: games(1), lastAway: games(12) }).flag, false, 'parón o inicio de temporada');
  assert.equal(fatigueOf({ ...nba, tournament: { name: 'Euroleague' }, category: { name: 'Europa' } }, { lastHome: games(1), lastAway: games(3) }), null);
  assert.equal(fatigueText({ home: 1, away: 3 }), 'el local jugó ayer y la visita descansó 2 días');
});

test('las dos apuestas a seguir: Más del total y la visita en el hándicap de Apuesta Total (cuota 1.50 o más)', () => {
  const lines = [
    { market: 'OU', sel: 'over', line: 224.5, source: 'apuestatotal', price: 1.9, label: 'Más de 224.5 puntos' },
    { market: 'OU', sel: 'under', line: 224.5, source: 'apuestatotal', price: 1.9, label: 'Menos de 224.5 puntos' },
    { market: 'HCP', sel: 'away', line: -6.5, source: 'apuestatotal', price: 1.92, label: 'Brooklyn Nets +6.5 (hándicap)' },
    { market: 'OU', sel: 'over', line: 223.5, source: 'betano', price: 1.95, label: 'Más de 223.5 puntos' },
  ];
  const info = { home: 'Boston Celtics', away: 'Brooklyn Nets', url: null };
  const bets = fatigueBets(nba, info, lines, { home: 1, away: 3 });
  assert.deepEqual(bets.map((b) => [b.key, b.odds, b.status, b.match]), [
    ['OU|over|224.5', 1.9, 'pending', 'Boston Celtics vs Brooklyn Nets'],
    ['HCP|away|-6.5', 1.92, 'pending', 'Boston Celtics vs Brooklyn Nets'],
  ]);
  // Cuota baja: no se sigue.
  assert.deepEqual(fatigueBets(nba, info, [{ ...lines[0], price: 1.4 }], { home: 1, away: 3 }), []);
});

test('el resumen del día las cuenta aparte, por apuesta', () => {
  const s = daySummary({
    date: '2026-10-29',
    analyses: [],
    cansancio: [
      { market: 'OU', sel: 'over', status: 'won', odds: 1.9, sport: 'basketball' },
      { market: 'HCP', sel: 'away', status: 'lost', odds: 1.92, sport: 'basketball' },
      { market: 'OU', sel: 'over', status: 'pending', odds: 1.88, sport: 'basketball' },
    ],
  });
  assert.equal(s.cansancio.n, 3);
  assert.equal(s.cansancio.won, 1);
  assert.equal(s.cansancio.byMarket.OU.n, 2);
  assert.equal(s.cansancio.byMarket.HCP.lost, 1);
  assert.equal(s.n, 0, 'no suman a los picks');
});
