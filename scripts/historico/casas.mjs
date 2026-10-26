// Apuesta Total frente a Betano: con las cuotas de las dos casas en las mismas líneas
// que guarda el historial (casas: history.mergeHouses; solo con la extensión, que es
// la que lee Betano) y los resultados del archivo diario (data/historico/flashscore),
// mide cuál de las dos acierta más con sus probabilidades (sin el margen de cada una)
// y si, cuando no coinciden, apostar en una casa al lado que la otra ve más probable
// deja ganancia. Solo lee; no cambia nada.
// Uso: node scripts/historico/casas.mjs [--desde AAAA-MM-DD] [--diferencia 0.03]
import fs from 'node:fs';
import path from 'node:path';
import { parseMarketId } from '../../docs/js/analysis/catalog.js';
import { settle } from '../../docs/js/analysis/markets.js';
import { addDays, limaDateOf } from '../../docs/js/util.js';
import { archivePath } from './archivo.mjs';
import { archiveResult } from './calibracion.mjs';
import { ROOT } from './comun.mjs';

const HISTORY = path.resolve('docs/data/historial');
const SIDES = { OU: ['over', 'under'], HCP: ['home', 'away'], BTTS: ['yes', 'no'], ML: ['home', 'away'] };
const NAMES = { apuestatotal: 'Apuesta Total', betano: 'Betano' };

const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);
const noVig = (a, b) => 1 / a / (1 / a + 1 / b);
const bce = (p, y) => -(y * Math.log(p) + (1 - y) * Math.log(1 - p));

// Partido del archivo diario (el día de inicio en Lima o el siguiente/anterior).
const archives = new Map();
function archived(sport, id, start) {
  const day = limaDateOf(start);
  for (const date of [day, addDays(day, 1), addDays(day, -1)]) {
    const file = path.join(ROOT, archivePath(sport, date));
    if (!archives.has(file)) archives.set(file, new Map((readJson(file)?.matches || []).map((m) => [m.id, m])));
    const m = archives.get(file).get(id);
    if (m) return m;
  }
  return null;
}

// Una fila por línea con resultado: { sport, market, p: [prob. del lado 1 en cada casa], prices: [[lado 1, lado 2] de cada casa], y }.
export function houseRows(day, archive = archived) {
  const order = day.casas?.orden || [];
  const events = Object.assign({}, ...(day.analyses || []).map((a) => a.events || {}));
  const rows = [];
  for (const [id, { k }] of Object.entries(day.casas?.partidos || {})) {
    const ev = events[id];
    const m = ev && archive(ev.sport, id, ev.start);
    const res = m && archiveResult(m, ev.sport);
    if (!res) continue;
    for (const [market, lines] of Object.entries(k)) {
      const sides = SIDES[parseMarketId(market)?.t];
      if (!sides) continue;
      for (const [line, ...odds] of lines) {
        const status = settle({ market, sel: sides[0], line }, res, ev.sport);
        if (status !== 'won' && status !== 'lost') continue;
        const prices = order.map((_, i) => [odds[2 * i], odds[2 * i + 1]]);
        rows.push({ sport: ev.sport, market, prices, p: prices.map(([a, b]) => noVig(a, b)), y: status === 'won' ? 1 : 0 });
      }
    }
  }
  return { order, rows };
}

// Apuestas "en la casa B al lado que la casa A ve más probable" cuando A le da al menos `gap` más.
export function followBets(rows, a, b, gap) {
  const bets = [];
  for (const r of rows) {
    const d = r.p[a] - r.p[b];
    if (Math.abs(d) < gap) continue;
    const side = d > 0 ? 0 : 1;
    bets.push({ price: r.prices[b][side], won: (side === 0) === (r.y === 1), expected: side === 0 ? r.p[a] : 1 - r.p[a] });
  }
  return bets;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const arg = (name, def) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : def;
  };
  const from = arg('--desde', '0000');
  const gap = Number(arg('--diferencia', 0.03));
  let order = null;
  const rows = [];
  for (const f of fs.readdirSync(HISTORY).filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x) && x >= from).sort()) {
    const day = readJson(path.join(HISTORY, f));
    if (!day.casas) continue;
    const r = houseRows(day);
    if (order && r.order.join() !== order.join()) continue;
    order = r.order;
    rows.push(...r.rows);
  }
  if (!rows.length) {
    console.log('Todavía no hay líneas con las cuotas de las dos casas y su resultado.');
    process.exit(0);
  }
  const pct = (x) => `${(100 * x).toFixed(1)} %`;
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const bySport = rows.reduce((o, r) => ((o[r.sport] = (o[r.sport] || 0) + 1), o), {});
  console.log(`${rows.length} líneas con resultado (${Object.entries(bySport).map(([s, n]) => `${s} ${n}`).join(', ')})`);
  console.log('\nPérdida logarítmica (más baja = probabilidades más acertadas):');
  order.forEach((h, i) => console.log(`  ${NAMES[h] || h}: ${mean(rows.map((r) => bce(r.p[i], r.y))).toFixed(4)}`));
  console.log(`  promedio de las dos: ${mean(rows.map((r) => bce(mean(r.p), r.y))).toFixed(4)}`);
  const apart = rows.filter((r) => Math.abs(r.p[0] - r.p[1]) >= gap);
  console.log(`\nNo coinciden por ${Math.round(gap * 100)} puntos o más: ${apart.length} (${pct(apart.length / rows.length)})`);
  if (apart.length) order.forEach((h, i) => console.log(`  ${NAMES[h] || h}: pérdida ${mean(apart.map((r) => bce(r.p[i], r.y))).toFixed(4)}`));
  for (const [a, b] of [[0, 1], [1, 0]]) {
    const bets = followBets(rows, a, b, gap);
    if (!bets.length) continue;
    const won = bets.filter((x) => x.won).length;
    const roi = mean(bets.map((x) => (x.won ? x.price - 1 : -1)));
    console.log(
      `\nEn ${NAMES[order[b]]} al lado que ${NAMES[order[a]]} ve más probable: ${bets.length} apuestas · acierto ${pct(won / bets.length)} (${NAMES[order[a]]} esperaba ${pct(mean(bets.map((x) => x.expected)))}) · ROI ${pct(roi)}`,
    );
  }
  if (apart.length < 400) console.log(`\nOjo: con menos de 400 líneas que no coinciden, el acierto puede moverse varios puntos por suerte.`);
}
