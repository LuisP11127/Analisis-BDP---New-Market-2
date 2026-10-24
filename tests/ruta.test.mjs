// Pestaña Ruta: veredicto de cada grupo de apuestas, la ruta (qué seguir y qué evitar),
// las apuestas del día que caen en lo que conviene seguir y la ganancia acumulada.
import assert from 'node:assert/strict';
import test from 'node:test';
import { daySummary, totals } from '../docs/js/history.js';
import { bestCombo, MIN_N, profitSeries, route, routeBets, segments, verdictOf } from '../docs/js/ruta.js';

// n resueltas a cuota fija, `won` ganadas.
const stats = (won, lost, odds = 1.9) => ({ n: won + lost, won, lost, void: 0, pending: 0, staked: won + lost, profit: won * (odds - 1) - lost });

test('veredicto: pocas apuestas, ganancia firme, pérdida firme y sin ventaja', () => {
  assert.equal(verdictOf(stats(12, 3)).id, 'pocas', `menos de ${MIN_N} resueltas`);
  assert.equal(verdictOf(null).id, 'pocas');
  const firm = verdictOf(stats(70, 30));
  assert.equal(firm.id, 'apostar');
  assert.ok(Math.abs(firm.roi - 0.33) < 1e-9);
  assert.ok(Math.abs(firm.odds - 1.9) < 1e-9, 'cuota media de las ganadas');
  assert.equal(verdictOf(stats(18, 7)).id, 'prometedor', 'gana bien, pero con 25 resueltas puede ser suerte');
  assert.equal(verdictOf(stats(15, 10)).id, 'neutral', 'gana poco con 25: no dice nada');
  assert.equal(verdictOf(stats(40, 60)).id, 'evitar');
  assert.equal(verdictOf(stats(53, 47)).id, 'neutral', 'apenas sobre cero');
  assert.equal(verdictOf(stats(50, 50)).id, 'neutral', 'pierde poco');
});

// Dos días iguales de dos métodos con los mismos picks (la red no corrige) y un error de cuota.
const pick = (eventId, market, sel, line, level, status, odds = 1.9, sport = 'basketball') => ({ eventId, key: `${market}|${sel}|${line}`, sport, market, sel, line, level, status, odds, start: 0, match: `L${eventId} vs V${eventId}`, label: `${market} ${sel} ${line}` });
const manyDays = (n) => {
  const days = {};
  for (let d = 0; d < n; d++) {
    const date = `2026-10-${String(10 + d).padStart(2, '0')}`;
    // Cada día: 4 Menos del total de básquet de nivel Moderada (3 ganadas) y 2 Más de goles (perdidas).
    const picks = [
      ...[1, 2, 3, 4].map((i) => pick(`${d}-${i}`, 'OU', 'under', 220.5, 'moderada', i < 4 ? 'won' : 'lost')),
      ...[5, 6].map((i) => pick(`${d}-${i}`, 'OU', 'over', 2.5, 'moderada_alta', 'lost', 1.9, 'football')),
    ];
    const grid = [{ ...pick(`${d}-7`, 'OU.corners', 'over', 8.5, null, d % 2 ? 'won' : 'lost', 2, 'football'), combos: { 'all|10|media': [9, 8, 10] } }];
    days[date] = daySummary({ date, analyses: [{ id: `e${d}`, method: 'estadistico', created: `${date}T10:00:00Z`, picks, combos: [] }, { id: `r${d}`, method: 'red_neuronal', created: `${date}T10:00:00Z`, picks, combos: [] }], erroresGrid: grid });
  }
  return { days };
};

