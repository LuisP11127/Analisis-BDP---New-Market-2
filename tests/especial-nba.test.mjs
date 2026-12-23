import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { buildState, ESPECIAL_MAX_AGE_MS, especialPicks, features, treesProb } from '../docs/js/analysis/especial-nba.js';
import { daySummary, mergeSelector, selectorStats } from '../docs/js/history.js';
import { especialBets } from '../docs/js/selector.js';

const DAY = 86400;
const T0 = Date.parse('2026-12-01T00:00:00Z') / 1000;
const NOW = Date.parse('2026-12-20T18:00:00Z');
const START = Date.parse('2026-12-21T00:00:00Z');
// Un jugador en un partido: [id, nombre, titular, min, pts, reb, ast, 3pm, rob, tap, per, ro, rd, tl, tc, tci, 3pi, tli].
const line = (id, name, min, blk, stl = 1, fta = 2, starter = 1) => [id, name, starter, min, 10, 4, 3, 1, stl, blk, 1, 1, 3, 1, 4, 9, 3, fta];
const games = Array.from({ length: 12 }, (_, i) => ({ t: T0 + i * DAY, h: ['1', 'LAC', 'LA Clippers'], a: ['2', 'BOS', 'Boston Celtics'], p: [[line('p1', 'Nikola Jokić', 30, i % 4 === 0 ? 1 : 0)], [line('p2', 'Rival Uno', 20, 2)]] }));
const state = buildState(games, { now: NOW });
const model = JSON.parse(fs.readFileSync(new URL('../docs/data/modelo/especial-nba-arboles.json', import.meta.url)));
const EVENTS = { e1: { home: 'Los Angeles Clippers', away: 'Boston Celtics', league: 'NBA', country: 'ESTADOS UNIDOS' } };
const cand = (stat, player, sel, ln, odds, more = {}) => ({ eventId: 'e1', sport: 'basketball', key: `OU.pl_${stat}#${player}|${sel}|${ln}`, market: `OU.pl_${stat}#${player}`, sel, line: ln, label: `${player} ${sel} ${ln}`, start: START, pl: { side: 'home' }, prices: { betano: odds }, ...more });
// Árbol de prueba: "Más" con 20 % si la línea es 1.5 o más y 30 % si es menor.
const logit = (p) => Math.log(p / (1 - p));
const stub = (lo, hi) => [{ f: [0], u: [1], d: [2], l: [-1], r: [-2], v: [logit(lo), logit(hi)] }];
const MODEL = { modelos: { blk: stub(0.3, 0.2), stl: stub(0.4, 0.4), sb: stub(0.3, 0.25), fta: stub(0.4, 0.4), ftm: stub(0.4, 0.4) } };

test('Especial NBA: el estado resume al jugador y lo que permite cada equipo', () => {
  const p = state.jugadores['nikola jokic'];
  assert.equal(p.c[0], 30);
  assert.equal(p.c[6], 12, 'partidos');
  assert.equal(p.s.blk[5], 0.75, 'se quedó en cero en 9 de 12');
  assert.equal(p.s.sb[1], 1.25, 'robos + tapones por partido');
  assert.equal(state.equipos['boston celtics'].oa[2], (3 / 12 / 30) * 240, 'tapones permitidos por 240 min');
  assert.ok(state.equipos['los angeles clippers'], 'el alias de LA Clippers');
});

test('Especial NBA: 26 variables en el orden del entrenamiento y el modelo publicado las acepta', () => {
  const x = features(state, { player: 'Nikola Jokic', stat: 'blk', line: 0.5, home: 'Los Angeles Clippers', away: 'Boston Celtics', side: 'home', start: START });
  assert.equal(x.length, 26);
  assert.equal(x[17], 1, 'local');
  assert.equal(x[18], 8, 'descanso, con tope en 8 días');
  for (const [k, trees] of Object.entries(model.modelos)) {
    assert.equal(trees.length, 130, k);
    const [lo, hi] = [0.5, 3.5].map((ln) => treesProb(trees, features(state, { player: 'Nikola Jokić', stat: k, line: ln, home: 'LA Clippers', away: 'Boston Celtics', side: 'home', start: START })));
    assert.ok(lo > hi && lo < 1 && hi > 0, `${k}: más línea, menos probable (${lo} ${hi})`);
  }
  assert.equal(features(state, { player: 'Nadie', stat: 'blk', line: 0.5, home: 'x', away: 'y', side: 'home', start: START }), null);
});

