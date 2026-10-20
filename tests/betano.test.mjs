import assert from 'node:assert/strict';
import test from 'node:test';
import { MARKET_TAB, NOT_MARKET_TAB } from '../extension/sources/betano.js';

const isMarketTab = (t) => MARKET_TAB.test(t) && !NOT_MARKET_TAB.test(t);

test('Betano: reconoce las pestañas de mercados por su nombre', () => {
  for (const t of ['Todo', 'Primer Tiempo', 'Goles', 'Córners', 'Córners 8', 'Corners (12)', 'Tarjetas', 'Tiros', 'Tiros al arco', 'Jugadores', '1ª Mitad', 'Hándicap Asiático', 'Todos']) {
    assert.ok(isMarketTab(t), t);
  }
});

test('Betano: no pulsa las pestañas sin cuotas que vio la extensión en la página real', () => {
  // Las que pulsaba la 0.5.7 en cada partido (análisis del 20/10): ninguna trae mercados.
  for (const t of ['Abiertas Resueltas', 'Abiertas', 'Resueltas', 'Resumen', 'Frente a frente', 'Clasificación', 'Estadísticas de Jugadores']) {
    assert.ok(!isMarketTab(t), t);
  }
  // La vista inicial ya trae los principales; las combinadas no se analizan.
  for (const t of ['Más populares', 'Crear Apuesta', 'Promociones']) assert.ok(!isMarketTab(t), t);
});
