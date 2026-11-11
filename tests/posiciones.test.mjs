// Posición de cada jugador del básquet (ESPN y Sofascore) y su equipo (local o visita):
// se guardan con cada apuesta de jugador, se muestran en el Historial y el Core las
// agrupa (por posición y por local / visita).
import assert from 'node:assert/strict';
import test from 'node:test';
import { boxFromSummary, teamLogs } from '../extension/sources/espn.js';
import { compactDetails, compactMatchData, expandDetails, expandMatchData } from '../docs/js/data-format.js';
import { positionOf } from '../docs/js/analysis/players.js';
import { byPlayerSide, byPosition, byStarter, coreBets, coreStats, playerBets } from '../docs/js/core.js';
import { coreEntry, dayPlayers } from '../docs/js/history.js';
import { trackedErrors } from '../docs/js/errores.js';

test('positionOf: G, F o C; las de cinco puestos y las dobles van a la primera', () => {
  assert.deepEqual(['G', 'F', 'C', 'PG', 'SG', 'SF', 'PF', 'g', 'G-F', 'F-C', 'Guard', 'Center', ' C '].map(positionOf), ['G', 'F', 'C', 'G', 'G', 'F', 'F', 'G', 'G', 'F', 'G', 'C', 'C']);
  assert.deepEqual([null, undefined, '', 'X', 'Pitcher'].map(positionOf), [null, null, null, null, null]);
});

test('ESPN: la posición sale del box score y queda en los últimos partidos del jugador', () => {
  const athlete = (id, name, pos) => ({ athlete: { id, displayName: name, shortName: name, ...(pos ? { position: { abbreviation: pos } } : {}) }, stats: ['30', '20'] });
  const summary = { boxscore: { players: [{ team: { id: '6' }, statistics: [{ names: ['MIN', 'PTS'], labels: ['MIN', 'PTS'], athletes: [athlete('1', 'A Uno', 'G'), athlete('2', 'B Dos')] }] }] } };
  const box = boxFromSummary(summary);
  assert.deepEqual(
    box[6].map((p) => [p.name, p.pos]),
    [
      ['A Uno', 'G'],
      ['B Dos', null],
    ],
  );
  const row = { min: 30, pts: 20 };
  const r = teamLogs(
    [
      { start: 200, box: { 6: [{ id: '1', name: 'A Uno', pos: 'G', row }, { id: '2', name: 'B Dos', pos: null, row }] } },
      { start: 100, box: { 6: [{ id: '1', name: 'A Uno', pos: 'F', row }, { id: '2', name: 'B Dos', pos: 'C', row }] } },
    ],
    '6',
  );
  assert.deepEqual(
    r.players.map((p) => [p.name, p.pos ?? null]),
    [
      ['A Uno', 'G'],
      ['B Dos', 'C'],
    ],
    'la del partido más reciente que la trae',
  );
});

test('formato publicado: la posición va al final y los archivos de antes se leen igual', () => {
  const players = { source: 'espn', home: { teamGames: 1, players: [{ name: 'A Uno', short: 'A. Uno', pos: 'G', out: false, games: [{ start: 1000, min: 30, pts: 20 }] }] }, away: { teamGames: 1, players: [{ name: 'B Dos', short: null, out: true, games: [] }] } };
  const c = compactDetails({ lastHome: [], lastAway: [], players }, 'basketball');
  const back = expandDetails(JSON.parse(JSON.stringify(c)));
  assert.equal(back.players.home.players[0].pos, 'G');
  assert.equal(back.players.away.players[0].pos, undefined, 'sin posición no se agrega nada');
  assert.equal(c.pl.a[1][0].length, 4, 'sin posición, la fila queda como antes');
  // Pestaña Datos: [lado, nombre, partidos, posición].
  const d = { id: 'x', sport: 'basketball', generated: 1, home: { name: 'H', last: [] }, away: { name: 'A', last: [] }, h2h: [], players: [{ side: 'home', name: 'A Uno', pos: 'C', games: [{ start: 1000, opp: 'BOS', home: true, min: 30, pts: 20 }] }, { side: 'away', name: 'B Dos', games: [] }] };
  const m = expandMatchData(JSON.parse(JSON.stringify(compactMatchData(d))));
  assert.deepEqual(
    m.players.map((p) => [p.side, p.name, p.pos ?? null, p.games.length]),
    [
      ['home', 'A Uno', 'C', 1],
      ['away', 'B Dos', null, 0],
    ],
  );
});

