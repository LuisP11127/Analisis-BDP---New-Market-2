// Recolecta los datos que usa la página sin extensión. Corre en GitHub Actions
// cada 8 horas y escribe en <salida>/data/fuente/:
//   indice.json                     cuándo se generó y cuántos partidos hay
//   AAAA-MM-DD/<deporte>.json       partidos de hoy y mañana (fútbol, básquet y béisbol) con últimos
//                                   resultados, H2H, cuotas de Apuesta Total y xG
//   resultados/AAAA-MM-DD.json      marcadores finales y por periodo (últimos 7
//                                   días) para liquidar las apuestas; los partidos
//                                   analizados (docs/data/historial) llevan además
//                                   el registro completo: incidencias (goles con
//                                   minuto, tarjetas) y estadísticas (córners...);
//                                   en la NBA y la WNBA, también los jugadores (ESPN)
//   datos/<id>.json                 pestaña Datos: por partido (todos los de hoy y
//                                   mañana), sus últimos 15 de cada equipo y sus
//                                   enfrentamientos con las estadísticas de cada uno;
//                                   jugadores (NBA y WNBA) y abridores (MLB) con sus
//                                   últimos partidos. Los que ya empezaron o terminaron
//                                   (hoy y ayer), como estaban antes de jugarse, con
//                                   las cuotas de la casa (caché datos-previos)
//   AAAA-MM-DD/<deporte>.json de ayer  solo para la pestaña Datos (indice.json: past)
// Uso: node scripts/collect-data.mjs [salida] (por defecto "site")
import fs from 'node:fs/promises';
import path from 'node:path';
import { getFootballPlayerStats, getH2H, getMatchFeeds, getOddsComparison, getSportDay, SPORT_IDS } from '../extension/sources/flashscore.js';
import { getBoxScore, getPeriodStats, getPlayerHistory, getPlayerLogs, PERIOD_FIELDS } from '../extension/sources/espn.js';
import { getEventList, getMarkets } from '../extension/sources/apuestatotal.js';
import { getTeamStrength } from '../extension/sources/understat.js';
import { basicNorm, bestByName, countryCode, matchEvent } from '../docs/js/analysis/matching.js';
import { offeredPlayers, offersFromApuestaTotal } from '../docs/js/analysis/markets.js';
import { basketballLeague, isPreseason, matchPlayer, teamPlayersFromBox, teamPlayersFromPMS, vacatedMinutes } from '../docs/js/analysis/players.js';
import { isMlb } from '../docs/js/analysis/baseball.js';
import { getGameContext, lastStarts } from '../extension/sources/mlb.js';
import { addDays, limaDateOf, limaToday } from '../docs/js/util.js';
import { ACTIVE_SPORTS } from '../docs/js/sports.js';
import { marketsOf } from '../docs/js/analysis/picks.js';
import { compactDay, compactMatchData, compactMatchStats, compactResult, expandDay, expandOffers } from '../docs/js/data-format.js';
import { firstHalfPoints, footballPlayersFromPMS, parseFsGames, parseFsIncidents, parseFsPlayers, parseFsStats, periodsFromRow, recordFromFlashscore } from '../docs/js/analysis/records.js';
import { teamStatsFrom } from '../docs/js/analysis/teamstats.js';
import { modelK, ODDS_DIR, saveConsensus, saveModel, saveOdds } from './historico/archivo.mjs';
import { consensusFrom, onlyOffered, refFromOffers } from '../docs/js/analysis/consensus.js';
import { baseCandidates } from '../docs/js/analysis/engine.js';
import { xgFromTeamStats } from '../docs/js/analysis/teamstats.js';

const OUT = path.resolve(process.argv[2] || 'site', 'data/fuente');
const CACHE = path.resolve('.cache/h2h-v6'); // subir la versión si cambia getH2H (v4: sin la Summer League; v5: carreras de cada enfrentamiento; v6: lista de enfrentamientos con su id)
const LAST_RUN = path.resolve('.cache/ultima-corrida.json'); // partidos y cuotas de la última corrida publicada
const DETAIL_CACHE = path.resolve('.cache/detalle-v1'); // feeds de partidos terminados (no cambian)
const PLAYERS_CACHE = path.resolve('.cache/jugadores-v2'); // jugadores de partidos terminados de ESPN (no cambian; v2: con los intentos)
const PLAYER_LOGS_CACHE = path.resolve('.cache/jugadores-ultimos-v1'); // últimos partidos de los jugadores ofrecidos (partidos por jugar)
const PLAYER_LOGS_HOURS = 6;
const HISTORY = path.resolve('docs/data/historial');
// Deportes con estadísticas por partido en Flashscore (para los mercados de estadísticas).
const STAT_SPORTS = new Set(['football', 'basketball', 'ice-hockey', 'tennis', 'baseball', 'american-football', 'handball', 'rugby']);
const TEAM_MATCHES = 8; // últimos partidos de cada equipo para sus estadísticas
const MAX_DETAIL_FETCHES = 6000; // por corrida (el resto queda para la siguiente; los feeds quedan en caché)
const DETAIL_BUDGET_MS = 6 * 60000; // tiempo máximo para pedir feeds de detalle (la página se publica igual)
// Pestaña Datos: últimos partidos de cada equipo, enfrentamientos, partidos de cada
// jugador (y todos contra el rival de hoy en dos temporadas) y aperturas de cada abridor.
const DATA_MATCHES = 15;
const DATA_H2H = 10;
const DATA_PLAYER_GAMES = 20;
const DATA_TOP_PLAYERS = 8; // de cada equipo, los de más minutos (más los que ofrece la casa)
const PLAYER_HISTORY_CACHE = path.resolve('.cache/jugadores-datos-v2'); // jugadores de la pestaña Datos (por partido; v2: con el id de ESPN de cada partido)
const QUARTER_CACHE = path.resolve('.cache/espn-cuarto1-v1'); // 1.er cuarto de cada jugador en partidos terminados de ESPN (no cambian)
const FOOTBALL_PLAYERS_CACHE = path.resolve('.cache/jugadores-futbol-v1'); // remates de cada jugador en partidos de fútbol terminados
// Pestaña Datos: la última versión de cada partido mientras estaba por jugarse (con las
// cuotas de la casa). En vivo y terminado ya no se piden los jugadores ni las cuotas, así
// que se publica esta (hoy y, al día siguiente, como "Ayer").
const PREGAME_CACHE = path.resolve('.cache/datos-previos-v1');
const DATA_STARTS = 20;
const DATA_BUDGET_MS = 5 * 60000;
const DATA_H2H_MS = 4 * 60000; // H2H de los partidos sin cuotas (los que no alcanzan, en la próxima corrida)
const DATA_BOX_MS = 4 * 60000; // estadísticas de jugadores de Flashscore (básquet sin ESPN; quedan en caché)
const DATA_FOOT_MS = 4 * 60000; // remates de cada jugador de fútbol (Flashscore; quedan en caché)
const DATA_FOOT_MAX = 1500; // partidos de fútbol nuevos por corrida (dos pedidos cada uno)
const DATA_QUARTER_MS = 4 * 60000; // 1.er cuarto de los jugadores (jugada a jugada de ESPN; queda en caché)
const DATA_QUARTER_MAX = 300; // partidos nuevos por corrida
const CACHE_HOURS = 7; // menos que las 8 horas entre publicaciones: la de las 3:30 ya trae los partidos de la noche
const CONSENSUS_MS = 2 * 60000; // consenso de las otras casas (comparación de cuotas de Flashscore)
const CONSENSUS_SPORTS = new Set(['football', 'basketball']);
const AHEAD = [0, 1];
const BACK = [-7, -6, -5, -4, -3, -2, -1];
const UNDERSTAT = {
  'inglaterra|premier league': 'EPL',
  'espana|laliga': 'La_liga',
  'alemania|bundesliga': 'Bundesliga',
  'italia|serie a': 'Serie_A',
  'francia|ligue 1': 'Ligue_1',
};

