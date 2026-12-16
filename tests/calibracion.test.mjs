// Calibración con el archivo diario: cada partido archivado con la probabilidad del
// análisis en las líneas reales y su resultado; con 300 resultados, el mercado sin
// calibrar se calibra y la página lo trata como calibrado.
import assert from 'node:assert/strict';
import test from 'node:test';
import { archiveResult, calibrationRows, fitCalibration, marketEntry } from '../scripts/historico/calibracion.mjs';
import { CALIBRATION_RESULTS, isCalibrated, levelOf, liveCalibration, noSkillMarket, setCalibration } from '../docs/js/analysis/picks.js';
import { calibrate } from '../docs/js/analysis/models.js';

// Partido de fútbol archivado: 2-1, córners 6-3 (1.er tiempo 4-1), remates 14-9, tiros al arco 5-2.
const football = {
  id: 'fs:a',
  t: 1792270800,
  g: [2, 1],
  st: 'FT',
  ls: [[1, 0], [1, 1]],
  s: { c: [6, 3], y: [2, 3], r: [0, 0], s: [14, 9], t: [5, 2] },
  c1: [4, 1, 5],
  k: { 'HCP.corners': [[-1.5, 1.9, 1.9]], 'OU.shots_on': [[6.5, 1.85, 1.95]], OU: [[2.5, 2, 1.8]] },
  kp: { 'HCP.corners': [[-1.5, 0.62]], 'OU.shots_on': [[6.5, 0.48]], 'OU.corners@h1': [[4.5, 0.4]], OU: [[2.5, 0.51]] },
};

test('archivo → resultado: se liquida como en la página', () => {
  const rows = calibrationRows(football, 'football');
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  // Local −1.5 en córners: 6 − 3 − 1.5 > 0, ganó. Tiros al arco 7 > 6.5: Más ganó. Córners 1.er tiempo 5 > 4.5. Goles 3 > 2.5.
  assert.deepEqual(
    [by['football:HCP.corners'].y, by['football:OU.shots_on'].y, by['football:OU.corners@h1'].y, by['football:OU'].y],
    [1, 1, 1, 1],
  );
  assert.equal(by['football:HCP.corners'].p, 0.62);
  assert.equal(Math.round(by['football:OU.shots_on'].house * 1000) / 1000, Math.round((1 / 1.85 / (1 / 1.85 + 1 / 1.95)) * 1000) / 1000);
  assert.equal(by['football:OU.corners@h1'].house, null, 'sin esa línea en k, sin la casa');
  // Con prórroga (las estadísticas son de 120 minutos) o sin probabilidades, nada.
  assert.equal(archiveResult({ ...football, st: 'AET' }, 'football'), null);
  assert.deepEqual(calibrationRows({ ...football, kp: undefined }, 'football'), []);
});

test('básquet: los Más/Menos de jugador se liquidan con la tabla del archivo', () => {
  const m = {
    id: 'fs:b',
    t: 1792270800,
    g: [110, 100],
    q: [[30, 25, 30, 25], [25, 25, 25, 25]],
    // [id, nombre, titular, min, pts, reb, ast, tpm, ...]
    p: [[['fs:1', 'LeBron James', null, 36, 28, 8, 9, 2, 1, 1, 3, 1, 7, 6, 10, 20, 5, 7]], [['fs:2', 'Jayson Tatum', null, 38, 22, 10, 4, 3, 1, 0, 2, 2, 8, 4, 8, 19, 9, 5]]],
    k: { 'OU.pl_pts#LeBron James': [[25.5, 1.85, 1.95]], 'OU.pl_reb#Jayson Tatum': [[10.5, 1.9, 1.9]] },
    kp: { 'OU.pl_pts#LeBron James': [[25.5, 0.55]], 'OU.pl_reb#Jayson Tatum': [[10.5, 0.5]] },
  };
  const rows = calibrationRows(m, 'basketball');
  assert.deepEqual(
    rows.map((r) => [r.key, r.y]),
    [
      ['basketball:OU.player', 1],
      ['basketball:OU.player', 0],
    ],
  );
});

test('la calibración que menos pierde: un análisis que se pasa de seguro se acerca al 50 %', () => {
  // Dice 70 % y acierta 55 %: la calibración baja t.
  const rows = [];
  for (let i = 0; i < 400; i++) rows.push({ p: i % 2 ? 0.7 : 0.3, y: i % 2 ? (i % 20 < 11 ? 1 : 0) : i % 20 < 11 ? 0 : 1, house: 0.5 });
  const fit = fitCalibration(rows);
  assert.ok(fit.t < 1, `t ${fit.t}`);
  assert.ok(fit.loss < fit.raw);
  assert.equal(fit.n, 400);
  assert.equal(fit.house, 0.6931);
});

