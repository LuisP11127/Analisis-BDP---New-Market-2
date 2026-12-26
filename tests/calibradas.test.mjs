import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { bestOfDay, CAL_MAX_AGE_MS, CAL_STATS, CAL_TOP, CalHistory, calibradasPicks, calState, calTeam, expected, fairOver, fitMix, gameContext, gameLines, houseMinutes, impliedMean, MIN_VARS, minVars, mixOver, parseInjuries, STAT_VARS, statVars, teamToday, withLine } from '../docs/js/analysis/calibradas.js';
import { treesProb } from '../docs/js/analysis/especial-nba.js';
import { overProbability } from '../docs/js/analysis/players.js';
import { daySummary, mergeSelector, selectorStats } from '../docs/js/history.js';
import { calibradasBets } from '../docs/js/selector.js';
import { historyLines, leaveOneOut } from '../scripts/historico/calibradas.mjs';

const DAY = 86400;
const T0 = Date.parse('2026-12-01T00:00:00Z') / 1000;
const START = Date.parse('2026-12-14T00:00:00Z') / 1000;
const NOW = START * 1000 - 6 * 36e5;
// Un jugador en un partido: [id, nombre, titular, min, pts, reb, ast, 3pm, rob, tap, per, ro, rd, tl, tc, tci, 3pi, tli].
const row = (id, name, min, { blk = 0, stl = 1, fta = 2, starter = 1, pts = 10 } = {}) => [id, name, starter, min, pts, 4, 3, 1, stl, blk, 1, 1, 3, 1, 4, 9, 3, fta];
const team = (pre, n, min, over = {}) => Array.from({ length: n }, (_, j) => row(`${pre}${j}`, `Jugador ${pre.toUpperCase()}${'abcdefgh'[j]}`, min, over[j] || {}));
// 12 partidos; a4 (30 min) no juega los dos últimos y a0 se queda sin tapones en 9 de 12.
const games = Array.from({ length: 12 }, (_, i) => ({ t: T0 + i * DAY, h: ['12', 'LAC', 'LA Clippers'], a: ['2', 'BOS', 'Boston Celtics'], p: [team('a', 8, 30, { 0: { blk: i % 4 === 0 ? 1 : 0 } }).filter((p) => p[0] !== 'a4' || i < 10), team('b', 8, 30, { 1: { blk: 2 } })] }));
const H = new CalHistory();
for (const g of games) H.add(g, 2027);
const model = JSON.parse(fs.readFileSync(new URL('../docs/data/modelo/calibradas-arboles.json', import.meta.url)));
const WEIGHTS = fitMix([]);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const near = (a, b, t, msg) => assert.ok(Math.abs(a - b) < t, `${msg}: ${a} y ${b}`);

test('Calibradas: perfil del jugador y del equipo con los partidos anteriores', () => {
  const p = H.profile('a0');
  assert.deepEqual([p.n, p.pm, p.m10, p.st10, p.ny], [12, 30, 30, 1, 12]);
  assert.equal(p.s[6][2], 0.25, 'tapones por partido');
  near(p.s[6][5], 0.75, 1e-9, 'veces que se quedó en cero');
  near(expected(p, CAL_STATS.fta, 30), 2, 1e-9, 'tiros libres con sus minutos de siempre');
  const T = H.teamProfile('12');
  assert.equal(T.n, 12);
  near(T.opp[0], 2 * (240 / 240), 1e-9, 'tapones del rival por 240 min');
  assert.ok(T.pw < 0 && H.teamProfile('2').pw > 0, 'empatar siempre de local resta fuerza');
  assert.equal(calTeam('LA Clippers'), calTeam('Los Angeles Clippers'));
});

test('Calibradas: el juego de las estrellas no cuenta', () => {
  const X = new CalHistory();
  X.add({ ...games[0], h: ['31', 'EST', 'Team Stars'] }, 2027);
  assert.equal(X.profile('a0'), null);
  assert.equal(X.teamProfile('2'), null);
});