const log = (...a) => console.log(...a);

async function pool(items, worker, concurrency = 6) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) await worker(items[next++]);
    }),
  );
}

async function writeJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data));
}

// Datos de un partido de antes de que empiece (ya compactos, con sus cuotas), o null.
const pregamePath = (id) => path.join(PREGAME_CACHE, `${String(id).replace(/^fs:/, '')}.json`);
async function readPregame(id) {
  try {
    return JSON.parse(await fs.readFile(pregamePath(id), 'utf8'));
  } catch {
    return null;
  }
}

const hasLast = (d) => Boolean(d?.lastHome?.length || d?.lastAway?.length);

// H2H con caché (para dos publicaciones seguidas). fetch = false: solo el de la caché (o null).
async function h2hCached(ev, { fetch = true } = {}) {
  const fsId = ev.id.slice(3);
  const file = path.join(CACHE, `${fsId}.json`);
  try {
    const cached = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Date.now() - cached.at < CACHE_HOURS * 3600000) return cached.data;
  } catch {
    // sin caché
  }
  if (!fetch) return null;
  const data = await getH2H({ fsId, homeId: ev.home.id, awayId: ev.away.id });
  // Sin últimos partidos de ningún equipo: no se guarda, para volver a pedirlo en la próxima corrida.
  if (hasLast(data)) await writeJson(file, { at: Date.now(), data });
  return data;
}


// Jugadores de un partido de la NBA o la WNBA para la pestaña Datos (ESPN), con caché
// de unas horas: se vuelve a pedir si vence o si la casa ofrece a alguien que no estaba.
// Si ESPN falló en algún pedido (429, 5xx), se usa igual pero no se guarda.
async function playerHistoryCached(ev, league, names) {
  const file = path.join(PLAYER_HISTORY_CACHE, `${ev.id.slice(3)}.json`);
  try {
    const cached = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Date.now() - cached.at < PLAYER_LOGS_HOURS * 3600000 && names.every((n) => cached.names.includes(n))) return cached.data;
  } catch {
    // sin caché
  }
  const data = await getPlayerHistory({ league, home: ev.home.name, away: ev.away.name, start: ev.start, names, top: DATA_TOP_PLAYERS });
  if (!data.incomplete) await writeJson(file, { at: Date.now(), names, data });
  return data;
}

// Presupuesto de pedidos de feeds de detalle de cada etapa: lo que no alcanza queda
// para la próxima corrida (los feeds quedan en caché) y la página se publica igual.
const budget = (ms) => ({ ms, max: MAX_DETAIL_FETCHES, used: 0, start: 0 });
const STATS_BUDGET = budget(DETAIL_BUDGET_MS); // estadísticas de los equipos (análisis)
const RECORDS_BUDGET = budget(DETAIL_BUDGET_MS); // registros de los partidos analizados (liquidar)
const DATA_BUDGET = budget(DATA_BUDGET_MS); // más partidos y enfrentamientos (pestaña Datos)
const BOX_BUDGET = budget(DATA_BOX_MS); // jugadores de las ligas de básquet sin ESPN (pestaña Datos)
const FOOT_BUDGET = { ...budget(DATA_FOOT_MS), max: DATA_FOOT_MAX }; // jugadores de fútbol (pestaña Datos)
const QUARTER_BUDGET = { ...budget(DATA_QUARTER_MS), max: DATA_QUARTER_MAX }; // 1.er cuarto de los jugadores (pestaña Datos)
const hasBudget = (b) => b.used < b.max && (!b.start || Date.now() - b.start < b.ms);

// Feeds de detalle de un partido terminado, con caché permanente. De a uno por
// partido: dos etapas (o dos trabajos) que lo piden a la vez no repiten el pedido ni
// pisan lo que guardó la otra (el segundo ya lo encuentra en la caché).
const feedLocks = new Map();
function withLock(key, run) {
  const next = (feedLocks.get(key) || Promise.resolve()).then(run, run);
  const done = next.catch(() => {});
  feedLocks.set(key, done);
  done.then(() => feedLocks.get(key) === done && feedLocks.delete(key));
  return next;
}
function feedsCached(fsId, kinds, b) {
  const id = String(fsId).replace(/^fs:/, '');
  return withLock(id, () => readFeeds(id, kinds, b));
}

// Remates de cada jugador de un partido de fútbol terminado (API de Flashscore), con
// caché permanente de solo lo que usa la página: { teams, players } o null. Un partido
// sin esa tabla (la API responde 404: las ligas menores no la tienen) se recuerda como
// tal si ya pasaron 2 días (antes puede llegar tarde). En cada corrida, una liga cuyos
// primeros 3 partidos no la tienen (y ninguno sí) no se sigue pidiendo. La liga es su
// país y su nombre ("Austria|2. Liga": hay ligas con el mismo nombre en varios países);
// sin los dos (H2H guardados antes de leer el país) no se salta nada.
const footballBoxes = new Map();
const footballLeagues = new Map(); // "país|liga" -> { none, ok } en esta corrida
const leagueKey = (m) => (m.country && m.league ? `${m.country}|${m.league}` : '');
const leagueWithout = (league) => {
  const s = league ? footballLeagues.get(league) : null;
  return Boolean(s && s.ok === 0 && s.none >= 3);
};
function footballPlayersOf(fsId, start, league = '') {
  const id = String(fsId).replace(/^fs:/, '');
  if (!footballBoxes.has(id)) {
    const p = withLock(`futbol:${id}`, async () => {
      const file = path.join(FOOTBALL_PLAYERS_CACHE, `${id}.json`);
      try {
        const cached = JSON.parse(await fs.readFile(file, 'utf8'));
        return cached.none ? null : cached;
      } catch {
        // sin caché
      }
      if (!hasBudget(FOOT_BUDGET) || leagueWithout(league)) return undefined;
      FOOT_BUDGET.start ||= Date.now();
      FOOT_BUDGET.used++;
      let data;
      try {
        const { sse, sd } = await getFootballPlayerStats(id);
        data = footballPlayersFromPMS(sse, sd);
      } catch (e) {
        if (e?.status !== 404) return undefined; // otro error: se reintenta en la próxima corrida
        data = null;
      }
      if (league) {
        const stats = footballLeagues.get(league) || { none: 0, ok: 0 };
        stats[data ? 'ok' : 'none']++;
        footballLeagues.set(league, stats);
      }
      if (data) await writeJson(file, data);
      else if (Date.now() - start > 2 * 86400000) await writeJson(file, { none: true });
      return data;
    }).then((data) => {
      if (data === undefined) footballBoxes.delete(id); // sin presupuesto o con error: otro puede pedirlo
      return data ?? null;
    });
    footballBoxes.set(id, p);
  }
  return footballBoxes.get(id);
}

