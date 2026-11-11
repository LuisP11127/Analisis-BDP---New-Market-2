// Simulación de RN All aplicada siempre (apruebe o no el examen): con las apuestas de
// cuotas reales del examen (partidos que la red no vio al entrenar), qué niveles y qué
// aciertos tendría frente a la probabilidad estadística. El archivo lo deja
// `node scripts/historico/entrenar.mjs --solo-unica --simulacion=archivo.json`.
// Cada fila es el lado más probable de un mercado según la estadística, con su cuota
// real (sin las de cuota menor a 1.5, que no cuentan). Si RN All lo baja de 50 %, el pick
// sería el otro lado, cuya cuota no está en la fila: esas se cuentan aparte.
// Uso: node scripts/historico/simulacion-rn-all.mjs archivo.json
import fs from 'node:fs';
import { marketKey, MARKETS, MIN_LEVEL_ODDS } from '../../docs/js/analysis/picks.js';

const file = process.argv[2];
if (!file) throw new Error('Uso: node scripts/historico/simulacion-rn-all.mjs archivo.json');
const rows = JSON.parse(fs.readFileSync(file, 'utf8')).filter((r) => r.odds >= MIN_LEVEL_ODDS && (r.y === 0 || r.y === 1));
const LEVELS = [
  ['alta', 'Alta (≥ 80 %)', 0.8],
  ['moderada_alta', 'Moderada-alta', 0.7],
  ['moderada', 'Moderada', 0.6],
  ['baja', 'Baja', 0.5],
];
const levelOf = (p) => LEVELS.find(([, , min]) => p >= min)?.[0] ?? null;
const stats = (list) => {
  const n = list.length;
  const won = list.filter((r) => r.y === 1).length;
  const profit = list.reduce((a, r) => a + (r.y === 1 ? r.odds - 1 : -1), 0);
  return { n, won, hit: n ? won / n : null, roi: n ? profit / n : null, odds: n ? list.reduce((a, r) => a + r.odds, 0) / n : null };
};
const fmt = (s) => (s.n ? `${String(s.n).padStart(6)}  ${(s.hit * 100).toFixed(1).padStart(5)} %  ROI ${(s.roi >= 0 ? '+' : '') + (s.roi * 100).toFixed(1)} %  cuota ${s.odds.toFixed(2)}` : `${String(0).padStart(6)}  –`);
const first = new Date(Math.min(...rows.map((r) => r.start))).toISOString().slice(0, 10);
const last = new Date(Math.max(...rows.map((r) => r.start))).toISOString().slice(0, 10);
console.log(`Apuestas de cuotas reales del examen (cuota ≥ ${MIN_LEVEL_ODDS}): ${rows.length} · ${first} a ${last}\n`);

const flipped = rows.filter((r) => r.pNet < 0.5);
const kept = rows.filter((r) => r.pNet >= 0.5);
console.log(`RN All baja de 50 % (el pick pasaría al otro lado, sin su cuota en la fila): ${flipped.length}`);
console.log(`  esas, con el lado de la estadística: ${fmt(stats(flipped))}\n`);

console.log('Por nivel             Estadístico                                 RN All (aplicada siempre)');
for (const [id, name] of LEVELS) {
  const e = stats(rows.filter((r) => levelOf(r.pBase) === id));
  const u = stats(kept.filter((r) => levelOf(r.pNet) === id));
  console.log(`  ${name.padEnd(16)} ${fmt(e).padEnd(44)} ${fmt(u)}`);
}
const main = (p) => p >= 0.6;
console.log(`  ${'Moderada o más'.padEnd(16)} ${fmt(stats(rows.filter((r) => main(r.pBase)))).padEnd(44)} ${fmt(stats(kept.filter((r) => main(r.pNet))))}`);
console.log(`  ${'Todas'.padEnd(16)} ${fmt(stats(rows)).padEnd(44)} ${fmt(stats(kept))}`);

console.log('\nPor deporte (Moderada o más)');
for (const sport of ['football', 'basketball', 'baseball']) {
  const e = stats(rows.filter((r) => r.sport === sport && main(r.pBase)));
  const u = stats(kept.filter((r) => r.sport === sport && main(r.pNet)));
  console.log(`  ${sport.padEnd(16)} ${fmt(e).padEnd(44)} ${fmt(u)}`);
}
console.log('\nPor mercado (Moderada o más; con al menos 30 en alguno de los dos)');
const name = Object.fromEntries(MARKETS.map((m) => [m.id, m.name]));
for (const key of [...new Set(rows.map((r) => marketKey(r.sport, r.market)))].sort()) {
  const e = stats(rows.filter((r) => marketKey(r.sport, r.market) === key && main(r.pBase)));
  const u = stats(kept.filter((r) => marketKey(r.sport, r.market) === key && main(r.pNet)));
  if (e.n < 30 && u.n < 30) continue;
  console.log(`  ${(name[key] || key).slice(0, 28).padEnd(28)} ${fmt(e).padEnd(44)} ${fmt(u)}`);
}