test('Calibradas: variables en el orden del entrenamiento y modelo publicado', () => {
  const [me, opp] = ['12', '2'].map((id) => H.teamProfile(id));
  const list = (id, out) => H.roster(id).map((p) => ({ p, out: out.includes(p.id) }));
  const S = [teamToday(me, list('12', ['a4'])), teamToday(opp, list('2', []))];
  near(S[0].newMin, 30 * 0.8, 1e-9, 'los minutos que deja a4, que jugó 8 de los últimos 10');
  const p = H.profile('a0');
  const c = gameContext(p, S[0], S[1], { t: START, home: true });
  const x = minVars(p, c);
  assert.equal(x.length, MIN_VARS.length);
  assert.equal(x[MIN_VARS.indexOf('home')], 1);
  assert.equal(x[MIN_VARS.indexOf('n_in')], 7);
  assert.equal(x[MIN_VARS.indexOf('rest')], 1 + 1, 'días de descanso');
  assert.deepEqual(Object.keys(model.modelos), Object.keys(CAL_STATS));
  for (const [stat, trees] of Object.entries(model.modelos)) {
    const v = statVars(p, c, stat, 30);
    assert.equal(v.length, STAT_VARS.length, stat);
    const probs = [0.5, 1.5, 2.5, 3.5, 4.5].map((ln) => treesProb(trees, withLine(v, ln)));
    assert.ok(probs.every((q, i) => q > 0 && q < 1 && (!i || q <= probs[i - 1])), `${stat}: más línea, no es más probable (${probs})`);
  }
});

test('Calibradas: los minutos que da por hechos la casa salen de sus mercados finos', () => {
  const v = [3.5, -0.03];
  for (const [q, line] of [[0.5, 20.5], [0.42, 8.5], [0.63, 12.5]]) {
    const m = impliedMean(q, line, v);
    near(overProbability(m, Math.max(3.5 * m - 0.03 * m * m, m * 1.02), line), q, 1e-6, 'la media implícita devuelve la probabilidad de la cuota');
  }
  const p = H.profile('a0');
  const fine = (line) => [{ stat: 'pts', line, q: 0.5 }];
  const s = (line, minutes) => houseMinutes(p, minutes, fine(line), model.var);
  assert.ok(s(14.5, 30) > 0.2, 'una línea de puntos más alta que lo suyo: más minutos');
  assert.ok(s(6.5, 30) < -0.2, 'más baja: menos minutos');
  near(s(9.5, 20) - s(9.5, 30), Math.log(1.5), 1e-6, 'frente a los minutos que esperamos nosotros');
  assert.equal(houseMinutes(p, 30, [], model.var), null);
});

test('Calibradas: sin líneas resueltas quedan los pesos de partida y con ellas aprende', () => {
  assert.deepEqual([WEIGHTS.a.blk, WEIGHTS.b.blk, WEIGHTS.c.blk, WEIGHTS.k, WEIGHTS.n], [0, 1, 0.6, 0.4, 0]);
  near(mixOver(WEIGHTS, 'blk', 0.4, 0.4, null), 0.4, 1e-9, 'si coinciden, no cambia');
  assert.ok(mixOver(WEIGHTS, 'blk', 0.4, 0.2, null) < 0.4 && mixOver(WEIGHTS, 'blk', 0.4, 0.2, null) > 0.2);
  assert.ok(mixOver(WEIGHTS, 'blk', 0.4, 0.2, 0.3) > mixOver(WEIGHTS, 'blk', 0.4, 0.2, -0.3), 'más minutos para la casa, más probable');
  // Pasa lo que dice nuestro modelo (20 u 80 %) y no la cuota (50 %): el peso propio sube.
  const rows = Array.from({ length: 2000 }, (_, i) => ({ stat: 'blk', q: 0.5, p: i % 2 ? 0.8 : 0.2, s: 0, won: i % 2 ? i % 10 !== 1 : i % 10 === 0 }));
  const w = fitMix(rows);
  assert.ok(w.c.blk > 0.8 && w.n === 2000, `peso propio ${w.c.blk}`);
  assert.ok(w.c.stl > WEIGHTS.c.stl && w.c.stl < w.c.blk, 'los demás mercados se acercan un poco');
});