test('grupos: por nivel, por tipo de mercado y lado, y errores de cuota; iguales en los dos métodos, una vez', () => {
  const t = totals(manyDays(15));
  const segs = segments(t);
  const by = Object.fromEntries(segs.map((s) => [s.id, s]));
  const under = by['lado|estadistico|main|basketball|OU|under'];
  assert.ok(under, 'el Menos del total de básquet');
  assert.deepEqual(under.ids, ['lado|estadistico|main|basketball|OU|under', 'lado|red_neuronal|main|basketball|OU|under']);
  assert.match(under.name, /^Estadístico y Red neuronal · Básquet · Total de puntos · Menos \(sin Baja\)$/);
  assert.equal(under.verdict.id, 'apostar', '45 de 60 a 1.9');
  assert.equal(by['lado|estadistico|main|football|OU|over'].verdict.id, 'evitar', '0 de 30');
  assert.equal(by['nivel|estadistico|moderada'].stats.won, 45);
  assert.ok(!segs.some((s) => s.id.startsWith('lado|red_neuronal')), 'los de la red van con los del estadístico');
  const err = by['error|all|10|media|football'];
  assert.deepEqual([err.stats.won, err.stats.lost, err.verdict.id], [7, 8, 'pocas']);
  const r = route(segs);
  // Lo más firme primero: el Menos del total y el nivel Moderada (son las mismas apuestas).
  assert.deepEqual(r.follow.slice(0, 2).map((s) => s.id).sort(), ['lado|estadistico|main|basketball|OU|under', 'nivel|estadistico|moderada']);
  assert.match(by['nivel|estadistico|moderada'].name, /^Estadístico y Red neuronal · nivel Moderada$/);
  assert.ok(r.avoid.some((s) => s.id === 'lado|estadistico|main|football|OU|over'));
  assert.ok(r.follow.every((s) => ['apostar', 'prometedor'].includes(s.verdict.id)));
});

test('apuestas del día según la ruta: las que caen en un grupo para seguir, con sus razones', () => {
  const segs = segments(totals(manyDays(15)));
  const now = Date.UTC(2026, 9, 24, 12);
  const later = now + 3600000;
  const today = {
    date: '2026-10-24',
    analyses: [
      {
        id: 'e',
        method: 'estadistico',
        created: '2026-10-24T10:00:00Z',
        combos: [],
        picks: [
          { ...pick('a', 'OU', 'under', 215.5, 'moderada', 'pending'), start: later },
          { ...pick('b', 'OU', 'over', 2.5, 'moderada_alta', 'pending', 1.9, 'football'), start: later },
          { ...pick('c', 'OU', 'under', 230.5, 'moderada', 'pending'), start: now - 1 },
          { ...pick('d', 'OU', 'under', 210.5, 'moderada', 'won'), start: later },
        ],
      },
    ],
  };
  const bets = routeBets(today, segs, now);
  assert.deepEqual(
    bets.map((b) => b.eventId),
    ['a'],
    'solo la que está por jugar en un grupo para seguir (b va en uno para evitar; c ya empezó; d ya se liquidó)',
  );
  assert.ok(bets[0].why.some((s) => s.id === 'lado|estadistico|main|basketball|OU|under'));
  assert.deepEqual(routeBets(null, segs, now), []);
});

test('ganancia acumulada por día y mejor combinación de errores de cuota', () => {
  const index = manyDays(3);
  const rows = profitSeries(index);
  assert.deepEqual(
    rows.map((r) => r.date),
    ['2026-10-10', '2026-10-11', '2026-10-12'],
  );
  // Cada día el estadístico sin Baja: 3 × 0.9 − 1 − 2 = −0.3.
  assert.deepEqual(
    rows.map((r) => r.estadistico),
    [-0.3, -0.6, -0.9],
  );
  assert.deepEqual(
    rows.map((r) => r.errores),
    [0, 0, 0],
    'los errores de cuota elegidos (no hay)',
  );
  assert.deepEqual(profitSeries(index, { from: '2026-10-12' }).map((r) => r.estadistico), [-0.3]);
  const grid = { 'all|10|media': { ...stats(14, 8), bySport: { football: stats(14, 8) } }, 'all|5|baja': stats(10, 15), 'split|5|alta': stats(3, 1) };
  assert.equal(bestCombo(grid, 'all').id, 'all|10|media');
  assert.equal(bestCombo(grid, 'all', 'football').id, 'all|10|media');
  assert.equal(bestCombo(grid, 'split'), null, 'con pocas resueltas no hay mejor');
});
