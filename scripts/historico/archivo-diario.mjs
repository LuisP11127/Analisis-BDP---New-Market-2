// Archivo diario (flujo "Archivo diario", .github/workflows/archivo.yml): los partidos
// terminados de los últimos días en Flashscore (fútbol, básquet y béisbol) con la
// última cuota de Apuesta Total antes de cada uno (la guarda la publicación de cada
// hora en su caché) y, en los que tienen cuotas, sus estadísticas (fútbol) o sus
// jugadores (básquet con Más/Menos de jugador). Cada día queda en
// data/historico/flashscore/<deporte>/<año>/<mes-día>.json (formato en archivo.mjs).
// Solo las ligas que ofrece Apuesta Total. Se revisan los últimos días (3 de fábrica):
// un partido que terminó tarde o cuyas estadísticas todavía no estaban se completa al
// día siguiente.
// Uso: node scripts/historico/archivo-diario.mjs [días]
import fs from 'node:fs/promises';
import path from 'node:path';
import { getMatchFeeds, getSportDay } from '../../extension/sources/flashscore.js';
import { parseFsPlayers, parseFsStats, periodsFromRow, refereeOf } from '../../docs/js/analysis/records.js';
import { addDays, limaToday } from '../../docs/js/util.js';
import { archiveMatch, archivePath, hasPlayerLines, mergeMatches, needsDetail, readOdds } from './archivo.mjs';
import { log, pool, readJson, writeJson } from './comun.mjs';

const SPORTS = ['football', 'basketball', 'baseball'];
// Feeds de partidos terminados de la caché de la publicación (si el flujo la restauró).
const DETAIL_CACHE = path.resolve('.cache/detalle-v1');
const DAYS = Number(process.argv[2]) || 3;

async function feed(fsId, kind) {
  const id = String(fsId).replace(/^fs:/, '');
  try {
    const cached = JSON.parse(await fs.readFile(path.join(DETAIL_CACHE, `${id}.json`), 'utf8'));
    if (typeof cached[kind] === 'string') return cached[kind];
  } catch {
    // no está en la caché
  }
  return (await getMatchFeeds({ fsId: id, kinds: [kind] }))[kind];
}

async function detailOf(ev) {
  try {
    if (ev.sport === 'football') {
      const [st, sui] = await Promise.all([feed(ev.id, 'st'), feed(ev.id, 'sui')]);
      return { ...(st ? { stats: parseFsStats(st, 'football') } : {}), ...(refereeOf(sui) ? { referee: refereeOf(sui) } : {}) };
    }
    if (ev.sport === 'basketball') {
      const psn = await feed(ev.id, 'psn');
      return psn ? { players: parseFsPlayers(psn) } : {};
    }
  } catch (e) {
    log(`${ev.id}: ${e.message}`);
  }
  return {};
}

async function archiveDay(date, sport, day) {
  const rel = archivePath(sport, date);
  const old = readJson(rel);
  const { items } = await getSportDay({ sport, day }).catch(async (e) => {
    if (e.status === 404) return { items: [] }; // sin partidos ese día
    log(`Flashscore ${sport} ${date}: ${e.message} (otro intento)`);
    await new Promise((r) => setTimeout(r, 5000));
    return getSportDay({ sport, day });
  });
  const odds = await readOdds(date);
  const have = new Map((old?.matches || []).map((m) => [m.id, m]));
  const done = items.filter((ev) => ev.state === 'finalizado');
  let details = 0;
  const fresh = await pool(
    done,
    async (ev) => {
      const prev = have.get(ev.id);
      const per = ev.fsRow ? periodsFromRow(ev.fsRow, sport) : null;
      const base = archiveMatch(ev, { per, odds: odds[ev.id] || null });
      if (!base) return null;
      // Lo que ya está completo no se vuelve a pedir.
      const want = sport === 'football' ? Boolean(base.k) : sport === 'basketball' && hasPlayerLines(base.k);
      if (!want || (prev && !needsDetail({ ...base, ...prev }, sport))) return base;
      const extra = await detailOf(ev);
      if (extra.stats || extra.players || extra.referee) details++;
      return archiveMatch(ev, { per, odds: odds[ev.id] || null, ...extra });
    },
    6,
  );
  // Solo las ligas que ofrece Apuesta Total (todos sus partidos, también uno sin la
  // cuota guardada); un día sin ninguna cuota (p. ej. sin la caché) se guarda entero.
  const league = (m) => m.l.join('|');
  const offered = new Set([...(old?.matches || []), ...fresh].filter((m) => m?.k).map(league));
  const kept = offered.size ? fresh.filter((m) => m && offered.has(league(m))) : fresh;
  const { matches, added, completed } = mergeMatches(old?.matches || [], kept);
  const withOdds = matches.filter((m) => m.k).length;
  if (!added && !completed) {
    log(`${sport} ${date}: sin cambios (${matches.length} partidos, ${withOdds} con cuotas)`);
    return;
  }
  const bytes = writeJson(rel, { date, sport, source: 'flashscore', odds: 'apuestatotal', updated: new Date().toISOString(), matches });
  log(`${sport} ${date}: ${matches.length} partidos (+${added}, ${completed} completados) · ${withOdds} con cuotas de Apuesta Total · ${details} con estadísticas nuevas · ${Math.round(bytes / 1024)} KB`);
}

const today = limaToday();
const t0 = Date.now();
let failed = 0;
for (let day = -1; day >= -DAYS; day--) {
  for (const sport of SPORTS) {
    await archiveDay(addDays(today, day), sport, day).catch((e) => {
      failed++;
      log(`${sport} ${addDays(today, day)}: ${e.stack || e.message}`);
    });
  }
}
log(`Listo en ${Math.round((Date.now() - t0) / 1000)} s`);
if (failed) process.exitCode = 1;
