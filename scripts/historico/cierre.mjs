// Cuota final de cada apuesta guardada (para el CLV: si se apostó a mejor cuota que la
// última de la casa antes del partido). Para cada apuesta de Apuesta Total del historial
// (picks, Con valor, combinadas, errores de cuota y sorteos) busca en el archivo diario
// (data/historico/flashscore) la última cuota que se leyó de esa misma línea y lado, y
// la guarda con la apuesta (cl). La recolección corre cada 8 horas, así que esa última
// cuota es de 0 a unas 9 horas antes del partido. Sin el partido en el archivo, sin esa
// línea (p. ej. se movió a otra) o de Betano: sin cl.
// Después rehace las listas de Core de los días que cambiaron. Corre en el flujo
// "Archivo diario" (y se puede volver a correr: lo que ya tiene cl no se toca).
// Uso: node scripts/historico/cierre.mjs [--prueba]   (--prueba: no escribe nada)
import fs from 'node:fs';
import path from 'node:path';
import { parseMarketId } from '../../docs/js/analysis/catalog.js';
import { isPlayerMarket } from '../../docs/js/analysis/picks.js';
import { matchPlayer } from '../../docs/js/analysis/players.js';
import { coreEntry, corePath, CORE_FROM } from '../../docs/js/history.js';

const SIDES = { OU: ['over', 'under'], HCP: ['home', 'away'], BTTS: ['yes', 'no'], ML: ['home', 'away'] };

// Líneas guardadas de un mercado del partido archivado (m.k). En los de jugador, si el
// nombre de la casa no es igual al de la apuesta (ESPN), el que corresponde por nombre.
function linesOf(m, market) {
  if (m.k?.[market]) return m.k[market];
  if (!isPlayerMarket(market)) return null;
  const [base, name] = String(market).split('#');
  const keys = Object.keys(m.k || {}).filter((k) => k.startsWith(`${base}#`));
  const found = matchPlayer(name, keys.map((k) => k.slice(base.length + 1)));
  return found ? m.k[`${base}#${found}`] : null;
}

// Cuota final de la apuesta b en el partido archivado m, o null.
export function closingOdds(b, m) {
  if (!m?.k || (b.source && b.source !== 'apuestatotal')) return null;
  const sides = SIDES[parseMarketId(b.market)?.t];
  const i = sides ? sides.indexOf(b.sel) : -1;
  if (i < 0) return null;
  const line = (linesOf(m, b.market) || []).find((x) => (x[0] ?? null) === (b.line ?? null));
  const price = line?.[1 + i];
  return Number.isFinite(price) && price > 1 ? price : null;
}

// CLV de una apuesta con cuota final: cuánto más pagaba la cuota tomada (+0.03: 3 % más).
export const clvOf = (b) => (Number.isFinite(b?.cl) && Number.isFinite(b?.odds) ? b.odds / b.cl - 1 : null);

// Todas las apuestas de un día.
function allBets(day) {
  const out = [...(day.errores || []), ...(day.erroresGrid || []), ...(day.random || []).flatMap((r) => r.bets || [])];
  for (const a of day.analyses || []) {
    out.push(...(a.picks || []), ...(a.valuePicks || []));
    for (const k of [...(a.combos || []), ...(a.valueCombos || [])]) out.push(...(k.legs || []).map((l) => ({ ...l, odds: l.price, __leg: l })));
  }
  return out;
}

// Pone cl en las apuestas del día que lo encuentran (archive: id → partido). Devuelve
// cuántas cambió. Las patas de las combinadas guardan su cuota en price.
export function addClosing(day, archive) {
  let n = 0;
  for (const b of allBets(day)) {
    const target = b.__leg || b;
    if (target.cl != null) continue;
    const id = String(b.fsId || b.eventId || '');
    const m = archive.get(id.startsWith('fs:') ? id : `fs:${id}`);
    const cl = m ? closingOdds(b, m) : null;
    if (cl == null) continue;
    target.cl = cl;
    n++;
  }
  return n;
}

const main = import.meta.url === `file://${process.argv[1]}`;
if (main) {
  const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
  const dry = process.argv.includes('--prueba');
  const archive = new Map();
  const base = path.join(ROOT, 'data/historico/flashscore');
  for (const sport of fs.existsSync(base) ? fs.readdirSync(base) : [])
    for (const year of fs.readdirSync(path.join(base, sport)))
      for (const f of fs.readdirSync(path.join(base, sport, year))) for (const m of JSON.parse(fs.readFileSync(path.join(base, sport, year, f), 'utf8')).matches || []) if (m.k) archive.set(m.id, m);
  const dir = path.join(ROOT, 'docs/data/historial');
  const core = {};
  let total = 0;
  let days = 0;
  for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort()) {
    const file = path.join(dir, f);
    const day = JSON.parse(fs.readFileSync(file, 'utf8'));
    const n = addClosing(day, archive);
    if (!n) continue;
    total += n;
    days++;
    if (!dry) fs.writeFileSync(file, JSON.stringify(day));
    if (f.slice(0, 10) >= CORE_FROM) core[f.slice(0, 10)] = coreEntry(day);
  }
  // Listas de Core de los días que cambiaron, un archivo por mes.
  const months = new Map();
  for (const [date, entry] of Object.entries(core)) {
    if (!months.has(date.slice(0, 7))) months.set(date.slice(0, 7), {});
    months.get(date.slice(0, 7))[date] = entry;
  }
  for (const [month, entries] of months) {
    const file = path.join(ROOT, 'docs', corePath(month));
    let old = { days: {} };
    try {
      old = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      // sin archivo de ese mes
    }
    if (!dry) fs.writeFileSync(file, JSON.stringify({ ...old, days: { ...(old.days || {}), ...entries } }));
  }
  console.log(`Cuota final: ${total} apuestas nuevas con cl en ${days} días (archivo: ${archive.size} partidos con cuotas)${dry ? ' (prueba: no se escribió nada)' : ''}`);
}