async function readFeeds(id, kinds, b) {
  const file = path.join(DETAIL_CACHE, `${id}.json`);
  let cached = {};
  try {
    cached = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    // sin caché
  }
  const missing = kinds.filter((k) => typeof cached[k] !== 'string');
  if (missing.length && hasBudget(b)) {
    b.start ||= Date.now();
    b.used += missing.length;
    const got = await getMatchFeeds({ fsId: id, kinds: missing });
    for (const k of missing) if (typeof got[k] === 'string') cached[k] = got[k];
    cached.at = Date.now();
    await writeJson(file, cached);
  }
  return cached;
}

// Estadísticas de un partido terminado (df_st de Flashscore, con caché), o null.
// Solo se recuerda lo leído: si faltó presupuesto, otra etapa puede pedirlo.
const parsedStats = new Map();
// Estadísticas de cada jugador de un partido de básquet terminado (df_psn de
// Flashscore, con caché): [{ team, players }] o null.
// Se recuerda el pedido en curso (otro trabajo que lo necesita lo espera); si
// faltó presupuesto, se olvida y otro puede pedirlo.
const parsedBoxes = new Map();
function matchPlayers(fsId) {
  if (!parsedBoxes.has(fsId)) {
    const p = feedsCached(fsId, ['psn'], BOX_BUDGET).then(
      (f) => {
        if (typeof f.psn !== 'string') {
          parsedBoxes.delete(fsId);
          return null;
        }
        try {
          return parseFsPlayers(f.psn);
        } catch {
          return null; // tabla ilegible
        }
      },
      () => (parsedBoxes.delete(fsId), null),
    );
    parsedBoxes.set(fsId, p);
  }
  return parsedBoxes.get(fsId);
}

async function matchStats(fsId, sport, b) {
  const key = `${sport}|${fsId}`;
  if (parsedStats.has(key)) return parsedStats.get(key);
  let f;
  try {
    f = await feedsCached(fsId, ['st'], b);
  } catch {
    return null;
  }
  if (typeof f.st !== 'string') return null;
  let stats = null;
  try {
    stats = f.st ? parseFsStats(f.st, sport) : null;
  } catch {
    // estadísticas ilegibles
  }
  parsedStats.set(key, stats);
  return stats;
}

// 1.er cuarto de cada jugador de un partido terminado de la NBA o la WNBA (jugada a jugada
// de ESPN), con caché permanente de solo lo que usa la página: { [nombre]: [PERIOD_FIELDS] }
// o null. Se recuerda también si ESPN no lo trae; si falta presupuesto, undefined.
const quarterMemo = new Map();
function firstQuarterOf(league, id) {
  const key = `${league}-${id}`;
  if (!quarterMemo.has(key)) {
    const p = withLock(`cuarto:${key}`, async () => {
      const file = path.join(QUARTER_CACHE, `${key}.json`);
      try {
        const cached = JSON.parse(await fs.readFile(file, 'utf8'));
        return cached.none ? null : cached.players;
      } catch {
        // sin caché
      }
      if (!hasBudget(QUARTER_BUDGET)) return undefined;
      QUARTER_BUDGET.start ||= Date.now();
      QUARTER_BUDGET.used++;
      let stats;
      try {
        stats = await getPeriodStats({ league, id, period: 1 });
      } catch {
        return undefined; // error de ESPN: se reintenta en la próxima corrida
      }
      const players = stats ? Object.fromEntries(Object.entries(stats).map(([name, row]) => [name, PERIOD_FIELDS.map((f) => row[f])])) : null;
      await writeJson(file, players ? { players } : { none: true });
      return players;
    });
    quarterMemo.set(key, p);
    p.then((v) => v === undefined && quarterMemo.delete(key));
  }
  return quarterMemo.get(key);
}

// Suma a cada partido de los jugadores (con el id de ESPN) su 1.er cuarto: g.q1.
async function addFirstQuarter(players, league) {
  const games = players.flatMap((p) => p.games.filter((g) => g.id).map((g) => [p, g]));
  await pool(games, async ([p, g]) => {
    const q = await firstQuarterOf(league, g.id);
    const row = q?.[p.name];
    if (row) g.q1 = Object.fromEntries(PERIOD_FIELDS.map((f, i) => [f, row[i]]));
  }, 4);
}

// Puntos del 1.er tiempo de un partido de básquet terminado: [local, visita], de los
// cuartos del resumen (df_sui, con caché). null si no está.
async function firstHalfOf(fsId, b) {
  let f;
  try {
    f = await feedsCached(fsId, ['sui'], b);
  } catch {
    return null;
  }
  if (typeof f.sui !== 'string') return null;
  try {
    return firstHalfPoints(parseFsIncidents(f.sui, 'basketball'));
  } catch {
    return null;
  }
}

// Jugadores de un partido de básquet terminado (box score de ESPN; se prueba la
// NBA y luego la WNBA): { [nombre]: fila } o null. Queda en caché en disco (un
// partido terminado no cambia), también si no es de esas ligas, salvo que ESPN
// haya fallado (se reintenta en la próxima corrida).
let espnErrors = 0;
async function espnPlayers(ev) {
  const file = path.join(PLAYERS_CACHE, `${String(ev.id).replace(/[^\w.-]/g, '_')}.json`);
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')).players;
  } catch {
    // sin caché
  }
  let failed = false;
  // Liga conocida (NBA o WNBA): solo esa; si no aparece en su marcador se reintenta
  // durante 2 días (puede ser un atraso de ESPN) antes de darlo por perdido.
  const known = basketballLeague(ev);
  for (const league of known ? [known] : ['nba', 'wnba']) {
    try {
      const box = await getBoxScore({ league, home: ev.home.name, away: ev.away.name, start: ev.start, maxAgeMs: Infinity });
      if (!box) continue;
      if (box.state !== 'finalizado') return null;
      if (box.players) await writeJson(file, { at: Date.now(), league, players: box.players });
      return box.players;
    } catch {
      espnErrors++;
      failed = true;
    }
  }
  if (!failed && (!known || Date.now() - ev.start > 2 * 86400000)) await writeJson(file, { at: Date.now(), league: null, players: null });
  return null;
}