test('Calibradas: del parte de ESPN solo cuentan las bajas seguras', () => {
  const inj = (id, status, fantasy, date = '2026-12-13T20:00Z') => ({ status, date, athlete: { links: [{ href: `https://www.espn.com/nba/player/_/id/${id}/x` }] }, details: fantasy ? { fantasyStatus: { description: fantasy } } : undefined });
  const out = parseInjuries({ injuries: [{ injuries: [inj(1, 'Out', 'OUT'), inj(2, 'Out', 'GTD'), inj(3, 'Day-To-Day', 'GTD'), inj(4, 'Suspension'), inj(5, 'Out')] }] });
  assert.deepEqual(Object.keys(out), ['1', '4', '5']);
  assert.equal(out[1], Date.parse('2026-12-13T20:00Z') / 1000);
  assert.deepEqual(parseInjuries(null), {});
});

const state = { ...calState(H, { now: NOW }), pesos: WEIGHTS };
const L = (stat, player, line, be, at = []) => ({ ev: 'e1', stat, player, line, be, at, side: 'home' });
const game = { home: H.teamProfile('12'), away: H.teamProfile('2'), players: state.jugadores, start: START };

test('Calibradas: quién falta cambia los minutos de los demás; con línea se da por disponible salvo baja reciente', () => {
  const lines = ['Aa', 'Ab', 'Ac'].map((n) => L('blk', `Jugador ${n}`, 0.5, [2.2, 1.65]));
  const minutes = (more, injuries) => gameLines(game, [...lines, ...more], model, WEIGHTS, { injuries }).find((l) => l.player === 'Jugador Aa');
  const base = minutes([], {});
  assert.ok(base.minutes > 20 && base.over > 0 && base.over < 1);
  // a4 faltó a los dos últimos: sin línea no cuenta; con línea, vuelve y hay menos minutos.
  const back = minutes([L('pts', 'Jugador Ae', 10.5, [1.9, 1.8])], {});
  assert.ok(back.minutes < base.minutes, `vuelve a4: ${back.minutes} < ${base.minutes}`);
  const fresh = minutes([L('pts', 'Jugador Ae', 10.5, [1.9, 1.8])], { a4: START - 3600 });
  near(fresh.minutes, base.minutes, 1e-9, 'lo dieron de baja hace una hora: la línea quedó vieja');
  const stale = minutes([L('pts', 'Jugador Ae', 10.5, [1.9, 1.8])], { a4: START - 9 * DAY });
  near(stale.minutes, back.minutes, 1e-9, 'una baja vieja con línea de hoy: juega');
  assert.ok(minutes([], { a5: START - 9 * DAY }).minutes > base.minutes, 'baja de otro sin línea: más minutos');
  assert.equal(minutes([], { a0: START - 9 * DAY }).out, true, 'de un jugador de baja no se apuesta');
});

test('Calibradas: el estado guardado da lo mismo que la historia completa', () => {
  const lines = [L('blk', 'Jugador Aa', 0.5, [2.2, 1.65]), L('fta', 'Jugador Aa', 1.5, [1.9, 1.8]), L('pts', 'Jugador Aa', 11.5, [1.9, 1.8])];
  const full = gameLines({ ...game, players: [...H.players.keys()].map((id) => H.profile(id)) }, lines, model, WEIGHTS);
  const saved = JSON.parse(JSON.stringify(state));
  const T = (id) => saved.equipos.find((t) => t.id === id);
  const page = gameLines({ home: T('12'), away: T('2'), players: saved.jugadores, start: START }, lines, model, WEIGHTS);
  assert.equal(full.length, 2);
  full.forEach((l, i) => near(l.over, page[i].over, 1e-3, l.stat));
});

