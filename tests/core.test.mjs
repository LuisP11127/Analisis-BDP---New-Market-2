import assert from 'node:assert/strict';
import test from 'node:test';
import { byLeague, byLine, byRepeat, byType, coreBets, coreStats, hitOf, lineLabel, lineName, MAX_LINES, roiOf, sideRows } from '../docs/js/core.js';
import { coreEntry, coreSig, daySummary } from '../docs/js/history.js';

const ev = (id, sport, league, country) => ({ id, sport, league, country, home: 'A', away: 'B', start: 1 });
const bet = (eventId, sport, market, sel, line, status, odds, extra = {}) => ({ key: `${market}|${sel}|${line ?? ''}`, eventId, sport, start: 1, market, sel, line, label: '', status, odds, ...extra });

const day = {
  date: '2026-10-25',
  analyses: [
    {
      id: 'a1',
      method: 'estadistico',
      created: '2026-10-25T10:00:00Z',
      events: { 'fs:1': ev('fs:1', 'football', 'Liga 1 - Clausura', 'PERÚ'), 'fs:2': ev('fs:2', 'basketball', 'NBA', 'ESTADOS UNIDOS') },
      picks: [bet('fs:1', 'football', 'OU', 'over', 2.5, 'won', 1.9, { level: 'alta' }), bet('fs:2', 'basketball', 'HCP', 'away', 3.5, 'lost', 1.85, { level: 'baja' })],
      combos: [],
      valuePicks: [bet('fs:1', 'football', 'OU', 'under', 2.5, 'lost', 2.4)],
    },
    {
      id: 'a2',
      method: 'red_neuronal',
      created: '2026-10-25T10:00:01Z',
      events: {},
      // El mismo pick en el otro método: cuenta una vez en los picks.
      picks: [bet('fs:1', 'football', 'OU', 'over', 2.5, 'won', 1.9, { level: 'moderada' })],
      combos: [],
    },
  ],
  // Error de cuota que también es pick: cuenta en los dos orígenes.
  errores: [bet('fs:1', 'football', 'OU', 'over', 2.5, 'won', 1.95, { settings: { venue: 'all', n: 10, level: 'media' } })],
  erroresGrid: [
    bet('fs:1', 'football', 'OU', 'over', 2.5, 'won', 1.95, { combos: { 'all|5|baja': [], 'all|10|baja': [], 'all|10|media': [], 'split|5|baja': [] } }),
    // Solo con Local/Visita: no entra.
    bet('fs:1', 'football', 'BTTS', 'yes', null, 'won', 1.8, { combos: { 'split|10|media': [] } }),
  ],
};

test('coreEntry: una fila por apuesta y origen, con la liga sin la fase y las repeticiones', () => {
  const entry = coreEntry(day);
  assert.equal(entry.sig, coreSig(daySummary(day)));
  assert.deepEqual(entry.leagues, [['PERÚ', 'Liga 1'], ['ESTADOS UNIDOS', 'NBA']]);
  assert.deepEqual(
    entry.rows.map((r) => r.slice(0, 7).concat(r.slice(9))),
    [
      [0, 0, 'fs:1', 'OU', 'over', 2.5, 'w'],
      [0, 1, 'fs:2', 'HCP', 'away', 3.5, 'l'],
      [1, 0, 'fs:1', 'OU', 'under', 2.5, 'l'],
      [2, 0, 'fs:1', 'OU', 'over', 2.5, 'w', 2, 2],
    ],
  );
});

test('coreBets y agrupaciones: global, por origen, liga, línea y repeticiones', () => {
  const later = { ...day, date: '2026-10-26' };
  const days = { '2026-10-25': coreEntry(day), '2026-10-26': coreEntry(later) };
  // La misma apuesta guardada en dos días cuenta una vez con todos los días.
  const all = coreBets(days);
  assert.equal(all.length, 4);
  assert.equal(coreBets(days, { date: '2026-10-26' }).length, 4);
  const s = coreStats(all);
  assert.deepEqual([s.won, s.lost, s.staked], [2, 2, 4]);
  assert.equal(hitOf(s), 0.5);
  assert.ok(Math.abs(roiOf(s) - (0.9 + 0.95 - 2) / 4) < 1e-9);
  assert.deepEqual(byType(all).map((t) => [t.name, t.bets.length]), [['Goles totales Más/Menos', 3], ['Hándicap', 1]]);
  assert.deepEqual(byLeague(all).map((g) => [g.league, g.bets.length]), [['Liga 1', 3], ['NBA', 1]]);
  assert.equal(coreBets(days, { sport: 'basketball' }).length, 1);
  const err = coreBets(days, { origin: 'errores' });
  assert.deepEqual(byRepeat(err, 'rn').rows.map((r) => r.bets.length), [0, 1, 0]);
  assert.deepEqual(byRepeat(err, 'rl').rows.map((r) => r.bets.length), [0, 1, 0]);
});

test('lineName y byLine: la línea de la visita en los hándicaps es la contraria', () => {
  assert.equal(lineName('OU', 'over', 2.5), 'Más 2.5');
  assert.equal(lineName('HCP', 'home', -0.5), 'Local −0.5');
  assert.equal(lineName('HCP', 'away', -3.5), 'Visita +3.5');
  assert.equal(lineName('BTTS', 'yes', null), 'Sí');
  const b = (sel, line) => ({ market: 'HCP', sel, line });
  assert.deepEqual(byLine([b('away', 2.5), b('away', -3.5), b('home', 1.5), b('home', -1.5)]).map((g) => g.name), ['Local −1.5', 'Local +1.5', 'Visita −2.5', 'Visita +3.5']);
});

test('sideRows: los dos lados en columnas, cada liga con sus líneas y rangos si son muchas', () => {
  const b = (league, sel, line, status) => ({ market: 'OU', sel, line, status, odds: 1.9, country: 'X', league });
  const bets = [b('A', 'over', 2.5, 'won'), b('A', 'under', 2.5, 'lost'), b('A', 'over', 3.5, 'won'), b('B', 'under', 2.5, 'won')];
  const { pair, leagues } = sideRows(bets);
  assert.deepEqual(pair, ['over', 'under']);
  assert.deepEqual(leagues.map((g) => [g.league, g.lines.map((l) => [l.name, l.bets.length])]), [['A', [['2.5', 2], ['3.5', 1]]], ['B', [['2.5', 1]]]]);
  // Más de MAX_LINES líneas: rangos (hasta MAX_LINES filas); separadas, una por línea.
  const many = Array.from({ length: 20 }, (_, i) => b('A', 'over', i + 0.5, 'won'));
  const grouped = sideRows(many).leagues[0];
  assert.ok(grouped.groupable && grouped.lines.length <= MAX_LINES && grouped.lines[0].name === '0.5 a 2.5');
  assert.equal(sideRows(many, { split: true }).leagues[0].lines.length, 20);
  assert.equal(lineLabel('HCP', -0.5), 'L −0.5 / V +0.5');
  assert.deepEqual(sideRows([{ market: 'BTTS', sel: 'no', line: null, status: 'won', league: 'A', country: '' }]).pair, ['yes', 'no']);
});
