import assert from 'node:assert/strict';
import test from 'node:test';
import { addSides, daySummary, sideOf, sideStats, sidesOf, totals } from '../docs/js/history.js';

// Picks con su lado (sel), como los guarda el análisis.
const pick = (eventId, key, level, status, odds = 1.8, sport = 'football') => {
  const [market, sel] = key.split('|');
  return { eventId, key, sport, market, sel, level, status, odds };
};

const day = {
  date: '2026-10-22',
  analyses: [
    {
      id: 'est-1',
      method: 'estadistico',
      created: '2026-10-22T10:00:00Z',
      picks: [
        pick(1, 'OU|over|2.5', 'moderada', 'won', 2),
        pick(2, 'OU|under|2.5', 'moderada_alta', 'lost'),
        pick(3, 'OU.corners|under|9.5', 'moderada', 'won', 1.5),
        pick(4, 'BTTS|no|', 'baja', 'won', 1.7),
        pick(5, 'BTTS|yes|', 'moderada', 'pending'),
        pick(6, 'HCP.corners|home|-1.5', 'moderada', 'lost'),
        pick(7, 'OU|over|220.5', 'moderada', 'won', 1.9, 'basketball'),
        pick(8, 'HCP|away|+4.5', 'moderada', 'won', 1.9, 'basketball'),
        pick(9, '1X2|draw|', 'moderada', 'won', 3.2),
      ],
      combos: [],
    },
    {
      id: 'rn-1',
      method: 'red_neuronal',
      created: '2026-10-22T10:00:00Z',
      picks: [pick(1, 'OU|over|2.5', 'baja', 'won', 2)],
      combos: [],
    },
  ],
};

test('vs: lado de cada apuesta (Más/Menos, Sí/No, Local/Visita)', () => {
  assert.equal(sideOf({ sel: 'over' }), 'over');
  assert.equal(sideOf({ sel: 'yes' }), 'yes');
  assert.equal(sideOf({ sel: 'away' }), 'away');
  assert.equal(sideOf({ sel: 'draw' }), null, 'el empate no tiene lado contrario');
  assert.equal(sideOf(null), null);
});

test('vs: resultados por tipo de mercado y lado, y la suma por deporte', () => {
  const by = sideStats(day.analyses[0].picks);
  assert.equal(by['football|OU'].over.won, 1);
  assert.equal(by['football|OU'].under.lost, 1);
  assert.equal(by['football|BTTS'].yes.pending, 1);
  assert.equal(by['basketball|HCP'].away.won, 1);
  assert.equal(Object.keys(by).some((k) => k.includes('1X2')), false, 'sin lado: no entra');
  const all = sidesOf(by);
  assert.equal(all.over.won, 2, 'Más de fútbol y de básquet');
  assert.equal(all.under.n, 2);
  assert.equal(all.under.won, 1);
  assert.equal(sidesOf(by, 'football').over.n, 1);
  assert.equal(sidesOf(by, 'basketball').away.won, 1);
  assert.equal(sidesOf(by, 'basketball').under, undefined);
});

test('vs: el resumen del día guarda los lados sin Baja y los de Baja aparte, y se suman por días', () => {
  const s = daySummary(day);
  const est = s.methods.estadistico.vs;
  assert.deepEqual(Object.keys(est).sort(), ['baja', 'main']);
  assert.equal(sidesOf(est.main).no, undefined, 'el No de Baja va aparte');
  assert.equal(sidesOf(est.baja).no.won, 1);
  assert.equal(sidesOf(est.main).over.won, 2);
  assert.ok(Math.abs(sidesOf(est.main).over.profit - (1 + 0.9)) < 1e-9);
  assert.equal(sidesOf(s.methods.red_neuronal.vs.baja).over.won, 1, 'cada método con sus niveles');
  assert.equal(s.byMethod?.estadistico?.vs, undefined);
  const t = totals({ days: { a: s, b: s } });
  assert.equal(sidesOf(t.methods.estadistico.vs.main).over.won, 4);
  assert.equal(sidesOf(t.methods.estadistico.vs.main, 'football').home.lost, 2);
  assert.equal(sidesOf(addSides(addSides({}, t.methods.estadistico.vs.main), t.methods.estadistico.vs.baja)).no.won, 2, 'con Baja');
});
