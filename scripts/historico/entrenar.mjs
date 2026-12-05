// Entrena las 26 redes especializadas con los resultados de los análisis guardados
// (docs/data/entrenamiento) y las selecciones de la reproducción histórica
// (data/historico), y guarda docs/data/modelo/redes.json. Corre cada día en GitHub
// Actions (.github/workflows/entrenar.yml); la página solo lee el archivo.
// Las filas históricas son de partidos anteriores al primer resultado guardado: así
// un partido no entra dos veces y, a medida que hay resultados propios, estos pasan
// a ser los más recientes (cada red usa los 15 000 más recientes).
// Uso: node scripts/historico/entrenar.mjs [--salida=docs/data/modelo/redes.json]
import fs from 'node:fs';
import path from 'node:path';
import { upgradeRow } from '../../docs/js/analysis/features.js';
import { isResult } from '../../docs/js/analysis/neural.js';
import { NetworkSet, networkOf } from '../../docs/js/analysis/networks.js';
import { UNIQUE_ID, UniqueNet, uniqueX } from '../../docs/js/analysis/red-unica.js';
import { FEATURES } from '../../docs/js/analysis/features.js';
import { replayFootball } from './repeticion/futbol.mjs';
import { replayNba } from './repeticion/nba.mjs';
import { replayMlb } from './repeticion/mlb.mjs';
import { log } from './repeticion/comun.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const out = process.argv.find((a) => a.startsWith('--salida='))?.slice(9) || path.join(ROOT, 'docs/data/modelo/redes.json');
// RN All (red única para todos los mercados): docs/data/modelo/red-unica.json.
const outUnique = process.argv.find((a) => a.startsWith('--salida-unica='))?.slice(15) || path.join(ROOT, 'docs/data/modelo/red-unica.json');
const onlyUnique = process.argv.includes('--solo-unica'); // solo RN All (no reescribe redes.json)
// --simulacion=archivo: las apuestas de cuotas reales del examen de RN All con lo que dijo
// (para simular sus aciertos aplicándola siempre: scripts/historico/simulacion-rn-all.mjs).
const simFile = process.argv.find((a) => a.startsWith('--simulacion='))?.slice(13) || null;
const CAP = 15000; // filas por red (Corrector.train usa las 15 000 más recientes)

// Resultados de los análisis guardados: una fila por clave, la del mes más reciente.
const dir = path.join(ROOT, 'docs/data/entrenamiento');
const saved = (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []).flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).rows || []).map(upgradeRow).filter(Boolean); // las de la versión 5, sin las noticias
const byKey = new Map();
for (const r of saved) if (isResult(r.y)) byKey.set(r.key, r);
const real = [...byKey.values()];
let cutoff = Date.now() - 86400000;
for (const r of saved) if (Number.isFinite(r.start) && r.start < cutoff) cutoff = r.start;
const pending = saved.length;
log(`resultados propios: ${real.length} (de ${pending} filas guardadas) · partidos históricos hasta ${new Date(cutoff).toISOString().slice(0, 10)}`);

