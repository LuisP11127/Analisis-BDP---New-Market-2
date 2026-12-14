// Betano Perú: cuotas. Solo responde a conexiones desde Perú, por
// eso se consulta dentro de una pestaña de betano.pe (tu navegador).
// Las portadas (/sport/futbol/, /sport/basquetbol/) solo muestran "Tendencias";
// las ligas completas están en sus propias rutas (/sport/<deporte>/<región>/<liga>/<id>/),
// que se descubren desde window.initial_state y los enlaces de la página.
import { fetchInTab, runInSiteTab } from '../lib/net.js';
import { findAll, toIso } from '../lib/model.js';

const BASE = 'https://www.betano.pe';
// Ruta de cada deporte en Betano Perú (betano.pe usa "basquetbol", no "baloncesto").
export const PATHS = {
  football: 'futbol',
  basketball: 'basquetbol',
  tennis: 'tenis',
  baseball: 'beisbol',
  'ice-hockey': 'hockey-sobre-hielo',
  'american-football': 'futbol-americano',
  volleyball: 'voleibol',
  handball: 'balonmano',
  'table-tennis': 'tenis-de-mesa',
  esports: 'esports',
  mma: 'mma',
  rugby: 'rugby',
  darts: 'dardos',
  snooker: 'snooker',
  badminton: 'badminton',
  waterpolo: 'waterpolo',
  futsal: 'futsal',
  floorball: 'floorball',
  cricket: 'criquet',
  'aussie-rules': 'futbol-australiano',
  'beach-volley': 'voley-playa',
};
const SPORT_FALLBACKS = {
  basketball: ['basquetbol', 'basquet', 'baloncesto'],
  volleyball: ['voleibol', 'voley'],
  'beach-volley': ['voley-playa', 'voleibol-de-playa', 'voleibol-playa'],
  'ice-hockey': ['hockey-sobre-hielo', 'hockey-hielo'],
};

const pageFor = (sport, slug = PATHS[sport] || 'futbol') => `${BASE}/sport/${slug}/`;
const apiCandidates = (sport, slug = PATHS[sport] || 'futbol') => [
  `${BASE}/api/sport/${slug}/proximas-24-horas/?req=la,s,stnf,c,mb`,
  `${BASE}/api/sport/${slug}/partidos-de-hoy/?req=la,s,stnf,c,mb`,
  `${BASE}/api/sport/${slug}/?req=la,s,stnf,c,mb`,
];

const norm = (s = '') =>
  String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const priceOf = (s) => Number(s.price ?? s.odds ?? s.decimalOdds);

// Betano guarda varias líneas de un mercado en una tabla: el mercado llega con
// selections:[] y sus líneas en tableLayout.rows[].groupSelections[].selections
// (Hándicap -31.5 ... -10.5 ..., Total de Puntos 193.5 ... 212.5 ...). En los de
// jugador cada fila es un jugador (rows[].title) aunque el nombre del mercado
// nombre a uno solo ("Total de Puntos [Will Riley]"): se arma uno por fila. Las "Líneas de juego"
// (Ganador / Hándicap / Total que se ven arriba) van aparte, en sixPackLayout.
const rowSelections = (row) => (row?.groupSelections || []).flatMap((g) => (Array.isArray(g?.selections) ? g.selections : []));
const isPlayerTable = (t) => (t.rows || []).some((r) => r?.participantId != null || r?.groupId != null);

export function expandBetanoMarkets(e) {
  const out = [];
  for (const m of Array.isArray(e?.markets) ? e.markets : []) {
    if (!m || typeof m !== 'object') continue;
    const t = m.tableLayout;
    if (t && Array.isArray(t.rows) && t.rows.length) {
      if (isPlayerTable(t)) {
        for (const row of t.rows) {
          const who = String(row?.title || '').trim();
          if (!who) continue;
          // "Total de Puntos Jayson Tatum": el formato que reconoce el análisis (sin corchetes, que
          // en el nombre se leerían como el total del partido).
          const name = `${String(m.name || t.title || '').replace(/\s*\[[^\]]*\]\s*/g, ' ').trim()} ${who}`;
          out.push({ ...m, tableLayout: undefined, id: row.rowId ?? m.id, name, selections: rowSelections(row) });
        }
      } else {
        out.push({ ...m, tableLayout: undefined, selections: [...(m.selections || []), ...t.rows.flatMap(rowSelections)] });
      }
    } else {
      out.push(m);
    }
  }
  // Líneas de juego: el Ganador que se ve en pantalla reemplaza al de la lista (misma apuesta,
  // la cuota mostrada); el hándicap y el total ya vienen en la tabla de su mercado.
  for (const col of e?.sixPackLayout?.columns || []) {
    if (!Array.isArray(col?.selections) || !col.selections.length) continue;
    const same = out.findIndex((m) => norm(m.name) === norm(col.name));
    if (same < 0) out.push(col);
    else if (!out[same].selections?.length || out[same].selections.length === col.selections.length) {
      const lines = (out[same].selections || []).some((x) => Number(x.handicap));
      if (!lines) out[same] = { ...out[same], selections: col.selections };
    }
  }
  return out;
}

function isEvent(o) {
  if (!o || typeof o !== 'object' || !Array.isArray(o.markets)) return false;
  if (!o.markets.some((m) => m && typeof m === 'object')) return false;
  return expandBetanoMarkets(o).some((m) => Array.isArray(m?.selections) && m.selections.some((s) => priceOf(s) > 1));
}

export function toBetanoOdds(e, page, fallbackLeague = null) {
  const names = (e.participants || []).map((p) => p.name).filter(Boolean);
  const [home, away] = names.length >= 2 ? names : String(e.name || e.shortName || '').split(/\s+-\s+|\s+vs\.?\s+/i);
  return {
    source: 'betano',
    eventId: String(e.id ?? ''),
    start: toIso(e.startTime ?? e.startDate ?? e.date),
    league: e.leagueName || e.league?.name || fallbackLeague?.name || '',
    country: e.regionName || e.region?.name || fallbackLeague?.region || '',
    home: home || '',
    away: away || '',
    url: e.url ? new URL(e.url, page).href : null,
    markets: expandBetanoMarkets(e)
      .filter((m) => Array.isArray(m?.selections))
      .map((m) => ({
        name: m.name || m.type || '',
        type: m.type || '',
        // La línea, si viene aparte del nombre ("Más de" con handicap 24.5): de respaldo.
        selections: m.selections
          .map((s) => {
            const raw = s.handicap ?? s.line ?? s.points ?? m.handicap ?? m.line;
            const line = raw != null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
            return { name: s.name || s.fullName || '', price: priceOf(s), ...(line != null ? { line } : {}) };
          })
          // Los de jugador y de cuartos llegan suspendidos horas antes del partido: se
          // leen igual (la cuota es la que Betano mostrará al reabrirlos).
          .filter((s) => s.price > 1),
      }))
      .filter((m) => m.selections.length > 0),
  };
}

