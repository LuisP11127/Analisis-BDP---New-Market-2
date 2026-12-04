// Calibración de los mercados con el archivo diario (data/historico/flashscore): cada
// partido archivado trae la probabilidad del análisis estadístico (kp, la de la
// página) en las líneas reales de Apuesta Total y su resultado. De cada mercado se
// busca la calibración final (escala logit: p → sigmoid(t · logit(p) + shift)) que
// baja la pérdida logarítmica:
//  - los mercados sin calibrar (picks.js, calibrated: false) la usan en la página al
//    llegar a CALIBRATION_RESULTS resultados (se revisa cada día);
//  - los ya calibrados con los históricos se recalibran cada semana (los lunes, o con
//    --semanal) si con al menos RECAL_RESULTS resultados la pérdida baja RECAL_GAIN o
//    más; el resto de la semana se queda la de ese día.
// Antes de aplicar una calibración se comprueba con resultados que no se usaron para
// ajustarla (holdout): ajustada con el 70 % más viejo, tiene que perder menos que sin
// calibrar en el 30 % más reciente (11/11/2026: en remates, ganador y total del básquet,
// total del 1.er tiempo, ambos anotan y córners la calibración ajustada con todo
// empeoraba los resultados nuevos). Si no pasa: un mercado sin calibrar queda con su
// probabilidad tal cual (t 1, shift 0: se comprobó con resultados que no hace falta
// corregirla) y uno ya calibrado, con la calibración de los históricos.
// Corre en el flujo "Archivo diario" y escribe docs/data/modelo/calibracion.json.
// Uso: node scripts/historico/calibracion.mjs [--semanal]
import fs from 'node:fs';
import path from 'node:path';
import { calibrate } from '../../docs/js/analysis/models.js';
import { settle } from '../../docs/js/analysis/markets.js';
import { parseMarketId } from '../../docs/js/analysis/catalog.js';
import { CALIBRATION_RESULTS, marketInfo, marketKey } from '../../docs/js/analysis/picks.js';
import { withPlayers } from '../../docs/js/history.js';
import { PLAYER_FIELDS } from './archivo.mjs';
import { finished } from './repeticion/comun.mjs';
import { ROOT, log } from './comun.mjs';

const OUT = path.resolve('docs/data/modelo/calibracion.json');
const SPORTS = ['football', 'basketball', 'baseball'];
const SIDES = { OU: ['over', 'under'], HCP: ['home', 'away'], BTTS: ['yes', 'no'], ML: ['home', 'away'] };
const MAX_PER_MARKET = 5000; // los más recientes
const RECAL_RESULTS = 1000;
const RECAL_GAIN = 0.0005;

// Partido archivado → resultado como lo liquida la página (markets.settle).
export function archiveResult(m, sport) {
  if (!Array.isArray(m.g)) return null;
  if (sport === 'football') {
    // Con prórroga las estadísticas son de 120 minutos (la casa liquida a los 90): no va.
    if (m.st !== 'FT' || !m.ls) return null;
    const stats = {};
    const put = (code, v, scope = 'ft') => {
      if (Array.isArray(v)) (stats[code] ||= {})[scope] = v;
    };
    put('corners', m.s?.c);
    if (m.c1) put('corners', [m.c1[0], m.c1[1]], 'h1');
    put('shots', m.s?.s);
    put('shots_on', m.s?.t);
    put('yellows', m.s?.y);
    put('reds', m.s?.r);
    if (m.s?.y && m.s?.r) put('cards', [m.s.y[0] + m.s.r[0], m.s.y[1] + m.s.r[1]]);
    return finished(m.g, { per: m.ls, nReg: 2, final: m.g, stats });
  }
  const base = finished(m.g);
  if (sport === 'basketball') {
    const per = m.q && m.q[0].length >= 4 && m.q[0].length === m.q[1].length ? m.q[0].map((v, i) => [v, m.q[1][i]]) : null;
    const res = per ? { ...base, per } : base;
    if (!m.p) return res;
    const box = {};
    for (const list of m.p) for (const [, name, , ...values] of list) box[name] = Object.fromEntries(PLAYER_FIELDS.map((f, i) => [f, values[i]]));
    return withPlayers(res, box, 'basketball');
  }
  return base;
}

// Filas para calibrar: { key, p, y, house, t } de cada línea con probabilidad del análisis.
export function calibrationRows(m, sport) {
  if (!m.kp) return [];
  const res = archiveResult(m, sport);
  if (!res) return [];
  const rows = [];
  for (const [market, lines] of Object.entries(m.kp)) {
    const sides = SIDES[parseMarketId(market)?.t];
    if (!sides || !marketInfo(sport, market)) continue;
    for (const [line, p] of lines) {
      const status = settle({ market, sel: sides[0], line }, res, sport);
      if (status !== 'won' && status !== 'lost') continue;
      const k = (m.k?.[market] || []).find((x) => (x[0] ?? null) === (line ?? null));
      const house = k ? 1 / k[1] / (1 / k[1] + 1 / k[2]) : null;
      rows.push({ key: marketKey(sport, market), p, y: status === 'won' ? 1 : 0, house, t: m.t });
    }
  }
  return rows;
}