test('Especial NBA: un dato que falta sigue el camino que aprendió el árbol', () => {
  const t = (d) => [{ f: [0], u: [1], d: [d], l: [-1], r: [-2], v: [logit(0.2), logit(0.8)] }];
  const p = (d) => Math.round(treesProb(t(d), [NaN]) * 100);
  assert.deepEqual([p(8 | 2), p(8), p(0)], [20, 80, 20], 'NaN a la izquierda, a la derecha, y como cero');
});

test('Especial NBA: 68 % o más y cuota de 1.50 o más, una principal por jugador, solo NBA y sin empezar', () => {
  const J = 'Nikola Jokić';
  const list = [
    cand('blk', J, 'under', 0.5, 1.6), cand('blk', J, 'over', 0.5, 2.3),
    cand('sb', J, 'under', 1.5, 1.55), cand('sb', J, 'over', 1.5, 2.4),
    cand('blk', J, 'under', 1.5, 1.2), // cuota baja
    cand('stl', J, 'under', 0.5, 1.9), // 60 %
    cand('reb', J, 'under', 4.5, 1.9), // otra estadística
    cand('blk', 'Rival Uno', 'under', 1.5, 1.7, { start: NOW - 1 }), // ya empezó
    cand('blk', 'Rival Uno', 'under', 1.5, 1.7, { eventId: 'e2' }), // WNBA
  ];
  const events = { ...EVENTS, e2: { ...EVENTS.e1, league: 'WNBA' } };
  const out = especialPicks(list, events, state, MODEL, { now: NOW });
  assert.deepEqual(out.map((b) => [b.c.market, b.c.sel, b.c.line, b.p, b.main]), [['OU.pl_sb#Nikola Jokić', 'under', 1.5, 0.75, true], ['OU.pl_blk#Nikola Jokić', 'under', 0.5, 0.7, false]]);
  assert.equal(out[1].q, Math.round((1 / 1.6 / (1 / 1.6 + 1 / 2.3)) * 1e4) / 1e4);
  assert.throws(() => especialPicks(list, events, state, MODEL, { now: NOW + ESPECIAL_MAX_AGE_MS + 1 }), /no corrió/);
});

test('Especial NBA: es un extra, no toca el análisis, y sin NBA no pide los datos', async () => {
  const result = { method: 'estadistico', run: 'r1', events: EVENTS, candidates: [cand('blk', 'Nikola Jokić', 'under', 0.5, 1.6)], picks: [] };
  const before = JSON.stringify(result);
  const [b, ...rest] = await especialBets([result], async () => ({ state, model: MODEL }), { now: NOW });
  assert.equal(rest.length, 0);
  assert.deepEqual([b.status, b.league, b.country, b.odds, b.source, b.main, b.p], ['pending', 'NBA', 'ESTADOS UNIDOS', 1.6, 'betano', true, 0.7]);
  assert.equal(JSON.stringify(result), before);
  const football = { ...result, events: { e1: { ...EVENTS.e1, league: 'Liga 1' } } };
  assert.deepEqual(await especialBets([football], () => assert.fail('no debe leer el modelo')), []);
});

test('Especial NBA: se cuenta aparte, puede repetirse en otra sección y otro análisis no duplica la principal', () => {
  const bet = (market, main, status = 'pending', more = {}) => ({ eventId: 'e1', market, sel: 'under', line: 0.5, odds: 1.6, status, main, ...more });
  const old = { jugadores: [bet('OU.pl_blk#A', undefined)], especial: [bet('OU.pl_blk#A', true, 'won')] };
  const m = mergeSelector(old, { especial: [bet('OU.pl_blk#A', true), bet('OU.pl_sb#A', true, 'lost'), bet('OU.pl_blk#B', true)] });
  assert.deepEqual(m.especial.map((b) => [b.market, b.main]), [['OU.pl_blk#A', true], ['OU.pl_sb#A', false], ['OU.pl_blk#B', true]]);
  assert.equal(m.jugadores.length, 1);
  const s = selectorStats(m.especial, 'especial');
  assert.deepEqual([s.principal.won, s.principal.pending, s.otra.lost], [1, 1, 1]);
  assert.equal(daySummary({ date: '2026-12-23', analyses: [], selector: m }).selector.especial.principal.n, 2);
});
