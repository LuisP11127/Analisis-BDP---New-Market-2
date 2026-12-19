// Archivo diario: la última cuota de Apuesta Total de cada partido antes de que empiece
// y, al día siguiente, el partido terminado con sus estadísticas, en el formato de los
// históricos (data/historico/flashscore).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'archivo-'));
process.chdir(dir); // la caché (.cache/archivo-cuotas) queda en una carpeta de prueba
const { archiveMatch, archivePath, mergeMatches, modelK, needsDetail, oddsK, readOdds, saveConsensus, saveModel, saveOdds } = await import('../scripts/historico/archivo.mjs');

const o = (market, sel, line, price, group) => ({ source: 'apuestatotal', market, sel, line, price, group });
const offers = [
  o('OU', 'over', 2.5, 1.81, 'apuestatotal|Total de goles asiático|2.5'),
  o('OU', 'under', 2.5, 1.87, 'apuestatotal|Total de goles asiático|2.5'),
  o('OU', 'over', 1.5, 1.25, 'apuestatotal|Total de goles|1.5'),
  o('OU', 'under', 1.5, 3.39, 'apuestatotal|Total de goles|1.5'),
  o('OU', 'over', 2.5, 1.8, 'apuestatotal|Total de goles|2.5'),
  o('OU', 'under', 2.5, 1.86, 'apuestatotal|Total de goles|2.5'),
  o('HCP.corners', 'home', 0.5, 1.76, 'apuestatotal|Hándicap asiático tiros de esquina|0.5'),
  o('HCP.corners', 'away', 0.5, 1.72, 'apuestatotal|Hándicap asiático tiros de esquina|0.5'),
  o('BTTS', 'yes', null, 1.69, 'apuestatotal|Ambos equipos anotan|'),
  o('BTTS', 'no', null, 2.05, 'apuestatotal|Ambos equipos anotan|'),
  // Un lado solo (sin su contrario) no va.
  o('OU.cards', 'over', 4.5, 1.9, 'apuestatotal|Total de tarjetas|4.5'),
];

test('cuotas: cada línea con sus dos lados, en el orden de los históricos', () => {
  assert.deepEqual(oddsK(offers), {
    OU: [
      [1.5, 1.25, 3.39],
      [2.5, 1.81, 1.87],
    ],
    'HCP.corners': [[0.5, 1.76, 1.72]],
    BTTS: [[null, 1.69, 2.05]],
  });
  // Jugadores y ganador del béisbol.
  assert.deepEqual(oddsK([o('OU.pl_pts#LeBron James', 'over', 24.5, 1.85), o('OU.pl_pts#LeBron James', 'under', 24.5, 1.95), o('ML', 'home', null, 1.65), o('ML', 'away', null, 2.31)]), {
    'OU.pl_pts#LeBron James': [[24.5, 1.85, 1.95]],
    ML: [[null, 1.65, 2.31]],
  });
});

test('cuotas: se pisan en cada corrida mientras el partido está por jugarse', async () => {
  assert.equal(await saveOdds('2026-10-18', [['fs:a', offers]], Date.UTC(2026, 9, 18, 15)), 1);
  await saveOdds('2026-10-18', [['fs:b', offers.slice(8, 10)]], Date.UTC(2026, 9, 18, 16));
  // La siguiente corrida, con otra cuota de "a" (b ya empezó: no viene y queda la de antes).
  await saveOdds('2026-10-18', [['fs:a', offers.slice(0, 2).map((x) => ({ ...x, price: x.sel === 'over' ? 1.91 : 1.97 }))]], Date.UTC(2026, 9, 18, 17));
  const saved = await readOdds('2026-10-18');
  // Los mercados que faltaron en esa lectura (córners, ambos anotan) se quedan con la cuota anterior y su hora.
  assert.deepEqual(saved['fs:a'].slice(0, 4), [
    Date.UTC(2026, 9, 18, 17) / 1000,
    { OU: [[2.5, 1.91, 1.97]], 'HCP.corners': [[0.5, 1.76, 1.72]], BTTS: [[null, 1.69, 2.05]] },
    { 'HCP.corners': Date.UTC(2026, 9, 18, 15) / 1000, BTTS: Date.UTC(2026, 9, 18, 15) / 1000 },
    null,
  ]);
  // La primera cuota de cada línea queda (la de las 15:00), aunque después cambie.
  assert.deepEqual(saved['fs:a'][4], { a: Date.UTC(2026, 9, 18, 15) / 1000, k: { OU: [[1.5, 1.25, 3.39], [2.5, 1.81, 1.87]], 'HCP.corners': [[0.5, 1.76, 1.72]], BTTS: [[null, 1.69, 2.05]] } });
  assert.deepEqual(saved['fs:b'][1], { BTTS: [[null, 1.69, 2.05]] });
  assert.deepEqual(await readOdds('2026-10-19'), {});
  // Si vuelven, vale la nueva y deja de estar en kt.
  await saveOdds('2026-10-18', [['fs:a', offers.slice(8, 10)]], Date.UTC(2026, 9, 18, 18));
  const again = (await readOdds('2026-10-18'))['fs:a'];
  assert.deepEqual(again[2], { OU: Date.UTC(2026, 9, 18, 17) / 1000, 'HCP.corners': Date.UTC(2026, 9, 18, 15) / 1000 });
  const m = archiveMatch(ev('football'), { per: [[1, 0], [1, 1]], odds: again });
  assert.equal(m.kt['HCP.corners'], Date.UTC(2026, 9, 18, 15) / 1000);
  // En el archivo, la primera cuota solo de las líneas que se movieron (el Más/Menos).
  assert.deepEqual([m.k0, m.ka0], [{ OU: [[2.5, 1.81, 1.87]] }, Date.UTC(2026, 9, 18, 15) / 1000]);
});

