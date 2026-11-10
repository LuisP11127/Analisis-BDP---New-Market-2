// Selector 70 %: estimación del acierto de cada apuesta que lanza el análisis, umbral
// que se fija solo con los días ya jugados y simulación día a día.
import assert from 'node:assert/strict';
import test from 'node:test';
import { features, hitStats, pickThreshold, predict, START_THRESHOLD, train, usable } from '../docs/js/analysis/acierto.js';
import { dayBets } from '../docs/js/analysis/selector.js';
import { hitWalk } from '../scripts/historico/selector.mjs';
import { rng } from '../docs/js/util.js';

// Apuestas como las de selector.dayBets. La casa acierta lo que dice su cuota (con 5 % de
// margen); `boost` suma acierto a un mercado: lo que el selector tiene que descubrir.
function synth({ days = 20, perDay = 300, seed = 5, boost = 0 } = {}) {
  const random = rng(seed);
  const out = [];
  for (let d = 0; d < days; d++) {
    for (let i = 0; i < perDay; i++) {
      const q = 0.35 + random() * 0.55; // probabilidad real según la casa
      const market = i % 3 === 0 ? 'BTTS' : 'OU';
      const real = Math.min(0.97, q + (market === 'BTTS' ? boost : 0));
      out.push({ src: 'h', date: `2026-10-${String(d + 1).padStart(2, '0')}`, ev: `d${d}e${i}`, sport: 'football', market, base: market, side: 'over', line: 2.5, odds: Math.round((1 / (q * 1.05)) * 100) / 100, or: 'P', rep: null, pk: 1, lv: 'baja', pE: 0.5 + (random() - 0.5) * 0.1, pR: null, lg: null, win: random() < real ? 1 : 0 });
    }
  }
  return out;
}

test('datos de una apuesta: categorías y números', () => {
  const f = features({ sport: 'basketball', market: 'OU.pl_pts#X', side: 'under', odds: 1.25, or: 'PE', rep: '2.3', lv: 'moderada', pE: 0.62, pR: 0.7, lg: 'EE. UU.|NBA' });
  assert.ok(f.cats.includes('m~basketball~OU.pl~under'));
  assert.ok(f.cats.includes('s~OU.pl_pts~under'));
  assert.ok(f.cats.includes('or~PE') && f.cats.includes('rep~2.3') && f.cats.includes('lv~moderada'));
  assert.ok(f.cats.includes('red~OU.pl'), 'la red corrigió al estadístico');
  assert.ok(f.cats.includes('lg~EE. UU.|NBA~OU.pl~under'));
  assert.equal(Math.round(f.nums[0] * 100), Math.round(Math.log(0.8 / 0.2) * 100));
  // Sin probabilidad del modelo (un error de cuota que no fue pick): ceros.
  assert.deepEqual(features({ sport: 'football', market: 'OU', side: 'over', odds: 2, or: 'E' }).nums.slice(1), [0, 0, 0]);
});

test('entrenamiento: sigue a la cuota y aprende lo que un mercado acierta de más', () => {
  const bets = synth({ boost: 0.12 });
  const model = train(bets);
  const bet = (market, odds) => ({ sport: 'football', market, base: market, side: 'over', odds, or: 'P', lv: 'baja', pE: 0.5 });
  // A menor cuota, más acierto estimado; cerca de lo real (cuota 1.25 → la casa dice 76 %).
  assert.ok(predict(model, bet('OU', 1.25)) > predict(model, bet('OU', 1.8)) + 0.15);
  assert.ok(Math.abs(predict(model, bet('OU', 1.25)) - 0.76) < 0.06, `${predict(model, bet('OU', 1.25))}`);
  // El mercado que acierta de más queda por encima a la misma cuota.
  assert.ok(predict(model, bet('BTTS', 1.6)) > predict(model, bet('OU', 1.6)) + 0.05);
  assert.ok(model.cats['m~football~BTTS~over'] > model.cats['m~football~OU~over']);
});

test('acierto con margen: los partidos cuentan como una unidad', () => {
  const list = Array.from({ length: 100 }, (_, i) => ({ ev: `e${i}`, win: i < 80 ? 1 : 0 }));
  const loose = hitStats(list);
  assert.equal(loose.hit, 0.8);
  assert.ok(loose.low < 0.8 && loose.low > 0.72);
  // Las mismas apuestas en 10 partidos que aciertan o fallan enteros: mucho menos seguro.
  const grouped = hitStats(list.map((b, i) => ({ ...b, ev: `g${Math.floor(i / 10)}` })));
  assert.ok(grouped.low < loose.low - 0.05);
  assert.deepEqual(hitStats([]), { n: 0, w: 0, hit: null, low: null });
});