test('la página: con la calibración del archivo, el mercado sin calibrar pasa a calibrado', () => {
  assert.equal(isCalibrated('football', 'HCP.corners'), false);
  assert.equal(levelOf(0.85, undefined, isCalibrated('football', 'HCP.corners')), 'moderada_alta');
  setCalibration({ markets: { 'football:HCP.corners': { n: CALIBRATION_RESULTS, t: 0.5, shift: 0, apply: true }, 'football:OU.shots': { n: 120 } } });
  assert.equal(isCalibrated('football', 'HCP.corners'), true);
  assert.equal(liveCalibration('football', 'HCP.corners').t, 0.5);
  assert.equal(levelOf(0.85, undefined, isCalibrated('football', 'HCP.corners')), 'alta');
  // Sin llegar a los resultados que hacen falta, o un mercado ya calibrado: nada cambia.
  assert.equal(isCalibrated('football', 'OU.shots'), false);
  assert.equal(liveCalibration('football', 'OU.shots'), null);
  setCalibration({ markets: { 'football:OU': { n: 1200, t: 0.9, shift: 0, apply: true }, 'football:BTTS': { n: 1200, t: 0.9, shift: 0, apply: false } } });
  assert.equal(liveCalibration('football', 'OU').t, 0.9, 'recalibración semanal de un mercado calibrado');
  assert.equal(liveCalibration('football', 'BTTS'), null);
  assert.equal(Math.round(calibrate(0.8, 0.5) * 1000) / 1000, 0.667);
  setCalibration(null);
  assert.equal(isCalibrated('football', 'HCP.corners'), false);
});

test('recalibración: los sin calibrar cada día al llegar a 300; los calibrados solo los lunes y si mejora', () => {
  const over = (n) => Array.from({ length: n }, (_, i) => ({ p: i % 2 ? 0.7 : 0.3, y: i % 2 ? (i % 20 < 11 ? 1 : 0) : i % 20 < 11 ? 0 : 1, house: 0.5 }));
  assert.equal(marketEntry(over(299), { calibrated: false }).apply, false);
  assert.equal(marketEntry(over(300), { calibrated: false }).apply, true);
  const old = { n: 500, t: 0.8, shift: 0, apply: true };
  assert.equal(marketEntry(over(1200), { calibrated: true, old }), old, 'fuera del lunes se queda la de la semana');
  assert.equal(marketEntry(over(1200), { calibrated: true, old, weekly: true }).apply, true);
  assert.equal(marketEntry(over(900), { calibrated: true, old, weekly: true }).apply, false, 'hacen falta 1000');
  // Si ya está bien calibrado (dice 55 % y acierta 55 %), no se cambia.
  const fine = Array.from({ length: 1200 }, (_, i) => ({ p: 0.55, y: i % 20 < 11 ? 1 : 0, house: 0.5 }));
  assert.equal(marketEntry(fine, { calibrated: true, weekly: true }).apply, false);
});

test('calibración: solo si se sostiene con resultados que no se usaron para ajustarla', async () => {
  const { holdout } = await import('../scripts/historico/calibracion.mjs');
  // Los primeros 700 dicen 70 % y aciertan 55 %; los 300 más recientes aciertan el 70 %.
  const rows = Array.from({ length: 1000 }, (_, i) => {
    const late = i >= 700;
    const hit = late ? i % 10 < 7 : i % 20 < 11;
    const over = i % 2 === 1;
    return { p: over ? 0.7 : 0.3, y: over ? (hit ? 1 : 0) : hit ? 0 : 1, house: 0.5, t: i };
  });
  const h = holdout(rows);
  assert.equal(h.ok, false, `ajustada con los viejos empeora los nuevos: ${h.loss} frente a ${h.raw}`);
  const e = marketEntry(rows, { calibrated: false });
  assert.deepEqual([e.apply, e.t, e.shift], [false, 1, 0], 'sin calibrar: si no pasa holdout no se aprueba');
  assert.ok(e.holdout.n === 300);
  assert.equal(marketEntry(rows, { calibrated: true, weekly: true }).apply, false, 'calibrado: queda la de los históricos');
  // Si los nuevos también aciertan el 55 %, la calibración se sostiene y se aplica.
  const steady = rows.map((r, i) => ({ ...r, y: r.p > 0.5 ? (i % 20 < 11 ? 1 : 0) : i % 20 < 11 ? 0 : 1 }));
  assert.equal(holdout(steady).ok, true);
  const s = marketEntry(steady, { calibrated: false });
  assert.ok(s.apply && s.t < 1, `t ${s.t}`);
});

test('calibración plana (t ≤ 0.1): el mercado no se calibra y queda marcado sin señal', () => {
  setCalibration({ markets: { 'basketball:HCP': { n: 4941, t: 0.05, shift: -0.05, apply: true }, 'basketball:ML': { n: 5000, t: 0.7, shift: 0, apply: true }, 'football:HCP.corners': { n: 1414, t: 0.05, shift: -0.05, apply: false } } });
  assert.equal(liveCalibration('basketball', 'HCP'), null);
  assert.equal(noSkillMarket('basketball', 'HCP'), true);
  assert.equal(liveCalibration('basketball', 'ML').t, 0.7);
  assert.equal(noSkillMarket('basketball', 'ML'), false);
  assert.equal(noSkillMarket('football', 'HCP.corners'), false, 'solo si la calibración se aplica');
  assert.equal(isCalibrated('basketball', 'HCP'), true, 'sigue marcado como calibrado en la lista');
  setCalibration(null);
  assert.equal(noSkillMarket('basketball', 'HCP'), false);
});