test('cuotas: primera cuota de cada línea y las que se movieron', async () => {
  const { openingK, movedK } = await import('../scripts/historico/archivo.mjs');
  const o1 = openingK(null, { OU: [[2.5, 1.9, 1.9]] }, 100);
  const o2 = openingK(o1, { OU: [[2.5, 1.8, 2.0], [3.5, 2.5, 1.5]] }, 200);
  assert.deepEqual(o2, { a: 100, k: { OU: [[2.5, 1.9, 1.9], [3.5, 2.5, 1.5]] } }, 'la 2.5 queda con la de las 100; la 3.5 es nueva');
  assert.deepEqual(movedK(o2.k, { OU: [[2.5, 1.8, 2.0], [3.5, 2.5, 1.5]] }), { OU: [[2.5, 1.9, 1.9]] });
  assert.equal(movedK(o2.k, { OU: [[2.5, 1.9, 1.9]] }), null);
});

const ev = (sport, extra = {}) => ({
  id: 'fs:abc',
  sport,
  start: Date.UTC(2026, 9, 17, 20),
  state: 'finalizado',
  tournament: { id: 'x', name: 'Liga 1' },
  category: { name: 'Perú' },
  home: { id: 'h1', name: 'Alianza Lima' },
  away: { id: 'a1', name: 'Sporting Cristal' },
  score: { home: 2, away: 1 },
  ...extra,
});

test('fútbol: marcador, tiempos, estadísticas y cuotas como en los históricos', () => {
  const stats = { corners: { ft: [6, 3], h1: [4, 1] }, yellows: { ft: [2, 3] }, reds: { ft: [0, 1] }, shots: { ft: [14, 9] }, shots_on: { ft: [5, 2] }, fouls: { ft: [12, 15] }, possession: { ft: [55, 45] }, cards: { ft: [2, 4] } };
  const m = archiveMatch(ev('football'), { per: [[1, 0], [1, 1]], stats, odds: [1792270800, { OU: [[2.5, 1.8, 1.86]] }] });
  assert.deepEqual(m, {
    id: 'fs:abc',
    t: Date.UTC(2026, 9, 17, 20) / 1000,
    l: ['Perú', 'Liga 1'],
    h: ['h1', 'Alianza Lima'],
    a: ['a1', 'Sporting Cristal'],
    g: [2, 1],
    st: 'FT',
    ls: [[1, 0], [1, 1]],
    s: { c: [6, 3], y: [2, 3], r: [0, 1], s: [14, 9], t: [5, 2], f: [12, 15], p: [55, 45] },
    c1: [4, 1, 5],
    k: { OU: [[2.5, 1.8, 1.86]] },
    ka: 1792270800,
  });
  // Sin la fila de rojas (no hubo): 0 y 0, como las cuenta la página.
  assert.deepEqual(archiveMatch(ev('football'), { per: [[1, 0], [1, 1]], stats: { yellows: { ft: [1, 2] } } }).s, { y: [1, 2], r: [0, 0] });
  // Con prórroga: más de dos periodos. Sin los tiempos no se sabe: no va.
  assert.equal(archiveMatch(ev('football'), { per: [[1, 1], [0, 0], [0, 1], [0, 0]] }).st, 'AET');
  assert.equal(archiveMatch(ev('football'), { per: null }), null);
  // Sin terminar o sin marcador, nada.
  assert.equal(archiveMatch(ev('football', { state: 'aplazado' })), null);
  assert.equal(archiveMatch(ev('football', { score: null })), null);
});

