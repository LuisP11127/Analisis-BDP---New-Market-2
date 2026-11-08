// Selector de apuestas: variables de cada apuesta, catálogo de patrones, estadística
// agrupada por partido, control de falsos descubrimientos, estados (aprobado solo con
// apuestas posteriores a su detección) y las apuestas del análisis que cumplen un patrón.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accumulate,
  analysisBets,
  archiveBet,
  bhAdjust,
  bucket,
  classify,
  dayBets,
  describe,
  evaluate,
  fitStack,
  forwardOf,
  historyBet,
  RULES,
  segmentKeys,
  selectBets,
  stackFeatures,
  summarize,
} from '../docs/js/analysis/selector.js';
import { matchBets } from '../scripts/historico/selector.mjs';

test('variables: probabilidad de la casa sin margen, tramos y contexto', () => {
  const b = archiveBet({ date: '2026-11-01', ev: 'fs:1', sport: 'basketball', league: 'ESTADOS UNIDOS|NBA', market: 'OU.pl_pts#LeBron James', side: 'under', line: 24.5, odds: 1.8, other: 1.9, p: 0.56, ctx: { spread: -7.5 } });
  assert.equal(Math.round(b.q * 1000), Math.round((1 / 1.8 / (1 / 1.8 + 1 / 1.9)) * 1000));
  assert.equal(b.base, 'OU.pl_pts');
  assert.equal(b.pb, 4); // 55–60 %
  assert.equal(b.ag, 1); // los dos favorecen el Menos
  assert.equal(b.cx, 'sp:2'); // |−7.5| entre 6 y 9
  assert.equal(bucket(0.3, [0.4, 0.5]), 0);
  assert.equal(bucket(0.5, [0.4, 0.5]), 2);
  assert.equal(bucket(null, [0.4]), null);
  const keys = segmentKeys(b);
  // En su estadística y en todas las de jugador.
  assert.ok(keys.includes('a~basketball~OU.pl_pts~under'));
  assert.ok(keys.includes('a~basketball~OU.pl~under~pb=4'));
  assert.ok(keys.includes('a~basketball~OU.pl_pts~under~lg=ESTADOS UNIDOS|NBA'));
  assert.ok(keys.includes('a~basketball~OU.pl_pts~under~pb=4~qb=4'));
  assert.equal(describe('a~basketball~OU.pl_pts~under~pb=4'), 'Básquet · Jugador: puntos · Menos · estadístico 55–60 %');
});

test('historial: origen y repeticiones del error de cuota', () => {
  const combos = { 'all|5|baja': [], 'all|10|baja': [], 'all|10|media': [], 'all|10|alta': [], 'split|15|baja': [] };
  const b = historyBet({ date: '2026-11-01', ev: 'fs:1', sport: 'football', market: 'OU', side: 'over', line: 2.5, odds: 1.9, pick: true, combos, level: 'baja' });
  assert.equal(b.or, 'PE');
  assert.equal(b.rep, '2.3'); // 5 y 10; baja, media y alta (el lugar "split" no cuenta)
  assert.ok(segmentKeys(b).includes('h~football~OU~over~rep=2.3~pk=1'));
  assert.ok(segmentKeys(b).includes('h~*~*~*~or=PE'));
  assert.match(describe('h~football~OU~over~or=PE'), /pick \+ error de cuota/);
  assert.equal(historyBet({ date: 'x', ev: 'e', sport: 'football', market: 'OU', side: 'over', odds: 2, error: true }).or, 'E');
});

test('día del historial: cada apuesta una vez, con la mejor cuota y todos sus orígenes', () => {
  const pick = { eventId: 'fs:1', sport: 'football', market: 'OU', sel: 'under', line: 2.5, key: 'OU|under|2.5', odds: 1.8, status: 'won', level: 'moderada' };
  const day = {
    date: '2026-11-01',
    analyses: [
      { method: 'estadistico', created: '1', picks: [pick], valuePicks: [] },
      { method: 'red_neuronal', created: '2', picks: [{ ...pick, odds: 1.85, level: 'baja' }], valuePicks: [] },
    ],
    erroresGrid: [{ ...pick, odds: 1.83, combos: { 'all|10|media': [2.1, 7, 10] } }],
  };
  const bets = dayBets(day);
  assert.equal(bets.length, 1);
  assert.equal(bets[0].odds, 1.85);
  assert.equal(bets[0].or, 'PE');
  assert.equal(bets[0].lv, 'moderada', 'el nivel del estadístico');
  assert.equal(bets[0].win, 1);
});

