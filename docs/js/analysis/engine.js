// Análisis de los partidos seleccionados:
//  1) Estadísticas: de Sofascore (forma, últimos partidos, H2H, bajas, votos y
//     cuotas de referencia, vía la extensión) o de los datos automáticos que
//     publica GitHub Actions (partidos "fs:" de Flashscore: últimos partidos y H2H).
//  2) Cuotas de Apuesta Total y Betano (emparejando cada partido). Sin la
//     extensión se usan las cuotas de Apuesta Total publicadas cada 3 horas.
//  3) xG de Understat (fútbol, 5 grandes ligas).
//  4) Solo los mercados de picks.MARKETS y, en cada casa, su línea .5 más
//     pareja (la de menos diferencia entre sus dos cuotas).
//  5) Probabilidad de cada selección con la estadística: modelo de goles o de
//     puntos, promedios de los equipos (córners, tarjetas, tiros) o partidos
//     simulados (1.er tiempo del básquet). Las cuotas no la cambian.
//  6) Red neuronal (opcional): corrige esa probabilidad.
//  7) Picks por nivel de confianza y combinadas.
import * as ext from '../ext.js';
import * as provider from '../provider.js';
import { addTeamStats } from '../flashscore-link.js';
import { sportOf } from '../sports.js';
import { clamp, groupBy, limaDateOf } from '../util.js';
import { consensusOf } from './consensus.js';
import { buildFeatures, FEATURE_VERSION } from './features.js';
import {
  balancedLines,
  BETTABLE,
  bothHouses,
  candidateKey,
  isHalfLine,
  marketProbabilities,
  offeredPlayers,
  offersFromApuestaTotal,
  offersFromBetano,
  offersFromSofascore,
  pricesByKey,
  selectionLabel,
} from './markets.js';
import { familyOf, parseMarketId, STAT_NAME } from './catalog.js';
import { bestByName, matchEvent, matchRescheduled } from './matching.js';
import { calibrate, predict } from './models.js';
import { isMlb } from './baseball.js';
import { acceptsOffer, BETANO_PAGES, BOOKMAKERS, buildCombos, DEFAULT_SETTINGS, isPlayerMarket, liveCalibration, noSkillMarket, selectPicks, valueBets } from './picks.js';
import { networkOf } from './networks.js';
import { basketballLeague, isPreseason, matchPlayer, playerProbability, positionOf, statValue } from './players.js';
import { parseFsStats } from './records.js';
import { estimate, simParams } from './simulate.js';
import { MIN_MATCHES, statProbability } from './stats.js';
import { teamStatsFrom, xgFromTeamStats } from './teamstats.js';

// Ligas de Understat según el id de torneo de Sofascore.
const UNDERSTAT_LEAGUES = { 17: 'EPL', 8: 'La_liga', 35: 'Bundesliga', 23: 'Serie_A', 34: 'Ligue_1' };
const DETAILS_PER_CALL = 5;

function bestPrice(prices) {
  let best = null;
  for (const source of BETTABLE) if (prices[source] > 1 && (!best || prices[source] > best.price)) best = { source, price: prices[source] };
  return best;
}

function formText(f) {
  if (!f?.last5?.length) return '';
  return f.last5.map((r) => ({ W: 'G', D: 'E', L: 'P' })[r]).join('');
}

const SIDE_NAME = { over: 'Más', under: 'Menos', yes: 'Sí', no: 'No' };
const VIA = { modelo: 'Modelo', estadísticas: 'Promedios de los equipos', simulación: 'Simulación', jugador: 'Últimos partidos del jugador' };

// Cuotas de la línea elegida en cada casa ("Apuesta Total Más 1.85 / Menos 1.95").
function lineText(ev, c, chosen) {
  const parts = [];
  for (const source of BETTABLE) {
    const pair = chosen.filter((o) => o.source === source && o.market === c.market && o.line === c.line);
    if (pair.length !== 2) continue;
    const name = (o) => SIDE_NAME[o.sel] || (o.sel === 'home' ? ev.home.name : ev.away.name);
    parts.push(`${BOOKMAKERS[source]} ${pair.map((o) => `${name(o)} ${o.price.toFixed(2)}`).join(' / ')}`);
  }
  return parts.length ? `Línea más pareja: ${parts.join(' · ')}` : null;
}

const round1 = (x) => (Math.round(x * 10) / 10).toString();

// Datos de un pick de jugador: su promedio, sus últimos valores y la línea.
const consensusText = (c) => `Consenso de ${c.nCons} casas (sin Betano, solo referencia): ${Math.round(c.pCons * 100)}%`;

function playerFactors(c, cand, chosen, ev) {
  const r = c.extra;
  const pl = c.player;
  const what = STAT_NAME[c.spec.stat] || c.spec.stat;
  const last = pl.games.slice(0, 5).map((g) => statValue(g, c.spec.stat)).filter((v) => v != null);
  return [
    `${pl.name} (${pl.side === 'home' ? ev.home.name : ev.away.name}): ${round1(r.mean)} ${what} por partido en sus últimos ${r.n} (desvío ${round1(r.sd)}) · ${round1(r.minutes)} min`,
    last.length ? `Últimos ${last.length} partidos: ${last.join(', ')}` : null,
    lineText(ev, cand, chosen),
    cand.pMarket != null ? `Según las cuotas (solo referencia): ${Math.round(cand.pMarket * 100)}%` : null,
    cand.pCons != null ? consensusText(cand) : null,
    c.vacated?.length ? `Bajas de su equipo que jugaban (solo referencia): ${c.vacated.map((v) => `${v.name} (${Math.round(v.min)} min)`).join(', ')}` : null,
    `${VIA.jugador}: ${Math.round(cand.pModel * 100)}%`,
  ].filter(Boolean);
}

// Clima de la API de la MLB en castellano: estado ("Partly Cloudy") y viento ("7 mph, Out To CF").
const SKY = [
  [/dome|roof closed/i, 'techado'],
  [/partly cloudy/i, 'parcialmente nublado'],
  [/overcast/i, 'cubierto'],
  [/cloudy/i, 'nublado'],
  [/clear/i, 'despejado'],
  [/sunny/i, 'soleado'],
  [/drizzle/i, 'llovizna'],
  [/rain/i, 'lluvia'],
  [/snow/i, 'nieve'],
];
const FIELD = { LF: 'el jardín izquierdo', CF: 'el jardín central', RF: 'el jardín derecho' };
export function weatherText(w) {
  const sky = w.condition ? SKY.find(([re]) => re.test(w.condition))?.[1] || w.condition : null;
  const temp = Number.isFinite(w.temp) ? `${Math.round(((w.temp - 32) * 5) / 9)} °C` : null;
  let wind = null;
  const m = String(w.wind || '').match(/(\d+)\s*mph(?:,\s*(.+))?/i);
  if (m) {
    const kmh = Math.round(Number(m[1]) * 1.609);
    const dir = (m[2] || '').trim();
    const to = dir.match(/^out to (LF|CF|RF)$/i);
    const from = dir.match(/^in from (LF|CF|RF)$/i);
    const where = to ? `hacia ${FIELD[to[1].toUpperCase()]}` : from ? `desde ${FIELD[from[1].toUpperCase()]}` : /^(L To R|R To L)$/i.test(dir) ? 'cruzado' : null;
    wind = kmh === 0 || /^none$|^calm$/i.test(dir) ? 'sin viento' : `viento de ${kmh} km/h${where ? ` ${where}` : ''}`;
  }
  return [sky, temp, wind].filter(Boolean).join(', ');
}