test('básquet: cuartos de cada equipo y jugadores (cada equipo por su nombre)', () => {
  const players = [
    { team: 'Sporting Cristal', players: [{ id: 'p2', name: 'Visita Uno', min: 30, pts: 20, reb: 5, ast: 3 }] },
    { team: 'Alianza Lima', players: [{ id: 'p1', name: 'Local Uno', min: 34.5, pts: 25, reb: 10, ast: 7, tpm: 3 }, { id: 'p3', name: 'No jugó', min: 0 }] },
  ];
  const m = archiveMatch(ev('basketball', { score: { home: 101, away: 99 } }), { per: [[25, 20], [26, 30], [25, 24], [25, 25]], players });
  assert.deepEqual(m.q, [[25, 26, 25, 25], [20, 30, 24, 25]]);
  assert.deepEqual(m.p[0][0].slice(0, 7), ['fs:p1', 'Local Uno', null, 34.5, 25, 10, 7]);
  assert.equal(m.p[0].length, 1, 'sin minutos no jugó');
  assert.deepEqual(m.p[1][0].slice(0, 4), ['fs:p2', 'Visita Uno', null, 30]);
});

test('el día: se suman los que terminaron tarde y se completa lo que faltaba, sin cambiar lo guardado', () => {
  const a = { id: 'a', t: 1, g: [1, 0], k: { OU: [] } };
  const b = { id: 'b', t: 2, g: [0, 0] };
  const { matches, added, completed } = mergeMatches([a, b], [{ ...a, g: [9, 9], s: { c: [1, 1] } }, b, { id: 'c', t: 0, g: [2, 2] }]);
  assert.deepEqual([added, completed], [1, 1]);
  assert.deepEqual(matches.map((m) => m.id), ['c', 'a', 'b']);
  assert.deepEqual(matches[1], { id: 'a', t: 1, g: [1, 0], k: { OU: [] }, s: { c: [1, 1] } }, 'el marcador guardado no cambia; se suman las estadísticas');
  assert.deepEqual(mergeMatches([a], [a]), { matches: [a], added: 0, completed: 0 });
  // Dentro de las estadísticas y de los jugadores también: se suma lo que faltaba.
  const partial = { ...a, s: { y: [1, 2], r: [0, 0] } };
  const fuller = mergeMatches([partial], [{ ...a, s: { y: [3, 3], r: [0, 0], c: [5, 4], s: [10, 8], t: [3, 2] }, c1: [2, 2, 4] }]).matches[0];
  assert.deepEqual(fuller.s, { y: [1, 2], r: [0, 0], c: [5, 4], s: [10, 8], t: [3, 2] }, 'lo guardado (amarillas) no cambia');
  assert.deepEqual(fuller.c1, [2, 2, 4]);
  assert.equal(mergeMatches([fuller], [a]).completed, 0, 'lo nuevo sin estadísticas no cambia lo completo (ni el orden)');
  const oneTeam = { ...a, k: { 'OU.pl_pts#X': [] }, p: [[['x', 'X']], []] };
  const both = [[['x', 'X']], [['y', 'Y']]];
  assert.deepEqual(mergeMatches([oneTeam], [{ ...oneTeam, p: both }]).matches[0].p, both);
  assert.deepEqual(mergeMatches([{ ...oneTeam, p: both }], [{ ...oneTeam, p: [[['z', 'Z']], []] }]).completed, 0, 'una tabla completa no se cambia');
  // Qué falta pedir: fútbol con cuotas sin córners (también del 1.er tiempo), tarjetas, remates o
  // tiros al arco; básquet con líneas de jugador sin los jugadores de los dos equipos.
  assert.deepEqual(
    [needsDetail(a, 'football'), needsDetail(b, 'football'), needsDetail(partial, 'football'), needsDetail(fuller, 'football')],
    [true, false, true, false],
  );
  assert.deepEqual(
    [needsDetail({ k: { 'OU.pl_pts#X': [] } }, 'basketball'), needsDetail(oneTeam, 'basketball'), needsDetail({ ...oneTeam, p: both }, 'basketball'), needsDetail({ k: { OU: [] } }, 'basketball')],
    [true, true, false, false],
  );
  assert.equal(archivePath('football', '2026-10-17'), 'flashscore/football/2026/10-17.json');
});