test('Calibradas: 70 % o más, cuota de 1.50 o más, una por jugador y las 10 mejores', () => {
  const x = (id, over, be, more = {}) => ({ ev: 'e1', id, stat: 'blk', line: 0.5, over, q: 0.4, be, ...more });
  const out = bestOfDay([x('1', 0.28, [2.4, 1.6]), x('1', 0.2, [3, 1.5], { stat: 'sb' }), x('2', 0.1, [4, 1.3]), x('3', 0.31, [2.2, 1.7]), x('4', 0.72, [1.6, 2.3]), x('5', 0.1, [3, 1.6], { out: true })]);
  assert.deepEqual(out.map((b) => [b.id, b.sel, b.stat, b.odds, Math.round(b.p * 100)]), [['1', 'under', 'sb', 1.5, 80], ['4', 'over', 'blk', 1.6, 72]]);
  assert.equal(bestOfDay(Array.from({ length: 30 }, (_, i) => x(String(i), 0.2, [3, 1.6]))).length, CAL_TOP);
});

const EVENTS = { e1: { home: 'Los Angeles Clippers', away: 'Boston Celtics', league: 'NBA', country: 'ESTADOS UNIDOS' } };
const cand = (stat, player, sel, line, betano, more = {}) => ({ eventId: 'e1', sport: 'basketball', key: `OU.pl_${stat}#${player}|${sel}|${line}`, market: `OU.pl_${stat}#${player}`, sel, line, label: `${player} ${sel} ${line}`, start: START * 1000, pl: { side: 'home' }, prices: { betano }, ...more });
const both = (stat, player, line, [o, u], more) => [cand(stat, player, 'over', line, o, more), cand(stat, player, 'under', line, u, more)];

test('Calibradas: apuestas de un análisis, con la cuota de Betano y lo que da la casa', async () => {
  const candidates = [...both('blk', 'Jugador Aa', 0.5, [2.2, 1.62]), ...both('blk', 'Jugador Ab', 0.5, [2.3, 1.55]), ...both('pts', 'Jugador Aa', 9.5, [1.85, 1.85])];
  const result = { method: 'estadistico', run: 'r1', events: EVENTS, candidates, picks: [] };
  const before = JSON.stringify(result);
  const { bets, note } = await calibradasBets([result], async () => ({ state, model, injuries: {} }), { now: NOW });
  assert.equal(note, null);
  assert.ok(bets.length >= 1, 'el que casi no tapona, a Menos');
  const b = bets.find((v) => v.market.endsWith('Jugador Ab'));
  assert.deepEqual([b.sel, b.line, b.odds, b.source, b.status, b.league, b.run], ['under', 0.5, 1.55, 'betano', 'pending', 'NBA', 'r1']);
  assert.ok(b.p >= 0.7 && b.p < 1 && b.min > 20);
  assert.equal(b.q, Math.round((1 - fairOver(2.3, 1.55)) * 1e4) / 1e4);
  assert.equal(JSON.stringify(result), before, 'no toca el análisis');
  assert.match((await calibradasBets([result], async () => ({ state, model, injuries: null }), { now: NOW })).note, /ESPN/);
  // Sin NBA no pide los datos; con datos viejos o sin cuotas de Betano, dice por qué.
  assert.deepEqual(await calibradasBets([{ ...result, events: { e1: { ...EVENTS.e1, league: 'Liga 1' } } }], () => assert.fail('no debe leer el modelo')), { bets: [] });
  assert.throws(() => calibradasPicks(candidates, EVENTS, state, model, { now: NOW + CAL_MAX_AGE_MS + 1 }), /no corrió/);
  const noBetano = candidates.map((c) => ({ ...c, prices: { apuestatotal: 1.8 } }));
  assert.throws(() => calibradasPicks(noBetano, EVENTS, state, model, { now: NOW }), /Betano/);
  assert.deepEqual(calibradasPicks(candidates, EVENTS, state, model, { now: START * 1000 + 1 }), [], 'ya empezó');
});