// Filas históricas: por red, las más recientes (las viejas no las usaría el entrenamiento).
// Los datos van desde 2010, pero cada red usa solo sus 15 000 filas más recientes: el
// fútbol y los jugadores de la NBA las juntan en pocos meses, así que se reproducen solo
// los últimos años (la historia de cada equipo sí usa todos los partidos). Los mercados
// de equipo de la NBA (una fila por partido) usan 8 temporadas: más no entra en el
// tiempo de GitHub Actions (cada partido se simula). La MLB, todas.
const YEAR = 365 * 86400000;
const PROPS = /^OU\.pl_/;
const buffers = new Map();
const bySport = {};
let imported = 0;
for (const [sport, gen, keep = () => true] of [
  ['futbol', replayFootball({ from: cutoff - 3 * YEAR, to: cutoff, onlyReal: true })],
  ['mlb', replayMlb({ to: cutoff, onlyReal: true })],
  ['nba', replayNba({ from: cutoff - 4 * YEAR, to: cutoff, players: false, onlyReal: true, simulations: 600 })],
]) {
  let n = 0;
  for (const { rows } of gen) {
    for (const r of rows) {
      if (!isResult(r.y) || !keep(r)) continue;
      // Las de jugador sin red propia (robos, tapones...) también: las usa RN All.
      const id = networkOf(r.sport, r.market) || (uniqueX(r) ? `${UNIQUE_ID}:${String(r.market).split('#')[0]}` : null);
      if (!id) continue;
      const list = buffers.get(id) || buffers.set(id, []).get(id);
      // realOdds: 0 si la cuota era simulada (la red aprende con esas filas, pero no las usa para aprobar).
      list.push({ sport: r.sport, market: r.market, x: r.x, pBase: r.pBase, y: r.y, start: r.start, realOdds: r.realOdds });
      if (list.length > 2 * CAP) list.splice(0, list.length - CAP);
      n++;
    }
  }
  bySport[sport] = (bySport[sport] || 0) + n;
  imported += n;
  log(`${sport}: ${n} selecciones históricas`);
}

const rows = [...[...buffers.values()].flat(), ...real];
log(`entrenando con ${rows.length} filas (${real.length} propias)`);
const info = (used) => ({ trainedAt: new Date().toISOString(), source: process.env.GITHUB_ACTIONS ? 'GitHub Actions' : 'local', rows: { real: real.length, used, imported, bySport }, cutoff: new Date(cutoff).toISOString() });

// RN All: una red para todos los mercados.
const simRows = [];
const lnOdds = FEATURES.indexOf('lnOdds');
const unique = UniqueNet.train(rows, simFile ? { onTest: (r, pBase, pNet) => simRows.push({ sport: r.sport, market: r.market, start: r.start, odds: Math.round(Math.exp(r.x[lnOdds]) * 100) / 100, y: r.y, pBase: Math.round(pBase * 1e4) / 1e4, pNet: Math.round(pNet * 1e4) / 1e4 }) } : {});
if (simFile) fs.writeFileSync(simFile, JSON.stringify(simRows));
unique.info = info(unique.status().samples);
fs.mkdirSync(path.dirname(outUnique), { recursive: true });
fs.writeFileSync(outUnique, JSON.stringify(unique.toJSON()));
{
  const m = unique.status().meta;
  log(`${UNIQUE_ID.padEnd(46)} ${unique.trained ? 'corrige' : 'no     '} · ${String(m.samples || 0).padStart(5)} filas${m.baseLoss ? ` · error ${m.baseLoss.toFixed(4)} → ${(m.testLoss ?? m.baseLoss).toFixed(4)} · examen con ${m.realTest} cuotas reales` : ''}${m.reason ? ` · ${m.reason}` : ''} · ${outUnique}`);
}
if (onlyUnique) process.exit(0);

const set = NetworkSet.train(rows, { onlyReal: true, minT: 1.96 }); // mejora mínima: el 1 % relativo (MIN_GAIN)
// Filas que usó cada red (las 15 000 más recientes de su mercado), propias e históricas.
const used = set.status().reduce((s, n) => s + n.samples, 0);
set.info = info(used);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(set.toJSON()));
const s = set.summary();
for (const n of set.status()) {
  const m = n.meta || {};
  log(`${n.id.padEnd(46)} ${n.trained ? 'corrige' : 'no     '} · ${String(n.samples).padStart(5)} filas${m.baseLoss ? ` · error ${m.baseLoss.toFixed(4)} → ${(m.testLoss ?? m.baseLoss).toFixed(4)}` : ''}${m.reason ? ` · ${m.reason}` : ''}`);
}
log(`Redes: ${s.trained} de ${s.total} corrigen · ${out}`);