// ---- Descubrimiento y selección de ligas en Betano ----

const SCHEDULE_SLUG = /^(proxim|partidos-de-hoy|hoy|24-horas|todos)/i;
const OUTRIGHT_NAME = /\b(ganador|largo plazo|outright|apuestas especiales|especiales de|campeon final| MVP)\b/i;

function parseLeagueUrl(rawUrl, sportSlug, name = '', region = '') {
  if (typeof rawUrl !== 'string' || !rawUrl.includes('/sport/')) return null;
  let u;
  try {
    u = new URL(rawUrl, BASE);
  } catch {
    return null;
  }
  if (u.origin !== BASE || u.pathname.includes('/cuotas-de-partido/')) return null;
  const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/');
  if (parts[0] !== 'sport' || parts.length < 3) return null;
  const slug = parts[1];
  if (sportSlug && slug !== sportSlug) return null;
  const rest = parts.slice(2);
  const path = `/${parts.join('/')}/`;
  if (rest.length === 1) {
    if (SCHEDULE_SLUG.test(rest[0])) {
      return { url: `${BASE}${path}`, path, id: '', name: name || rest[0].replace(/-/g, ' '), region: '', regionSlug: '', leagueSlug: rest[0], isSchedule: true, isRegion: false };
    }
    const regionName = String(region || name || rest[0].replace(/-/g, ' ')).trim();
    return { url: `${BASE}${path}`, path, id: '', name: regionName, region: regionName, regionSlug: rest[0], leagueSlug: '', isSchedule: false, isRegion: true };
  }
  const last = rest.at(-1);
  const id = /^[0-9a-z]+$/i.test(last) && /\d/.test(last) ? last : '';
  const regionSlug = rest[0];
  const mid = id ? rest.slice(1, -1) : rest.slice(1);
  // /sport/futbol/espana/123/ (región con id pero sin sub-ruta de liga) también es nivel país/región.
  if (!mid.length && regionSlug !== 'campeonatos') {
    const regionName = String(region || name || regionSlug.replace(/-/g, ' ')).trim();
    return { url: `${BASE}${path}`, path, id, name: regionName, region: regionName, regionSlug, leagueSlug: '', isSchedule: false, isRegion: true };
  }
  const leagueSlug = (mid.length ? mid : [rest.at(-1)]).join('-');
  return {
    url: `${BASE}${path}`,
    path,
    id,
    name: String(name || leagueSlug.replace(/-/g, ' ')).trim(),
    region: String(region || (regionSlug !== 'campeonatos' ? regionSlug.replace(/-/g, ' ') : '')).trim(),
    regionSlug,
    leagueSlug,
    isSchedule: false,
    isRegion: false,
  };
}

// Extrae todas las ligas/competiciones de un deporte a partir de window.initial_state,
// las respuestas JSON capturadas y los enlaces <a href> visibles en la página.
export function extractBetanoLeagues(sources = [], links = [], sportSlug = '') {
  const byPath = new Map();
  const put = (entry) => {
    if (!entry) return;
    const prev = byPath.get(entry.path);
    if (!prev || (!prev.region && entry.region) || (entry.name.length > prev.name.length && prev.name === prev.leagueSlug.replace(/-/g, ' '))) {
      byPath.set(entry.path, entry);
    }
  };
  const seen = new Set();
  const walk = (node, parentRegion = '', depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 16 || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) walk(item, parentRegion, depth + 1);
      return;
    }
    const ownName = typeof node.name === 'string' ? node.name : typeof node.title === 'string' ? node.title : '';
    const regionHere =
      typeof node.regionName === 'string' && node.regionName
        ? node.regionName
        : Array.isArray(node.leagues) || Array.isArray(node.competitions) || Array.isArray(node.tournaments)
          ? ownName || parentRegion
          : parentRegion;
    const rawUrl = node.url || node.href || node.link || node.route;
    if (typeof rawUrl === 'string') put(parseLeagueUrl(rawUrl, sportSlug, ownName, node.regionName || parentRegion));
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, regionHere, depth + 1);
  };
  for (const src of sources || []) walk(src?.data ?? src);
  for (const l of links || []) put(parseLeagueUrl(l?.url, sportSlug, l?.text, ''));
  return [...byPath.values()];
}

const REGION_CANON = {
  'estados unidos': 'us', usa: 'us', 'ee uu': 'us', eeuu: 'us', 'united states': 'us', norteamerica: 'us',
  espana: 'es', spain: 'es',
  inglaterra: 'eng', england: 'eng',
  escocia: 'sco', scotland: 'sco',
  gales: 'wal', wales: 'wal',
  'paises bajos': 'nl', holanda: 'nl', netherlands: 'nl',
  alemania: 'de', germany: 'de',
  italia: 'it', italy: 'it',
  francia: 'fr', france: 'fr',
  brasil: 'br', brazil: 'br',
  colombia: 'co', peru: 'pe', argentina: 'ar', chile: 'cl', mexico: 'mx', uruguay: 'uy', ecuador: 'ec', paraguay: 'py', bolivia: 'bo', venezuela: 've',
  portugal: 'pt', turquia: 'tr', belgica: 'be', austria: 'at', suiza: 'ch', grecia: 'gr', polonia: 'pl', croacia: 'hr', serbia: 'rs', lituania: 'lt',
  europa: 'intl', europe: 'intl', mundo: 'intl', mundial: 'intl', internacional: 'intl', sudamerica: 'intl', america: 'intl', campeonatos: 'intl',
};