// Últimos partidos de los jugadores que ofrece la casa (NBA y WNBA, de ESPN) de un
// partido por jugar, solo esos jugadores: { source, home, away } o null. En caché
// unas horas (mientras no aparezcan jugadores nuevos en las cuotas).
async function playerLogsCached(ev, names) {
  const league = basketballLeague(ev);
  if (!league || !names.length) return null;
  const file = path.join(PLAYER_LOGS_CACHE, `${String(ev.id).replace(/[^\w.-]/g, '_')}.json`);
  try {
    const cached = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Date.now() - cached.at < PLAYER_LOGS_HOURS * 3600000 && names.every((n) => cached.names.includes(n))) return cached.data;
  } catch {
    // sin caché
  }
  const r = await getPlayerLogs({ league, home: ev.home.name, away: ev.away.name, start: ev.start, n: 10, names, regular: !isPreseason(ev) });
  // Solo los jugadores ofrecidos, más las bajas que jugaban (vacated: se calculan antes de
  // filtrar, porque la casa no ofrece a los que no juegan).
  const keep = (side) => {
    const vacated = vacatedMinutes(side.players);
    return { teamGames: side.teamGames, players: side.players.filter((p) => names.some((n) => matchPlayer(n, [p]))), ...(vacated.length ? { vacated } : {}) };
  };
  const data = { source: 'espn', home: keep(r.home), away: keep(r.away) };
  // Si ESPN falló con un equipo se publica lo que hay, pero no se guarda: la
  // próxima corrida lo vuelve a pedir.
  const failed = [r.home, r.away].filter((x) => x.error);
  if (failed.length) log(`Jugadores ${ev.home.name} - ${ev.away.name}: ${failed.map((x) => `${x.team}: ${x.error}`).join(' | ')}`);
  else await writeJson(file, { at: Date.now(), names, data });
  return data;
}

// Partidos analizados en los últimos días (del historial del repositorio):
// id -> { sport, start, home, away }.
async function analyzedEvents(days) {
  const out = new Map();
  for (const date of days) {
    let day;
    try {
      day = JSON.parse(await fs.readFile(path.join(HISTORY, `${date}.json`), 'utf8'));
    } catch {
      continue;
    }
    for (const a of day.analyses || []) {
      for (const [id, e] of Object.entries(a.events || {})) {
        if (!out.has(id) && e?.home && e?.away) out.set(id, { id, sport: e.sport, start: e.start, home: e.home, away: e.away });
      }
      for (const leg of [...(a.picks || []), ...(a.combos || []).flatMap((k) => k.legs || [])]) {
        if (out.has(String(leg.eventId)) || !leg.match) continue;
        const [home, away] = leg.match.split(' vs ');
        if (home && away) out.set(String(leg.eventId), { id: String(leg.eventId), sport: leg.sport, start: leg.start, home, away });
      }
    }
  }
  return out;
}

// Borra de la caché los feeds de más de 30 días.
async function pruneCache(dir, days = 30) {
  let files = [];
  try {
    files = await fs.readdir(dir);
  } catch {
    return;
  }
  const limit = Date.now() - days * 86400000;
  for (const f of files) {
    const file = path.join(dir, f);
    const st = await fs.stat(file).catch(() => null);
    if (st && st.mtimeMs < limit) await fs.rm(file, { force: true });
  }
}