const ev = { id: 'fs:1', sport: 'basketball', league: 'NBA', country: 'ESTADOS UNIDOS', home: 'Detroit Pistons', away: 'Washington Wizards', start: 1 };
const bet = (market, sel, line, status, extra = {}) => ({ key: `${market}|${sel}|${line}`, eventId: 'fs:1', sport: 'basketball', start: 1, market, sel, line, label: '', status, odds: 1.8, ...extra });
const day = {
  date: '2026-11-11',
  analyses: [
    {
      id: 'a1',
      method: 'estadistico',
      created: '2026-11-11T10:00:00Z',
      events: { 'fs:1': ev },
      picks: [
        // Nuevo: con el jugador guardado.
        bet('OU.pl_pts#Cade Cunningham', 'over', 25.5, 'won', { level: 'alta', p: 0.6, pl: { side: 'home', team: 'Detroit Pistons', pos: 'G', starter: true, starts: [9, 10] } }),
        // De antes: solo los factores dicen su equipo.
        bet('OU.pl_reb#Alex Sarr', 'under', 8.5, 'lost', { level: 'baja', p: 0.55, factors: ['Alex Sarr (Washington Wizards): 7.1 rebotes por partido en sus últimos 10 (desvío 2.1) · 30 min'] }),
        bet('OU', 'over', 220.5, 'won', { level: 'baja', p: 0.55 }),
      ],
      combos: [],
      // Sin factores ni jugador guardado: lo toma del pick del mismo jugador.
      valuePicks: [bet('OU.pl_ast#Cade Cunningham', 'over', 8.5, 'lost')],
    },
  ],
  errores: [],
  // Error de cuota de un jugador sin picks ese día: sin dato.
  erroresGrid: [{ ...bet('OU.pl_3pm#Otro Jugador', 'under', 1.5, 'won'), combos: { 'all|10|media': [1, 6, 6] } }],
};

test('dayPlayers: lo guardado con la apuesta, los factores de antes y otra apuesta del mismo jugador', () => {
  const of = dayPlayers(day);
  assert.deepEqual(of(bet('OU.pl_ast#Cade Cunningham', 'over', 8.5, 'pending')), { side: 'home', team: 'Detroit Pistons', pos: 'G', starter: true, starts: [9, 10] });
  assert.deepEqual(of(bet('OU.pl_pts#Alex Sarr', 'over', 15.5, 'pending')), { side: 'away', team: 'Washington Wizards' });
  assert.equal(of(bet('OU.pl_pts#Otro Jugador', 'over', 5.5, 'pending')), null);
  assert.equal(of(bet('OU', 'over', 220.5, 'pending')), null, 'los de equipo no tienen jugador');
});