test('archivo: los dos lados de cada línea con su resultado', () => {
  const m = { id: 'fs:a', t: 1, l: ['ESPAÑA', 'LaLiga - Jornada 3'], g: [2, 1], st: 'FT', ls: [[1, 0], [1, 1]], k: { OU: [[2.5, 2, 1.8]], BTTS: [[null, 1.7, 2.1]] }, kp: { OU: [[2.5, 0.51]], BTTS: [[null, 0.55]] } };
  const bets = matchBets(m, 'football', '2026-11-01');
  const by = Object.fromEntries(bets.map((b) => [`${b.market}|${b.side}`, b]));
  assert.equal(by['OU|over'].win, 1);
  assert.equal(by['OU|under'].win, 0);
  assert.equal(by['BTTS|yes'].win, 1);
  assert.equal(Math.round(by['OU|under'].p * 100), 49);
  assert.equal(by['OU|over'].lg, 'ESPAÑA|LaLiga');
  assert.equal(by['BTTS|no'].cx, 'gl:2.5');
});

// n apuestas en `days` días, una por partido, que aciertan con probabilidad `hit` (determinista).
function synth({ n, days, hit, odds = 1.9, side = 'over', start = 1 }) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = `2026-10-${String(start + (i % days)).padStart(2, '0')}`;
    const win = (i * 0.6180339887) % 1 < hit ? 1 : 0;
    out.push({ src: 'a', date: d, ev: `e${side}${i}`, sport: 'football', market: 'OU', base: 'OU', side, line: 2.5, odds, p: 0.5, q: 0.5, pb: 2, qb: 3, eb: 3, ob: 4, ag: 1, lg: null, cx: null, win });
  }
  return out;
}

test('estadística: ROI, error estándar agrupado por partido y mitades', () => {
  const bets = synth({ n: 400, days: 20, hit: 0.6 });
  const x = summarize(accumulate(bets).get('a~football~OU~over'));
  assert.equal(x.n, 400);
  assert.equal(x.events, 400);
  assert.ok(Math.abs(x.roi - (x.hit * 1.9 - 1)) < 1e-9);
  assert.ok(x.z > 2);
  // Apuestas que se mueven juntas (las de un partido aciertan o fallan todas a la vez):
  // contadas como independientes parecen más evidencia de la que son.
  const day = (b) => Number(b.date.slice(-2));
  const together = bets.map((b) => ({ ...b, win: (day(b) * 0.6180339887) % 1 < 0.6 ? 1 : 0 }));
  const loose = summarize(accumulate(together).get('a~football~OU~over'));
  const grouped = summarize(accumulate(together.map((b) => ({ ...b, ev: `d${b.date}` }))).get('a~football~OU~over'));
  assert.equal(grouped.events, 20);
  assert.ok(Math.abs(grouped.roi - loose.roi) < 1e-9);
  assert.ok(grouped.z < loose.z / 3);
});

test('Benjamini-Hochberg', () => {
  const q = bhAdjust([0.01, 0.04, 0.03, 0.5]);
  assert.deepEqual(q.map((x) => Math.round(x * 1000) / 1000), [0.04, 0.053, 0.053, 0.5]);
});

test('estados: aprobado solo con apuestas posteriores que ganan; descartado si después pierde', () => {
  const x = { n: 400, events: 400, ndays: 20, roi: 0.08, dayShare: 0.7, halves: [0.1, 0.06], z: 3, q: 0.01 };
  assert.equal(classify(x, { n: 0, roi: null }), 'observacion', 'sin apuestas posteriores no se aprueba');
  assert.equal(classify(x, { n: RULES.forwardBets, roi: 0.02 }, { listed: true }), 'aprobado');
  assert.equal(classify(x, { n: RULES.forwardBets, roi: -0.02 }, { listed: true }), 'descartado');
  assert.equal(classify({ ...x, z: 1, q: 0.6 }, { n: 0 }), null);
  assert.equal(classify({ ...x, halves: [0.1, -0.01] }, { n: 0 }), null, 'perdió en una mitad');
  assert.equal(classify({ ...x, z: 1, q: 0.6 }, { n: 10, roi: 0.1 }, { listed: true }), 'descartado');
  assert.deepEqual(forwardOf([['2026-10-01', [3, 2, 1]], ['2026-10-03', [2, 1, 0.5]]], '2026-10-02'), { n: 2, w: 1, profit: 0.5, roi: 0.25, days: 1 });
});

