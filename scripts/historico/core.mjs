// Rehace las listas de la pestaña Core (data/historial/core/<mes>.json) desde los archivos
// de cada día del historial. La página las rehace sola cuando faltan; esto sirve para
// dejarlas listas de una vez (p. ej. al cambiar CORE_VERSION).
// Uso: node scripts/historico/core.mjs
import fs from 'node:fs';
import path from 'node:path';
import { CORE_FROM, coreEntry } from '../../docs/js/history.js';

const HISTORY = path.resolve('docs/data/historial');
const OUT = path.join(HISTORY, 'core');
const months = {};
for (const f of fs.readdirSync(HISTORY).filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x)).sort()) {
  const date = f.slice(0, 10);
  if (date < CORE_FROM) continue;
  const day = JSON.parse(fs.readFileSync(path.join(HISTORY, f), 'utf8'));
  (months[date.slice(0, 7)] ||= { days: {} }).days[date] = coreEntry(day);
}
fs.mkdirSync(OUT, { recursive: true });
for (const [month, file] of Object.entries(months)) {
  const target = path.join(OUT, `${month}.json`);
  fs.writeFileSync(target, `${JSON.stringify(file)}\n`);
  const rows = Object.values(file.days).reduce((n, d) => n + d.rows.length, 0);
  console.log(`${target}: ${Object.keys(file.days).length} días, ${rows} filas, ${(fs.statSync(target).size / 1024).toFixed(0)} KB`);
}