// Datos que explican el pick (se muestran en la tarjeta).
// Béisbol: abridores, bullpen, estadio, clima, enfrentamientos y serie.
function baseballFactors(ev, b) {
  const out = [];
  const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
  const starter = (team, p) =>
    p.starter
      ? `${team}: ${p.name} — ${f1(p.starter.ra9)} carreras/9 esperadas (últimas ${p.starter.n} aperturas: ${f1(p.starter.rawRa9)} carreras/9, FIP ${f1(p.starter.fip / 1.08)}), ${f1(p.starter.ip)} entradas por apertura`
      : `${team}: ${p.name ? `${p.name} (${p.unread ? 'no se pudo leer su registro' : 'sin aperturas recientes'})` : 'abridor sin anunciar'}`;
  // Abridores: solo con el contexto de la MLB (las otras ligas no tienen datos de sus lanzadores).
  if (b.mlb) out.push(`Abridores: ${starter(ev.home.name, b.home)} · ${starter(ev.away.name, b.away)}`);
  else if (isMlb(ev)) out.push('Abridores: sin datos de la MLB para este partido');
  const pen = (team, p) => (p.bullpenIp == null ? null : `${team} ${f1(p.bullpenIp)} entradas${p.penFactor > 1 ? ' (cansado)' : p.penFactor < 1 ? ' (descansado)' : ''}`);
  const pens = [pen(ev.home.name, b.home), pen(ev.away.name, b.away)].filter(Boolean);
  if (pens.length) out.push(`Bullpen en los 3 días anteriores: ${pens.join(' · ')}`);
  if (b.park) out.push(`Estadio${b.venue ? ` (${b.venue})` : ''}: ${Math.round(b.park.factor * 100)} carreras por cada 100 de visita (${b.park.n} partidos)`);
  const w = b.weather;
  if (w && (w.temp != null || w.wind)) out.push(`Clima: ${weatherText(w)}${Math.abs(b.weatherFactor - 1) >= 0.005 ? ` (carreras ×${b.weatherFactor.toFixed(2)})` : ''}`);
  if (b.h2h) out.push(`Últimos ${b.h2h.n} enfrentamientos: ${f1(b.h2h.home)} – ${f1(b.h2h.away)} carreras en promedio`);
  if (b.series) out.push(`Serie: ${b.series}`);
  return out;
}

function factorsFor(ev, d, model, c, chosen = []) {
  const out = [];
  const fh = model?.form?.home;
  const fa = model?.form?.away;
  if (fh && fa) out.push(`Forma: ${ev.home.name} ${formText(fh)} · ${ev.away.name} ${formText(fa)}`);
  const e = model?.expected;
  if (e && model.kind === 'goals') out.push(`Esperado: ${e.home.toFixed(2)} – ${e.away.toFixed(2)}${e.xg ? ' (con xG)' : ''}`);
  if (model?.baseball) out.push(...baseballFactors(ev, model.baseball));
  if (e && model.kind === 'points') out.push(`Esperado: ${e.home.toFixed(0)} – ${e.away.toFixed(0)} (total ${e.total.toFixed(1)})`);
  if (d?.h2h && d.h2h.homeWins + d.h2h.draws + d.h2h.awayWins > 0) out.push(`H2H: ${d.h2h.homeWins}-${d.h2h.draws}-${d.h2h.awayWins}`);
  if (ev.home.ranking && ev.away.ranking) out.push(`Ranking: ${ev.home.ranking} vs ${ev.away.ranking}`);
  const miss = d?.missing;
  if (miss && (miss.home.length || miss.away.length)) out.push(`Bajas: ${miss.home.length} local · ${miss.away.length} visita`);
  // Mercados simulados: promedios de cada equipo en la estadística del mercado.
  const spec = parseMarketId(c.market);
  const ts = d?.teamStats;
  const st = spec && spec.stat !== 'score' ? spec.stat : null;
  if (st && ts?.home?.[st] && ts?.away?.[st]) {
    const f = (x) => (Math.round(x * 10) / 10).toString();
    out.push(`${STAT_NAME[st] || st} por partido: ${ev.home.name} ${f(ts.home[st].for)} (recibe ${f(ts.home[st].against)}) · ${ev.away.name} ${f(ts.away[st].for)} (recibe ${f(ts.away[st].against)})`);
  }
  const line = lineText(ev, c, chosen);
  if (line) out.push(line);
  if (c.pMarket != null) out.push(`Según las cuotas (solo referencia): ${Math.round(c.pMarket * 100)}%`);
  if (c.pCons != null) out.push(consensusText(c));
  if (c.pModel != null) out.push(`${c.via === 'simulación' ? `Simulación (${SIMULATIONS} partidos)` : VIA[c.via] || 'Modelo'}: ${Math.round(c.pModel * 100)}%`);
  return out;
}

async function sofascoreDetails(events, sources, progress) {
  const details = {};
  let failed = 0;
  for (let i = 0; i < events.length; i += DETAILS_PER_CALL) {
    progress(`Sofascore: estadísticas ${Math.min(i + DETAILS_PER_CALL, events.length)} de ${events.length}`, (0.6 * i) / events.length);
    const chunk = events.slice(i, i + DETAILS_PER_CALL).map((e) => ({
      id: e.id,
      sport: e.sport,
      homeId: e.home.id,
      awayId: e.away.id,
      homeSlug: e.home.slug || null,
      awaySlug: e.away.slug || null,
      start: e.start,
      url: e.url || null,
    }));
    try {
      const r = await ext.call('sofascore', 'getEventDetails', { events: chunk }, { timeout: 400000 });
      Object.assign(details, r.items);
      failed += r.failed || 0;
      sources.sofascore = { ok: true, mode: r.mode, failed };
    } catch (e) {
      sources.sofascore = { ok: false, error: e.message };
    }
  }
  return details;
}