test('Core: lado y posición en las filas de jugador; por posición y por local / visita', () => {
  const entry = coreEntry(day);
  const rowOf = (market) => entry.rows.find((r) => r[3] === market);
  assert.deepEqual(rowOf('OU.pl_pts#Cade Cunningham').slice(13), ['h', 'G', 't']);
  assert.deepEqual(rowOf('OU.pl_reb#Alex Sarr').slice(13), ['a', null, null]);
  assert.deepEqual(rowOf('OU.pl_ast#Cade Cunningham').slice(9), [null, null, null, null, 'h', 'G', 't'], '"Con valor" con relleno hasta el lado');
  assert.equal(rowOf('OU').length, 13, 'las de equipo quedan como antes');
  assert.equal(rowOf('OU.pl_3pm#Otro Jugador').length, 11, 'sin dato del jugador, la fila queda como antes');

  const bets = coreBets({ [day.date]: entry });
  const players = playerBets(bets);
  assert.equal(players.length, 4);
  const cade = players.find((b) => b.market === 'OU.pl_pts#Cade Cunningham');
  assert.deepEqual([cade.player, cade.pSide, cade.pos, cade.starter], ['Cade Cunningham', 'home', 'G', true]);
  assert.deepEqual(
    byStarter(players).map((g) => [g.name, g.bets.length]),
    [
      ['Titular', 2],
      ['Sin dato de titular', 2],
    ],
  );
  assert.deepEqual(
    byPosition(players).map((g) => [g.key, g.bets.length, coreStats(g.bets).won]),
    [
      ['G', 2, 1],
      ['none', 2, 1],
    ],
  );
  assert.deepEqual(byPosition(players)[0].name, 'Base / escolta (G)');
  assert.deepEqual(
    byPlayerSide(players).map((g) => [g.name, g.bets.length]),
    [
      ['Jugador local', 2],
      ['Jugador visitante', 1],
      ['Sin dato de local o visita', 1],
    ],
  );
});

test('errores de cuota de jugador: se guardan con su lado, equipo y posición', () => {
  const e = { eventId: 'fs:1', ev: { sport: 'basketball', start: 1, home: 'Detroit Pistons', away: 'Washington Wizards' }, market: 'OU.pl_pts#Alex Sarr', sel: 'over', line: 15.5, label: '', price: 1.9, source: 'apuestatotal', kind: 'total', avg: 18, hits: 7, n: 10, z: 0.8, player: 'Alex Sarr', side: 'away', pos: 'C' };
  assert.deepEqual(trackedErrors([e])[0].pl, { side: 'away', team: 'Washington Wizards', pos: 'C' });
  assert.equal(trackedErrors([{ ...e, market: 'OU', player: null, side: null, pos: null }])[0].pl, undefined);
});

test('titular o suplente: rol habitual de sus últimos partidos (ESPN y Sofascore) y se publica', () => {
  const athlete = (id, name, starter) => ({ athlete: { id, displayName: name, shortName: name }, starter, stats: ['30', '20'] });
  const summary = { boxscore: { players: [{ team: { id: '6' }, statistics: [{ names: ['MIN', 'PTS'], labels: ['MIN', 'PTS'], athletes: [athlete('1', 'A Uno', true), athlete('2', 'B Dos', false), athlete('3', 'C Tres')] }] }] } };
  assert.deepEqual(
    boxFromSummary(summary)[6].map((p) => p.starter),
    [true, false, null],
  );
  const row = { min: 30, pts: 20 };
  const game = (start, s1, s2) => ({ start, box: { 6: [{ id: '1', name: 'A Uno', starter: s1, row }, { id: '2', name: 'B Dos', starter: s2, row }, { id: '3', name: 'C Tres', starter: null, row }] } });
  const r = teamLogs([game(300, true, false), game(200, false, true), game(100, true, false)], '6');
  assert.deepEqual(
    r.players.map((p) => [p.name, p.starter ?? null, p.starts ?? null]),
    [
      ['A Uno', true, [2, 3]],
      ['B Dos', false, [1, 3]],
      ['C Tres', null, null],
    ],
    'titular en al menos la mitad de los que jugó; sin dato, nada',
  );
  // Formato publicado: [..., posición o null, [titular, partidos]].
  const players = { source: 'espn', home: { teamGames: 3, players: [{ name: 'A Uno', short: null, starter: true, starts: [2, 3], out: false, games: [] }, { name: 'B Dos', short: null, pos: 'C', out: false, games: [] }] }, away: { teamGames: 0, players: [] } };
  const back = expandDetails(JSON.parse(JSON.stringify(compactDetails({ lastHome: [], lastAway: [], players }, 'basketball'))));
  assert.deepEqual(back.players.home.players.map((p) => [p.pos ?? null, p.starter ?? null, p.starts ?? null]), [
    [null, true, [2, 3]],
    ['C', null, null],
  ]);
});

