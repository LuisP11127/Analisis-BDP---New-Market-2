import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { firstHalfPoints, parseFsIncidents } from '../docs/js/analysis/records.js';
import { compactMatchData, compactMatchStats, expandMatchData } from '../docs/js/data-format.js';
import * as D from '../docs/js/datos.js';

test('puntos del 1.er tiempo: los dos primeros cuartos del resumen (o la primera mitad)', () => {
  const sui = fs.readFileSync(new URL('./fixtures/flashscore/basquet-sui.txt', import.meta.url), 'utf8');
  assert.deepEqual(firstHalfPoints(parseFsIncidents(sui, 'basketball')), [41, 40]);
  assert.deepEqual(firstHalfPoints({ per: [[38, 35], [40, 41]], labels: ['1ª Mitad', '2ª Mitad'] }), [38, 35]);
  assert.equal(firstHalfPoints({ per: [[20, 18]], labels: ['1er Cuarto'] }), null, 'falta el 2.º cuarto');
  assert.equal(firstHalfPoints({ per: [['X', 18], [20, 20]], labels: ['1er Cuarto', '2º Cuarto'] }), null);
});

test('pestaña Datos: puntos y hándicap del 1.er tiempo de cada partido del equipo', () => {
  // Visita en ese partido: se da vuelta (a favor primero), como las demás estadísticas.
  const stats = compactMatchStats({ points: { h1: [41, 40] }, reb: { ft: [40, 45] } }, true);
  assert.deepEqual(stats.p1, [40, 41]);
  const d = expandMatchData(compactMatchData({ id: 'fs:x', sport: 'basketball', home: { name: 'A', last: [{ start: 0, home: false, opp: 'B', gf: 100, ga: 98, stats }] }, away: { name: 'C', last: [] }, h2h: [] }));
  const m = d.home.last[0];
  const total = D.statById('basketball', 'points_h1');
  const hcp = D.statById('basketball', 'hcp_h1');
  assert.equal(D.valueOf(total.of(m), 'total'), 81);
  assert.equal(total.market, 'OU@h1');
  assert.equal(hcp.who, 'diff');
  assert.equal(D.valueOf(hcp.of(m), hcp.who), -1);
  // El resumen de equipos no los repite.
  assert.deepEqual(D.statsOf('basketball').filter((s) => s.summary === false).map((s) => s.id), ['points_h1', 'hcp_h1']);
});

test('jugador de local o de visita: de sus últimos 20', () => {
  const games = Array.from({ length: 24 }, (_, i) => ({ start: -i, opp: i === 22 ? 'BOS' : 'X', home: i % 2 === 0, pts: i }));
  const player = { name: 'P', side: 'home', games };
  const home = D.playerGames(player, { venue: 'home' });
  assert.equal(home.length, 10);
  assert.ok(home.every((g) => g.home));
  assert.deepEqual(D.playerGames(player, { venue: 'away' }).map((g) => g.pts), [1, 3, 5, 7, 9, 11, 13, 15, 17, 19]);
  // Sin elegir, lo de siempre.
  assert.equal(D.playerGames(player, { n: 5 }).length, 5);
  assert.deepEqual(D.playerGames(player, { vs: 'BOS' }).map((g) => g.pts), [22]);
});