const bce = (p, y) => {
  const q = Math.min(1 - 1e-6, Math.max(1e-6, p));
  return -(y * Math.log(q) + (1 - y) * Math.log(1 - q));
};
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const T = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
const SHIFT = [-0.3, -0.2, -0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15, 0.2, 0.3];

// Calibración que menos pierde con esas filas, con lo que perdía sin calibrar y la casa.
export function fitCalibration(rows) {
  let best = { t: 1, shift: 0, loss: Infinity };
  for (const t of T) {
    for (const shift of SHIFT) {
      const loss = mean(rows.map((r) => bce(calibrate(r.p, t, shift), r.y)));
      if (loss < best.loss - 1e-9) best = { t, shift, loss };
    }
  }
  const withHouse = rows.filter((r) => r.house != null);
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  return {
    n: rows.length,
    t: best.t,
    shift: best.shift,
    loss: r4(best.loss),
    raw: r4(mean(rows.map((r) => bce(r.p, r.y)))),
    house: withHouse.length ? r4(mean(withHouse.map((r) => bce(r.house, r.y)))) : null,
  };
}

// Prueba con resultados nuevos: calibración ajustada con el 70 % más viejo (filas en
// orden de fecha) medida en el 30 % más reciente, frente a sin calibrar. ok: la
// calibración pierde al menos HOLDOUT_GAIN menos.
const HOLDOUT_GAIN = 0.0005;
export function holdout(rows) {
  const cut = Math.floor(rows.length * 0.7);
  const train = rows.slice(0, cut);
  const test = rows.slice(cut);
  if (train.length < 100 || test.length < 50) return { ok: false, test: test.length };
  const fit = fitCalibration(train);
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const loss = mean(test.map((r) => bce(calibrate(r.p, fit.t, fit.shift), r.y)));
  const raw = mean(test.map((r) => bce(r.p, r.y)));
  return { ok: raw - loss >= HOLDOUT_GAIN, test: test.length, loss: r4(loss), raw: r4(raw) };
}

// Todas las filas del archivo, por mercado (de la lista de picks.js).
function archiveRows() {
  const byKey = new Map();
  for (const sport of SPORTS) {
    const dir = path.join(ROOT, 'flashscore', sport);
    if (!fs.existsSync(dir)) continue;
    for (const year of fs.readdirSync(dir).sort()) {
      for (const f of fs.readdirSync(path.join(dir, year)).sort()) {
        const day = JSON.parse(fs.readFileSync(path.join(dir, year, f), 'utf8'));
        for (const m of day.matches) for (const r of calibrationRows(m, sport)) (byKey.get(r.key) || byKey.set(r.key, []).get(r.key)).push(r);
      }
    }
  }
  return byKey;
}

// Entrada de un mercado: la calibración y si la página la usa (ver arriba). old: la
// entrada anterior; weekly: día de recalibrar los ya calibrados.
export function marketEntry(rows, { calibrated, old = null, weekly = false }) {
  const enough = rows.length >= CALIBRATION_RESULTS;
  const fit = enough ? fitCalibration(rows) : { n: rows.length };
  const check = enough ? holdout(rows) : null;
  const held = check ? { holdout: { n: check.test, loss: check.loss, raw: check.raw } } : {};
  if (!calibrated) {
    if (!enough) return { ...fit, apply: false };
    // Si la calibración no se sostiene en holdout, el mercado sigue sin aprobarse (apply: false).
    return check.ok ? { ...fit, ...held, apply: fit.loss < fit.raw } : { ...fit, ...held, t: 1, shift: 0, loss: fit.raw, apply: false };
  }
  if (!weekly && old) return old;
  return { ...fit, ...held, apply: weekly && rows.length >= RECAL_RESULTS && fit.raw - fit.loss >= RECAL_GAIN && Boolean(check?.ok) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : null;
  const weekly = process.argv.includes('--semanal') || new Date().getUTCDay() === 1;
  const markets = {};
  for (const [key, all] of [...archiveRows()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const rows = all.sort((a, b) => a.t - b.t).slice(-MAX_PER_MARKET);
    const [sport, market] = key.split(/:(.*)/s);
    markets[key] = marketEntry(rows, { calibrated: Boolean(marketInfo(sport, market)?.calibrated), old: old?.markets?.[key], weekly });
    const e = markets[key];
    log(`${key}: ${rows.length} resultados${e.t != null ? ` · t ${e.t}, ${e.shift} · pérdida ${e.raw} → ${e.loss} (casa ${e.house})` : ''}${e.apply ? ' · se aplica' : ''}`);
  }
  // Sin cambios no se reescribe (la fecha sola no merece un cambio en el repositorio).
  if (old && JSON.stringify(old.markets) === JSON.stringify(markets)) log('Calibración sin cambios');
  else {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, `${JSON.stringify({ generated: new Date().toISOString(), min: CALIBRATION_RESULTS, markets }, null, 1)}\n`);
    log(`Escrito ${path.relative(process.cwd(), OUT)} (${Object.keys(markets).length} mercados)`);
  }
}