test('probabilidades del análisis: el lado 1 de cada línea, junto a la cuota de esa misma corrida', async () => {
  const cand = (market, sel, line, pBase) => ({ market, sel, line, pBase });
  const kp = modelK([cand('OU', 'over', 2.5, 0.551234), cand('OU', 'under', 2.5, 0.448766), cand('HCP.corners', 'home', -1.5, 0.6), cand('HCP.corners', 'away', -1.5, 0.4), cand('BTTS', 'yes', null, 0.47), cand('OU.cards', 'over', 4.5, null)]);
  assert.deepEqual(kp, { OU: [[2.5, 0.5512]], 'HCP.corners': [[-1.5, 0.6]], BTTS: [[null, 0.47]] });
  await saveOdds('2026-10-20', [['fs:x', offers]], Date.UTC(2026, 9, 20, 15));
  assert.equal(await saveModel('2026-10-20', [['fs:x', kp], ['fs:sin-cuota', kp]]), 1, 'solo a los que tienen la cuota guardada');
  const saved = (await readOdds('2026-10-20'))['fs:x'];
  assert.deepEqual([saved[2], saved[3]], [null, kp]);
  const m = archiveMatch(ev('football'), { per: [[1, 0], [1, 1]], odds: saved });
  assert.deepEqual(m.kp, kp);
  assert.equal(m.kt, undefined);
  // La corrida siguiente vuelve a leer la cuota: la probabilidad vieja no queda (era de otra lectura).
  await saveOdds('2026-10-20', [['fs:x', offers.slice(0, 2)]], Date.UTC(2026, 9, 20, 16));
  const next = (await readOdds('2026-10-20'))['fs:x'];
  assert.equal(next[3], null);
  assert.ok(next[2]['HCP.corners'], 'los mercados que faltaron quedan con su hora (con kt null antes)');
});

test('archivo: el consenso de las otras casas se guarda y pasa al partido', async () => {
  await saveOdds('2026-10-21', [['fs:y', offers]], Date.UTC(2026, 9, 21, 15));
  const cs = { OU: [[2.5, 0.5321, 5]] };
  assert.equal(await saveConsensus('2026-10-21', [['fs:y', cs], ['fs:sin-cuota', cs], ['fs:y2', {}]], Date.UTC(2026, 9, 21, 15, 5)), 1);
  assert.equal(await saveModel('2026-10-21', [['fs:y', { OU: [[2.5, 0.55]] }]]), 1);
  // La corrida siguiente lee otra cuota y no alcanza a pedir el consenso: queda el anterior.
  await saveOdds('2026-10-21', [['fs:y', offers.slice(0, 2)]], Date.UTC(2026, 9, 21, 16));
  const saved = (await readOdds('2026-10-21'))['fs:y'];
  assert.deepEqual(saved[5], { a: Date.UTC(2026, 9, 21, 15, 5) / 1000, k: cs });
  const m = archiveMatch(ev('football'), { per: [[1, 0], [1, 1]], odds: saved });
  assert.deepEqual([m.cs, m.csa], [cs, Date.UTC(2026, 9, 21, 15, 5) / 1000]);
  // Sin consenso, el partido no lleva cs.
  assert.equal(archiveMatch(ev('football'), { per: [[1, 0], [1, 1]], odds: saved.slice(0, 5) }).cs, undefined);
});

test('archivo: árbitro del partido de fútbol (feed de incidencias)', async () => {
  const { refereeOf } = await import('../docs/js/analysis/records.js');
  const sui = 'SA÷1¬~MIT÷REF¬MIV÷Osmers H.¬MIT÷RCO¬MIV÷81¬MIT÷VEN¬MIV÷WWK Arena¬~';
  assert.equal(refereeOf(sui), 'Osmers H.');
  assert.equal(refereeOf('MIT÷VEN¬MIV÷WWK Arena¬'), null);
  assert.equal(refereeOf(null), null);
  const m = archiveMatch(ev('football'), { per: [[1, 0], [1, 1]], referee: 'Osmers H.' });
  assert.equal(m.ref, 'Osmers H.');
  // Sin árbitro no se vuelve a pedir (muchas ligas no lo anuncian).
  assert.equal(needsDetail({ k: { OU: [] }, s: { c: [1, 1], y: [1, 1], s: [1, 1], t: [1, 1] }, c1: [0, 0, 0] }, 'football'), false);
});