test('Calibradas: en el día quedan 10 como máximo, una por jugador, y se cuentan por probabilidad', () => {
  const bet = (name, p, more = {}) => ({ eventId: 'e1', market: `OU.pl_blk#${name}`, sel: 'under', line: 0.5, odds: 1.6, status: 'pending', p, ...more });
  const first = { calibradas: [bet('A', 0.8, { status: 'won' }), bet('B', 0.72, { status: 'lost' })] };
  const again = { calibradas: [bet('A', 0.81), { ...bet('A', 0.79), market: 'OU.pl_sb#A' }, ...'CDEFGHIJKLM'.split('').map((n) => bet(n, 0.76))] };
  const m = mergeSelector(first, again);
  assert.equal(m.calibradas.length, CAL_TOP);
  assert.deepEqual(m.calibradas.slice(0, 3).map((b) => [b.market, b.status]), [['OU.pl_blk#A', 'won'], ['OU.pl_blk#B', 'lost'], ['OU.pl_blk#C', 'pending']]);
  const s = selectorStats(m.calibradas, 'calibradas');
  assert.deepEqual([s.alta.won, s.alta.pending, s.media.lost], [1, 8, 1]);
  assert.equal(daySummary({ date: '2026-12-25', analyses: [], selector: m }).selector.calibradas.alta.n, 9);
});

test('Calibradas: lee las dos cuotas de cada línea del historial y prueba cada día sin verlo', () => {
  const pick = (market, line, text) => ({ eventId: 'e1', market, line, sel: 'under', start: START * 1000, pl: { side: 'home' }, factors: ['otra cosa', `Línea más pareja: ${text}`] });
  const doc = { analyses: [{ created: '2026-12-13T15:00:00Z', events: { e1: { ...EVENTS.e1 }, e2: { ...EVENTS.e1, league: 'Euroliga' } }, picks: [
    pick('OU.pl_blk#Jugador Aa', 0.5, 'Betano Más 2.2 / Menos 1.62'),
    pick('OU.pl_reb#Jugador Aa', 4.5, 'Apuesta Total Más 1.8 / Menos 1.7 · Betano Más 1.9 / Menos 1.75'),
    pick('OU.pl_3pm#Jugador Aa', 1.5, 'Betano Más 1.9 / Menos 1.75'),
    { ...pick('OU.pl_blk#Jugador Ab', 0.5, 'Betano Más 2.2 / Menos 1.62'), eventId: 'e2' },
  ] }] };
  const [g, ...rest] = historyLines(doc);
  assert.equal(rest.length, 0, 'solo la NBA');
  assert.deepEqual(g.lines.map((l) => [l.stat, l.line, l.at, l.be]), [['blk', 0.5, [], [2.2, 1.62]], ['reb', 4.5, [1.8, 1.7], [1.9, 1.75]]]);
  const rows = Array.from({ length: 60 }, (_, i) => ({ day: `2026-12-${10 + (i % 3)}`, ev: `e${i}`, id: String(i), stat: 'blk', line: 0.5, own: 0.1, q: 0.35, house: null, be: [2.4, 1.6], won: i % 5 === 0 }));
  const { test: t, bets } = leaveOneOut(rows);
  assert.deepEqual([t.dias, t.desde, t.hasta], [3, '2026-12-10', '2026-12-12']);
  assert.equal(t.n, bets.length);
  assert.ok(t.n <= 3 * CAL_TOP && t.n > 0);
  near(t.unidades, sum(bets.map((b) => (b.hit ? b.odds : 0))) - t.n, 1e-9, 'ganancia a 1 u');
});
