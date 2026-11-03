import assert from 'node:assert/strict';
import test from 'node:test';
import { PERIOD_FIELDS, periodStats } from '../extension/sources/espn.js';
import { compactMatchData, expandMatchData, QUARTER_FIELDS } from '../docs/js/data-format.js';
import * as D from '../docs/js/datos.js';

const athlete = (id, displayName) => ({ athlete: { id, displayName } });
const play = (period, type, text, ids, extra = {}) => ({ period: { number: period }, type: { text: type }, text, participants: ids.map((id) => ({ athlete: { id } })), shootingPlay: false, scoringPlay: false, scoreValue: 0, pointsAttempted: 0, ...extra });
const shot = (period, text, ids, pa, made) => play(period, 'Jump Shot', text, ids, { shootingPlay: true, scoringPlay: made, scoreValue: made ? pa : 0, pointsAttempted: pa });
const summary = {
  boxscore: { players: [{ statistics: [{ athletes: [athlete('1', 'Ana Uno'), athlete('2', 'Beto Dos')] }] }, { statistics: [{ athletes: [athlete('3', 'Ciro Tres'), athlete('4', 'Dani Cuatro')] }] }] },
  plays: [
    shot(1, 'Ana Uno makes 24-foot three point jumper (Beto Dos assists)', ['1', '2'], 3, true),
    shot(1, 'Beto Dos misses 12-foot jumper', ['2'], 2, false),
    play(1, 'Offensive Rebound', 'Beto Dos offensive rebound', ['2']),
    shot(1, 'Ciro Tres blocks Beto Dos \'s layup', ['2', '3'], 2, false),
    play(1, 'Defensive Rebound', 'Dani Cuatro defensive rebound', ['4']),
    play(1, 'Offensive Rebound', 'Celtics offensive team rebound', []),
    play(1, 'Free Throw - 1 of 2', 'Ciro Tres makes free throw 1 of 2', ['3'], { shootingPlay: true, scoringPlay: true, scoreValue: 1, pointsAttempted: 1 }),
    play(1, 'Free Throw - 2 of 2', 'Ciro Tres misses free throw 2 of 2', ['3'], { shootingPlay: true, pointsAttempted: 1 }),
    play(1, 'Bad Pass\nTurnover', 'Dani Cuatro bad pass turnover (Ana Uno steals)', ['4', '1']),
    play(1, 'Heave Jump Shot', 'Dani Cuatro misses heave jump shot', ['4'], { shootingPlay: true, pointsAttempted: 3 }),
    shot(2, 'Ana Uno makes 2-foot layup', ['1'], 2, true),
  ],
};

test('primer cuarto de cada jugador, de la jugada a jugada', () => {
  const q1 = periodStats(summary, 1);
  const pick = (name, ...f) => f.map((x) => q1[name][x]);
  assert.deepEqual(pick('Ana Uno', 'pts', 'fgm', 'fga', 'tpm', 'tpa', 'stl'), [3, 1, 1, 1, 1, 1]);
  assert.deepEqual(pick('Beto Dos', 'pts', 'fga', 'ast', 'reb', 'oreb'), [0, 2, 1, 1, 1]);
  assert.deepEqual(pick('Ciro Tres', 'pts', 'ftm', 'fta', 'blk'), [1, 1, 2, 1]);
  // El tiro desde lejos al terminar el cuarto (heave) fallado no cuenta como intento.
  assert.deepEqual(pick('Dani Cuatro', 'reb', 'dreb', 'tov', 'fga', 'tpa'), [1, 1, 1, 0, 0]);
  // El partido entero suma el 2.º cuarto; sin jugada a jugada, null.
  assert.equal(periodStats(summary, null)['Ana Uno'].pts, 5);
  assert.equal(periodStats({ boxscore: summary.boxscore }), null);
  assert.deepEqual(PERIOD_FIELDS, QUARTER_FIELDS);
});

test('el 1.er cuarto viaja con cada partido del jugador y se grafica aparte', () => {
  const game = (i, pts, q1) => ({ start: Date.UTC(2026, 9, 30 - i), opp: 'BOS', home: i % 2 === 0, min: 30, pts, reb: 5, ast: 3, tpm: 1, stl: 1, blk: 0, tov: 2, oreb: 1, dreb: 4, ftm: 2, fgm: 7, fga: 15, tpa: 4, fta: 3, ...(q1 ? { q1 } : {}) });
  const q = (pts) => ({ pts, reb: 1, ast: 2, tpm: 0, stl: 0, blk: 0, tov: 0, oreb: 0, dreb: 1, ftm: 0, fgm: 3, fga: 6, tpa: 1, fta: 0 });
  const d = expandMatchData(compactMatchData({ id: 'fs:x', sport: 'basketball', home: { name: 'A', last: [] }, away: { name: 'B', last: [] }, h2h: [], players: [{ side: 'home', name: 'Ana Uno', games: [game(0, 20, q(6)), game(1, 15, null), game(2, 30, q(9))] }] }));
  const games = d.players[0].games;
  assert.deepEqual(games.map((g) => g.q1?.pts ?? null), [6, null, 9]);
  assert.equal(games[0].pts, 20, 'lo del partido no cambia');
  assert.deepEqual(D.playerSeries(games, 'pl_pts', { quarter: true }).map((x) => x.value), [9, 6], 'sin el partido que no lo tiene');
  assert.deepEqual(D.playerSeries(games, 'pl_pra', { quarter: true }).map((x) => x.value), [12, 9]);
  assert.deepEqual(D.playerSeries(games, 'min', { quarter: true }), [], 'sin minutos');
  assert.deepEqual(D.playerSeries(games, 'pl_pts').map((x) => x.value), [30, 15, 20]);
});
