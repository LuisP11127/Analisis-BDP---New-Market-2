import assert from 'node:assert/strict';
import test from 'node:test';
import { byEdge, byLeague, byPair, byProb, byRepeat, bySide, byType, coreBets, coreStats, hitOf, lineLabel, MAX_LINES, probBets, probOf, probStats, roiOf, sideRows } from '../docs/js/core.js';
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
      picks: [bet('fs:1', 'football', 'OU', 'over', 2.5, 'won', 1.9, { level: 'alta', p: 0.62 }), bet('fs:2', 'basketball', 'HCP', 'away', 3.5, 'lost', 1.85, { level: 'baja', p: 0.5512 })],
      combos: [],
      valuePicks: [bet('fs:1', 'football', 'OU', 'under', 2.5, 'lost', 2.4)],
    },
    {
      id: 'a2',
      method: 'red_neuronal',
      created: '2026-10-25T10:00:01Z',
      events: {},
      // El mismo pick en el otro método: cuenta una vez en los picks.
      picks: [bet('fs:1', 'football', 'OU', 'over', 2.5, 'won', 1.9, { level: 'moderada', p: 0.6 })],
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
      // Picks: el % del estadístico y el de la red neuronal (null si no la mandó).
      [0, 0, 'fs:1', 'OU', 'over', 2.5, 'w', null, null, 0.62, 0.6],
      [0, 1, 'fs:2', 'HCP', 'away', 3.5, 'l', null, null, 0.551, null],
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

test('% de la apuesta: el % de cada método, grupos de 5 puntos o de a uno, modelo frente a la casa', () => {
  const days = { '2026-10-25': coreEntry(day) };
  const all = coreBets(days);
  // Solo los picks (ni "Con valor" ni errores de cuota); en "Ambos", el promedio de los dos métodos.
  assert.deepEqual(probBets(all).map((b) => [b.market, Math.round(b.prob * 1000) / 1000]), [['OU', 0.61], ['HCP', 0.551]]);
  assert.deepEqual(probBets(all, 'red_neuronal').map((b) => b.market), ['OU']);
  assert.equal(probOf({ pE: 0.7, pR: null }, 'ambos'), 0.7);
  const b = (prob, status, odds = 1.9, sel = 'over') => ({ prob, status, odds, sel });
  const bets = [b(0.52, 'won'), b(0.531, 'lost'), b(0.58, 'half_won'), b(0.71, 'lost'), b(0.6, 'pending')];
  assert.deepEqual(byProb(bets).map((g) => [g.name, g.bets.length]), [['50–55%', 2], ['55–60%', 1], ['60–65%', 1], ['70–75%', 1]]);
  assert.deepEqual(byProb(bets, 'punto').map((g) => g.name), ['52%', '53%', '58%', '60%', '71%']);
  const s = probStats(bets);
  assert.deepEqual([s.n, s.won, s.lost, s.pending], [4, 2, 2, 1]);
  assert.ok(Math.abs(s.model - (0.52 + 0.531 + 0.58 + 0.71) / 4) < 1e-9 && s.real === 0.5 && Math.abs(s.diff - (0.5 - s.model)) < 1e-9);
  assert.ok(Math.abs(s.house - 1 / 1.9) < 1e-9);
  // Cuota 1.9 → la casa 52.6%: 0.52 queda debajo; 0.531, medio punto encima; 0.71, más de 10.
  assert.deepEqual(byEdge(bets).map((g) => [g.name, g.bets.length]), [
    ['La casa da hasta 5 puntos más', 1],
    ['El modelo da 0 a 2 puntos más', 1],
    ['El modelo da 5 a 10 puntos más', 2],
    ['El modelo da 10 puntos o más', 1],
  ]);
  assert.deepEqual(bySide([b(0.5, 'won', 1.9, 'under'), b(0.5, 'won')]).map((g) => g.name), ['Más', 'Menos']);
});

test('byPair: Más/Menos, Sí/No y Local/Visita juntos para ponerlos lado a lado', () => {
  const b = (sel) => ({ sel, prob: 0.55, status: 'won', odds: 1.9 });
  const pairs = byPair([b('under'), b('over'), b('home'), b('draw'), b('yes')]);
  assert.deepEqual(pairs.map((g) => [g.name, g.bets.length]), [['Más / Menos', 2], ['Sí / No', 1], ['Local / Visita', 1]]);
});

test('Core: con los dos lados del mismo pick cuenta el de mayor %; con valor y errores de cuota no se tocan', async () => {
  const { oneSidePerPick } = await import('../docs/js/core.js');
  const b = (origin, sel, p, line = 2.5, eventId = 'e1') => ({ origin, eventId, market: 'OU', sel, line, pE: p });
  const prob = (x) => x.pE;
  const keep = (list) => oneSidePerPick(list, prob).map((x) => `${x.origin}:${x.sel}:${x.line}`);
  // Más 55% (de un método) frente a Menos 53% (del otro): queda el Más.
  assert.deepEqual(keep([b('picks', 'over', 0.55), b('picks', 'under', 0.53)]), ['picks:over:2.5']);
  // Otra línea u otro partido no compiten; con el mismo %, los dos.
  assert.deepEqual(keep([b('picks', 'over', 0.55), b('picks', 'under', 0.6, 3.5), b('picks', 'under', 0.53, 2.5, 'e2')]).length, 3);
  assert.deepEqual(keep([b('picks', 'over', 0.5), b('picks', 'under', 0.5)]).length, 2);
  // "Con valor" y errores de cuota del otro lado: quedan todos.
  assert.deepEqual(keep([b('picks', 'over', 0.55), b('valor', 'under', 0.6), b('errores', 'under', null)]), ['picks:over:2.5', 'valor:under:2.5', 'errores:under:2.5']);
});
