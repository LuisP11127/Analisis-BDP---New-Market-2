// RN All: una sola red para todos los mercados (el tercer método).
import assert from 'node:assert/strict';
import test from 'node:test';
import { FEATURE_VERSION, FEATURES } from '../docs/js/analysis/features.js';
import { MARKETS } from '../docs/js/analysis/picks.js';
import { UNIQUE_ID, UNIQUE_INPUTS, UniqueNet, uniqueX } from '../docs/js/analysis/red-unica.js';
import { applyMethod, METHODS } from '../docs/js/analysis/engine.js';
import { rng } from '../docs/js/util.js';

const Z = FEATURES.indexOf('zLine');

test('variables: las de las redes, el mercado y el deporte', () => {
  assert.equal(UNIQUE_INPUTS, FEATURES.length + MARKETS.length + 3);
  const x = new Array(FEATURES.length).fill(0.5);
  const a = uniqueX({ sport: 'football', market: 'OU', x });
  const b = uniqueX({ sport: 'basketball', market: 'OU.pl_stl#Jugador', x });
  assert.equal(a.length, UNIQUE_INPUTS);
  assert.deepEqual(a.slice(0, FEATURES.length), x);
  assert.equal(a.slice(FEATURES.length).filter((v) => v === 1).length, 2, 'un mercado y un deporte');
  assert.notDeepEqual(a.slice(FEATURES.length), b.slice(FEATURES.length));
  assert.ok(b, 'los de jugador sin red propia (robos) también entran: todos los Más/Menos de jugador son un mercado');
  assert.equal(uniqueX({ sport: 'football', market: '1X2', x }), null, 'mercado fuera de la lista');
  assert.equal(uniqueX({ sport: 'football', market: 'OU', x: [1, 2] }), null, 'otra versión de las variables');
  assert.deepEqual(METHODS, ['estadistico', 'red_neuronal', 'red_unica']);
});

// Filas donde la estadística dice 50 % y el resultado depende de zLine, en varios mercados.
function rows(n, seed = 3) {
  const r = rng(seed);
  const markets = [
    ['football', 'OU'],
    ['football', 'OU.corners'],
    ['basketball', 'OU'],
    ['basketball', 'OU.pl_pts#Jugador'],
    ['baseball', 'ML'],
  ];
  return Array.from({ length: n }, (_, i) => {
    const [sport, market] = markets[i % markets.length];
    const x = new Array(FEATURES.length).fill(0);
    x[Z] = r() * 2 - 1;
    return { sport, market, x, pBase: 0.5, y: r() < (x[Z] > 0 ? 0.8 : 0.2) ? 1 : 0, start: i, realOdds: 1 };
  });
}

test('aprende de todos los mercados a la vez y, aprobada, corrige; si no, da la del estadístico', () => {
  const net = UniqueNet.train(rows(3000), { epochs: 120 });
  assert.ok(net.trained, `con señal clara aprueba: ${JSON.stringify(net.status().meta)}`);
  const x = new Array(FEATURES.length).fill(0);
  x[Z] = 0.9;
  const c = { sport: 'football', market: 'OU.cards', sel: 'over', line: 4.5, x, pBase: 0.5, best: { price: 1.9 } };
  assert.ok(net.predict(c) > 0.6, 'corrige también un mercado con pocas filas propias');
  // Guardada y leída igual; con otras variables no se usa.
  const copy = UniqueNet.fromJSON(JSON.parse(JSON.stringify(net.toJSON())));
  assert.ok(Math.abs(copy.predict(c) - net.predict(c)) < 1e-3);
  assert.equal(UniqueNet.fromJSON({ ...net.toJSON(), featureVersion: FEATURE_VERSION - 1 }).trained, false);
  // Sin señal: no aprueba y da la probabilidad estadística.
  const noise = rows(1500, 9).map((r, i) => ({ ...r, y: i % 2 }));
  const off = UniqueNet.train(noise, { epochs: 60 });
  assert.equal(off.trained, false);
  assert.equal(off.predict(c), 0.5);
  // En el análisis: método red_unica; el otro lado de la línea es lo que falta.
  const pair = [
    { ...c, sel: 'over', key: 'a', eventId: 'e', p: 0.5 },
    { ...c, sel: 'under', key: 'b', eventId: 'e', p: 0.5, pBase: 0.5 },
  ];
  const out = applyMethod(pair, 'red_unica', net);
  assert.equal(out[0].net, UNIQUE_ID);
  assert.ok(Math.abs(out[0].p + out[1].p - 1) < 1e-9);
  assert.deepEqual(applyMethod(pair, 'red_unica', off).map((x) => x.p), [0.5, 0.5]);
  assert.deepEqual(applyMethod(pair, 'red_unica', null).map((x) => x.p), [0.5, 0.5]);
});