function canonRegion(s = '') {
  const n = norm(s);
  if (!n) return '';
  if (REGION_CANON[n]) return REGION_CANON[n];
  for (const [k, v] of Object.entries(REGION_CANON)) if (n === k || n.startsWith(`${k} `)) return v;
  return n;
}

const isWomenLeague = (s) => /\b(femenin[oa]s?|women|womens|mujeres|damas|wnba|wncaa|wncaab)\b|\([fw]\)|\[[fwm]\]/i.test(s);
const isYouthLeague = (s) => /\b(u1[789]|u2[0123]|sub ?1[789]|sub ?2[0123]|youth|juvenil|junior)\b/i.test(s);
const isReserveLeague = (s) => /\b(reservas?|reserves|ii|b)\b/i.test(s);

function stripLeagueStage(name = '') {
  return norm(
    String(name)
      .replace(/\s*[-–—:]\s*(fase de [a-z0-9 ]+|clausura|apertura|cuadrangular(es)?|playoffs?|temporada regular|grupo [a-z0-9]+|ronda [a-z0-9 ]+|etapa [a-z0-9 ]+|final(es)?|semifinal(es)?|cuartos de final|octavos de final).*$/i, '')
      .trim(),
  );
}

// Variantes de nombre para una liga objetivo (Flashscore/Sofascore -> Betano Perú).
function leagueVariants(targetLeague, targetCountry) {
  const base = stripLeagueStage(targetLeague);
  const cNorm = norm(targetCountry);
  const out = new Set([base, norm(targetLeague)].filter(Boolean));
  let tier = null; // '1' primera división, '2' segunda división
  if (/\bhypermotion\b|\blaliga ?2\b|\bsegunda division\b/.test(base)) {
    ['laliga hypermotion', 'laliga 2', 'laliga2', 'segunda division'].forEach((x) => out.add(x));
    tier = '2';
  } else if (/^laliga(\s+ea\s+sports)?$/.test(base)) {
    ['laliga', 'la liga', 'laliga ea sports', 'primera division'].forEach((x) => out.add(x));
    tier = '1';
  }
  if (/\beurocup\b|\beurocopa\b/.test(base)) ['eurocup', 'eurocopa'].forEach((x) => out.add(x));
  if (/\beuroleague\b|\beuroliga\b/.test(base)) ['euroliga', 'euroleague'].forEach((x) => out.add(x));
  if (/\bfiba europe cup\b|\bcopa de europa fiba\b/.test(base)) ['fiba europe cup', 'copa de europa fiba', 'fiba copa de europa'].forEach((x) => out.add(x));
  if (/\bchampions league\b/.test(base)) ['champions league', 'uefa champions league', 'basketball champions league', 'liga de campeones', 'bcl'].forEach((x) => out.add(x));
  if (/\beuropa league\b/.test(base)) ['europa league', 'uefa europa league'].forEach((x) => out.add(x));
  if (/\bconference league\b/.test(base)) ['conference league', 'uefa conference league'].forEach((x) => out.add(x));
  if (/\bncaa\b|\bncaab\b/.test(base)) ['ncaa', 'ncaab', 'universitario'].forEach((x) => out.add(x));
  if (/\bnbb\b/.test(base)) ['nbb', 'novo basquete brasil'].forEach((x) => out.add(x));
  if (/\benbl\b/.test(base)) ['enbl', 'european north basketball league'].forEach((x) => out.add(x));
  if (/\bprimera a\b/.test(base) && cNorm === 'colombia') {
    ['primera a', 'categoria primera a', 'liga betplay', 'liga dimayor', 'colombia'].forEach((x) => out.add(x));
    tier = '1';
  }
  if (/\bliga 1\b/.test(base) && cNorm === 'peru') {
    ['liga 1', 'peru'].forEach((x) => out.add(x));
    tier = '1';
  }
  if (/\bpremier league\b/.test(base)) tier = '1';
  if (/\bchampionship\b/.test(base)) tier = '2';
  return { variants: [...out], tier };
}

const LEAGUE_STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'the', 'of', 'y', 'and', 'en']);
const wordsOf = (s) => norm(s).split(' ').filter((w) => w && !LEAGUE_STOP.has(w));

function scoreLeagueEntry(entry, target) {
  if (entry.isSchedule || entry.isRegion) return 0;
  const entryFull = `${entry.region} ${entry.name} ${entry.leagueSlug.replace(/-/g, ' ')}`;
  const targetFull = `${target.country || ''} ${target.league || ''}`;
  if (OUTRIGHT_NAME.test(entry.name) && !OUTRIGHT_NAME.test(target.league || '')) return 0;
  if (isWomenLeague(targetFull) !== isWomenLeague(entryFull)) return 0;
  if (isYouthLeague(targetFull) !== isYouthLeague(entryFull)) return 0;
  if (isReserveLeague(targetFull) !== isReserveLeague(`${entry.name} ${entry.leagueSlug}`)) return 0;

  const tReg = canonRegion(target.country);
  const eReg = canonRegion(entry.region || entry.regionSlug.replace(/-/g, ' '));
  let regionBonus = 0;
  if (tReg && tReg !== 'intl') {
    // En Betano algunas ligas principales cuelgan de /campeonatos/<pais>/<id>/ (p. ej. /campeonatos/peru/11380/).
    const inChampByCountry =
      ((eReg === 'intl' || entry.regionSlug === 'campeonatos') && canonRegion(entry.name) === tReg) ||
      (entry.regionSlug === 'campeonatos' && norm(`${entry.name} ${entry.leagueSlug}`).includes(norm(target.country)));
    if (eReg && eReg !== 'intl' && eReg !== tReg) return 0;
    if (eReg === tReg || inChampByCountry) regionBonus = 0.35;
    else if (eReg === 'intl' || !eReg) {
      // Una liga nacional ("Championship", "Primera A", "LaLiga") no debe cruzar con un torneo internacional sin su país.
      if (!norm(`${entry.name} ${entry.leagueSlug}`).includes(norm(target.country))) return 0;
      regionBonus = 0.2;
    }
  } else if (tReg === 'intl') {
    if (eReg && eReg !== 'intl') return 0; // "EUROPA - Champions League" no debe elegir una liga doméstica de otro país
    regionBonus = 0.2;
  }

  const { variants, tier } = leagueVariants(target.league, target.country);
  const candTexts = [norm(entry.name), norm(entry.leagueSlug.replace(/-/g, ' '))].filter(Boolean);
  const candCombined = candTexts.join(' ');
  const isSecondTier = /\b(2|ii|segunda|hypermotion|primera b|serie b|liga 2|championship)\b/.test(candCombined);
  const isThirdTier = /\b(3|tercera|federacion|rfef|league one|league two|nacional b)\b/.test(candCombined);
  const isCup = /\b(copa|cup|supercopa|supercup|trofeo|fa cup|efl cup|copa del rey)\b/.test(candCombined);
  const targetIsCup = /\b(copa|cup|supercopa|supercup|trofeo)\b/.test(norm(target.league));
  if (tier === '1' && (isSecondTier || isThirdTier)) return 0;
  if (tier === '2' && isThirdTier) return 0;
  if (tier === '2' && !isSecondTier && /\b(laliga|primera|premier)\b/.test(candCombined)) return 0;
  if (!targetIsCup && isCup && !/\b(eurocup|eurocopa|world cup)\b/.test(candCombined)) return 0;
  if (/\bchampions league\b/.test(norm(target.league)) && /\b(europa league|conference|afc|caf|concacaf|asiatica|femenin|youth)\b/.test(candCombined)) return 0;

  let best = 0;
  for (const v of variants) {
    const vw = wordsOf(v);
    if (!vw.length) continue;
    for (const ct of candTexts) {
      if (ct === v) best = Math.max(best, 1);
      else {
        const cw = wordsOf(ct);
        if (!cw.length) continue;
        const common = vw.filter((w) => cw.some((x) => x === w || (w.length >= 5 && x.length >= 5 && (x.startsWith(w) || w.startsWith(x))))).length;
        if (!common) continue;
        const dice = (2 * common) / (vw.length + cw.length);
        const subset = common / Math.min(vw.length, cw.length);
        best = Math.max(best, Math.max(dice, 0.88 * subset));
      }
    }
  }
  return best >= 0.55 ? best + regionBonus : 0;
}