test('evaluate: un patrón fuerte entra en observación y se aprueba con los días siguientes', () => {
  const strong = synth({ n: 600, days: 20, hit: 0.66 });
  const noise = synth({ n: 600, days: 20, hit: 0.5, side: 'under' });
  const first = evaluate([...strong, ...noise], { today: '2026-10-20' });
  const p = first.patterns.find((x) => x.id === 'a~football~OU~over');
  assert.equal(p.status, 'observacion');
  assert.equal(p.since, '2026-10-20');
  assert.ok(!first.patterns.some((x) => x.id.startsWith('a~football~OU~under')));
  assert.ok(first.baseline.some((x) => x.id === 'a~football~OU~under'));
  // Diez días más con el mismo acierto: ya tiene apuestas posteriores.
  const later = synth({ n: 300, days: 10, hit: 0.66, start: 21 }).map((b, i) => ({ ...b, ev: `late${i}` }));
  const second = evaluate([...strong, ...noise, ...later], { old: first, today: '2026-10-30' });
  const q = second.patterns.find((x) => x.id === 'a~football~OU~over');
  assert.equal(q.status, 'aprobado');
  assert.equal(q.since, '2026-10-20');
  assert.equal(q.forward.n, 300);
  // Si después pierde, queda descartado y sale de la lista.
  const bad = synth({ n: 600, days: 10, hit: 0.3, start: 21 }).map((b, i) => ({ ...b, ev: `bad${i}` }));
  const third = evaluate([...strong, ...noise, ...bad], { old: first, today: '2026-10-30' });
  assert.ok(!third.patterns.some((x) => x.id === 'a~football~OU~over'));
  assert.ok(third.discarded.some((x) => x.id === 'a~football~OU~over'));
});

test('modelo combinado: sin información del estadístico, su coeficiente queda cerca de cero', () => {
  const rows = [];
  for (let i = 0; i < 2000; i++) {
    const q = 0.3 + ((i * 0.37) % 0.4);
    const p = 0.5 + (((i * 0.71) % 0.2) - 0.1);
    rows.push({ x: stackFeatures(q, p), y: (i * 0.6180339887) % 1 < q ? 1 : 0 });
  }
  const w = fitStack(rows);
  assert.ok(Math.abs(w[0] - 1) < 0.2);
  assert.ok(Math.abs(w[1]) < 0.3);
});

test('página: las apuestas del análisis que cumplen un patrón', () => {
  const cand = (sel, price, p) => ({ key: `OU|${sel}|2.5`, eventId: 'fs:1', sport: 'football', start: 5, market: 'OU', sel, line: 2.5, pRaw: p, pBase: p, prices: { apuestatotal: price, betano: price + 0.05 }, best: { source: 'betano', price: price + 0.05 }, label: `${sel} 2.5` });
  const over = cand('over', 1.9, 0.52);
  const under = cand('under', 1.9, 0.48);
  const analysis = {
    method: 'estadistico',
    date: '2026-11-08',
    created: '1',
    events: { 'fs:1': { id: 'fs:1', sport: 'football', country: 'ESPAÑA', league: 'LaLiga', home: 'A', away: 'B', start: 5 } },
    candidates: [over, under],
    picks: [{ ...over, level: 'baja' }],
    valuePicks: [],
    erroresGrid: [],
  };
  const bets = analysisBets([analysis, null]);
  assert.equal(bets.filter((b) => b.src === 'a').length, 2);
  assert.equal(bets.filter((b) => b.src === 'h').length, 1);
  const selector = {
    patterns: [
      { id: 'a~football~OU~over~pb=3', status: 'observacion', z: 1.8, n: 200, w: 110, hit: 0.55, odds: 1.9, roi: 0.045 },
      { id: 'h~football~OU~over~or=P', status: 'aprobado', z: 3, n: 300, w: 170, hit: 0.57, odds: 1.9, roi: 0.08 },
    ],
  };
  const chosen = selectBets(bets, selector);
  assert.equal(chosen.length, 1);
  assert.equal(chosen[0].at, 1.9, 'cuota de Apuesta Total');
  assert.equal(chosen[0].best, 1.95, 'mejor cuota del pick');
  assert.deepEqual(
    chosen[0].hits.map((x) => x.status),
    ['aprobado', 'observacion'],
  );
  assert.equal(selectBets(bets, { patterns: [] }).length, 0);
});