// Devuelve { offers, betano }: betano dice, por partido, qué se leyó de Betano
// ('pagina': todos sus mercados; 'lista': solo los principales; 'sin-partido': no está
// en su lista o no se emparejó) para explicar los mercados sin apuesta.
async function bookmakerOffers(events, sources, progress, { allMarkets = true, details = {} } = {}) {
  const offers = new Map(); // id de Sofascore -> ofertas
  const betano = new Map();
  const add = (id, list) => offers.set(id, [...(offers.get(id) || []), ...list]);
  const bySport = groupBy(events, (e) => e.sport);
  const reschedHours = (sport) => (sport === 'football' || sport === 'tennis' ? 48 : 8);

  progress('Apuesta Total: cuotas', 0.65);
  let atMatched = 0;
  const atStats = {}; // mercados reconocidos / sin modelar (de jugador, de torneo...)
  const atErrors = [];
  for (const [sport, evs] of bySport) {
    try {
      const from = Math.min(...evs.map((e) => e.start)) - 24 * 3600000;
      const to = Math.max(...evs.map((e) => e.start)) + 72 * 3600000;
      const list = (await ext.call('apuestatotal', 'getEventList', { sport, from, to })).items;
      const pairs = new Map();
      const unmatched = [];
      for (const ev of evs) {
        const m = matchEvent(ev, list, { toleranceMin: sport === 'tennis' ? 90 : 25 });
        if (m) pairs.set(m.item.eventId, { ev, m });
        else unmatched.push(ev);
      }
      if (unmatched.length) {
        const used = new Set(pairs.keys());
        for (const ev of unmatched) {
          const m = matchRescheduled(ev, list, { maxHours: reschedHours(sport), exclude: used });
          if (m) (pairs.set(m.item.eventId, { ev, m }), used.add(m.item.eventId));
        }
      }
      if (!pairs.size) continue;
      const { items } = await ext.call('apuestatotal', 'getMarkets', { eventIds: [...pairs.keys()], sport }, { timeout: 120000 });
      for (const [atId, { ev, m }] of pairs) {
        const list2 = offersFromApuestaTotal(items[atId] || [], m.item, ev, m.swapped, atStats);
        if (list2.length) atMatched++;
        add(ev.id, list2);
      }
    } catch (e) {
      atErrors.push(`${sportOf(sport).name}: ${e.message}`);
    }
  }
  // Basta con que responda en algún deporte; el error de otro no borra lo leído.
  sources.apuestatotal =
    atErrors.length && atErrors.length === bySport.size ? { ok: false, error: atErrors.join(' | ') } : { ok: true, matched: atMatched, markets: atStats, ...(atErrors.length ? { partial: atErrors } : {}) };

  progress('Betano: cuotas', 0.72);
  let bMatched = 0;
  const matched = []; // { ev, m } para abrir la página de cada partido
  const bErrors = [];
  // Por deporte: partidos en la lista de Betano, emparejados y sus ligas.
  const bySportInfo = {};
  for (const [sport, evs] of bySport) {
    try {
      // Ligas objetivo, primero las que tienen más partidos (Betano abre como máximo 15).
      const byLeague = new Map();
      for (const e of evs) {
        const country = e.category?.name || '';
        const league = e.tournament?.name || '';
        const t = byLeague.get(`${country}|${league}`) || { country, league, n: 0 };
        t.n++;
        byLeague.set(`${country}|${league}`, t);
      }
      const targets = [...byLeague.values()].sort((a, b) => b.n - a.n).map(({ country, league }) => ({ country, league }));
      const rBet = await ext.call('betano', 'getOdds', { sport, targets }, { timeout: 180000 });
      const list = rBet.items;
      let k = 0;
      const used = new Set();
      const unmatched = [];
      for (const ev of evs) {
        const m = matchEvent(ev, list, { toleranceMin: sport === 'tennis' ? 90 : 25 });
        if (m) {
          matched.push({ ev, m });
          if (m.item.eventId) used.add(m.item.eventId);
          k++;
        } else {
          unmatched.push(ev);
        }
      }
      for (const ev of unmatched) {
        const m = matchRescheduled(ev, list, { maxHours: reschedHours(sport), exclude: used });
        if (m) {
          matched.push({ ev, m });
          if (m.item.eventId) used.add(m.item.eventId);
          k++;
        } else {
          betano.set(ev.id, 'sin-partido');
        }
      }
      bySportInfo[sport] = {
        listed: list.length,
        matched: k,
        of: evs.length,
        leagues: [...new Set(list.map((x) => x.league).filter(Boolean))].slice(0, 12),
        ...(rBet.loadedLeagues?.length ? { loadedLeagues: rBet.loadedLeagues } : {}),
      };
    } catch (e) {
      bErrors.push(`${sportOf(sport).name}: ${e.message}`);
      bySportInfo[sport] = { error: e.message };
    }
  }
  // Basta con que responda en algún deporte.
  sources.betano = bErrors.length === bySport.size ? { ok: false, error: bErrors.join(' | ') } : { ok: true, matched: 0 };
  // Todos los mercados: la lista del deporte trae solo los principales; se abre
  // la página de cada partido (pestañas Goles, Córners, Tarjetas, Jugadores...).
  // Prioridad: NBA/WNBA (jugadores ESPN + 1.er tiempo), básquet profesional con stats,
  // fútbol (córners, tarjetas, tiros, 1.er tiempo) y luego el resto (p. ej. NCAA).
  const full = {};
  const via = {}; // por partido: 'api' (pedido directo) o 'clicks' (página con pestañas)
  const pageNotes = []; // por página: cuántos mercados leyó la extensión y qué pestañas pulsó
  const pageRank = (x) => {
    if (x.ev.sport === 'basketball' && basketballLeague(x.ev)) return 0;
    if (x.ev.sport === 'basketball' && (details[x.ev.id]?.teamStats || !provider.isAuto(x.ev.id))) return 1;
    if (x.ev.sport === 'football') return 2;
    if (x.ev.sport === 'basketball') return 3;
    return 4;
  };
  const withUrl = allMarkets ? matched.filter((x) => x.m.item.url).sort((a, b) => pageRank(a) - pageRank(b)).slice(0, BETANO_PAGES) : [];
  for (let i = 0; i < withUrl.length; i += 4) {
    progress(`Betano: todos los mercados ${Math.min(i + 4, withUrl.length)} de ${withUrl.length}`, 0.74 + (0.06 * i) / withUrl.length);
    const chunk = withUrl.slice(i, i + 4);
    try {
      const r = await ext.call('betano', 'getEventMarkets', { urls: Object.fromEntries(chunk.map((x) => [x.ev.id, x.m.item.url])) }, { timeout: 360000 });
      Object.assign(full, r.items);
      Object.assign(via, r.via || {});
      pageNotes.push(...(r.notes || []).slice(0, 4).map((n) => String(n).slice(0, 600)));
    } catch (e) {
      sources.betanoPages = { ok: false, error: e.message };
    }
  }
  // Verificación: si la lectura por la API no trae algún mercado principal, se abre
  // la página del partido y se pulsan sus pestañas (el método anterior) y se suman sus mercados.
  const toVerify = withUrl
    .filter((x) => via[x.ev.id] === 'api')
    .map((x) => ({ ...x, missing: missingBetanoMarkets(x.ev, offersFromBetano(full[x.ev.id] || [], x.m.item, x.ev, x.m.swapped)) }))
    .filter((x) => x.missing.length);
  for (let i = 0; i < toVerify.length; i += 4) {
    progress(`Betano: verificación por pestañas ${Math.min(i + 4, toVerify.length)} de ${toVerify.length}`, 0.8);
    const chunk = toVerify.slice(i, i + 4);
    try {
      const r = await ext.call('betano', 'getEventMarkets', { urls: Object.fromEntries(chunk.map((x) => [x.ev.id, x.m.item.url])), mode: 'clicks' }, { timeout: 360000 });
      for (const x of chunk) {
        const before = full[x.ev.id]?.length || 0;
        full[x.ev.id] = mergeBetanoMarkets(full[x.ev.id] || [], r.items?.[x.ev.id] || []);
        pageNotes.push(`${x.ev.id}: verificación por pestañas (faltaba ${x.missing.join(', ')}): +${full[x.ev.id].length - before} mercados`);
      }
    } catch (e) {
      pageNotes.push(`verificación por pestañas falló: ${String(e.message).slice(0, 120)}`);
    }
  }
  const stats = {};
  for (const { ev, m } of matched) {
    const page = full[ev.id]?.length > (m.item.markets?.length || 0);
    betano.set(ev.id, page ? 'pagina' : 'lista');
    const markets = page ? full[ev.id] : m.item.markets;
    const list2 = offersFromBetano(markets, m.item, ev, m.swapped, stats);
    if (list2.length) bMatched++;
    add(ev.id, list2);
  }
  if (sources.betano?.ok)
    sources.betano = {
      ok: true,
      matched: bMatched,
      pages: Object.keys(full).length,
      markets: stats,
      bySport: bySportInfo,
      ...(pageNotes.length ? { pageNotes: pageNotes.slice(0, 40) } : {}),
      ...(bErrors.length ? { partial: bErrors } : {}),
    };
  return { offers, betano };
}

