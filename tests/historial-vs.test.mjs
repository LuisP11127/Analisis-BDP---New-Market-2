import assert from 'node:assert/strict';
import test from 'node:test';
import { daySummary, totals } from '../docs/js/history.js';

// "vs" (Más/Menos, Sí/No y Local/Visita) ya no está en el Historial: el resumen de cada
// día no guarda los lados (el índice pesa menos). Los lados siguen en Core.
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
      picks: [pick(1, 'OU|over|2.5', 'moderada', 'won', 2), pick(2, 'OU|under|2.5', 'moderada_alta', 'lost'), pick(4, 'BTTS|no|', 'baja', 'won', 1.7)],
      combos: [],
    },
  ],
};

test('el resumen del día y los totales no guardan los lados (vs)', () => {
  const s = daySummary(day);
  assert.equal(s.methods.estadistico.vs, undefined);
  assert.equal(s.methods.estadistico.won, 1);
  assert.equal(s.methods.estadistico.lost, 1);
  const t = totals({ days: { a: s, b: s } });
  assert.equal(t.methods.estadistico.vs, undefined);
  assert.equal(t.methods.estadistico.won, 2);
});