test('umbral: el más bajo que sostuvo el objetivo con margen; si ninguno, uno alto', () => {
  const random = rng(3);
  // Estimación bien calibrada: acierta lo que dice.
  const scored = Array.from({ length: 6000 }, (_, i) => {
    const p = 0.4 + random() * 0.55;
    return { p, bet: { ev: `e${i}`, win: random() < p ? 1 : 0, odds: 1 / p } };
  });
  const good = pickThreshold(scored);
  assert.equal(good.ok, true);
  assert.ok(good.threshold >= 0.6 && good.threshold <= 0.7, `umbral ${good.threshold}`);
  const picked = scored.filter((x) => x.p >= good.threshold).map((x) => x.bet);
  assert.ok(hitStats(picked).low >= 0.7);
  // Estimación inflada (dice 20 puntos más de lo que acierta): el umbral sube.
  const inflated = pickThreshold(scored.map((x) => ({ p: Math.min(0.99, x.p + 0.2), bet: x.bet })));
  assert.ok(inflated.threshold > good.threshold + 0.1);
  // Nada llega al objetivo: sin umbral que cumpla.
  const bad = pickThreshold(scored.map((x, i) => ({ p: x.p, bet: { ev: `b${i}`, win: i % 2, odds: 2 } })));
  assert.equal(bad.ok, false);
  assert.ok(bad.threshold >= START_THRESHOLD);
});

test('simulación día a día: lo elegido sostiene el objetivo sin haber visto esos días', () => {
  const walk = hitWalk(synth());
  const t = walk.walk.total;
  assert.ok(t.n > 200, `eligió ${t.n}`);
  assert.ok(t.hit >= 0.7, `acierto ${t.hit}`);
  assert.ok(t.n < t.of / 2, 'filtra: no elige la mayoría');
  assert.equal(walk.walk.days[0][1], START_THRESHOLD, 'los primeros días, umbral alto');
  assert.ok(walk.threshold < START_THRESHOLD && walk.ok);
  assert.ok(walk.evens.top.hit < 0.7, 'las de cuota alta no llegan');
  assert.ok(walk.bands.length && walk.markets.length);
});

test('día del historial: cada apuesta lleva lo que le dio cada método y su liga', () => {
  const pick = { eventId: 'fs:1', sport: 'football', market: 'BTTS@h1', sel: 'no', line: null, key: 'BTTS@h1|no|', odds: 1.2, status: 'won', level: 'moderada_alta', p: 0.78 };
  const day = {
    date: '2026-11-01',
    analyses: [
      { method: 'estadistico', created: '1', picks: [pick], valuePicks: [], events: { 'fs:1': { country: 'ESPAÑA', league: 'LaLiga - Jornada 3' } } },
      { method: 'red_neuronal', created: '2', picks: [{ ...pick, p: 0.81 }], valuePicks: [] },
    ],
  };
  const [b] = dayBets(day);
  assert.deepEqual([b.pE, b.pR, b.lg, b.or, b.lv], [0.78, 0.81, 'ESPAÑA|LaLiga', 'P', 'moderada_alta']);
});

test('ambos anotan en el 1.er tiempo no entra: ni para aprender ni para elegir', () => {
  const h1 = { sport: 'football', market: 'BTTS@h1', base: 'BTTS@h1', side: 'no', odds: 1.2, or: 'P', win: 1 };
  assert.equal(usable(h1), false);
  assert.equal(usable({ ...h1, market: 'BTTS', base: 'BTTS' }), true);
  assert.equal(usable({ sport: 'basketball', market: 'OU@h1', base: 'OU@h1', odds: 1.8 }), true);
  // 500 apuestas de ese mercado que aciertan siempre no cambian lo aprendido ni salen en la simulación.
  const bets = synth({ days: 12 });
  const extra = Array.from({ length: 500 }, (_, i) => ({ ...h1, src: 'h', date: bets[i].date, ev: `h1-${i}`, pE: 0.8, pR: null, lv: 'moderada_alta', rep: null, pk: 1, lg: null }));
  assert.deepEqual(train([...bets, ...extra]), train(bets));
  assert.ok(!hitWalk([...bets, ...extra]).markets.some(([k]) => k.includes('BTTS@h1')));
});