// Mercados principales que Betano suele tener por deporte: si la API no trae alguno,
// se verifica abriendo la página del partido. Cuenta solo la línea principal: una línea
// con sus dos lados (Más y Menos, local y visitante), no una escalera de un solo lado.
// En básquet, también el hándicap y el total del primer tiempo. En NBA/WNBA también los 8 de jugador que más usa el análisis (al menos un jugador cada uno).
const BETANO_CORE = { football: ['1X2', 'OU', 'BTTS'], basketball: ['ML', 'HCP', 'OU', 'HCP@h1', 'OU@h1'] };
const BETANO_PLAYER_CORE = ['pl_pts', 'pl_reb', 'pl_ast', 'pl_3pm', 'pl_pra', 'pl_pr', 'pl_pa', 'pl_ra'];
export function missingBetanoMarkets(ev, offers) {
  const sides = new Map(); // "mercado|línea" -> lados
  for (const o of offers) {
    const k = `${o.market}|${o.line ?? ''}`;
    sides.set(k, (sides.get(k) || new Set()).add(o.sel));
  }
  const main = new Set();
  for (const [k, set] of sides) if (set.size >= 2) main.add(k.slice(0, k.lastIndexOf('|')));
  const missing = (BETANO_CORE[ev.sport] || []).filter((id) => !main.has(id));
  if (ev.sport === 'basketball' && basketballLeague(ev)) {
    const stats = new Set([...main].map((id) => id.match(/^OU\.(pl_[a-z0-9]+)#/)?.[1]).filter(Boolean));
    missing.push(...BETANO_PLAYER_CORE.filter((st) => !stats.has(st)).map((st) => `jugadores ${st.slice(3)}`));
  }
  return missing;
}
// Suma a la lectura de la API los mercados de la lectura por pestañas que no tenía.
// Por nombre: un mismo mercado con otras líneas no se duplica (se queda el de la API).
export function mergeBetanoMarkets(a, b) {
  const names = new Set(a.map((m) => m.name));
  return [...a, ...b.filter((m) => !names.has(m.name))];
}

const PLAYER_GAMES = 10; // últimos partidos de cada jugador

// Jugadores de la extensión sin posición o sin titular/suplente (una extensión
// instalada antes de que los trajera): se completan con los de los datos publicados
// del mismo partido y lado, por nombre. Devuelve el lado completado.
export function fillPlayerInfo(side, published) {
  const list = published?.players || [];
  if (!side?.players?.length || !list.length) return side;
  return {
    ...side,
    players: side.players.map((p) => {
      if (p.pos && p.starts) return p;
      const q = matchPlayer(p.name, list);
      if (!q) return p;
      return { ...p, ...(!p.pos && q.pos ? { pos: q.pos } : {}), ...(!p.starts && q.starts ? { starter: q.starter, starts: q.starts } : {}) };
    }),
  };
}

// Cuántos jugadores tienen posición y titular/suplente: { n, pos, starts }.
export function playerInfoCount(players) {
  const all = [...(players?.home?.players || []), ...(players?.away?.players || [])];
  return { n: all.length, pos: all.filter((p) => p.pos).length, starts: all.filter((p) => p.starts).length };
}

// Últimos partidos de los jugadores de ambos equipos: ESPN en la NBA y la WNBA;
// Sofascore (con sus ids de partido) en las demás ligas. details[id].players =
// { source, home: { teamGames, players }, away: { teamGames, players } }. Lo que la
// extensión no trae (posición, titular o suplente) se completa con lo publicado.
async function addPlayerLogs(events, details, sources, progress, offers = new Map()) {
  if (!events.length) return;
  progress('Jugadores: últimos partidos', 0.8);
  let found = 0;
  const errors = [];
  const set = (ev, r, source) => {
    if (!r?.home?.players?.length && !r?.away?.players?.length) return;
    const pub = details[ev.id]?.players;
    const side = (s) => fillPlayerInfo(r[s] || { teamGames: 0, players: [] }, pub?.[s]);
    details[ev.id] = { ...(details[ev.id] || {}), players: { source, home: side('home'), away: side('away') } };
    found++;
  };
  const sofa = [];
  for (const ev of events) {
    const league = basketballLeague(ev);
    if (league) {
      try {
        const names = offeredPlayers(offers.get(ev.id));
        const r = await ext.call('espn', 'getPlayerLogs', { league, home: ev.home.name, away: ev.away.name, start: ev.start, n: PLAYER_GAMES, names, regular: !isPreseason(ev) }, { timeout: 180000 });
        for (const side of [r?.home, r?.away]) if (side?.error) errors.push(`ESPN ${side.team}: ${side.error}`);
        set(ev, r, 'espn');
      } catch (e) {
        errors.push(`ESPN ${ev.home.name}: ${e.message}`);
      }
    } else if (!provider.isAuto(ev.id) && details[ev.id]?.lastHome) sofa.push(ev);
  }
  if (sofa.length) {
    const last = (list) => (list || []).filter((m) => m.id).slice(0, PLAYER_GAMES).map((m) => ({ id: m.id, home: m.home, start: m.start }));
    try {
      const r = await ext.call(
        'sofascore',
        'getPlayerLogs',
        { events: sofa.map((ev) => ({ id: ev.id, homeId: ev.home.id, awayId: ev.away.id, start: ev.start, lastHome: last(details[ev.id].lastHome), lastAway: last(details[ev.id].lastAway) })), n: PLAYER_GAMES },
        { timeout: 300000 },
      );
      for (const ev of sofa) set(ev, r.items?.[ev.id], 'sofascore');
    } catch (e) {
      errors.push(`Sofascore: ${e.message}`);
    }
  }
  // Cuántos jugadores quedaron con posición y con titular/suplente (se ve en el resumen).
  const info = events.reduce((acc, ev) => {
    const c = playerInfoCount(details[ev.id]?.players);
    return { n: acc.n + c.n, pos: acc.pos + c.pos, starts: acc.starts + c.starts };
  }, { n: 0, pos: 0, starts: 0 });
  sources.jugadores = found || !errors.length ? { ok: true, matched: found, info, ...(errors.length ? { partial: errors } : {}) } : { ok: false, error: errors.join(' | ') };
}

// Contexto de la MLB en vivo con partes sin leer (partial): esas partes del contexto
// publicado por GitHub Actions, si las tiene (y el abridor es el mismo).
export function mergeMlb(live, published) {
  if (!published || !live?.partial?.length) return live;
  const out = { ...live, home: live.home && { ...live.home }, away: live.away && { ...live.away } };
  const left = [];
  for (const p of live.partial) {
    const l = out[p.side];
    const pub = published[p.side];
    const lp = l?.pitcher;
    const pubStarts = pub?.pitcher?.id === lp?.id ? pub?.pitcher?.starts : null;
    if (p.part === 'starts' && lp && pubStarts && pubStarts.length > (lp.starts?.length || 0)) l.pitcher = { ...lp, starts: pubStarts };
    else if (p.part === 'bullpen' && l && !l.bullpen && pub?.bullpen) l.bullpen = pub.bullpen;
    else left.push(p);
  }
  delete out.partial;
  return left.length ? { ...out, partial: left } : out;
}

// Béisbol de la MLB: abridores probables con sus últimas aperturas, bullpen,
// estadio, clima y serie (API oficial de la MLB). details[id].mlb.
async function addMlbContext(events, details, sources, progress) {
  if (!events.length) return;
  progress('MLB: abridores y contexto', 0.82);
  let found = 0;
  const errors = [];
  let published = 0;
  for (const ev of events) {
    try {
      const ctx = await ext.call('mlb', 'getGameContext', { home: ev.home.name, away: ev.away.name, start: ev.start }, { timeout: 90000 });
      if (ctx) {
        const merged = mergeMlb(ctx, details[ev.id]?.mlb);
        details[ev.id] = { ...(details[ev.id] || {}), mlb: merged };
        found++;
        for (const p of merged.partial || []) errors.push(`${ev.home.name}: ${p.text}`);
        continue;
      }
    } catch (e) {
      errors.push(`${ev.home.name}: ${e.message}`);
    }
    // Sin el contexto en vivo: el publicado por GitHub Actions (partidos automáticos), si lo hay.
    if (details[ev.id]?.mlb) published++;
  }
  const matched = found + published;
  sources.mlb = matched || !errors.length ? { ok: true, matched, ...(published ? { published: true } : {}), ...(errors.length ? { partial: errors } : {}) } : { ok: false, error: errors.join(' | ') };
}

async function understatXg(events, sources, progress) {
  const out = new Map();
  const byLeague = groupBy(
    events.filter((e) => e.sport === 'football' && UNDERSTAT_LEAGUES[e.tournament?.id]),
    (e) => UNDERSTAT_LEAGUES[e.tournament.id],
  );
  if (!byLeague.size) return out;
  progress('Understat: goles esperados (xG)', 0.82);
  for (const [league, evs] of byLeague) {
    try {
      const { items } = await ext.call('understat', 'getTeamStrength', { league });
      for (const ev of evs) {
        const home = bestByName(ev.home.name, items);
        const away = bestByName(ev.away.name, items);
        if (home && away) out.set(ev.id, { home, away });
      }
      sources.understat = { ok: true, matched: out.size };
    } catch (e) {
      sources.understat = { ok: false, error: e.message };
    }
  }
  return out;
}

export const SIMULATIONS = 10000;

// Jugadores de ambos equipos con sus últimos partidos: [{ name, short, games, out, side }].
function rosterOf(d) {
  const p = d?.players;
  if (!p) return [];
  return ['home', 'away'].flatMap((side) => (p[side]?.players || []).map((x) => ({ ...x, side })));
}

// Los mercados de jugador llevan el nombre como lo escribe la casa: se cambia por
// el del jugador encontrado en los datos (ESPN o Sofascore). Sin jugador, se quitan.
function canonicalPlayers(offers, roster) {
  return offers.flatMap((o) => {
    if (!isPlayerMarket(o.market)) return [o];
    const [base, name] = o.market.split('#');
    const player = roster.length ? matchPlayer(name || '', roster) : null;
    return player ? [{ ...o, market: `${base}#${player.name}`, group: o.group ? `${o.group}#${player.name}` : o.group }] : [];
  });
}

const DIR = { over: 1, yes: 1, home: 1, under: -1, no: -1, away: -1 };

// Distancia (en desvíos) entre lo esperado y la línea, a favor de la selección.
function zFor(c, e, extra) {
  const dir = DIR[c.sel] ?? 0;
  // Estadísticas: Más/Menos frente al total esperado; hándicap (línea del local) frente a la diferencia esperada.
  if (extra?.sd > 0 && c.line != null) return ((c.spec.t === 'HCP' ? extra.mean + c.line : extra.mean - c.line) / extra.sd) * dir;
  if (!e) return 0;
  const half = c.spec.scope === 'h1';
  const total = half ? e.total / 2 : e.total;
  const sdTotal = half ? e.sdTotal / Math.SQRT2 : e.sdTotal;
  const margin = half ? e.margin / 2 : e.margin;
  const sdMargin = half ? e.sdMargin / Math.SQRT2 : e.sdMargin;
  if (c.spec.t === 'OU' && c.spec.stat === 'score' && c.line != null) return ((total - c.line) / sdTotal) * dir;
  if (c.spec.t === 'HCP' && c.line != null) return ((margin + c.line) / sdMargin) * dir;
  if (c.spec.t === 'ML') return (margin / sdMargin) * dir;
  return 0;
}

// Goles/puntos de los últimos 3 partidos de ambos equipos frente a sus últimos 10 (en desvíos del total).
function totalsTrend(d, e) {
  const avg = (list) => (list.length ? list.reduce((s, m) => s + m.gf + m.ga, 0) / list.length : null);
  const both = (n) => {
    const h = avg((d?.lastHome || []).filter((m) => m.gf != null).slice(0, n));
    const a = avg((d?.lastAway || []).filter((m) => m.gf != null).slice(0, n));
    return h == null || a == null ? null : (h + a) / 2;
  };
  const recent = both(3);
  const all = both(10);
  return recent == null || all == null || !(e?.sdTotal > 0) ? 0 : (recent - all) / e.sdTotal;
}

// Mercados que se analizan con la línea entera cuando la casa no tiene .5: el 1.er
// tiempo del básquet (Apuesta Total lo da en 88 o +1). Se simula y la probabilidad
// es sin contar el empate en la línea, que se devuelve.
export const wholeLinesOk = (sport, market) => {
  const spec = parseMarketId(market);
  return sport === 'basketball' && spec?.scope === 'h1' && spec.stat === 'score' && (spec.t === 'OU' || spec.t === 'HCP');
};

// Calibración final del básquet en escala logit (<1 acerca al 50 %): frente a las
// líneas reales de la casa (Flashscore: NBA, Euroliga y Liga ACB, 2023-2025, probado
// con 2025-26) el modelo casi no tiene información y se pasaba de seguro (decía 60 %
// y acertaba 50 %). El fútbol y el béisbol se calibran en sus modelos (models.js,
// stats.js, baseball.js).
const CALIBRATION = { 'basketball:OU': 0.1, 'basketball:HCP': 0.15, 'basketball:OU@h1': 0.05, 'basketball:HCP@h1': 0.05 };
// Lado 1 de cada tipo de mercado de dos lados (el de la calibración del archivo diario).
const FIRST_SIDE = { OU: 'over', HCP: 'home', BTTS: 'yes', ML: 'home' };

// Candidatos (las dos selecciones de la línea elegida de cada mercado, con
// cuota y probabilidad) de un partido, sin aplicar todavía el método
// (estadístico o red neuronal).
//  1) De cada mercado permitido, la línea .5 más pareja de cada casa (en los de
//     jugador, con el nombre del jugador ya buscado en sus datos; en el 1.er tiempo
//     del básquet, la entera si no hay .5).
//  2) Probabilidad con la estadística: modelo de goles o de puntos (total,
//     hándicap, ambos marcan, ganador), promedios de córners, tarjetas y tiros,
//     últimos partidos del jugador, o partidos simulados con lo esperado del
//     modelo (1.er tiempo del básquet). Las cuotas no la cambian.
//  3) Sin datos suficientes no se da probabilidad.
export function baseCandidates(ev, d, offers, { xg, simulations = SIMULATIONS } = {}) {
  const cfg = sportOf(ev.sport);
  const roster = rosterOf(d);
  // Bajas seguras (las dudas no: el jugador puede jugar y la apuesta seguir viva).
  const missing = [...(d?.missing?.home || []), ...(d?.missing?.away || [])].filter((m) => m?.type !== 'doubtful').map((m) => ({ name: m.player || m.name || '' }));
  const canonical = canonicalPlayers(offers, roster);
  const accepted = (o) => acceptsOffer(ev.sport, o.market, o.line);
  const chosen = balancedLines(canonical, accepted, { whole: (m) => wholeLinesOk(ev.sport, m) });
  const lines = (market) => [...new Set(chosen.filter((o) => o.market === market).map((o) => o.line))];
  const model = predict(ev, d, cfg, { lines: { OU: lines('OU'), HCP: lines('HCP') }, xg });
  const enough = Math.min(model?.form?.home?.n ?? 0, model?.form?.away?.n ?? 0) >= MIN_MATCHES;
  const fromModel = new Map(enough ? model.candidates.map((c) => [candidateKey(c.market, c.sel, c.line), c.p]) : []);
  const pMarket = marketProbabilities(chosen);
  const prices = pricesByKey(chosen);
  const trend = totalsTrend(d, model?.expected);

  const items = [];
  const need = []; // sin modelo propio: se simulan
  for (const key of prices.keys()) {
    const [market, sel, raw] = key.split('|');
    const line = raw === '' ? null : Number(raw);
    const spec = parseMarketId(market);
    const c = { key, market, sel, line, spec, pModel: null, via: null, quality: model?.quality ?? 0, extra: null, trend: 0, minutes: 0 };
    if (isPlayerMarket(market)) {
      const player = roster.find((x) => x.name === spec.n);
      // Baja anunciada: la casa anula la apuesta; no se analiza.
      const out = !player || player.out || (missing.length && matchPlayer(player.name, missing));
      const sideGames = player?.side === 'home' ? d?.lastHome : player?.side === 'away' ? d?.lastAway : null;
      const b2b = Boolean(Number.isFinite(ev.start) && Number.isFinite(sideGames?.[0]?.start) && ev.start > sideGames[0].start && (ev.start - sideGames[0].start) / 3600000 <= 32);
      const starts = Array.isArray(player?.starts) && player.starts[1] ? player.starts : null;
      const context = {
        expectedTotal: model?.expected?.total,
        expectedMargin: model?.expected?.margin,
        starter: starts ? starts[0] * 2 >= starts[1] : null,
        isHome: player?.side === 'home' ? true : player?.side === 'away' ? false : null,
        b2b,
      };
      const r = out ? null : playerProbability(player.games, spec.stat, sel, line, { context });
      if (r) Object.assign(c, { pModel: r.p, via: 'jugador', quality: Math.min(1, r.n / 10), extra: r, trend: (r.trend || 0) * (DIR[sel] ?? 0), minutes: r.minutes || 0, player });
      // Bajas de su equipo que jugaban (solo se muestran y se guardan: no cambian la probabilidad).
      const vacated = player?.side ? d?.players?.[player.side]?.vacated : null;
      if (r && vacated?.length) c.vacated = vacated;
    } else if (fromModel.has(key)) {
      Object.assign(c, { pModel: fromModel.get(key), via: 'modelo', trend: spec.t === 'OU' && spec.stat === 'score' ? trend * (DIR[sel] ?? 0) : 0 });
    } else if (spec.stat !== 'score') {
      const r = statProbability(ev.sport, d?.teamStats, spec, sel, line);
      if (r) Object.assign(c, { pModel: r.p, via: 'estadísticas', quality: Math.min(1, r.n / 8), extra: r });
    } else if (enough) need.push(c);
    items.push(c);
  }
  let simulated = 0;
  if (need.length && simulations > 0) {
    const params = simParams(ev, cfg, model, { teamStats: d?.teamStats });
    const est = params ? estimate(params, need, { n: simulations, seed: hashSeed(ev.id) }) : new Map();
    for (const c of need) {
      const r = est.get(c.key);
      if (!r) continue;
      c.pModel = r.p;
      c.via = 'simulación';
      // Tendencia de los últimos partidos también en el total del 1.er tiempo.
      if (c.spec.t === 'OU' && c.spec.stat === 'score') c.trend = trend * (DIR[c.sel] ?? 0);
      simulated++;
    }
  }
  for (const c of items) {
    const t = CALIBRATION[`${ev.sport}:${c.market}`];
    if (t != null && c.pModel != null) c.pModel = calibrate(c.pModel, t);
    // Calibración del archivo diario (picks.liveCalibration), buscada con el lado 1 de
    // cada línea: el otro lado es lo que falta. Para el estadístico y para la red
    // mientras no corrija; la red entrenada aprendió con la probabilidad sin ella (pRaw)
    // y la sigue recibiendo así.
    // (Solo en líneas .5 o sin línea: con una entera, los dos lados no suman 100 %.)
    const live = c.pModel != null && (c.line == null || isHalfLine(c.line)) ? liveCalibration(ev.sport, c.market) : null;
    if (live) c.pLive = c.sel === FIRST_SIDE[c.spec?.t] ? calibrate(c.pModel, live.t, live.shift) : 1 - calibrate(1 - c.pModel, live.t, live.shift);
  }

  const out = [];
  for (const c of items) {
    if (c.pModel == null) continue; // sin datos suficientes no se inventa una probabilidad
    const priceMap = prices.get(c.key);
    const best = bestPrice(priceMap);
    if (!best) continue;
    const pM = pMarket.get(c.key) ?? null;
    // Mercado sin señal del modelo (picks.noSkillMarket): la probabilidad es la de las
    // casas. pRaw sigue siendo la del modelo (archivo diario y redes).
    const noSkill = pM != null && noSkillMarket(ev.sport, c.market);
    // Consenso de las otras casas (comparación de cuotas de Flashscore, sin Betano): solo
    // se guarda y se muestra; todavía no cambia la probabilidad ni la nota.
    const cs = consensusOf(d?.consensus, c.market, c.sel, c.line);
    const cand = {
      key: c.key,
      ...(c.vacated ? { vac: Math.round(c.vacated.reduce((s, v) => s + v.min, 0)) } : {}),
      eventId: ev.id,
      sport: ev.sport,
      start: ev.start,
      market: c.market,
      sel: c.sel,
      line: c.line,
      family: familyOf(c.spec),
      pModel: c.pModel,
      pMarket: pM,
      ...(cs ? { pCons: cs.p, nCons: cs.n } : {}),
      pBase: clamp(noSkill ? pM : c.pLive ?? c.pModel, 0.001, 0.999),
      ...(noSkill ? { noSkill: true } : {}),
      pRaw: clamp(c.pModel, 0.001, 0.999),
      quality: c.quality,
      via: c.via,
      prices: priceMap,
      best,
    };
    const z = zFor(c, model?.expected, c.extra);
    cand.x = buildFeatures({ ...cand, pBase: cand.pRaw, price: best.price, z, trend: c.trend, minutes: c.minutes }, { sport: ev.sport, cfg, model, details: d, spec: c.spec, quality: c.quality });
    cand.label = selectionLabel(cand, ev, cfg.unit);
    if (c.line != null && !isHalfLine(c.line) && wholeLinesOk(ev.sport, c.market)) cand.label += ' · justo en la línea se devuelve';
    cand.factors = c.player ? playerFactors(c, cand, chosen, ev) : factorsFor(ev, d, model, cand, chosen);
    if (noSkill) cand.factors.push('El modelo no tiene señal en este mercado (calibración plana): se usa la probabilidad de las casas');
    // Jugador: si es del local o de la visita, su equipo, su posición (G, F o C) y si
    // suele ser titular (en cuántos de sus últimos partidos lo fue), si la fuente los da.
    if (c.player) {
      const pos = positionOf(c.player.pos);
      const starts = Array.isArray(c.player.starts) && c.player.starts[1] ? c.player.starts : null;
      cand.pl = { side: c.player.side, team: c.player.side === 'home' ? ev.home.name : ev.away.name, ...(pos ? { pos } : {}), ...(starts ? { starter: starts[0] * 2 >= starts[1], starts } : {}) };
      // Sus últimos 5 partidos con dato en esa estadística, del más reciente al más antiguo (Selector).
      cand.last5 = (c.player.games || [])
        .filter((g) => g && !g.dnp && !(Number(g.min) <= 0))
        .map((g) => statValue(g, c.spec.stat))
        .filter((v) => v != null)
        .slice(0, 5);
    }
    out.push(cand);
  }
  // Mercados de la lista con línea .5 en alguna casa pero sin datos para calcularlos
  // (se muestran en el partido con ese motivo).
  const done = new Set(out.map((c) => c.market));
  const noData = [...new Set(items.filter((c) => c.pModel == null && !isPlayerMarket(c.market) && !done.has(c.market)).map((c) => c.market))];
  // Mercados de la lista que las casas ofrecen solo con líneas enteras o asiáticas
  // (p. ej. córners en 9 o 9.25): sin .5 no se apuestan (salvo el 1.er tiempo del
  // básquet, que se analiza con la entera).
  const offered = offers.filter((o) => BETTABLE.includes(o.source) && !isPlayerMarket(o.market) && o.line != null && acceptsOffer(ev.sport, o.market, o.line));
  const withHalf = new Set(offered.filter((o) => isHalfLine(o.line)).map((o) => o.market));
  const wholeOnly = [...new Set(offered.map((o) => o.market))].filter((m) => !withHalf.has(m) && !done.has(m) && !wholeLinesOk(ev.sport, m));
  // La línea más pareja de cada casa con sus dos cuotas, también en los mercados sin
  // probabilidad (pestaña Errores de cuota: la comparan con los datos de cada partido).
  const chosenLines = chosen.map((o) => ({ market: o.market, sel: o.sel, line: o.line, source: o.source, price: o.price, label: selectionLabel(o, ev, cfg.unit) }));
  // Las dos casas en las mismas líneas (se guardan en el historial para compararlas).
  const houses = bothHouses(canonical, accepted);
  return { model, candidates: out, simulated, noData, wholeOnly, lines: chosenLines, houses };
}

// Aplica el método: con red neuronal, la red especializada de cada mercado
// (networks.NetworkSet) corrige la probabilidad base si ya está entrenada. La red
// aprendió con la probabilidad sin la calibración del archivo diario (pRaw) y la sigue
// recibiendo así; sin red entrenada queda la del estadístico, calibrada (pBase): con
// pRaw, los Más/Menos de jugador (calibrados desde el 20/10) llegaban a Alta con lo que
// el modelo decía antes de calibrar (84 % en vez de 47 %).
export function applyMethod(candidates, method, network) {
  const out = candidates.map((c) => {
    const found = method === 'red_neuronal' && network ? network.forCandidate(c) : null;
    const net = found?.trained ? found : null;
    const p = clamp(net ? net.predict(c.x, c.pRaw ?? c.pBase) : c.pBase, 0.001, 0.999);
    return { ...c, p, ev: p * c.best.price - 1, ...(net ? { net: networkOf(c.sport, c.market) } : {}) };
  });
  // Los dos lados de una línea suman lo mismo que antes de corregir (100 %, o menos
  // si se puede devolver en una línea entera): la red aprendió con el lado más
  // probable según la estadística, así que corrige ese y el otro es lo que falta.
  for (const pair of groupBy(out, (c) => `${c.eventId}|${c.market}|${c.line}`).values()) {
    if (pair.length !== 2 || !pair.some((c) => c.net)) continue;
    const raw = (c) => c.pRaw ?? c.pBase;
    const [main, other] = raw(pair[0]) >= raw(pair[1]) ? pair : [pair[1], pair[0]];
    const push = Math.max(0, 1 - raw(main) - raw(other));
    other.p = clamp(1 - push - main.p, 0.001, 0.999);
    other.ev = other.p * other.best.price - 1;
  }
  return out;
}

// Candidatos de un partido con el método ya aplicado.
export function analyzeEvent(ev, d, offers, { xg, network = null, method = 'estadistico', simulations } = {}) {
  const { model, candidates } = baseCandidates(ev, d, offers, { xg, simulations });
  return { model, candidates: applyMethod(candidates, method, network) };
}

// Semilla fija por partido: el mismo partido da las mismas probabilidades.
function hashSeed(id) {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

const summaryOf = (ev) => ({
  id: ev.id,
  sport: ev.sport,
  start: ev.start,
  league: ev.tournament?.name || '',
  country: ev.category?.name || '',
  home: ev.home.name,
  away: ev.away.name,
  url: ev.url || null,
});

// Estadísticas, cuotas y xG publicados para los partidos automáticos.
async function publishedData(events, details, sources, progress) {
  progress('Datos automáticos: estadísticas y cuotas', 0.1);
  const out = await provider.detailsFor(events);
  let withStats = 0;
  for (const ev of events) {
    const d = out.get(ev.id)?.details;
    if (!d) continue;
    details[ev.id] = d;
    if (d.lastHome.length || d.lastAway.length) withStats++;
  }
  const generated = [...out.values()].map((x) => x?.generated).filter(Boolean).sort()[0] || null;
  sources.flashscore = { ok: true, matched: withStats, generated };
  return out;
}

// Cuotas en vivo más las publicadas por GitHub Actions: todas si no llegó nada en
// vivo de Apuesta Total, o solo los mercados que faltan (una extensión sin
// actualizar no pide los jugadores). De un mercado que llegó en vivo no se suma
// nada publicado: sus líneas viejas competirían con las nuevas.
export function withPublished(live = [], published = []) {
  const have = new Set(live.filter((o) => o.source === 'apuestatotal').map((o) => o.market));
  return [...live, ...published.filter((o) => !have.has(o.market))];
}

// Con cuotas y sin los últimos partidos de los dos equipos: sin ellos no se arma el modelo de equipo.
const lacksLast = (ev, details, offers) => (offers.get(ev.id) || []).length > 0 && !(details[ev.id]?.lastHome?.length && details[ev.id]?.lastAway?.length);

// Completa en vivo (vía la extensión) los últimos partidos y estadísticas de Flashscore
// para partidos automáticos que consiguieron cuotas en vivo pero aún no tenían H2H publicado.
// Si el pedido completo falla, reintenta solo con los últimos partidos (sin estadísticas).
// Devuelve el motivo de cada partido que sigue sin ellos (id -> texto).
export async function fillAutoDetails(auto, details, offers, sources, progress = () => {}, call = (...a) => ext.call(...a)) {
  const missing = auto.filter((ev) => ev.home?.id && ev.away?.id && lacksLast(ev, details, offers));
  const failed = new Map();
  if (!missing.length) return failed;
  let added = 0;
  let next = 0;
  const fetchFeeds = async (ev, n) => {
    try {
      const r = await call('flashscore', 'getTeamFeeds', { fsId: ev.id, homeId: ev.home.id, awayId: ev.away.id, ...(n === 0 ? { n: 0 } : {}) }, { timeout: n === 0 ? 45000 : 90000 });
      return r?.lastHome?.length || r?.lastAway?.length ? { r } : { error: 'Flashscore no devolvió los últimos partidos' };
    } catch (e) {
      return { error: e?.message || String(e) };
    }
  };
  const worker = async () => {
    while (next < missing.length) {
      const idx = next++;
      const ev = missing[idx];
      progress(`Flashscore: completando estadísticas ${idx + 1} de ${missing.length}`, 0.79);
      let got = await fetchFeeds(ev);
      if (!got.r) {
        const first = got.error;
        got = await fetchFeeds(ev, 0);
        if (!got.r) {
          failed.set(ev.id, first === got.error ? first : `${first}; al reintentar: ${got.error}`);
          continue;
        }
      }
      const { r } = got;
      const side = (last) => teamStatsFrom((last || []).filter((m) => r.st?.[m.fsId]).map((m) => ({ home: m.home, stats: parseFsStats(r.st[m.fsId], ev.sport) })));
      const home = side(r.lastHome);
      const away = side(r.lastAway);
      const prev = details[ev.id] || {};
      details[ev.id] = {
        ...prev,
        lastHome: r.lastHome?.length ? r.lastHome : prev.lastHome || [],
        lastAway: r.lastAway?.length ? r.lastAway : prev.lastAway || [],
        h2h: r.h2h || prev.h2h || null,
        ...(r.h2hGames?.length ? { h2hGames: r.h2hGames } : {}),
        ...(Object.keys(home).length && Object.keys(away).length ? { teamStats: { home, away } } : {}),
      };
      if (lacksLast(ev, details, offers)) failed.set(ev.id, `Flashscore solo devolvió los últimos partidos de ${details[ev.id].lastHome.length ? ev.home.name : ev.away.name}`);
      else added++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, missing.length) }, worker));
  if (added && sources.flashscore) sources.flashscore.matched = (sources.flashscore.matched || 0) + added;
  return failed;
}

// Anota en la fuente Flashscore los partidos con cuotas que quedaron sin los últimos
// partidos de algún equipo, con el motivo, para avisarlo en el resumen del análisis.
export function noteMissingLast(auto, details, offers, sources, failed = new Map(), withExt = true) {
  const list = auto
    .filter((ev) => lacksLast(ev, details, offers))
    .map((ev) => {
      const why = failed.get(ev.id) || (!ev.home?.id || !ev.away?.id ? 'el partido no tiene los equipos de Flashscore' : withExt ? 'no se pudieron pedir a Flashscore' : 'no estaban publicados y sin la extensión no se pueden pedir');
      return `${ev.home?.name || '?'} – ${ev.away?.name || '?'}: ${why}`;
    });
  if (!list.length) return;
  sources.flashscore = { ...(sources.flashscore || { ok: true, matched: 0 }), missing: list };
}

export const METHODS = ['estadistico', 'red_neuronal'];
// Prefijo del id de cada análisis guardado.
const METHOD_ID = { estadistico: 'est', red_neuronal: 'rn' };

// events: partidos seleccionados (de Sofascore o automáticos). Junta los datos
// una sola vez y devuelve un análisis por cada método pedido:
// { estadistico: análisis, red_neuronal: análisis }.
// network: redes de cada mercado (red_neuronal).
export async function analyzeMany(events, { methods = ['estadistico'], settings = DEFAULT_SETTINGS, network = null, onProgress = () => {} } = {}) {
  const sources = {};
  const pending = events.filter((e) => e.state === 'pendiente');
  const auto = pending.filter((e) => provider.isAuto(e.id));
  const sofa = pending.filter((e) => !provider.isAuto(e.id));
  const withExt = ext.available();
  if (sofa.length && !withExt) throw new Error('Los partidos de Sofascore necesitan la extensión. Elige la fuente "Automático" o abre la página en la PC con la extensión.');

  const details = sofa.length ? await sofascoreDetails(sofa, sources, onProgress) : {};
  // Sofascore + Flashscore: estadísticas de los equipos de ambas fuentes.
  if (sofa.length) await addTeamStats(sofa, details, sources, onProgress);
  const published = auto.length ? await publishedData(auto, details, sources, onProgress) : new Map();
  const { offers, betano } = withExt ? await bookmakerOffers(pending, sources, onProgress, { allMarkets: settings.betanoAllMarkets !== false, details }) : { offers: new Map(), betano: new Map() };
  const xg = sofa.length && withExt ? await understatXg(sofa, sources, onProgress) : new Map();

  // Partidos automáticos: cuotas publicadas de Apuesta Total que no se
  // obtuvieron en vivo con la extensión (ver withPublished).
  let usedPublished = 0;
  for (const ev of auto) {
    const p = published.get(ev.id);
    if (!p) continue;
    const live = offers.get(ev.id) || [];
    const merged = withPublished(live, p.offers);
    if (merged.length > live.length) {
      offers.set(ev.id, merged);
      if (!live.some((o) => o.source === 'apuestatotal')) usedPublished++;
    }
    if (p.xg) xg.set(ev.id, p.xg);
  }
  const lastFailed = withExt && auto.length ? await fillAutoDetails(auto, details, offers, sources, onProgress) : new Map();
  noteMissingLast(auto, details, offers, sources, lastFailed, withExt);
  // Básquet con cuotas de jugador (Apuesta Total o Betano): últimos partidos de cada jugador.
  if (withExt) await addPlayerLogs(pending.filter((ev) => ev.sport === 'basketball' && (offers.get(ev.id) || []).some((o) => isPlayerMarket(o.market))), details, sources, onProgress, offers);
  // Béisbol de la MLB: abridores y contexto en vivo (sin la extensión, los publicados).
  if (withExt) await addMlbContext(pending.filter(isMlb), details, sources, onProgress);
  const publishedMlb = withExt ? 0 : auto.filter((ev) => details[ev.id]?.mlb).length;
  if (publishedMlb) sources.mlb = { ok: true, matched: publishedMlb, published: true };
  // Sin la extensión: los últimos partidos de los jugadores publicados por GitHub Actions.
  const publishedPlayers = withExt ? 0 : auto.filter((ev) => details[ev.id]?.players).length;
  if (publishedPlayers) {
    const info = auto.reduce((acc, ev) => {
      const c = playerInfoCount(details[ev.id]?.players);
      return { n: acc.n + c.n, pos: acc.pos + c.pos, starts: acc.starts + c.starts };
    }, { n: 0, pos: 0, starts: 0 });
    sources.jugadores = { ok: true, matched: publishedPlayers, published: true, info };
  }
  if (usedPublished) {
    const at = sources.apuestatotal;
    sources.apuestatotal = { ok: true, matched: (at?.ok ? at.matched : 0) + usedPublished, published: true };
  }
  if (auto.some((e) => xg.has(e.id))) sources.understat ||= { ok: true, matched: auto.filter((e) => xg.has(e.id)).length };

  const created = new Date().toISOString();
  const date = analysisDate(pending);
  // Probabilidades de cada partido (una sola vez para todos los métodos).
  const base = [];
  const eventInfo = {};
  const lines = {}; // líneas más parejas de cada partido (no se guardan en el historial)
  const houses = {}; // cuotas de las dos casas en las mismas líneas (history.mergeHouses)
  let simulated = 0;
  for (const [i, ev] of pending.entries()) {
    onProgress(`Calculando probabilidades ${i + 1} de ${pending.length}`, 0.86 + (0.12 * i) / Math.max(1, pending.length));
    await new Promise((r) => setTimeout(r, 0)); // deja que la página se actualice
    const sofaOffers = offersFromSofascore(details[ev.id]?.odds, ev);
    const all = [...sofaOffers, ...(offers.get(ev.id) || [])];
    // xG: Understat o, si no, el promedio de Flashscore de los últimos partidos.
    const r = baseCandidates(ev, details[ev.id], all, { xg: xg.get(ev.id) || xgFromTeamStats(details[ev.id]?.teamStats) || undefined });
    simulated += r.simulated;
    base.push(...r.candidates);
    lines[ev.id] = r.lines;
    if (Object.keys(r.houses).length) houses[ev.id] = r.houses;
    eventInfo[ev.id] = {
      ...summaryOf(ev),
      hasModel: Boolean(r.model),
      quality: r.model?.quality ?? 0,
      bookmakers: [...new Set(all.map((o) => o.source))],
      markets: new Set(all.map((o) => o.market)).size,
      teamStats: Boolean(details[ev.id]?.teamStats),
      players: Boolean(details[ev.id]?.players),
      noData: r.noData,
      wholeOnly: r.wholeOnly,
      ...(betano.has(ev.id) ? { betano: betano.get(ev.id) } : {}),
      ...(details[ev.id]?.fsId ? { fsId: details[ev.id].fsId } : {}),
    };
  }
  sources.simulacion = { ok: true, matched: simulated };
  const out = {};
  for (const method of methods) {
    const net = method === 'red_neuronal' ? network : null;
    const candidates = applyMethod(base, method, net);
    // "Con valor": aparte de los picks, la opción con más valor de cada mercado (si llega al mínimo) y las combinadas con valor.
    const { valuePicks, valueCombos } = valueBets(candidates, settings);
    out[method] = {
      id: `${METHOD_ID[method] || 'est'}-${created.replace(/\D/g, '').slice(0, 14)}`,
      method,
      created,
      run: created, // los análisis hechos juntos comparten "run"
      date,
      settings: { ...settings },
      network: net ? net.summary() : null,
      sources,
      events: eventInfo,
      lines,
      houses,
      candidates,
      picks: selectPicks(candidates, settings),
      combos: buildCombos(candidates, settings),
      valuePicks,
      valueCombos,
      skipped: events.length - pending.length,
      featureVersion: FEATURE_VERSION,
    };
  }
  onProgress('Listo', 1);
  return out;
}

// Día del análisis (el del historial): el de Lima en que caen más partidos; con empate,
// el más temprano. Un par de partidos del día anterior que todavía figuran por jugar
// (p. ej. de la NCAA, con los datos publicados de hace unas horas) no lo mueven todo.
export function analysisDate(events) {
  const count = new Map();
  for (const e of events) {
    const d = limaDateOf(e.start);
    count.set(d, (count.get(d) || 0) + 1);
  }
  let best = null;
  for (const [d, n] of count) if (!best || n > best[1] || (n === best[1] && d < best[0])) best = [d, n];
  return best ? best[0] : null;
}

// Un solo método (atajo de analyzeMany).
export async function analyze(events, { method = 'estadistico', ...opts } = {}) {
  return (await analyzeMany(events, { ...opts, methods: [method] }))[method];
}