// Elige las rutas de liga de Betano que corresponden a las ligas de los partidos
// seleccionados (`targets`: [{ country, league }]).
export function selectBetanoLeagues(catalog = [], targets = [], { maxLeagues = 15 } = {}) {
  if (!catalog.length) return [];
  if (!targets.length) {
    // Diagnóstico sin objetivos específicos: prioriza ligas principales conocidas.
    const top = /\b(nba|ncaa|euroliga|eurocopa|champions league|laliga|premier league|serie a|bundesliga|liga 1|peru)\b/i;
    return catalog
      .filter((c) => !c.isSchedule && !c.isRegion && !OUTRIGHT_NAME.test(c.name) && !isWomenLeague(c.name))
      .sort((a, b) => Number(top.test(`${b.region} ${b.name}`)) - Number(top.test(`${a.region} ${a.name}`)))
      .slice(0, Math.min(3, maxLeagues));
  }
  const chosen = new Map();
  for (const t of targets) {
    const ranked = catalog
      .map((entry) => ({ entry, score: scoreLeagueEntry(entry, t) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    if (ranked.length) {
      const topScore = ranked[0].score;
      // La mejor coincidencia (y una segunda solo si empata casi exacto en la misma región).
      for (const r of ranked.slice(0, 2)) {
        if (r.score >= topScore - 0.08 && chosen.size < maxLeagues) chosen.set(r.entry.path, r.entry);
      }
    } else {
      // Si la portada solo listó el país (/sport/futbol/espana/) sin desplegar sus ligas, se abre el país.
      const tReg = canonRegion(targetRegionOf(t));
      if (tReg && tReg !== 'intl') {
        const regEntry = catalog.find((c) => c.isRegion && canonRegion(c.region || c.regionSlug.replace(/-/g, ' ')) === tReg);
        if (regEntry && chosen.size < maxLeagues) chosen.set(regEntry.path, regEntry);
      }
    }
    if (chosen.size >= maxLeagues) break;
  }
  return [...chosen.values()];
}

const targetRegionOf = (t) => t?.country || '';

// ---- Lectura dentro de la pestaña de Betano ----

// Corre dentro de la página de Betano: espera a que la web cargue sus datos,
// baja mientras crezca la página (para cargar todos los partidos de una liga como NCAA)
// y devuelve el estado inicial, las respuestas JSON y los enlaces a ligas.
async function collectInPage(waitMs, maxScrolls = 5) {
  const KEYS = ['initial_state', '__NEXT_DATA__', '__INITIAL_STATE__', '__NUXT__', '__PRELOADED_STATE__', '__APOLLO_STATE__'];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const respCount = () => window.__bdpHook?.responses?.length || 0;
  const end = Date.now() + waitMs;
  const ready = () => KEYS.some((k) => window[k]) || respCount() > 0;
  while (Date.now() < end && !ready()) await sleep(400);
  // Bajar mientras aparezcan más bloques o respuestas; en páginas cortas termina rápido.
  let prevHeight = 0;
  let prevResp = respCount();
  for (let i = 0; i < maxScrolls; i++) {
    const h = document.body?.scrollHeight || 0;
    window.scrollTo(0, h);
    await sleep(650);
    const newH = document.body?.scrollHeight || 0;
    const newResp = respCount();
    if (i >= 1 && newH <= prevHeight && newResp === prevResp) break;
    prevHeight = newH;
    prevResp = newResp;
  }
  window.scrollTo(0, 0);
  await sleep(700);
  const sources = [];
  for (const k of KEYS) {
    if (!window[k]) continue;
    try {
      sources.push({ via: `window.${k}`, data: JSON.parse(JSON.stringify(window[k])) });
    } catch {
      sources.push({ via: `window.${k}`, data: null });
    }
  }
  for (const r of window.__bdpHook?.responses || []) {
    try {
      sources.push({ via: r.url, data: JSON.parse(r.text) });
    } catch {
      // respuesta que no es JSON
    }
  }
  const links = [];
  const seenHref = new Set();
  for (const a of document.querySelectorAll('a[href*="/sport/"]')) {
    const href = a.href;
    if (!href || seenHref.has(href) || href.includes('/cuotas-de-partido/')) continue;
    seenHref.add(href);
    const text = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim();
    if (links.length < 800) links.push({ url: href, text: text.slice(0, 80) });
  }
  return { title: document.title, url: location.href, text: (document.body?.innerText || '').slice(0, 200), hooked: Boolean(window.__bdpHook), links, sources };
}

// Pide en lote los JSON de varias ligas desde la propia pestaña de Betano (rápido, sin recargar).
async function fetchLeaguesInPage(paths) {
  const extra = window.__bdpHook ? { ...window.__bdpHook.headers } : {};
  const out = {};
  let next = 0;
  const getJson = async (url) => {
    try {
      const resp = await fetch(url, { headers: { accept: 'application/json, text/plain, */*', ...extra }, credentials: 'include', signal: AbortSignal.timeout(10000) });
      if (!resp.ok) return null;
      const ct = resp.headers.get('content-type') || '';
      const text = await resp.text();
      if (!/json/i.test(ct) && !/^\s*[[{]/.test(text)) return null;
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function worker() {
    while (next < paths.length) {
      const p = paths[next++];
      const candidates = [`/api${p}?req=la,s,stnf,c,mb`, `/api${p}?req=s,stnf,c,mb`];
      for (const u of candidates) {
        const data = await getJson(u);
        if (data) {
          out[p] = { via: u, data };
          break;
        }
      }
      // En básquet la vista por defecto de la liga ("Populares") no trae todos los partidos:
      // la pestaña "Partidos" (?bt=mainmarkets) sí. Se pide también cuando la liga la ofrece.
      if (out[p] && JSON.stringify(out[p].data?.data?.parentMarkets ?? '').includes('mainmarkets')) {
        await sleep(400 + Math.random() * 500);
        const more = await getJson(`/api${p}?bt=mainmarkets&req=la,s,stnf,c,mb`);
        if (more) out[p] = { via: `${out[p].via} + mainmarkets`, data: [out[p].data, more] };
      }
      await sleep(400 + Math.random() * 500); // sin pedir todo de golpe
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, paths.length) }, worker));
  return out;
}

// Pestañas de grupos de mercados de la página de un partido con lo que se analiza
// ("Todo", "Goles", "Primer Tiempo", "Córners", "Tarjetas", "Tiros", "Jugadores",
// y en básquet "Medio Tiempo", "Cuartos", "Puntos", "Rebotes", "Asistencias", "Triples"...).
// Se reconocen por el texto: en la misma página hay otras pestañas sin cuotas
// ("Abiertas" y "Resueltas" de Mis apuestas, "Resumen", "Frente a frente", "Clasificación",
// "Estadísticas de Jugadores").
export const MARKET_TAB =
  /^(todos?( los mercados)?|principales|goles|mitades|medio tiempo|tiempos?|1(ª|º|°|er|ra)? ?(mitad|tiempo)|(primer|primera) (mitad|tiempo)|cuartos?|1(ª|º|°|er)? ?cuarto|primer cuarto|h[aá]ndicaps?( asi[aá]ticos?)?|asi[aá]ticos?|l[ií]neas asi[aá]ticas|c[oó]rners?|corneres|tiros de esquina|tarjetas|jugador(es)?|apuestas de jugador(es)?|combos? de jugador(es)?|puntos( de jugador(es)?)?|rebotes( de jugador(es)?)?|asistencias( de jugador(es)?)?|triples( de jugador(es)?)?|tiros( al arco)?|remates|disparos|estad[ií]sticas( del partido)?|especiales|m[aá]s mercados)( ?\(?\d+\)?)?$/i;
export const NOT_MARKET_TAB = /abiertas|resueltas|resumen|frente a frente|clasificaci[oó]n|alineaci|noticias|estad[ií]sticas de jugador/i;

// Corre dentro de la página de UN partido: además de esperar los datos, abre
// cada pestaña de mercados para que la web descargue todos los mercados del
// partido. No puede usar nada de fuera de la función: las expresiones de las
// pestañas llegan como texto. pace: tiempos (las pruebas los acortan).
export async function collectEventInPage(waitMs, maxTabs, tabSrc, notTabSrc, pace = {}) {
  const { settle = 1500, tabWait = 2500, budgetMs = 40000 } = pace;
  const KEYS = ['initial_state', '__NEXT_DATA__', '__INITIAL_STATE__', '__NUXT__', '__PRELOADED_STATE__'];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const answers = () => window.__bdpHook?.responses?.length || 0;
  const end = Date.now() + waitMs;
  const ready = () => KEYS.some((k) => window[k]) || answers() > 0;
  while (Date.now() < end && !ready()) await sleep(400);
  await sleep(settle);
  const TAB = new RegExp(tabSrc, 'i');
  const NOT_TAB = new RegExp(notTabSrc, 'i');
  const visible = (el) => el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0;
  const textOf = (el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  const keyOf = (t) => t.replace(/\s*\(?\d+\)?$/, '').toLowerCase();
  // Textos cortos de la página (para el diagnóstico si no se reconoce ninguna pestaña).
  const seen = [];
  const tabs = [];
  for (const el of document.querySelectorAll('a, button, [role="tab"], li, span, div')) {
    const raw = el.textContent || '';
    if (!raw.trim() || raw.length > 60 || el.closest('footer')) continue;
    const t = textOf(el);
    if (!t || t.length > 30 || !visible(el)) continue;
    if (seen.length < 60 && !seen.includes(t)) seen.push(t);
    if (NOT_TAB.test(t) || !TAB.test(t)) continue;
    const key = keyOf(t);
    // Se pulsa el elemento más interno con ese texto: el clic sube hasta el botón.
    if ([...el.querySelectorAll('*')].some((c) => keyOf(textOf(c)) === key)) continue;
    // Un enlace a otra página (menú del sitio) no es una pestaña del partido.
    const link = el.closest('a[href]');
    if (link && !new URL(link.href, location.href).pathname.startsWith(location.pathname.replace(/\/$/, ''))) continue;
    if (tabs.length < maxTabs && !tabs.some((x) => x.key === key)) tabs.push({ key, label: t, el });
  }
  // Si existe la pestaña "Todo" / "Todos", se pulsa primero; el resto conserva su orden.
  tabs.sort((a, b) => Number(/^todos?\b/.test(b.key)) - Number(/^todos?\b/.test(a.key)));
  // Mercados plegados de la pestaña abierta: se despliegan para que carguen sus selecciones.
  const expand = () => {
    for (const el of [...document.querySelectorAll('[aria-expanded="false"]')].filter((e) => visible(e) && !e.closest('header, footer, [role="dialog"], [role="menu"]')).slice(0, 80)) {
      try {
        el.click();
      } catch {
        // nada
      }
    }
  };
  const clicked = [];
  const stop = Date.now() + budgetMs;
  for (const { label, el } of tabs) {
    if (Date.now() > stop) break;
    const before = answers();
    try {
      el.click();
    } catch {
      continue; // pestaña que no se puede pulsar
    }
    clicked.push(label);
    // La web pide los mercados de la pestaña: se espera su respuesta.
    const until = Date.now() + tabWait;
    while (Date.now() < until && answers() === before) await sleep(200);
    await sleep(300);
    expand();
    await sleep(500);
  }
  if (!tabs.length) expand();
  await sleep(settle);
  const sources = [];
  for (const k of KEYS) {
    if (!window[k]) continue;
    try {
      sources.push({ via: `window.${k}`, data: JSON.parse(JSON.stringify(window[k])) });
    } catch {
      sources.push({ via: `window.${k}`, data: null });
    }
  }
  for (const r of window.__bdpHook?.responses || []) {
    try {
      sources.push({ via: r.url, data: JSON.parse(r.text) });
    } catch {
      // respuesta que no es JSON
    }
  }
  return { title: document.title, url: location.href, tabs: clicked, seen: tabs.length ? [] : seen, answers: answers(), sources };
}

// Corre dentro de la pestaña de Betano: pide el JSON del partido y el de sus
// pestañas de mercados (/api/cuotas-de-partido/<slug>/<id>/?bt=<pestaña>), como
// hace la web al pulsarlas, con una pausa entre pedidos. Si existe la pestaña
// "Todo" basta con ella; si no, se piden todas. A veces el primer pedido responde
// {"errorCode":302}: se reintenta.
export async function fetchEventInPage(path, pace = {}) {
  const { pauseMs = 900, jitterMs = 700, timeoutMs = 15000 } = pace;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pause = () => sleep(pauseMs + Math.random() * jitterMs);
  const extra = window.__bdpHook ? { ...window.__bdpHook.headers } : {};
  const log = [];
  const getJson = async (url) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await pause();
      try {
        const resp = await fetch(url, { headers: { accept: 'application/json, text/plain, */*', ...extra }, credentials: 'include', signal: AbortSignal.timeout(timeoutMs) });
        if (resp.status === 429 || resp.status === 403) {
          log.push(`${resp.status}`);
          return null; // la casa pide frenar: no se insiste
        }
        const text = await resp.text();
        if (!resp.ok || !/^\s*[[{]/.test(text)) {
          log.push(`${resp.status}`);
          continue;
        }
        const json = JSON.parse(text);
        if (json?.errorCode && !json?.data) {
          log.push(`errorCode ${json.errorCode}`);
          continue;
        }
        return json;
      } catch (e) {
        log.push(String(e?.name || e).slice(0, 40));
      }
    }
    return null;
  };
  const first = await getJson(`/api${path}?req=la,s,stnf,c,mb`);
  if (!first?.data) return { ok: false, log, sources: [] };
  const sources = [{ via: `api ${path}`, data: first }];
  const tabs = (Array.isArray(first.data.markets) ? first.data.markets : []).filter((t) => t && t.id != null && t.name);
  const all = tabs.find((t) => t.type === 'all' || /^todos?$/i.test(String(t.name).trim()));
  const wanted = all ? [all] : tabs.filter((t) => !t.selected);
  const read = [];
  for (const t of wanted.slice(0, 14)) {
    await pause();
    const json = await getJson(`/api${path}?bt=${encodeURIComponent(t.id)}&req=s,stnf,c,mb`);
    if (json?.data) {
      sources.push({ via: `api ${path}?bt=${t.id}`, data: json });
      read.push(t.name);
    }
  }
  return { ok: true, tabs: tabs.map((t) => t.name), read, log, sources };
}

// Une los mercados de un mismo partido que llegan por varias vías.
function mergeMarkets(lists) {
  const byKey = new Map();
  for (const m of lists.flat()) {
    const key = `${m.name}|${m.selections.map((s) => s.name).join(',')}`;
    if (!byKey.has(key) || byKey.get(key).selections.length < m.selections.length) byKey.set(key, m);
  }
  return [...byKey.values()];
}

// Todos los mercados de varios partidos, abriendo la página de cada uno.
// urls: { clave: url del partido en Betano }. Devuelve { items: { clave: mercados }, notes }.
// mode 'clicks': solo el método de la página con pestañas (la verificación de la página web).
export async function getEventMarkets({ urls = {}, waitMs = 15000, maxTabs = 12, pace = {}, mode = 'api' } = {}) {
  const items = {};
  const via = {}; // por partido: 'api' o 'clicks'
  const notes = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let n = 0;
  for (const [key, url] of Object.entries(urls)) {
    if (!url || !url.startsWith(BASE)) continue;
    // Pausa entre partidos para no pedir todo de golpe.
    if (n++) await sleep((pace.pauseMs ?? 900) + Math.random() * (pace.jitterMs ?? 700));
    // 1) El JSON del partido y de su pestaña "Todo", pedidos desde una pestaña de Betano.
    const path = new URL(url).pathname;
    if (mode !== 'clicks' && path.startsWith('/cuotas-de-partido/')) {
      try {
        const api = await runInSiteTab(pageFor('football'), fetchEventInPage, [path, pace], { ownOnly: true });
        if (api?.ok) {
          const events = api.sources.flatMap((src) => findAll(src.data, isEvent));
          const own = events.filter((e) => e.id == null || String(e.id) === path.split('/').filter(Boolean).at(-1));
          const markets = mergeMarkets((own.length ? own : events).map((e) => toBetanoOdds(e, url).markets));
          if (markets.length) {
            items[key] = markets;
            via[key] = 'api';
            notes.push(`${key}: ${markets.length} mercados (API; pestañas: ${(api.read || []).join(', ') || 'ninguna'} de ${(api.tabs || []).join(', ') || '?'}${api.log?.length ? `; avisos: ${api.log.join(', ')}` : ''})`);
            continue;
          }
        }
        notes.push(`${key}: API sin mercados (${(api?.log || []).join(', ') || 'sin respuesta'}); se abre la página`);
      } catch (e) {
        notes.push(`${key}: API falló (${String(e.message).slice(0, 80)}); se abre la página`);
      }
    }
    // 2) Respaldo: abrir la página del partido y pulsar sus pestañas.
    try {
      const read = (tabs) => runInSiteTab(url, collectEventInPage, [waitMs, tabs, MARKET_TAB.source, NOT_MARKET_TAB.source], { ownOnly: true, navigate: true });
      // Si una pestaña lleva a otra página, la lectura se corta: se vuelve a leer sin pulsar pestañas.
      let retried = '';
      const found = await read(maxTabs).catch((e) => {
        retried = ` · se releyó sin pulsar pestañas (${String(e.message).slice(0, 80)})`;
        return read(0);
      });
      const events = [];
      for (const src of found?.sources || []) events.push(...findAll(src.data, isEvent));
      if (!events.length) {
        notes.push(`${key}: sin mercados (${found?.title || url})`);
        continue;
      }
      // El partido de la página es el que tiene más mercados (las otras listas son de partidos relacionados).
      // Las respuestas de cada pestaña pueden traer solo { markets } sin id: se suman al partido.
      const byId = new Map();
      const loose = [];
      for (const e of events) {
        if (e.id == null) loose.push(e);
        else byId.set(String(e.id), [...(byId.get(String(e.id)) || []), e]);
      }
      const size = (list) => list.reduce((n, e) => n + e.markets.length, 0);
      const group = [...byId.values()].sort((a, b) => size(b) - size(a))[0] || [];
      items[key] = mergeMarkets([...group, ...loose].map((e) => toBetanoOdds(e, url).markets));
      via[key] = 'clicks';
      const seen = found.seen?.length ? `; sin pestañas de mercados, textos de la página: ${found.seen.join(' | ')}` : '';
      notes.push(`${key}: ${items[key].length} mercados (pestañas: ${(found.tabs || []).join(', ') || 'ninguna'}; respuestas: ${found.answers ?? '?'}${seen})${retried}`);
    } catch (e) {
      notes.push(`${key}: ${e.message}`);
    }
  }
  return { mode: 'tab', items, via, notes };
}

const isNotFoundPage = (found) =>
  /not found|no encontrada|doesn't exist/i.test(`${found?.title || ''} ${found?.text || ''}`);

// Devuelve { via, items } indicando de dónde salieron los datos.
// `targets`: [{ country, league }] con las ligas elegidas por el usuario para abrir
// directamente sus rutas en Betano además de las tendencias de la portada.
// budgetMs: tiempo total para leer las ligas; la página espera 180 s, así que se corta
// antes y se devuelve lo que ya se leyó (en vez de perder todo el deporte).
export async function getOdds({ sport = 'football', targets = [], budgetMs = 150000 } = {}) {
  const deadline = Date.now() + budgetMs;
  const candidates = SPORT_FALLBACKS[sport] || [PATHS[sport] || 'futbol'];
  let sportSlug = candidates[0];
  let page = pageFor(sport, sportSlug);
  const attempts = [];
  const events = new Map(); // id -> objeto odds ya convertido
  const vias = [];
  let catalog = [];
  const loadedLeagues = [];

  const addRawEvents = (list, basePage, fallbackLeague = null) => {
    let added = 0;
    for (const e of list) {
      const item = toBetanoOdds(e, basePage, fallbackLeague);
      const key = item.eventId || `${item.home}|${item.away}|${item.start}`;
      const prev = events.get(key);
      if (!prev || item.markets.length > prev.markets.length) {
        events.set(key, {
          ...item,
          league: item.league || prev?.league || '',
          country: item.country || prev?.country || '',
          url: item.url || prev?.url || null,
        });
        added++;
      }
    }
    return added;
  };

  let landing = null;
  for (const slug of candidates) {
    sportSlug = slug;
    page = pageFor(sport, slug);
    try {
      const found = await runInSiteTab(page, collectInPage, [16000, 3], { ownOnly: true, navigate: true });
      if (isNotFoundPage(found) && candidates.length > 1 && slug !== candidates.at(-1)) {
        attempts.push({ via: page, error: 'página 404 en Betano', title: found?.title });
        continue;
      }
      landing = found;
      break;
    } catch (e) {
      attempts.push({ via: page, error: e.message, snippet: e.snippet });
    }
  }

  if (landing) {
    for (const src of landing.sources || []) {
      const list = findAll(src.data, isEvent);
      vias.push(`${src.via} (${list.length} eventos)`);
      addRawEvents(list, page);
    }
    catalog = extractBetanoLeagues(landing.sources, landing.links, sportSlug);
    const chosen = selectBetanoLeagues(catalog, targets, { maxLeagues: 15 });
    // Si alguna liga objetivo no apareció en el catálogo pero existe una vista de "próximas horas / hoy", se suma.
    const schedules = catalog.filter((c) => c.isSchedule).slice(0, 1);
    const toLoad = [...chosen, ...(targets.length > chosen.length ? schedules : [])];

    if (toLoad.length) {
      const visited = new Set(toLoad.map((l) => l.path));
      // 1) Intento rápido: pedir el JSON de cada liga dentro de la misma pestaña.
      const needNav = [];
      try {
        const apiBatch = await runInSiteTab(page, fetchLeaguesInPage, [toLoad.map((l) => l.path)], { ownOnly: true });
        for (const lg of toLoad) {
          const hit = apiBatch?.[lg.path];
          const list = hit ? findAll(hit.data, isEvent) : [];
          let subFound = 0;
          if (hit && lg.isRegion && targets.length) {
            const subCatalog = extractBetanoLeagues([{ data: hit.data }], [], sportSlug).filter((c) => !c.isRegion);
            for (const subLg of selectBetanoLeagues(subCatalog, targets)) {
              if (!visited.has(subLg.path)) (visited.add(subLg.path), needNav.push(subLg), subFound++);
            }
          }
          if (list.length) {
            addRawEvents(list, lg.url, lg.isRegion ? null : lg);
            vias.push(`${hit.via} (${list.length} eventos)`);
            loadedLeagues.push(`${lg.region && !lg.isRegion ? `${lg.region}: ` : ''}${lg.name} (${list.length})`);
          } else if (!subFound) {
            needNav.push(lg);
          }
        }
      } catch {
        needNav.push(...toLoad);
      }

      // 2) Respaldo seguro: navegar la pestaña en segundo plano a las ligas que no respondieron por /api.
      for (let i = 0; i < needNav.length && i < 12; i++) {
        const lg = needNav[i];
        // Cada página puede tardar ~25 s (espera y scroll): sin ese margen, se corta aquí.
        if (Date.now() > deadline - 25000) {
          attempts.push({ via: 'tiempo', error: `sin tiempo para ${needNav.length - i} ligas más` });
          break;
        }
        try {
          const sub = await runInSiteTab(lg.url, collectInPage, [12000, 6], { ownOnly: true, navigate: true });
          if (isNotFoundPage(sub)) continue;
          if (lg.isRegion && targets.length) {
            const subCatalog = extractBetanoLeagues(sub?.sources, sub?.links, sportSlug).filter((c) => !c.isRegion);
            for (const subLg of selectBetanoLeagues(subCatalog, targets)) {
              if (!visited.has(subLg.path)) (visited.add(subLg.path), needNav.push(subLg));
            }
          }
          let count = 0;
          for (const src of sub?.sources || []) {
            const list = findAll(src.data, isEvent);
            if (list.length) {
              addRawEvents(list, lg.url, lg.isRegion ? null : lg);
              count += list.length;
            }
          }
          if (count) {
            vias.push(`${lg.path} (${count} eventos)`);
            loadedLeagues.push(`${lg.region && !lg.isRegion ? `${lg.region}: ` : ''}${lg.name} (${count})`);
          }
        } catch (e) {
          attempts.push({ via: lg.url, error: e.message });
        }
      }
    }

    if (events.size) {
      return {
        mode: 'tab',
        via: vias.filter((v) => !v.endsWith('(0 eventos)')).join(', '),
        page: { url: landing?.url, title: landing?.title },
        catalogCount: catalog.length,
        loadedLeagues,
        items: [...events.values()],
        attempts,
      };
    }
    attempts.push({
      via: 'página del deporte',
      error: 'sin eventos con cuotas',
      page: { title: landing?.title, url: landing?.url, text: landing?.text, hooked: landing?.hooked },
      catalogCount: catalog.length,
      sources: vias,
      keys: (landing?.sources || []).map((src) => `${src.via}: ${Object.keys(src.data || {}).slice(0, 12).join(', ')}`),
    });
  }

  for (const url of apiCandidates(sport, sportSlug)) {
    try {
      const data = await fetchInTab(page, url);
      const list = findAll(data, isEvent);
      if (list.length) {
        addRawEvents(list, page);
        return { mode: 'tab', via: url, items: [...events.values()], attempts };
      }
      attempts.push({ via: url, error: 'sin eventos con cuotas', keys: Object.keys(data || {}).slice(0, 20) });
    } catch (e) {
      attempts.push({ via: url, error: e.message, snippet: e.snippet });
    }
  }
  const err = new Error('No se encontraron cuotas en Betano');
  err.attempts = attempts;
  throw err;
}

export default {
  id: 'betano',
  name: 'Betano',
  role: 'Cuotas (requiere conexión desde Perú)',
  async diagnose() {
    const { mode, via, items, catalogCount, loadedLeagues, attempts } = await getOdds();
    // Un partido abierto en su página: cuántos mercados trae en total.
    const withUrl = items.find((e) => e.url);
    let event = null;
    if (withUrl) {
      try {
        const r = await getEventMarkets({ urls: { [withUrl.eventId]: withUrl.url } });
        const markets = r.items[withUrl.eventId] || [];
        event = { partido: `${withUrl.home} vs ${withUrl.away}`, mercados: markets.length, nombres: markets.map((m) => m.name).slice(0, 80), notas: r.notes };
      } catch (e) {
        event = { error: e.message };
      }
    }
    // Básquet: prueba /sport/basquetbol/ + ligas principales y la página de un partido.
    let basketball;
    try {
      const b = await getOdds({ sport: 'basketball' });
      const pick = b.items.find((e) => e.url && /nba|euroliga|eurocopa|ncaa/i.test(e.league)) || b.items.find((e) => e.url);
      let pagina = null;
      if (pick) {
        const r = await getEventMarkets({ urls: { [pick.eventId]: pick.url } });
        const markets = r.items[pick.eventId] || [];
        const wanted = markets.filter((m) => /primer|1er|1ª|mitad|medio tiempo|cuarto|jugador|puntos|rebotes|asistencias|triples/i.test(m.name));
        pagina = {
          partido: `${pick.home} vs ${pick.away}`,
          liga: pick.league,
          url: pick.url,
          mercados: markets.length,
          primerTiempoYJugadores: wanted.map((m) => m.name).slice(0, 60),
          ejemplos: wanted.slice(0, 6).map((m) => ({ name: m.name, selections: m.selections.slice(0, 4) })),
          notas: r.notes,
        };
      }
      basketball = {
        via: b.via,
        page: b.page,
        ligasEnCatalogo: b.catalogCount ?? 0,
        ligasCargadas: b.loadedLeagues || [],
        partidos: b.items.length,
        ligas: [...new Set(b.items.map((e) => e.league).filter(Boolean))].slice(0, 20),
        primeros: b.items.slice(0, 10).map((e) => `${e.home} vs ${e.away} · ${e.league || 'sin liga'}${e.url ? '' : ' · sin página'}`),
        paginaDelPartido: pagina,
      };
    } catch (e) {
      basketball = { error: e.message, attempts: e.attempts };
    }
    return {
      mode,
      count: items.length,
      sample: items.slice(0, 3),
      details: {
        via,
        ligasEnCatalogo: catalogCount ?? 0,
        ligasCargadas: loadedLeagues || [],
        ligas: [...new Set(items.map((e) => e.league).filter(Boolean))].slice(0, 20),
        attempts,
        marketNames: [...new Set(items.flatMap((e) => e.markets.map((m) => m.name)))].slice(0, 30),
        paginaDelPartido: event,
        basketball,
      },
    };
  },
};