test('betAverage: promedio del jugador y de los equipos, o lo esperado por el modelo', async () => {
  const { betAverage: a } = await import('../docs/js/history.js');
  const text = (m, f, sel) => a(m, f, sel)?.text ?? null;
  assert.equal(text('OU.pl_pa#Cade Cunningham', ['Cade Cunningham (Detroit Pistons): 30 puntos + asistencias por partido en sus últimos 10 (desvío 7.3) · 32.8 min']), 'prom. 30');
  assert.equal(text('OU.pl_3pm#AJ Dybantsa', ['AJ Dybantsa (Washington Wizards): 0.8 triples anotados por partido en sus últimos 6 (desvío 0.9) · 31.5 min']), 'prom. 0.8');
  const corners = ['Forma: x', 'córners por partido: Sabadell 5.6 (recibe 3.9) · Real Sociedad B 4.9 (recibe 4.5)'];
  assert.equal(text('OU.corners', corners), 'prom. 9.45', '(5.6 + 4.5) / 2 + (4.9 + 3.9) / 2');
  assert.equal(text('HCP.corners', ['córners por partido: Abha 3.6 (recibe 4.9) · Al-Ittihad FC 6 (recibe 3.8)'], 'home'), 'prom. dif. −1.75');
  assert.equal(text('HCP.corners', ['córners por partido: Abha 3.6 (recibe 4.9) · Al-Ittihad FC 6 (recibe 3.8)'], 'away'), 'prom. dif. +1.75', 'la del equipo elegido');
  assert.equal(text('OU', ['Esperado: 81 – 72 (total 153.1)']), 'esperado 153.1');
  assert.equal(text('OU', ['Esperado: 1.60 – 1.04 (con xG)']), 'esperado 2.64');
  assert.equal(text('HCP', ['Esperado: 1.09 – 1.52 (con xG)']), 'esperado dif. −0.43');
  assert.equal(text('ML', ['Esperado: 4.95 – 5.33']), 'esperado dif. −0.38');
  assert.equal(text('ML', ['Esperado: 4.95 – 5.33'], 'away'), 'esperado dif. +0.38');
  assert.equal(text('BTTS', ['Esperado: 1.60 – 1.04 (con xG)']), 'esperado 1.60 – 1.04');
  assert.equal(text('OU@h1', ['Esperado: 81 – 72 (total 153.1)']), null, 'el 1.er tiempo no tiene promedio en los factores');
  assert.equal(text('OU.corners@h1', corners), null);
  assert.equal(text('OU', []), null);
});

test('extensión vieja: posición y titular/suplente se completan con los datos publicados', async () => {
  const { fillPlayerInfo, playerInfoCount } = await import('../docs/js/analysis/engine.js');
  const games = [{ start: 1, min: 30, pts: 20 }];
  const fromExt = { teamGames: 10, players: [{ name: 'Trae Young', games }, { name: 'A. Nembhard', games }, { name: 'Sin Datos', games }, { name: 'Ya Completo', pos: 'C', starter: false, starts: [1, 10], games }] };
  const published = { teamGames: 10, players: [{ name: 'Trae Young', pos: 'G', starter: true, starts: [10, 10] }, { name: 'Andrew Nembhard', pos: 'G' }, { name: 'Ya Completo', pos: 'F', starter: true, starts: [9, 10] }] };
  const out = fillPlayerInfo(fromExt, published);
  assert.deepEqual(
    out.players.map((p) => [p.name, p.pos ?? null, p.starter ?? null, p.starts ?? null]),
    [
      ['Trae Young', 'G', true, [10, 10]],
      ['A. Nembhard', 'G', null, null],
      ['Sin Datos', null, null, null],
      ['Ya Completo', 'C', false, [1, 10]],
    ],
    'por nombre; lo que ya trae la extensión no se pisa',
  );
  assert.equal(out.players[0].games, games, 'los partidos son los de la extensión');
  assert.equal(fillPlayerInfo(fromExt, null), fromExt, 'sin datos publicados queda igual');
  assert.deepEqual(playerInfoCount({ home: out, away: { players: [] } }), { n: 4, pos: 3, starts: 2 });
});