async function main() {
  const today = limaToday();
  await pruneCache(CACHE, 3); // H2H: solo sirven mientras el partido está por jugarse (12 horas)
  await pruneCache(ODDS_DIR, 10);
  await pruneCache(DETAIL_CACHE);
  await pruneCache(PLAYERS_CACHE);
  await pruneCache(PLAYER_LOGS_CACHE, 3);
  await pruneCache(PLAYER_HISTORY_CACHE, 3);
  await pruneCache(FOOTBALL_PLAYERS_CACHE, 150); // 15 partidos de un equipo pueden ser 4 meses
  await pruneCache(PREGAME_CACHE, 3); // hoy y ayer
  const started = Date.now();
  const sports = Object.keys(SPORT_IDS).filter((s) => ACTIVE_SPORTS.includes(s)); // solo fútbol, básquet y béisbol
  const upcoming = {}; // fecha -> deporte -> partidos
  const past = {}; // ayer: fecha -> deporte -> partidos (solo para la pestaña Datos)
  const results = {}; // fecha -> id -> resultado
  const finished = {}; // fecha -> partidos terminados (para los registros)
  const failed = []; // deportes de hoy o mañana que Flashscore no devolvió

  // 1) Partidos y resultados de Flashscore. Hoy y mañana, con un segundo intento.
  await pool(
    sports.flatMap((sport) => [...BACK, ...AHEAD].map((day) => ({ sport, day }))),
    async ({ sport, day }) => {
      const date = addDays(today, day);
      try {
        const { items } = await getSportDay({ sport, day }).catch(async (e) => {
          if (day < 0 || e.status === 404) throw e;
          log(`Flashscore ${sport} día ${day}: ${e.message} (otro intento)`);
          await new Promise((r) => setTimeout(r, 5000));
          return getSportDay({ sport, day });
        });
        for (const e of items) e.category.alpha2 = countryCode(e.category.name);
        if (day >= 0) (upcoming[date] ||= {})[sport] = items;
        if (day === -1) (past[date] ||= {})[sport] = items;
        const done = items.filter((e) => ['finalizado', 'aplazado', 'cancelado'].includes(e.state));
        for (const e of done) {
          (results[date] ||= {})[e.id] = compactResult(e, { per: e.fsRow ? periodsFromRow(e.fsRow, sport) : null });
          (finished[date] ||= []).push(e);
        }
      } catch (e) {
        log(`Flashscore ${sport} día ${day}: ${e.message}`);
        // Un feed que no existe (404) es un día sin partidos de ese deporte.
        if (day >= 0 && e.status !== 404) failed.push(`${sport} de ${day ? 'mañana' : 'hoy'}`);
      }
    },
  );
  // Sin un deporte de hoy o mañana la página quedaría sin esos partidos: no se publica
  // (queda la página anterior) y la corrida falla (GitHub lo avisa).
  if (failed.length) throw new Error(`Flashscore no devolvió ${failed.join(', ')}: no se publica (queda la página anterior)`);

  // 2) Cuotas de Apuesta Total emparejadas con cada partido.
  const offers = {}; // id -> ofertas
  const leagueOrder = {}; // liga -> orden en Apuesta Total (menor = más importante)
  const liveAt = new Set(); // partidos que Apuesta Total ya tiene en vivo (sus cuotas no son las de antes del inicio)
  const now = Date.now();
  for (const sport of sports) {
    const events = AHEAD.flatMap((d) => upcoming[addDays(today, d)]?.[sport] || []).filter((e) => e.state === 'pendiente');
    if (!events.length) continue;
    const allowed = marketsOf(sport);
    try {
      const { items: list } = await getEventList({ sport, from: now - 3 * 3600000, to: now + 54 * 3600000 });
      const pairs = new Map();
      for (const ev of events) {
        const m = matchEvent(ev, list, { toleranceMin: sport === 'tennis' ? 90 : 25 });
        if (m && !pairs.has(m.item.eventId)) pairs.set(m.item.eventId, { ev, m });
      }
      if (!pairs.size) continue;
      const { items: markets, errors } = await getMarkets({ eventIds: [...pairs.keys()], sport });
      if (errors.length) log(`Apuesta Total ${sport}: ${errors.length} errores de mercados`);
      for (const [atId, { ev, m }] of pairs) {
        if (m.item.live) liveAt.add(ev.id);
        // Solo los mercados que analiza la página (archivos más livianos).
        const list2 = offersFromApuestaTotal(markets[atId] || [], m.item, ev, m.swapped).filter((o) => allowed.has(o.market));
        if (!list2.length) continue;
        offers[ev.id] = list2;
        const key = `${sport}|${ev.tournament.id}`;
        leagueOrder[key] = Math.min(leagueOrder[key] ?? Infinity, m.item.leagueOrder ?? 9e9);
      }
      log(`Apuesta Total ${sport}: ${list.length} eventos, ${pairs.size} emparejados`);
    } catch (e) {
      log(`Apuesta Total ${sport}: ${e.message}`);
    }
  }

  // 2b) Archivo diario: la última cuota de Apuesta Total de cada partido antes de que
  //     empiece (se pisa en cada corrida mientras está por jugarse); el flujo "Archivo
  //     diario" la guarda en data/historico con el resultado (historico/archivo.mjs).
  //     Solo si se leyó antes del inicio: ni en vivo en la casa ni empezado ahora.
  const readAt = Date.now();
  const withSnapshot = new Set(); // partidos con la cuota guardada en esta corrida
  for (const day of AHEAD) {
    const date = addDays(today, day);
    const list = Object.values(upcoming[date] || {})
      .flat()
      .filter((e) => e.state === 'pendiente' && e.start > readAt && !liveAt.has(e.id) && offers[e.id]);
    for (const e of list) withSnapshot.add(e.id);
    try {
      const n = await saveOdds(date, list.map((e) => [e.id, offers[e.id]]), readAt);
      if (n) log(`Archivo: cuotas de ${n} partidos del ${date}`);
    } catch (e) {
      log(`Archivo ${date}: ${e.message}`);
    }
  }

  // Importancia de cada liga: las que tienen cuotas primero, en el orden de Apuesta Total.
  const ranked = Object.entries(leagueOrder).sort((a, b) => a[1] - b[1]);
  const priority = Object.fromEntries(ranked.map(([key], i) => [key, 1000 - i]));

  // 3) Últimos partidos y H2H de los partidos por analizar: los que tienen cuotas y
  //    también los demás por jugar (pueden tener cuotas después, o solo en Betano).
  //    Estos últimos, con un tiempo máximo para pedir los que no están en la caché.
  const details = {};
  const allUpcoming = Object.values(upcoming).flatMap((bySport) => Object.values(bySport).flat());
  const withOdds = allUpcoming.filter((e) => offers[e.id]);
  const noOdds = allUpcoming.filter((e) => !offers[e.id] && e.state === 'pendiente').sort((a, b) => a.start - b.start);
  let h2hErrors = 0;
  await pool(withOdds, async (ev) => {
    // Un segundo intento si Flashscore falla o no devuelve los últimos partidos.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        details[ev.id] = await h2hCached(ev);
        if (hasLast(details[ev.id])) return;
      } catch {
        if (attempt) h2hErrors++;
      }
    }
  });
  const noOddsRun = { start: Date.now(), published: 0, waiting: 0 };
  await pool(noOdds, async (ev) => {
    try {
      const d = await h2hCached(ev, { fetch: Date.now() - noOddsRun.start < DATA_H2H_MS });
      if (hasLast(d)) {
        details[ev.id] = d;
        noOddsRun.published++;
      } else if (!d) noOddsRun.waiting++;
    } catch {
      h2hErrors++;
    }
  });
  log(`H2H: ${withOdds.filter((ev) => details[ev.id]).length} con cuotas y ${noOddsRun.published} por jugar sin cuotas (${noOddsRun.waiting} para la próxima corrida, ${h2hErrors} errores)`);

  // 3b) Estadísticas de cada equipo en sus últimos partidos (córners,
  //     tarjetas, tiros, rebotes, aces...): df_st de cada partido, con caché.
  let withTeamStats = 0;
  await pool(
    // Primero los que tienen cuotas; después, los más próximos.
    allUpcoming.filter((ev) => details[ev.id] && STAT_SPORTS.has(ev.sport)).sort((a, b) => Number(!offers[a.id]) - Number(!offers[b.id]) || a.start - b.start),
    async (ev) => {
      const d = details[ev.id];
      const side = async (last) => {
        const matches = [];
        for (const m of (last || []).filter((x) => x.fsId).slice(0, TEAM_MATCHES)) {
          const stats = await matchStats(m.fsId, ev.sport, STATS_BUDGET);
          if (stats) matches.push({ home: m.home, stats });
        }
        return teamStatsFrom(matches);
      };
      const home = await side(d.lastHome);
      const away = await side(d.lastAway);
      if (Object.keys(home).length && Object.keys(away).length) {
        d.teamStats = { home, away };
        withTeamStats++;
      }
    },
    8,
  );
  log(`Estadísticas de equipo: ${withTeamStats} partidos (${STATS_BUDGET.used} feeds nuevos)`);

  // 3c) Básquet (NBA y WNBA) con Más/Menos de jugador en Apuesta Total: últimos
  //     partidos de esos jugadores en ESPN, para analizarlos sin la extensión.
  let withLogs = 0;
  let logErrors = 0;
  await pool(
    withOdds.filter((ev) => ev.sport === 'basketball' && basketballLeague(ev) && offeredPlayers(offers[ev.id]).length).sort((a, b) => a.start - b.start),
    async (ev) => {
      try {
        const logs = await playerLogsCached(ev, offeredPlayers(offers[ev.id]));
        if (logs && (logs.home.players.length || logs.away.players.length)) {
          (details[ev.id] ||= { lastHome: [], lastAway: [], h2h: null }).players = logs;
          withLogs++;
        }
      } catch (e) {
        logErrors++;
        log(`Jugadores ${ev.home.name} - ${ev.away.name}: ${e.message}`);
      }
    },
    2,
  );
  log(`Jugadores (ESPN): ${withLogs} partidos con sus últimos partidos (${logErrors} errores)`);

  // 3d) Béisbol de la MLB: abridores con sus últimas aperturas, bullpen, estadio,
  //     clima y serie (API oficial de la MLB), para el modelo de carreras.
  let withMlb = 0;
  let mlbErrors = 0;
  await pool(
    withOdds.filter(isMlb),
    async (ev) => {
      try {
        const ctx = await getGameContext({ home: ev.home.name, away: ev.away.name, start: ev.start });
        if (ctx) {
          (details[ev.id] ||= { lastHome: [], lastAway: [], h2h: null }).mlb = ctx;
          withMlb++;
          for (const p of ctx.partial || []) log(`MLB ${ev.home.name} - ${ev.away.name}: ${p.text}`);
        }
      } catch (e) {
        mlbErrors++;
        log(`MLB ${ev.home.name} - ${ev.away.name}: ${e.message}`);
      }
    },
    2,
  );
  log(`MLB: ${withMlb} partidos con abridores y contexto (${mlbErrors} errores)`);

  // 3d2) Consenso de las otras casas (Betsson, Caliente, bet365, 1xBet, Stake...): la
  //      probabilidad sin margen de cada línea según la comparación de cuotas de
  //      Flashscore, sin Betano. Se guarda con el partido y en el archivo diario para
  //      medir si ayuda antes de usarlo en la nota de acierto. Un pedido por partido,
  //      con un tiempo máximo (los que no alcanzan, en la próxima corrida).
  const consensusRun = { start: Date.now(), ok: 0, empty: 0, errors: 0, late: 0 };
  const consensusSaved = new Map(); // fecha -> [[id, consenso]]
  await pool(
    withOdds.filter((ev) => CONSENSUS_SPORTS.has(ev.sport) && ev.state === 'pendiente' && ev.start > Date.now()).sort((a, b) => a.start - b.start),
    async (ev) => {
      if (Date.now() - consensusRun.start > CONSENSUS_MS) return void consensusRun.late++;
      try {
        const cs = onlyOffered(consensusFrom(await getOddsComparison(ev.id), refFromOffers(offers[ev.id])), offers[ev.id]);
        if (!Object.keys(cs).length) return void consensusRun.empty++;
        (details[ev.id] ||= { lastHome: [], lastAway: [], h2h: null }).consensus = cs;
        const date = limaDateOf(ev.start);
        if (!consensusSaved.has(date)) consensusSaved.set(date, []);
        consensusSaved.get(date).push([ev.id, cs]);
        consensusRun.ok++;
      } catch {
        consensusRun.errors++;
      }
    },
    6,
  );
  for (const [date, entries] of consensusSaved) {
    try {
      await saveConsensus(date, entries.filter(([id]) => withSnapshot.has(id)));
    } catch (e) {
      log(`Archivo ${date}: ${e.message}`);
    }
  }
  log(`Consenso de casas: ${consensusRun.ok} partidos (${consensusRun.empty} sin otras casas, ${consensusRun.late} para la próxima corrida, ${consensusRun.errors} errores)`);

  // 3e) Pestaña Datos: por partido, sus últimos partidos de cada equipo y sus
  //     enfrentamientos con las estadísticas de cada uno (córners, tarjetas,
  //     remates...); en la NBA y la WNBA, el registro de los jugadores que ofrece la
  //     casa; en la MLB, las últimas aperturas de los abridores. Todos los partidos de
  //     hoy y mañana: primero los que tienen cuotas; después los demás (los por jugar
  //     primero y de las ligas más importantes), con un tiempo máximo para pedir sus
  //     H2H (los que no alcanzan quedan para la próxima corrida; caché de 12 horas).
  const matchData = {};
  const pregameData = {}; // id -> datos de antes del partido (compactos), de los que ya empezaron
  let dataPlayers = 0;
  let dataPitchers = 0;
  const rank = (ev) => priority[`${ev.sport}|${ev.tournament.id}`] || 0;
  const rest = Object.values(upcoming)
    .flatMap((bySport) => Object.values(bySport).flat())
    .filter((ev) => !offers[ev.id])
    .sort((a, b) => Number(a.state !== 'pendiente') - Number(b.state !== 'pendiente') || rank(b) - rank(a) || a.start - b.start);
  const extra = { start: 0, missing: 0, errors: 0 };
  const detailsOf = async (ev) => {
    if (offers[ev.id] || details[ev.id]) return details[ev.id];
    const open = !extra.start || Date.now() - extra.start < DATA_H2H_MS;
    extra.start ||= Date.now();
    try {
      const d = await h2hCached(ev, { fetch: open });
      if (!d) extra.missing++;
      return d;
    } catch {
      extra.errors++;
      return null;
    }
  };
  await pool(
    [...withOdds.filter((ev) => details[ev.id]).sort((a, b) => a.start - b.start), ...rest],
    async (ev) => {
      // Ya empezó o terminó: los datos de antes del partido (con los jugadores y las cuotas).
      if (ev.state !== 'pendiente') {
        const pre = await readPregame(ev.id);
        if (pre) {
          pregameData[ev.id] = pre;
          return;
        }
      }
      const d = await detailsOf(ev);
      if (!d) return;
      const withStats = ev.sport === 'football' || ev.sport === 'basketball';
      const fsStats = async (fsId) => (withStats && fsId ? matchStats(fsId, ev.sport, DATA_BUDGET) : null);
      // Básquet: con los puntos del 1.er tiempo (de los cuartos del resumen, df_sui).
      const stats = async (fsId) => {
        const s = await fsStats(fsId);
        const h1 = ev.sport === 'basketball' && fsId ? await firstHalfOf(fsId, DATA_BUDGET) : null;
        return h1 ? { ...(s || {}), points: { ...(s?.points || {}), h1 } } : s;
      };
      // Estadísticas de cada partido del equipo: [a favor, en contra].
      const team = async (last) => {
        const out = [];
        for (const m of (last || []).slice(0, DATA_MATCHES)) out.push({ start: m.start, home: m.home, opp: m.opp, gf: m.gf, ga: m.ga, league: m.league, stats: compactMatchStats(await stats(m.fsId), !m.home) });
        return out;
      };
      // Enfrentamientos vistos desde el local de hoy: [local de hoy, visita de hoy].
      const h2h = [];
      for (const m of (d.h2hList || []).slice(0, DATA_H2H)) {
        const home = m.homeId && ev.home.id ? m.homeId === ev.home.id : basicNorm(m.home) === basicNorm(ev.home.name);
        h2h.push({ start: m.start, home, gf: home ? m.hs : m.as, ga: home ? m.as : m.hs, league: m.league, stats: compactMatchStats(await stats(m.fsId), !home) });
      }
      // Jugadores (NBA y WNBA, partidos por jugar): los de más minutos de cada equipo y
      // los que ofrece la casa; sus últimos 20 y, en dos temporadas, todos contra el rival de hoy.
      const players = [];
      let abbr = null; // siglas de ESPN de los dos equipos (las de los rivales en el registro)
      const league = ev.sport === 'basketball' ? basketballLeague(ev) : null;
      const names = league && offers[ev.id] ? offeredPlayers(offers[ev.id]) : [];
      if (league && ev.state === 'pendiente') {
        try {
          const r = await playerHistoryCached(ev, league, names);
          abbr = [r.home.abbr, r.away.abbr];
          for (const [side, mine, rival] of [['home', r.home, r.away], ['away', r.away, r.home]]) {
            for (const p of mine.players) players.push({ side, name: p.name, ...(p.pos ? { pos: p.pos } : {}), games: p.games.filter((g, i) => i < DATA_PLAYER_GAMES || (rival.abbr && g.opp === rival.abbr)).map((g) => ({ ...g })) });
          }
          await addFirstQuarter(players, league);
          if (players.length) dataPlayers++;
        } catch (e) {
          log(`Datos, jugadores ${ev.home.name} - ${ev.away.name}: ${e.message}`);
        }
      } else if (ev.sport === 'basketball' && ev.state === 'pendiente') {
        // Las demás ligas: la tabla de jugadores de Flashscore de los últimos partidos de
        // cada equipo y de sus enfrentamientos (los de más minutos y los que ofrece la casa).
        const allNames = offers[ev.id] ? offeredPlayers(offers[ev.id]) : [];
        const sameTeam = (a, b) => basicNorm(a) === basicNorm(b);
        const side = async (last, isHome, rival) => {
          const matches = [];
          const seen = new Set();
          const add = async (fsId, start, home, opp) => {
            if (!fsId || seen.has(fsId)) return;
            seen.add(fsId);
            const teams = await matchPlayers(fsId);
            if (teams?.length) matches.push({ start, home, opp: sameTeam(opp, rival) ? rival : opp, teams });
          };
          for (const m of (last || []).slice(0, DATA_MATCHES)) await add(m.fsId, m.start, m.home, m.opp);
          for (const m of (d.h2hList || []).slice(0, DATA_H2H)) {
            const home = m.homeId && ev.home.id ? m.homeId === ev.home.id : sameTeam(m.home, ev.home.name);
            await add(m.fsId, m.start, isHome ? home : !home, rival);
          }
          return teamPlayersFromBox(matches.sort((a, b) => b.start - a.start), { top: DATA_TOP_PLAYERS, names: allNames });
        };
        const sides = [
          ['home', await side(d.lastHome, true, ev.away.name)],
          ['away', await side(d.lastAway, false, ev.home.name)],
        ];
        for (const [s, list] of sides) for (const p of list) players.push({ side: s, name: p.name, games: p.games.filter((g, i) => i < DATA_PLAYER_GAMES || g.opp === (s === 'home' ? ev.away.name : ev.home.name)) });
        if (players.length) {
          abbr = [ev.home.name, ev.away.name]; // el rival de cada partido va con su nombre
          dataPlayers++;
        }
      } else if (ev.sport === 'football' && ev.state === 'pendiente') {
        // Fútbol: remates y tiros al arco de cada jugador (API de Flashscore) en los
        // últimos 15 partidos de cada equipo y sus enfrentamientos.
        const sameTeam = (a, b) => basicNorm(a) === basicNorm(b);
        const side = async (last, isHome, rival) => {
          const matches = [];
          const seen = new Set();
          const add = async (fsId, start, home, opp, league) => {
            if (!fsId || seen.has(fsId)) return;
            seen.add(fsId);
            const data = await footballPlayersOf(fsId, start, league);
            if (data) matches.push({ start, home, opp: sameTeam(opp, rival) ? rival : opp, data });
          };
          for (const m of (last || []).slice(0, DATA_MATCHES)) await add(m.fsId, m.start, m.home, m.opp, leagueKey(m));
          for (const m of (d.h2hList || []).slice(0, DATA_H2H)) {
            const home = m.homeId && ev.home.id ? m.homeId === ev.home.id : sameTeam(m.home, ev.home.name);
            await add(m.fsId, m.start, isHome ? home : !home, rival, leagueKey(m));
          }
          return teamPlayersFromPMS(matches.sort((a, b) => b.start - a.start), { top: DATA_TOP_PLAYERS });
        };
        for (const [s, list] of [['home', await side(d.lastHome, true, ev.away.name)], ['away', await side(d.lastAway, false, ev.home.name)]]) {
          for (const p of list) players.push({ side: s, name: p.name, games: p.games.filter((g, i) => i < DATA_PLAYER_GAMES || g.opp === (s === 'home' ? ev.away.name : ev.home.name)) });
        }
        if (players.length) {
          abbr = [ev.home.name, ev.away.name];
          dataPlayers++;
        }
      }
      // Abridores (MLB): sus últimas aperturas (si no se pueden leer, las del contexto).
      let pitchers = null;
      if (d.mlb) {
        const one = async (side) => {
          const p = d.mlb[side]?.pitcher;
          if (!p?.id) return null;
          try {
            const { starts } = await lastStarts(p.id, new Date(ev.start).getUTCFullYear(), ev.start, { n: DATA_STARTS });
            return { name: p.name, starts };
          } catch {
            return p.starts?.length ? { name: p.name, starts: p.starts } : null;
          }
        };
        pitchers = { home: await one('home'), away: await one('away') };
        if (pitchers.home || pitchers.away) dataPitchers++;
      }
      matchData[ev.id] = { id: ev.id, sport: ev.sport, home: { name: ev.home.name, last: await team(d.lastHome) }, away: { name: ev.away.name, last: await team(d.lastAway) }, h2h, players, abbr, pitchers };
      if (ev.state === 'pendiente') await writeJson(pregamePath(ev.id), compactMatchData({ ...matchData[ev.id], offers: offers[ev.id] || null, pregame: true, generated: new Date().toISOString() }));
    },
    8,
  );
  log(`Datos: ${Object.keys(matchData).length} partidos (${rest.length} sin cuotas: ${extra.missing} sin H2H todavía, ${extra.errors} errores; ${DATA_BUDGET.used} feeds nuevos; ${dataPlayers} con jugadores (${BOX_BUDGET.used} tablas de básquet y ${FOOT_BUDGET.used} partidos de fútbol nuevos de Flashscore; ${QUARTER_BUDGET.used} partidos nuevos con el 1.er cuarto de ESPN), ${dataPitchers} con abridores)`);

  // 4) xG de Understat (fútbol, 5 grandes ligas).
  const xg = {};
  const byLeague = new Map();
  for (const ev of withOdds.filter((e) => e.sport === 'football')) {
    const league = UNDERSTAT[`${basicNorm(ev.category.name)}|${basicNorm(ev.tournament.name)}`];
    if (league) (byLeague.get(league) || byLeague.set(league, []).get(league)).push(ev);
  }
  for (const [league, evs] of byLeague) {
    try {
      const { items } = await getTeamStrength({ league });
      for (const ev of evs) {
        const home = bestByName(ev.home.name, items);
        const away = bestByName(ev.away.name, items);
        if (home && away) xg[ev.id] = { home, away };
      }
    } catch (e) {
      log(`Understat ${league}: ${e.message}`);
    }
  }

  // 4b) Registro completo (incidencias y estadísticas) de los partidos
  //     analizados que ya terminaron. Los de Sofascore se cruzan por nombre.
  const analyzed = await analyzedEvents(BACK.concat(AHEAD).map((d) => addDays(today, d)));
  const wanted = [];
  for (const [date, list] of Object.entries(finished)) {
    const bySport = new Map();
    for (const e of list) (bySport.get(e.sport) || bySport.set(e.sport, []).get(e.sport)).push(e);
    for (const a of analyzed.values()) {
      const fsEv = a.id.startsWith('fs:') ? list.find((e) => e.id === a.id) : null;
      if (fsEv) {
        wanted.push({ key: a.id, date, ev: fsEv });
        continue;
      }
      if (a.id.startsWith('fs:') || !Number.isFinite(a.start)) continue;
      if (Math.abs(a.start - Date.parse(`${date}T12:00:00-05:00`)) > 36 * 3600000) continue;
      const cands = (bySport.get(a.sport) || []).map((e) => ({ e, start: e.start, home: e.home.name, away: e.away.name }));
      const m = matchEvent({ start: a.start, home: { name: a.home }, away: { name: a.away } }, cands, { toleranceMin: a.sport === 'tennis' ? 90 : 25 });
      if (m && !m.swapped) wanted.push({ key: a.id, date, ev: m.item.e });
    }
  }
  let records = 0;
  let withPlayers = 0;
  await pool(
    wanted.filter((w) => w.ev.state === 'finalizado'),
    async ({ key, date, ev }) => {
      const final = ev.score ? [ev.score.home, ev.score.away] : null;
      let per = null;
      let record = null;
      try {
        per = ev.fsRow ? periodsFromRow(ev.fsRow, ev.sport) : null;
        const kinds = ev.sport === 'tennis' ? ['st', 'sui', 'mh'] : ['st', 'sui'];
        const f = await feedsCached(ev.id, kinds, RECORDS_BUDGET);
        if (f.sui != null || f.st != null) {
          record = recordFromFlashscore({
            sport: ev.sport,
            state: ev.state,
            final,
            per,
            incidents: f.sui ? parseFsIncidents(f.sui, ev.sport) : null,
            stats: f.st ? parseFsStats(f.st, ev.sport) : null,
            games: f.mh ? parseFsGames(f.mh) : null,
          });
        }
      } catch (e) {
        log(`Registro ${key}: ${e.message}`);
      }
      // Básquet: estadísticas de los jugadores (Más/Menos de jugador). Sin registro
      // de Flashscore se crea uno con el marcador.
      const players = ev.sport === 'basketball' ? await espnPlayers(ev) : null;
      if (players) {
        record = { ...(record || recordFromFlashscore({ sport: ev.sport, state: ev.state, final, per })), players };
        withPlayers++;
      }
      if (!record) return;
      (results[date] ||= {})[key] = compactResult(ev, { per: record.per || null, record });
      records++;
    },
    8,
  );
  log(`Registros completos: ${records} de ${analyzed.size} partidos analizados (${withPlayers} con jugadores de ESPN, ${espnErrors} errores de ESPN)`);

  // 5) Antes de publicar: si Flashscore devolvió muchos menos partidos que la última
  //    corrida buena (bloqueo, firma o formato nuevos), no se publica: queda la página
  //    anterior y la corrida falla (GitHub lo avisa), como si falla un deporte de hoy o
  //    mañana (paso 1). Si faltan cuotas, se publica con un aviso para la página.
  const counted = (date) => Object.values(upcoming[date] || {}).reduce((s, list) => s + list.length, 0);
  const run = { events: counted(today) + counted(addDays(today, 1)), withOdds: Object.keys(offers).length };
  const lastRun = await fs
    .readFile(LAST_RUN, 'utf8')
    .then(JSON.parse)
    .catch(() => null);
  if (!run.events) throw new Error('Flashscore no devolvió partidos: no se publica (queda la página anterior)');
  if (lastRun?.events >= 300 && run.events < lastRun.events * 0.3) throw new Error(`Flashscore devolvió ${run.events} partidos de hoy y mañana (la corrida anterior, ${lastRun.events}): no se publica (queda la página anterior)`);
  const warnings = [];
  if (lastRun?.withOdds >= 50 && run.withOdds < lastRun.withOdds * 0.2) warnings.push(`Apuesta Total devolvió cuotas de ${run.withOdds} partidos (la actualización anterior, de ${lastRun.withOdds}): pueden faltar cuotas.`);
  for (const w of warnings) log(`Aviso: ${w}`);

  // 6) Archivos.
  let modelErrors = 0;
  const index = { generated: new Date().toISOString(), today, days: {}, ...(warnings.length ? { warnings } : {}) };
  const hasDatos = (id) => Boolean(matchData[id] || pregameData[id]);
  for (const [date, bySport] of Object.entries(upcoming)) {
    index.days[date] = {};
    for (const [sport, events] of Object.entries(bySport)) {
      for (const e of events) e.tournament.priority = priority[`${sport}|${e.tournament.id}`] || 0;
      const ids = new Set(events.map((e) => e.id));
      const pick = (map) => Object.fromEntries(Object.entries(map).filter(([id]) => ids.has(id)));
      const day = compactDay({ date, sport, generated: index.generated, events, offers: pick(offers), details: pick(details), xg: pick(xg), datos: events.filter((e) => hasDatos(e.id)).map((e) => e.id) });
      await writeJson(path.join(OUT, date, `${sport}.json`), day);
      index.days[date][sport] = { events: events.length, withOdds: events.filter((e) => offers[e.id]).length, datos: events.filter((e) => hasDatos(e.id)).length };
      // 6b) Archivo diario: junto a la cuota guardada, la probabilidad del análisis
      //     estadístico en esas líneas, calculada como en la página con este archivo.
      if (!events.some((e) => withSnapshot.has(e.id))) continue;
      const x = expandDay(JSON.parse(JSON.stringify(day)));
      const entries = [];
      for (const ev of x.events) {
        const d = x.details.get(ev.id);
        const list = x.offers.get(ev.id);
        if (!withSnapshot.has(ev.id) || !d || !list) continue;
        try {
          const { candidates } = baseCandidates(ev, d, list, { xg: x.xg.get(ev.id) || xgFromTeamStats(d.teamStats) || undefined });
          entries.push([ev.id, modelK(candidates)]);
        } catch (e) {
          modelErrors++;
          if (modelErrors <= 3) log(`Archivo ${ev.home.name} - ${ev.away.name}: ${e.message}`);
        }
      }
      try {
        const n = await saveModel(date, entries);
        if (n) log(`Archivo: probabilidades del análisis de ${n} partidos de ${sport} del ${date}`);
      } catch (e) {
        log(`Archivo ${date}: ${e.message}`);
      }
    }
  }
  // 6c) Ayer (solo la pestaña Datos): los partidos que tienen sus datos de antes de
  //     jugarse, con su resultado y las cuotas que tenían. No va en index.days (la
  //     pestaña Partidos sigue con hoy y mañana) sino en index.past.
  for (const [date, bySport] of Object.entries(past)) {
    for (const [sport, list] of Object.entries(bySport)) {
      const events = [];
      const pastOffers = {};
      for (const e of list) {
        const pre = pregameData[e.id] || (await readPregame(e.id));
        if (!pre) continue;
        pregameData[e.id] = pre;
        events.push(e);
        if (pre.od) pastOffers[e.id] = expandOffers(pre.od);
      }
      if (!events.length) continue;
      for (const e of events) e.tournament.priority = priority[`${sport}|${e.tournament.id}`] || 0;
      const ids = events.map((e) => e.id);
      await writeJson(path.join(OUT, date, `${sport}.json`), compactDay({ date, sport, generated: index.generated, events, offers: pastOffers, datos: ids }));
      ((index.past ||= {})[date] ||= {})[sport] = { events: events.length, withOdds: Object.keys(pastOffers).length, datos: ids.length };
    }
  }
  for (const [date, map] of Object.entries(results)) await writeJson(path.join(OUT, 'resultados', `${date}.json`), map);
  for (const d of Object.values(matchData)) await writeJson(path.join(OUT, 'datos', `${String(d.id).replace(/^fs:/, '')}.json`), compactMatchData({ ...d, generated: index.generated }));
  for (const [id, c] of Object.entries(pregameData)) await writeJson(path.join(OUT, 'datos', `${String(id).replace(/^fs:/, '')}.json`), c);
  if (Object.keys(pregameData).length) log(`Datos de antes del partido (ya empezados o de ayer): ${Object.keys(pregameData).length}`);
  await writeJson(path.join(OUT, 'indice.json'), index);
  // Lo de esta corrida, para comparar la próxima (si faltaron cuotas, se recuerda lo de antes).
  await writeJson(LAST_RUN, { at: index.generated, events: run.events, withOdds: warnings.length ? lastRun.withOdds : run.withOdds });

  const total = (d) => Object.values(index.days[d] || {}).reduce((s, x) => s + x.events, 0);
  const odds = (d) => Object.values(index.days[d] || {}).reduce((s, x) => s + x.withOdds, 0);
  log(`Listo en ${((Date.now() - started) / 1000).toFixed(0)} s · hoy ${total(today)} partidos (${odds(today)} con cuotas) · mañana ${total(addDays(today, 1))} (${odds(addDays(today, 1))} con cuotas) · xG ${Object.keys(xg).length}`);
  for (const [sport, s] of Object.entries(index.days[today] || {})) log(`  ${sport}: ${s.events} partidos, ${s.withOdds} con cuotas`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
