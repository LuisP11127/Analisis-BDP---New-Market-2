// Historial de apuestas, liquidación con los resultados (Sofascore vía la
// extensión o los publicados por GitHub Actions) y entrenamiento de la red
// neuronal.
//
// Archivos (dentro de docs/ en GitHub o en el navegador):
//   data/historial/index.json         resumen por día
//   data/historial/AAAA-MM-DD.json    análisis del día con sus picks y combinadas, los
//                                     errores de cuota (aparte: son los mismos en los dos métodos)
//                                     y los sorteos de Random Bets, y las cuotas de las dos
//                                     casas en las mismas líneas (casas: mergeHouses). Los días
//                                     de antes del 11/11 pueden tener cansancio (NBA), que ya no se usa
//   data/entrenamiento/AAAA-MM.json   selecciones analizadas + resultado real (para la red)
//   data/modelo/redes.json            pesos de las redes especializadas (una por mercado y por estadística de jugador)
import * as ext from './ext.js';
import * as provider from './provider.js';
import * as store from './storage.js';
import { addDays, groupBy, limaDateOf, limaToday } from './util.js';
import { FEATURE_VERSION, upgradeRow } from './analysis/features.js';
import { BETTABLE, recordFromResult, settle } from './analysis/markets.js';
import { parseMarketId, scopeLabel, STAT_NAME, TYPES } from './analysis/catalog.js';
import { amountOf, profitOf } from './analysis/outcomes.js';
import { mergeRecords, recordFromSofascore } from './analysis/records.js';
import { flashscoreRecords } from './flashscore-link.js';
import { NetworkSet, networkOf } from './analysis/networks.js';
import { DEFAULT_SETTINGS, isPlayerMarket, LEVELS, lowOdds, MAIN_LEVELS, MARKETS, marketInfo, NO_LEVEL, setCalibration } from './analysis/picks.js';
import { LEVELS as ERROR_LEVELS, mergeTracked, VENUE_NAMES } from './errores.js';
import { sportOf } from './sports.js';
import { CAL_TOP, parseInjuries } from './analysis/calibradas.js';
import { basketballLeague, PLAYER_STATS } from './analysis/players.js';

export const INDEX = 'data/historial/index.json';
export const MODEL = 'data/modelo/redes.json';
export const CALIBRATION_FILE = 'data/modelo/calibracion.json';
const ESPECIAL_FILES = ['data/modelo/especial-nba.json', 'data/modelo/especial-nba-arboles.json'];
const CALIBRADAS_FILES = ['data/modelo/calibradas.json', 'data/modelo/calibradas-arboles.json'];
const ESPN_INJURIES = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries';
export const dayPath = (date) => `data/historial/${date}.json`;
export const rowsPath = (month) => `data/entrenamiento/${month}.json`;

const METHOD_NAME = { estadistico: 'estadístico', red_neuronal: 'red neuronal' };
// Métodos que se muestran y cuentan. Los análisis guardados de métodos que ya no existen
// (RN All, hasta el 18/12/2026) quedan en los archivos de cada día, pero no se usan.
export const SHOWN_METHODS = ['estadistico', 'red_neuronal'];
export const shownAnalyses = (day) => (day?.analyses || []).filter((a) => SHOWN_METHODS.includes(a.method));
const SUMMARY_VERSION = 12; // 12: destacadas del Selector de Jugadores; 11: sin RN All; 10: por tipo de mercado de cada método (byMarketFrom); 9: 9: sin los lados (vs), que ya no se muestran; 8: sin las apuestas de cuota menor a 1.5; 7: errores de cuota por tipo de mercado; 3: nivel Baja fuera de los totales; 4: por tipo de mercado; 5: sin los mercados que ya no se analizan; 6: lados de cada tipo de mercado (vs) (los anteriores se recalculan)

// Versiones del análisis: los resultados de una no dicen nada de otra (otras líneas,
// otro modelo), así que el Historial cuenta por defecto desde la actual. `from`: primer
// día completo con esa versión. Al cambiar el modelo, se agrega una al final.
export const VERSIONS = [
  { id: 1, from: '2026-10-02', name: 'Primera versión: todas las líneas de cada mercado' },
  { id: 2, from: '2026-10-13', name: 'Línea más pareja de cada mercado, sin calibrar' },
  { id: 3, from: '2026-10-17', name: 'Calibrada con las líneas reales de la casa' },
  { id: 4, from: '2026-10-18', name: 'Fútbol con los últimos 30 partidos de cada equipo' },
  // Modo A+ Ultra (05/12–19/12/2026): el lado de cada mercado por la probabilidad fusionada
  // 50/50 modelo + casas y por sus señales (Steam, errores de cuota). Sus picks quedan
  // guardados con su ultraRule. Acertaba más (elegía al favorito) pero con peor ROI.
  { id: 5, from: '2026-12-05', name: 'Modo A+ Ultra: lado por fusión modelo + casas y señales' },
  // Sin el Modo A+ Ultra: el lado que el modelo ve más probable, en la línea más pareja.
  { id: 6, from: '2026-12-20', name: 'Sin Modo Ultra: lado del modelo' },
];
export const CURRENT_VERSION = VERSIONS[VERSIONS.length - 1];
// Versión de un día (por su fecha).
export const versionOf = (date) => [...VERSIONS].reverse().find((v) => String(date) >= v.from) || VERSIONS[0];
const GRACE_MS = 2.5 * 3600000; // se consulta el resultado 2,5 h después del inicio
const CANCEL_FINAL_MS = 48 * 3600000; // aplazado/cancelado: nula tras 48 h
const NO_DATA_MS = 96 * 3600000; // terminado sin los datos de esa apuesta (p. ej. córners): nula tras 4 días

// ---- Guardar un análisis ----

export function storedLeg(c, events) {
  return {
    key: c.key,
    eventId: c.eventId,
    sport: c.sport,
    start: c.start,
    match: events[c.eventId] ? `${events[c.eventId].home} vs ${events[c.eventId].away}` : '',
    url: events[c.eventId]?.url || null,
    ...(events[c.eventId]?.fsId ? { fsId: events[c.eventId].fsId } : {}),
    market: c.market,
    sel: c.sel,
    line: c.line,
    label: c.label,
    ...(c.pl ? { pl: c.pl } : {}),
    status: 'pending',
  };
}

export function compactAnalysis(result) {
  const byKey = new Map(result.candidates.map((c) => [`${c.eventId}|${c.key}`, c]));
  return {
    id: result.id,
    method: result.method,
    created: result.created,
    run: result.run || result.created,
    date: result.date,
    settings: result.settings,
    version: CURRENT_VERSION.id,
    network: result.network,
    sources: result.sources,
    events: result.events,
    picks: result.picks.map((c) => ({
      ...storedLeg(c, result.events),
      level: c.level,
      p: c.p,
      pBase: c.pBase,
      odds: c.best.price,
      source: c.best.source,
      reference: Boolean(c.best.reference),
      prices: c.prices,
      factors: c.factors,
      // Consenso de las otras casas (para medir si sirve antes de usarlo en la nota).
      ...(c.pCons != null ? { pCons: c.pCons, nCons: c.nCons } : {}),
      // Minutos de las bajas de su equipo que jugaban (jugadores de la NBA y la WNBA).
      ...(c.vac ? { vac: c.vac } : {}),
      score: null,
    })),
    combos: result.combos.map((k) => storedCombo(k, byKey, result.events)),
    // "Con valor" (aparte de los picks): la opción con más valor de cada mercado y sus combinadas.
    ...(result.valuePicks
      ? {
          valuePicks: result.valuePicks.map((c) => ({
            ...storedLeg(c, result.events),
            level: c.level,
            p: c.p,
            pMarket: c.pMarket ?? null,
            ...(c.pCons != null ? { pCons: c.pCons, nCons: c.nCons } : {}),
            value: Math.round(c.value * 1e4) / 1e4,
            odds: c.best.price,
            source: c.best.source,
          })),
          valueCombos: (result.valueCombos || []).map((k) => storedCombo(k, byKey, result.events)),
        }
      : {}),
  };
}

// Al revés de compactAnalysis: un análisis guardado con la forma que muestra la pestaña
// Análisis. Las candidatas son solo las que se guardaron (picks, "Con valor" y combinadas).
export function expandAnalysis(stored) {
  const open = (p, ev) => ({ ...p, best: { price: p.odds, source: p.source, reference: Boolean(p.reference) }, ev });
  const picks = (stored.picks || []).map((p) => open(p, p.p * p.odds - 1));
  const valuePicks = stored.valuePicks?.map((p) => open(p, p.value));
  const combos = stored.combos || [];
  const valueCombos = stored.valueCombos || [];
  const legs = [...combos, ...valueCombos].flatMap((k) => k.legs);
  return { ...stored, events: stored.events || {}, sources: stored.sources || {}, settings: { ...DEFAULT_SETTINGS, ...stored.settings }, picks, combos, valueCombos, ...(valuePicks ? { valuePicks } : {}), candidates: [...legs, ...picks, ...(valuePicks || [])], saved: true, fromHistory: true };
}

// El último análisis guardado de cada método en un día: { estadistico, red_neuronal } (o null).
export function lastAnalyses(day) {
  const last = (m) => shownAnalyses(day).filter((a) => a.method === m).reduce((a, b) => (!a || String(b.created) >= String(a.created) ? b : a), null);
  return Object.fromEntries(SHOWN_METHODS.map((m) => [m, last(m)]).map(([m, a]) => [m, a && expandAnalysis(a)]));
}

const storedCombo = (k, byKey, events) => ({
  id: k.id,
  source: k.source,
  target: k.target,
  odds: k.odds,
  p: k.p,
  status: 'pending',
  legs: k.legs.map((leg) => ({ ...storedLeg(byKey.get(`${leg.eventId}|${leg.key}`), events), price: leg.price, p: leg.p })),
});

// Filas para las redes: una por mercado de cada partido (en los de jugador, por
// jugador y estadística), la selección más probable según la estadística, como
// el pick de ese mercado: cada apuesta alimenta la red de su mercado, también
// las de probabilidad muy alta o sin valor. Los dos lados de una línea, o dos
// líneas del mismo mercado, son el mismo resultado contado dos veces.
// Cada estadística de jugador tiene su propia red (networks.PLAYER_NETWORKS): de
// cada una, hasta 8 jugadores por partido, repartidos entre todas las
// probabilidades, para que un partido no pese más que los otros en esa red. Los
// mercados de equipo (uno por partido en su red) no tienen tope.
const PLAYER_ROWS_PER_NETWORK = 8;
// La probabilidad con que aprende la red: sin la calibración del archivo diario.
const rawOf = (c) => c.pRaw ?? c.pBase;
const spread = (list, n) => {
  if (list.length <= n) return list;
  const sorted = [...list].sort((a, b) => rawOf(a) - rawOf(b));
  return Array.from({ length: n }, (_, i) => sorted[Math.floor((i * sorted.length) / n)]);
};
// Red de una fila de jugador; sin red (código nuevo), su estadística ('OU.pl_pts').
const playerGroup = (c) => networkOf(c.sport, c.market) || String(c.market).split('#')[0];
export function rowCandidates(candidates) {
  const out = [];
  const useful = candidates.filter((c) => Number.isFinite(rawOf(c)));
  for (const list of groupBy(useful, (c) => c.eventId).values()) {
    const best = [...groupBy(list, (c) => c.market).values()].map((same) =>
      same.reduce((a, b) => (rawOf(b) > rawOf(a) || (rawOf(b) === rawOf(a) && `${b.sel}|${b.line}` < `${a.sel}|${a.line}`) ? b : a)),
    );
    out.push(...best.filter((c) => !isPlayerMarket(c.market)));
    for (const same of groupBy(best.filter((c) => isPlayerMarket(c.market)), playerGroup).values()) out.push(...spread(same, PLAYER_ROWS_PER_NETWORK));
  }
  return out;
}

export function trainingRows(result) {
  return rowCandidates(result.candidates).map((c) => ({
    key: `${c.eventId}|${c.market}`,
    date: result.date,
    eventId: c.eventId,
    url: result.events[c.eventId]?.url || null,
    sport: c.sport,
    start: c.start,
    market: c.market,
    sel: c.sel,
    line: c.line,
    x: c.x,
    pBase: Math.round(rawOf(c) * 1e4) / 1e4,
    odds: c.best.price,
    fv: FEATURE_VERSION,
    y: null,
  }));
}

// Archivo de filas de un mes. Si existe pero no trae la lista de filas (lectura
// incompleta), se corta: guardar encima borraría los resultados ya aprendidos.
const checkRows = (file, month) => {
  if (file && !Array.isArray(file.rows)) throw new Error(`No se pudo leer bien ${rowsPath(month)}; no se guardó nada para no perder datos`);
  return file;
};
async function readRows(month) {
  return checkRows(await store.read(rowsPath(month)), month);
}

// Filas de jugador pendientes que el último análisis del partido ya no eligió en
// esa red: se quitan para que el tope por red (PLAYER_ROWS_PER_NETWORK) se cumpla
// también si el partido se analiza varias veces. Las que tienen resultado se quedan.
export function dropReplaced(oldRows = [], newRows = []) {
  const keys = new Set(newRows.map((r) => r.key));
  const group = (r) => `${r.eventId}|${playerGroup(r)}`;
  const groups = new Set(newRows.filter((r) => isPlayerMarket(r.market)).map(group));
  return oldRows.filter((r) => r.y != null || !isPlayerMarket(r.market) || keys.has(r.key) || !groups.has(group(r)));
}

// Una fila por clave: la del último análisis mientras no tenga resultado (la
// selección o la línea pueden cambiar); con resultado ya no se toca.
// Filas de otra versión de las variables: las que se pueden convertir (la 5, sin las
// noticias: features.upgradeRow) pasan a la actual; las demás la red no las usa y no
// se pueden rehacer (no guardan los datos del partido): se quitan al guardar.
export const currentRows = (rows = []) => rows.map(upgradeRow).filter(Boolean);

export function mergeRows(oldRows = [], newRows = []) {
  const map = new Map(oldRows.map((r) => [r.key, r]));
  for (const r of newRows) {
    const old = map.get(r.key);
    if (!old || old.y == null) map.set(r.key, r);
  }
  return [...map.values()];
}

// Cuotas de las dos casas en las mismas líneas (markets.bothHouses) de cada partido
// analizado antes de empezar, para comparar las casas con los resultados del archivo
// diario (scripts/historico/casas.mjs): { orden: casas, partidos: { id: { t: leídas
// (s), k: { mercado: [[línea, lado 1 y lado 2 de cada casa], ...] } } } }. Una lectura
// más nueva del mismo partido reemplaza a la anterior (más cerca del inicio).
export function mergeHouses(old, result) {
  const at = Date.parse(result?.created);
  const order = old?.orden || BETTABLE;
  if (!result?.houses || !Number.isFinite(at) || order.join() !== BETTABLE.join()) return old;
  const events = { ...(old?.partidos || {}) };
  let changed = false;
  for (const [id, k] of Object.entries(result.houses)) {
    const start = result.events?.[id]?.start;
    if (!(start > at) || !Object.keys(k).length) continue;
    const t = Math.round(at / 1000);
    if (events[id] && events[id].t > t) continue;
    events[id] = { t, k };
    changed = true;
  }
  return changed ? { orden: order, partidos: events } : old;
}

// Guarda uno o varios análisis del mismo día (p. ej. estadístico y red
// neuronal hechos juntos) con un solo cambio por archivo, y sus errores de cuota
// (result.errores, ya listos para el seguimiento: errores.trackedErrors) y los de las 18
// combinaciones de lugar, partidos y exigencia (result.erroresGrid: errores.gridErrors).
export async function saveAnalysis(input) {
  const results = (Array.isArray(input) ? input : [input]).filter(Boolean);
  if (!results.length) return null;
  const { date } = results[0];
  const stored = results.map(compactAnalysis);
  const ids = new Set(stored.map((a) => a.id));
  const withErrors = results.find((r) => Array.isArray(r.errores));
  const withSelector = results.find((r) => r.selector);
  const names = results.map((r) => METHOD_NAME[r.method]).join(' y ');
  // Sobre lo último guardado (otro dispositivo pudo guardar otro análisis del mismo día).
  const day = await store.update(
    dayPath(date),
    (old) => {
      const next = old || { date, analyses: [] };
      next.analyses = next.analyses.filter((a) => !ids.has(a.id)).concat(stored);
      if (withErrors) next.errores = mergeTracked(next.errores, withErrors.errores, Object.keys(withErrors.events || {}));
      const casas = mergeHouses(next.casas, results.find((r) => r.houses));
      if (casas) next.casas = casas;
      if (withErrors?.erroresGrid?.length) next.erroresGrid = mergeTracked(next.erroresGrid, withErrors.erroresGrid, Object.keys(withErrors.events || {}));
      if (withSelector) next.selector = mergeSelector(next.selector, withSelector.selector);
      return next;
    },
    `Historial: análisis ${names} del ${date}`,
  );

  for (const [month, rows] of groupBy(results.flatMap(trainingRows), (r) => r.date.slice(0, 7))) {
    await store.update(
      rowsPath(month),
      (old) => {
        const file = checkRows(old, month) || { rows: [] };
        file.rows = mergeRows(dropReplaced(currentRows(file.rows), rows), rows);
        return file;
      },
      `Entrenamiento: selecciones del ${date}`,
    );
  }
  await refreshIndex([day]);
  return day;
}

// ---- Resúmenes ----

const emptyStats = () => ({ n: 0, won: 0, lost: 0, void: 0, pending: 0, profit: 0, staked: 0 });

// Medias apuestas (líneas asiáticas .25/.75): cuentan como acierto o fallo y
// la ganancia es la mitad.
function addResult(stats, status, odds) {
  stats.n++;
  if (status === 'won' || status === 'half_won') stats.won++;
  else if (status === 'lost' || status === 'half_lost') stats.lost++;
  else if (status === 'void') stats.void++;
  else {
    stats.pending++;
    return;
  }
  if (status !== 'void') {
    stats.profit += profitOf(status, odds);
    stats.staked++;
  }
}

// ¿La apuesta necesita más que el marcador final (periodos, estadísticas, minutos)?
export function needsRecord(market) {
  const spec = parseMarketId(market);
  if (!spec) return false;
  if (['AND', 'OR'].includes(spec.t)) return true;
  return spec.stat !== 'score' || !['ft', 'reg'].includes(spec.scope) || !['1X2', 'ML', 'DC', 'OU', 'BTTS', 'HCP', 'CS', 'MRG', 'OE', 'CNT'].includes(spec.t);
}

const comboKey = (k) => `${k.source}|${k.legs.map((l) => `${l.eventId}|${l.key}`).sort().join(',')}`;

// Campos de la fila de jugador que necesita un mercado: 'OU.pl_2pa#X' → ['fga', 'tpa'].
export const playerFieldsOf = (market) => (PLAYER_STATS[parseMarketId(market)?.stat] || []).map((p) => p.replace(/^-/, ''));

// ¿Los jugadores del registro traen esos campos? (uno guardado antes puede no
// tener los intentos: entonces se vuelve a pedir el box score).
export function hasPlayerFields(players, fields = []) {
  const need = [...fields];
  return Object.values(players || {}).some((row) => row && !row.dnp && need.every((f) => row[f] != null));
}

const pickMarket = (p) => `${p.eventId}|${p.market ?? String(p.key).split('|')[0]}`;

// Picks y combinadas de cada método sin repetir: si el mismo pick sale en
// varios análisis del día, cuenta una sola vez (el del análisis más reciente).
export function latestByMethod(day) {
  const out = new Map(); // método -> { picks: Map, combos: Map, valuePicks: Map, valueCombos: Map }
  const list = shownAnalyses(day).slice().sort((a, b) => String(a.created).localeCompare(String(b.created)));
  for (const a of list) {
    if (!out.has(a.method)) out.set(a.method, { picks: new Map(), combos: new Map(), valuePicks: new Map(), valueCombos: new Map() });
    const m = out.get(a.method);
    // Un mercado del partido cuenta una vez: el último análisis reemplaza lo
    // que dijeron los anteriores aunque haya elegido otro lado u otra línea (y, en
    // "Con valor", aunque esta vez no haya tenido valor).
    const markets = new Set(a.picks.map(pickMarket));
    for (const [k, p] of m.picks) if (markets.has(pickMarket(p))) m.picks.delete(k);
    for (const p of a.picks) m.picks.set(`${p.eventId}|${p.key}`, p);
    for (const k of a.combos || []) m.combos.set(comboKey(k), k);
    for (const [k, p] of m.valuePicks) if (markets.has(pickMarket(p))) m.valuePicks.delete(k);
    for (const p of a.valuePicks || []) m.valuePicks.set(`${p.eventId}|${p.key}`, p);
    for (const k of a.valueCombos || []) m.valueCombos.set(comboKey(k), k);
  }
  return out;
}

// ---- Por tipo de mercado ----

const SPORT_ORDER = ['football', 'basketball', 'baseball'];

// Tipo de mercado de una apuesta: { key, sport, name, order }. Los de la lista
// (picks.MARKETS) con su nombre; los Más/Menos de jugador, uno por estadística; los
// de versiones anteriores de la página, con el nombre del catálogo.
export function marketTypeOf(sport, market) {
  const spec = parseMarketId(market) || {};
  const sportOrder = SPORT_ORDER.includes(sport) ? SPORT_ORDER.indexOf(sport) : SPORT_ORDER.length;
  if (isPlayerMarket(market)) {
    const stat = spec.stat || 'pl';
    const info = marketInfo(sport, market);
    return { key: `${sport}|OU.${stat}`, sport, name: `Jugador: ${STAT_NAME[stat] || stat}`, current: Boolean(info), order: [sportOrder, info ? MARKETS.indexOf(info) : MARKETS.length] };
  }
  const info = marketInfo(sport, market);
  if (info) return { key: `${sport}|${market}`, sport, name: info.name, current: true, order: [sportOrder, MARKETS.indexOf(info)] };
  const what = spec.stat && spec.stat !== 'score' ? ` de ${STAT_NAME[spec.stat] || spec.stat}` : '';
  const scope = scopeLabel(spec.scope, sport);
  return { key: `${sport}|${market}`, sport, name: `${TYPES[spec.t] || market}${what}${scope ? ` (${scope})` : ''}`, current: false, order: [sportOrder, MARKETS.length] };
}

// Del tipo guardado en el resumen ("football|OU") a su nombre y orden.
export const marketTypeOfKey = (key) => marketTypeOf(...String(key).split(/\|(.*)/s, 2));

const compareTypes = (a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.name.localeCompare(b.name, 'es');

// ¿La apuesta es de un mercado que se sigue analizando? Las de mercados que ya no se
// analizan (versiones anteriores: resultado, hándicap con empate...) se ven en su día
// pero no cuentan en los resultados.
export const isCurrentMarket = (b) => Boolean(marketInfo(b.sport, b.market));
// ¿Cuenta en las estadísticas? Un mercado que se sigue analizando y con cuota de al menos
// 1.5 (picks.MIN_LEVEL_ODDS). Las de menos se muestran "sin nivel" y no cuentan.
export const countsInStats = (b) => isCurrentMarket(b) && !lowOdds(b);
// Nivel con que se muestra una apuesta guardada: "sin nivel" si su cuota es menor a 1.5
// (también las guardadas antes con nivel).
export const shownLevel = (b) => (lowOdds(b) ? NO_LEVEL.id : b?.level);

// Apuestas del día para verlas por tipo de mercado: los picks de los dos métodos (lo
// último de cada mercado, de todos los niveles) y los errores de cuota, una vez cada
// una, con de dónde salió (from) y su nivel. Sin las de Random Bets: son copias de estas.
export function marketBets(day) {
  const bets = new Map();
  // ps: el % que le dio cada método (los errores de cuota no tienen).
  const add = (b, from, level = null) => {
    const key = `${b.eventId}|${b.market}|${b.sel}|${b.line}`;
    const old = bets.get(key);
    const p = from !== 'errores' && Number.isFinite(b.p) ? { [from]: b.p } : {};
    if (old) {
      if (!old.from.includes(from)) old.from.push(from);
      old.level ||= level;
      Object.assign(old.ps, p);
      return;
    }
    bets.set(key, { ...b, from: [from], level, ps: p });
  };
  for (const [method, { picks }] of latestByMethod(day || {})) for (const p of picks.values()) add(p, method, p.level);
  for (const e of day?.errores || []) add(e, 'errores');
  return [...bets.values()];
}

// Apuestas agrupadas por tipo de mercado, en el orden de la lista: [{ key, sport, name, bets }].
export function byMarketType(bets) {
  const groups = new Map();
  for (const b of bets) {
    const t = marketTypeOf(b.sport, b.market);
    if (!groups.has(t.key)) groups.set(t.key, { ...t, bets: [] });
    groups.get(t.key).bets.push(b);
  }
  return [...groups.values()].sort(compareTypes);
}

// ---- Detalle de cada día ----

// Apuestas vigentes del día de un método o de los dos ('ambos'): las de latestByMethod
// (las que cuentan en los resultados), una vez cada una, con el nivel y la
// probabilidad que le dio cada método (by: { estadistico: { level, p }, ... }).
// kind: 'picks' o 'valuePicks'.
export function dayBets(day, method = 'ambos', kind = 'picks') {
  const out = new Map();
  for (const [m, lists] of latestByMethod(day || {})) {
    if (method !== 'ambos' && m !== method) continue;
    for (const [k, p] of lists[kind]) {
      if (!out.has(k)) out.set(k, { ...p, by: {} });
      out.get(k).by[m] = { level: shownLevel(p), p: p.p };
    }
  }
  return [...out.values()];
}

// ---- Panel del día ----

const MAIN_IDS = MAIN_LEVELS.map((l) => l.id);
export const isMain = (level) => MAIN_IDS.includes(level);
// El nivel más alto que le dio alguno de los métodos (null si ninguno pasó de Baja).
export const topLevel = (b) => MAIN_IDS.find((id) => Object.values(b.by || {}).some((x) => x.level === id)) || null;
const mainBets = (day) => dayBets(day).filter((b) => countsInStats(b) && topLevel(b));
const byLevelAndStart = (a, b) => MAIN_IDS.indexOf(topLevel(a)) - MAIN_IDS.indexOf(topLevel(b)) || a.start - b.start;

// Las perdidas (o medio perdidas) del día con nivel, de Alta a Moderada.
export const lostBets = (day) => mainBets(day).filter((b) => STATUS_GROUP[b.status] === 'lost').sort(byLevelAndStart);

// Lo que salió en una apuesta con línea ya jugada y por cuánto falló: { real, gap, margin }
// (margin: hándicap, `real` es la diferencia a favor del lado apostado). Los guardados antes
// de que existiera `real` se calculan con el marcador si alcanza (total o hándicap del
// partido completo); si no, null.
export function missOf(b) {
  if (b.line == null || b.line === '') return null;
  const line = Number(b.line);
  const real = Number.isFinite(b.real) ? b.real : amountOf(b.market, b.score ? recordFromResult({ state: 'finalizado', score: b.score }, b.sport) : null);
  if (!Number.isFinite(real) || !Number.isFinite(line)) return null;
  if (/^HCP/.test(b.market)) {
    if (b.sel !== 'home' && b.sel !== 'away') return null;
    const sign = b.sel === 'home' ? 1 : -1;
    return { real: sign * real, gap: Math.abs(real + line), margin: true };
  }
  return { real, gap: Math.abs(real - line), margin: false };
}

// Cuánto dura un partido, con sus pausas (aproximado): pasado eso ya debería tener resultado.
const LENGTH_MS = { football: 2.25 * 3600e3, basketball: 2.75 * 3600e3, baseball: 3.5 * 3600e3 };
// Pendientes con nivel: en juego, por empezar y las que ya deberían tener resultado.
export function openBets(day, now = Date.now()) {
  const out = { live: [], next: [], late: [] };
  for (const b of mainBets(day).filter((x) => x.status === 'pending').sort((x, y) => x.start - y.start || byLevelAndStart(x, y)))
    out[b.start > now ? 'next' : now - b.start < (LENGTH_MS[b.sport] || 3 * 3600e3) ? 'live' : 'late'].push(b);
  return out;
}

// Dónde no coinciden el estadístico y la red neuronal: mercados del mismo partido en que
// eligieron otro lado u otra línea (opposite: [{ estadistico, red_neuronal }]), y apuestas
// iguales a las que solo uno les dio nivel (only). both: las que tienen nivel con los dos.
export function disagreements(day) {
  const bets = dayBets(day).filter(countsInStats);
  const groups = new Map();
  for (const b of bets) {
    const k = `${b.eventId}|${b.market}`;
    if (!groups.has(k)) groups.set(k, {});
    const own = Object.keys(b.by);
    if (own.length === 1) groups.get(k)[own[0]] = b;
  }
  const opposite = [...groups.values()].filter((g) => g.estadistico && g.red_neuronal);
  const only = { estadistico: [], red_neuronal: [] };
  const both = [];
  for (const b of bets) {
    const e = isMain(b.by.estadistico?.level);
    const r = isMain(b.by.red_neuronal?.level);
    if (e && r) both.push(b);
    else if (e && b.by.red_neuronal) only.estadistico.push(b);
    else if (r && b.by.estadistico) only.red_neuronal.push(b);
  }
  return { opposite, only, both };
}

// Últimos `n` días hasta `date`, por nivel, del método: [{ date, levels: { alta: resumen, ... } }].
export function lastDays(index, date, method, n = 7) {
  return Array.from({ length: n }, (_, i) => addDays(date, i - n + 1)).map((d) => ({ date: d, levels: index.days?.[d]?.methods?.[method]?.byLevel || {} }));
}

// Filtros del detalle de cada día. Nivel: 'sinbaja' (algún método le dio más que
// Baja), 'baja' (alguno le dio Baja) o 'todos'; las apuestas sin nivel (errores de
// cuota, Random Bets) pasan siempre. Resultado: 'todas', 'pending', 'won' o 'lost'
// (las medio ganadas o medio perdidas van con las ganadas o las perdidas).
export const LEVEL_FILTERS = [
  ['sinbaja', 'Sin Baja'],
  ['todos', 'Todos'],
  ['baja', 'Solo Baja'],
];
export const STATUS_FILTERS = [
  ['todas', 'Todas'],
  ['pending', 'Pendientes'],
  ['won', 'Ganadas'],
  ['lost', 'Perdidas'],
];
const STATUS_GROUP = { won: 'won', half_won: 'won', lost: 'lost', half_lost: 'lost', pending: 'pending' };
export function betFilter({ level = 'sinbaja', status = 'todas' } = {}) {
  return (b) => {
    const levels = b.by ? Object.values(b.by).map((x) => x.level) : b.level ? [b.level] : [];
    if (levels.length && level === 'sinbaja' && levels.every((l) => l === 'baja')) return false;
    if (levels.length && level === 'baja' && !levels.includes('baja')) return false;
    return status === 'todas' || STATUS_GROUP[b.status] === status;
  };
}

// Jugador de un Más/Menos de jugador ('OU.pl_pts#LeBron James' → 'LeBron James').
export const playerOf = (market) => String(market).split('#')[1] || '';

// Promedio de una apuesta para el Historial, de los factores de su pick:
//  - jugador: lo que promedia en sus últimos partidos ("prom. 25.5");
//  - córners, tarjetas, tiros al arco y remates del partido: el promedio de lo que hace
//    cada equipo y lo que recibe su rival ("prom. 9.4"; en el hándicap, la diferencia del
//    equipo elegido: "prom. dif. +1.2");
//  - goles, puntos y carreras del partido: el marcador esperado del modelo, que no es un
//    promedio ("esperado 2.64"; hándicap y ganador, la diferencia del equipo elegido
//    (sel): "esperado dif. +0.56"; ambos marcan:
//    "esperado 1.60 – 1.04").
// El 1.er tiempo y lo que no tiene factores: null. → { label, text } (text: "prom. 25.5").
const num = (s) => Number(String(s).replace(',', '.'));
const fmtAvg = (x) => String(Math.round(x * 100) / 100);
const fmtDiff = (x) => `${x > 0 ? '+' : ''}${fmtAvg(x)}`.replace('-', '−');
export function betAverage(market, factors = [], sel = 'home') {
  const sign = sel === 'away' ? -1 : 1;
  const list = (factors || []).map(String);
  if (isPlayerMarket(market)) {
    const m = list.map((f) => /^.+? \(.+?\): (-?[\d.]+) .+? por partido en sus últimos \d+/.exec(f)).find(Boolean);
    return m ? { label: 'prom.', text: `prom. ${fmtAvg(num(m[1]))}` } : null;
  }
  const spec = parseMarketId(market);
  if (!spec || spec.scope !== 'ft' || spec.team) return null;
  if (spec.stat !== 'score') {
    const m = list.map((f) => /por partido: .+? (-?[\d.]+) \(recibe (-?[\d.]+)\) · .+? (-?[\d.]+) \(recibe (-?[\d.]+)\)/.exec(f)).find(Boolean);
    if (!m) return null;
    const [hf, ha, af, aa] = m.slice(1, 5).map(num);
    const home = (hf + aa) / 2;
    const away = (af + ha) / 2;
    if (spec.t === 'OU') return { label: 'prom.', text: `prom. ${fmtAvg(home + away)}` };
    if (spec.t === 'HCP') return { label: 'prom.', text: `prom. dif. ${fmtDiff(sign * (home - away))}` };
    return null;
  }
  const m = list.map((f) => /^Esperado: (-?[\d.]+) – (-?[\d.]+)(?: \(total (-?[\d.]+)\))?/.exec(f)).find(Boolean);
  if (!m) return null;
  const [home, away] = [num(m[1]), num(m[2])];
  if (spec.t === 'OU') return { label: 'esperado', text: `esperado ${fmtAvg(m[3] != null ? num(m[3]) : home + away)}` };
  if (spec.t === 'HCP' || spec.t === 'ML') return { label: 'esperado', text: `esperado dif. ${fmtDiff(sign * (home - away))}` };
  if (spec.t === 'BTTS') return { label: 'esperado', text: `esperado ${m[1]} – ${m[2]}` };
  return null;
}

// Orden de las apuestas de un partido: por tipo de mercado (el de la lista) y por texto.
export const compareBets = (a, b) => compareTypes(marketTypeOf(a.sport, a.market), marketTypeOf(b.sport, b.market)) || String(a.label).localeCompare(String(b.label), 'es');

// Resultados de una lista de apuestas a 1 u cada una: { n, won, lost, void, pending, profit, staked }.
export function statsOf(bets = []) {
  const s = emptyStats();
  for (const b of bets) addResult(s, b.status, b.odds);
  return s;
}

// Tipos de mercado de un resumen ({ "football|OU": stats }) en el orden de la lista.
export const sortedMarketTypes = (byMarket = {}) =>
  Object.entries(byMarket)
    .map(([key, stats]) => ({ ...marketTypeOfKey(key), key, stats }))
    .sort(compareTypes);

const methodStats = () => ({ ...emptyStats(), byLevel: {}, combos: emptyStats(), valor: emptyStats(), valorCombos: emptyStats() });
const randomBetsOf = (day) => (day.random || []).flatMap((r) => r.bets); // apuestas de los sorteos de Random Bets

// Resumen de un día: por método (methods) y la suma de ambos. Los picks de
// nivel Baja tienen su fila (byLevel.baja) pero no entran en los totales.
export function daySummary(day) {
  const out = { ...emptyStats(), v: SUMMARY_VERSION, byLevel: {}, byMethod: {}, combos: emptyStats(), methods: {} };
  for (const [method, { picks, combos, valuePicks, valueCombos }] of latestByMethod(day)) {
    const m = (out.methods[method] = methodStats());
    for (const p of picks.values()) {
      if (!countsInStats(p)) continue;
      addResult((m.byLevel[p.level] ||= emptyStats()), p.status, p.odds);
      addResult((out.byLevel[p.level] ||= emptyStats()), p.status, p.odds);
      if (p.level === 'baja') continue;
      addResult(m, p.status, p.odds);
      addResult(out, p.status, p.odds);
    }
    for (const k of combos.values()) {
      if (!k.legs.every(isCurrentMarket)) continue;
      addResult(m.combos, k.status, k.odds);
      addResult(out.combos, k.status, k.odds);
    }
    // "Con valor": aparte de los picks y de sus totales.
    for (const p of valuePicks.values()) if (countsInStats(p)) addResult(m.valor, p.status, p.odds);
    for (const k of valueCombos.values()) if (k.legs.every(isCurrentMarket)) addResult(m.valorCombos, k.status, k.odds);
    const { byLevel: _levels, combos: _combos, valor: _valor, valorCombos: _valorCombos, ...plain } = m;
    out.byMethod[method] = plain;
  }
  // Errores de cuota: aparte de los métodos y de los totales de picks, también por deporte.
  if (day.errores?.length) {
    out.errores = { ...emptyStats(), bySport: {} };
    for (const e of day.errores.filter((x) => !lowOdds(x))) {
      addResult(out.errores, e.status, e.odds);
      addResult((out.errores.bySport[e.sport] ||= emptyStats()), e.status, e.odds);
    }
  }
  // Errores de cuota de cada combinación de lugar, partidos y exigencia (errores.GRID), también por deporte.
  if (day.erroresGrid?.length) {
    out.erroresGrid = {};
    for (const e of day.erroresGrid.filter((x) => !lowOdds(x))) {
      for (const id of Object.keys(e.combos || {})) {
        const c = (out.erroresGrid[id] ||= { ...emptyStats(), bySport: {} });
        addResult(c, e.status, e.odds);
        addResult((c.bySport[e.sport] ||= emptyStats()), e.status, e.odds);
      }
    }
  }
  // Random Bets: las apuestas de todos los sorteos del día, también por deporte y por
  // tipo de sorteo (el general o el de cada vista del detalle).
  if (day.random?.length) {
    out.random = { ...emptyStats(), bySport: {}, byKind: {}, draws: day.random.length };
    for (const r of day.random) {
      for (const b of r.bets.filter((x) => !lowOdds(x))) {
        addResult(out.random, b.status, b.odds);
        addResult((out.random.bySport[b.sport] ||= emptyStats()), b.status, b.odds);
        addResult((out.random.byKind[drawKind(r)] ||= emptyStats()), b.status, b.odds);
      }
    }
  }
  // Por tipo de mercado: cada apuesta del día una vez (de cualquier método o error de cuota).
  const bets = marketBets(day).filter(countsInStats);
  if (bets.length) {
    out.byMarket = {};
    for (const b of bets) addResult((out.byMarket[marketTypeOf(b.sport, b.market).key] ||= emptyStats()), b.status, b.odds);
    // Solo los errores de cuota (botón "Errores de cuota" de la vista).
    const errors = bets.filter((b) => b.from.includes('errores'));
    if (errors.length) {
      out.byMarketErrores = {};
      for (const b of errors) addResult((out.byMarketErrores[marketTypeOf(b.sport, b.market).key] ||= emptyStats()), b.status, b.odds);
    }
    // Solo las de cada método (botones Estadístico y Red neuronal de la vista).
    for (const b of bets)
      for (const m of b.from)
        if (m !== 'errores') addResult((((out.byMarketFrom ||= {})[m] ||= {})[marketTypeOf(b.sport, b.market).key] ||= emptyStats()), b.status, b.odds);
  }
  // Selector: las elegidas tal cual y las inversas, por separado, en General y Por línea.
  if (selectorBetsOf(day).length) out.selector = Object.fromEntries(SELECTOR_SECTIONS.map(([id]) => [id, selectorStats(day.selector[id], id)]));
  const valorPending = Object.values(out.methods).reduce((n, m) => n + m.valor.pending + m.valorCombos.pending, 0);
  const gridPending = (day.erroresGrid || []).filter((e) => e.status === 'pending').length;
  const selectorPending = selectorBetsOf(day).filter((b) => b.status === 'pending').length;
  out.pendingAll = out.pending + out.combos.pending + (out.byLevel.baja?.pending || 0) + (out.errores?.pending || 0) + (out.random?.pending || 0) + valorPending + gridPending + selectorPending;
  return out;
}

// Recalcula los resúmenes de versiones anteriores desde el archivo de cada día.
async function upgradeIndex(index) {
  let changed = false;
  for (const date of Object.keys(index.days || {})) {
    if (index.days[date].v === SUMMARY_VERSION) continue;
    const day = await store.read(dayPath(date));
    if (!day) continue;
    index.days[date] = daySummary(day);
    changed = true;
  }
  return changed;
}

export async function loadIndex({ upgrade = false } = {}) {
  const index = (await store.read(INDEX)) || { days: {}, updated: null };
  if (upgrade && (await upgradeIndex(index)) && store.canWrite()) {
    index.updated = new Date().toISOString();
    await store
      .update(
        INDEX,
        async (old) => {
          const fresh = old || { days: {}, updated: null };
          await upgradeIndex(fresh);
          fresh.updated = index.updated;
          return fresh;
        },
        'Historial: resumen por método',
      )
      .catch(() => {});
  }
  return index;
}

// Resumen de los días guardados (sobre el último índice: otro dispositivo pudo
// guardar otros días en el medio).
async function refreshIndex(days) {
  // Core: la lista corta de cada día (si falla, la pestaña la rehace desde el día).
  const core = Object.fromEntries(days.filter((d) => d?.date >= CORE_FROM).map((d) => [d.date, coreEntry(d)]));
  if (Object.keys(core).length) await saveCore(core).catch(() => {});
  return store.update(
    INDEX,
    async (old) => {
      const index = old || { days: {}, updated: null };
      await upgradeIndex(index);
      for (const day of days) index.days[day.date] = daySummary(day);
      index.updated = new Date().toISOString();
      return index;
    },
    'Historial: actualizar resumen',
  );
}

// ---- Core ----

// La pestaña Core suma las apuestas de todos los días. Leer cada día entero pesa
// demasiado (varios MB por día), así que de cada día se guarda una lista corta en
// data/historial/core/<mes>.json: una fila por apuesta y origen (picks de los dos
// métodos, "Con valor" y errores de cuota con el lugar Todos), sin combinadas ni Random Bets.
export const CORE_FROM = '2026-10-18';
export const CORE_VERSION = 11; // 11: sin la cuota final (CLV); 10: sin RN All; 9: equipo del jugador en pl; 8: apuestas de jugador de todo el historial (pl); 7: % de RN All; 6: sin las de cuota menor a 1.5; 2: % de cada método en los picks; 3: lado y posición de los jugadores; 4: titular o suplente; 5: cuota final
export const corePath = (month) => `data/historial/core/${month}.json`;
export const CORE_SPORTS = ['football', 'basketball', 'baseball'];
export const CORE_ORIGINS = ['picks', 'valor', 'errores'];
const CORE_STATUS = { won: 'w', lost: 'l', void: 'v', pending: 'p', half_won: 'hw', half_lost: 'hl' };
export const CORE_STATUS_OF = Object.fromEntries(Object.entries(CORE_STATUS).map(([k, v]) => [v, k]));
const leagueName = (name) => String(name || '').split(' - ')[0].trim();
// País y liga de un partido como los agrupa Core ("ESPAÑA|LaLiga EA Sports").
export const coreLeagueOf = (ev = {}) => ({ country: ev.country || '', league: leagueName(ev.league) });
const resolvedStatus = (s) => s !== 'pending';

// Firma del resumen del día: si cambia (nuevas apuestas o resultados), la lista de Core se rehace.
export const coreSig = (s = {}) => [s.pendingAll ?? 0, s.n ?? 0, s.byLevel?.baja?.n ?? 0, s.errores?.n ?? 0, s.byMarket ? Object.values(s.byMarket).reduce((n, x) => n + x.n, 0) : 0].join('|');

// Jugador de cada apuesta de jugador del día ({ side, team, pos, starter, starts }), por partido y nombre:
// el guardado con la apuesta (pl) y, en los días de antes, el equipo que dicen los
// factores del pick ("AJ Dybantsa (Washington Wizards): ..."). Un jugador juega en el
// mismo equipo en todos sus mercados, así que lo que dice una apuesta sirve para las demás
// (los errores de cuota y "Con valor" no tienen factores). Sin nada: null.
export function dayPlayers(day) {
  const events = Object.assign({}, ...(day.analyses || []).map((a) => a.events || {}));
  const found = new Map();
  const keyOf = (b) => `${b.eventId}|${playerOf(b.market)}`;
  const put = (b, pl) => {
    const k = keyOf(b);
    const old = found.get(k);
    if (!old) found.set(k, { ...pl });
    else if (!old.side || old.side === pl.side) {
      if (!old.pos && pl.pos) old.pos = pl.pos;
      if (old.starter == null && pl.starter != null) Object.assign(old, { starter: pl.starter, ...(pl.starts ? { starts: pl.starts } : {}) });
    }
  };
  const all = [
    ...(day.analyses || []).flatMap((a) => [...(a.picks || []), ...(a.valuePicks || []), ...[...(a.combos || []), ...(a.valueCombos || [])].flatMap((k) => k.legs || [])]),
    ...(day.errores || []),
    ...(day.erroresGrid || []),
    ...(day.random || []).flatMap((r) => r.bets || []),
  ].filter((b) => isPlayerMarket(b.market));
  for (const b of all) if (b.pl?.side) put(b, b.pl);
  for (const b of all) {
    if (found.has(keyOf(b))) continue;
    const ev = events[b.eventId];
    const m = ev && /^.+? \((.+?)\): /.exec(b.factors?.[0] || '');
    const side = m ? (m[1] === ev.home ? 'home' : m[1] === ev.away ? 'away' : null) : null;
    if (side) put(b, { side, team: m[1] });
  }
  return (b) => (isPlayerMarket(b.market) ? found.get(keyOf(b)) || null : null);
}

// Lista de Core de un día: { v, sig, leagues: [[país, liga]], rows: [[origen, deporte, partido,
// mercado, lado, línea, resultado, cuota, liga, veces en últimos 5/10/15, exigencias,
// % del estadístico, % de la red, jugador local o visita ('h' / 'a'), posición, titular
// o suplente ('t' / 's')]] }. Las listas de versiones anteriores pueden traer al final
// el % de RN All o la cuota final (ya no se usan).
// Las veces y las exigencias, solo en los errores de cuota de los días con todas las
// combinaciones (desde el 23/10): en cuántos de los últimos 5, 10 y 15 salió y en cuántas
// exigencias. Los %, solo en los picks. El lado del jugador, su posición ("G", "F", "C") y si suele ser titular,
// solo en los Más/Menos de jugador (si se saben); lo que falta va en null.
export function coreEntry(day, summary = daySummary(day)) {
  const events = Object.assign({}, ...(day.analyses || []).map((a) => a.events || {}));
  const playerInfo = dayPlayers(day);
  const leagues = [];
  const leagueIdx = new Map();
  const leagueOf = (id) => {
    const ev = events[id] || {};
    const key = `${ev.country || ''}|${leagueName(ev.league)}`;
    if (!leagueIdx.has(key)) (leagueIdx.set(key, leagues.length), leagues.push([ev.country || '', leagueName(ev.league)]));
    return leagueIdx.get(key);
  };
  const rows = [];
  const add = (origin, list, extra = () => []) => {
    const seen = new Map();
    for (const b of list) {
      if (!countsInStats(b)) continue; // cuota menor a 1.5 o mercado que ya no se analiza
      const k = `${b.eventId}|${b.market}|${b.sel}|${b.line}`;
      const old = seen.get(k);
      if (old && (resolvedStatus(old.status) || !resolvedStatus(b.status))) continue;
      seen.set(k, b);
    }
    for (const b of seen.values()) {
      const sport = CORE_SPORTS.indexOf(b.sport);
      if (sport < 0) continue;
      const row = [CORE_ORIGINS.indexOf(origin), sport, b.eventId, b.market, b.sel, b.line ?? null, CORE_STATUS[b.status] || 'p', Number.isFinite(b.odds) ? b.odds : null, leagueOf(b.eventId), ...extra(b)];
      const pl = playerInfo(b);
      if (pl?.side) {
        while (row.length < 13) row.push(null);
        row.push(pl.side === 'away' ? 'a' : 'h', pl.pos || null, pl.starter == null ? null : pl.starter ? 't' : 's');
      }
      rows.push(row);
    }
  };
  const byMethod = latestByMethod(day);
  const methods = [...byMethod.values()];
  // % que le dio cada método a cada pick (estadístico y red neuronal; null si no la mandó).
  const probs = new Map();
  const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);
  const SLOT = { estadistico: 0, red_neuronal: 1 };
  for (const [m, lists] of byMethod) {
    for (const p of lists.picks.values()) {
      const k = `${p.eventId}|${p.market}|${p.sel}|${p.line}`;
      if (!probs.has(k)) probs.set(k, [null, null]);
      if (SLOT[m] != null) probs.get(k)[SLOT[m]] = r3(p.p);
    }
  }
  add('picks', methods.flatMap((m) => [...m.picks.values()]), (b) => [null, null, ...(probs.get(`${b.eventId}|${b.market}|${b.sel}|${b.line}`) || [null, null])]);
  add('valor', methods.flatMap((m) => [...m.valuePicks.values()]));
  // Errores de cuota: los de todas las combinaciones con el lugar Todos; los días sin
  // ellas (antes del 23/10), los guardados con la combinación elegida (lugar Todos).
  const grid = (day.erroresGrid || []).map((e) => ({ ...e, all: Object.keys(e.combos || {}).filter((id) => id.startsWith('all|')) })).filter((e) => e.all.length);
  const errores = grid.length ? grid : (day.errores || []).filter((e) => (e.settings?.venue || 'all') === 'all');
  add('errores', errores, (e) => (e.all ? [new Set(e.all.map((id) => id.split('|')[1])).size, new Set(e.all.map((id) => id.split('|')[2])).size] : []));
  return { v: CORE_VERSION, sig: coreSig(summary), leagues, rows, pl: corePlayers(day, events, leagueOf) };
}

// Sección Jugadores de Core: los Más/Menos de jugador del día de todo el historial, sin los
// filtros de las demás secciones: los de cada análisis del día (también los que reemplazó
// un análisis posterior), con cualquier cuota, y los errores de cuota de cualquier lugar.
// Cada apuesta (origen, partido, mercado, lado y línea) una vez: la que tiene resultado o la
// primera. Con el promedio del jugador en esa estadística en sus últimos 10 partidos (de
// los factores del pick, si no del error de cuota con últimos 10) y el partido.
// → { m: [partidos], t: [equipos], rows: [[origen, deporte, partido, mercado, lado, línea,
// resultado, cuota, liga, promedio, partidos del promedio (null si son 10), índice del
// partido en m, posición, índice del equipo del jugador en t (null si no se sabe)]] }.
const PL_AVG = /^.+? \(.+?\): (-?[\d.]+) .+? por partido en sus últimos (\d+)\b/;
export function corePlayers(day, events = {}, leagueOf = () => null) {
  const info = dayPlayers(day);
  const avgs = new Map();
  const setAvg = (b, x, rank, n = 10) => {
    if (!Number.isFinite(x)) return;
    const k = `${b.eventId}|${b.market}`;
    const old = avgs.get(k);
    if (!old || rank < old.rank) avgs.set(k, { x: Math.round(x * 100) / 100, n, rank });
  };
  const findAvg = (b) => {
    for (const f of b.factors || []) {
      const m = PL_AVG.exec(String(f));
      if (m) return setAvg(b, Number(m[1]), 0, Number(m[2]));
    }
    if (b.settings?.n === 10 && Number.isFinite(b.avg)) return setAvg(b, b.avg, 1);
    const c = Object.entries(b.combos || {}).find(([id]) => id.split('|')[1] === '10');
    if (c) setAvg(b, c[1][0], 2);
  };
  const seen = new Map();
  const take = (origin, list) => {
    for (const b of list || []) {
      if (!isPlayerMarket(b.market)) continue;
      findAvg(b);
      const k = `${origin}|${b.eventId}|${b.market}|${b.sel}|${b.line}`;
      const old = seen.get(k);
      if (old && (resolvedStatus(old.b.status || 'pending') || !resolvedStatus(b.status || 'pending'))) continue;
      seen.set(k, { origin, b });
    }
  };
  for (const a of shownAnalyses(day)) {
    take('picks', a.picks);
    take('valor', a.valuePicks);
  }
  take('errores', [...(day.errores || []), ...(day.erroresGrid || [])]);
  const m = [];
  const mIdx = new Map();
  const matchOf = (b) => {
    const name = b.match || (events[b.eventId] ? `${events[b.eventId].home} vs ${events[b.eventId].away}` : '');
    if (!mIdx.has(name)) (mIdx.set(name, m.length), m.push(name));
    return mIdx.get(name);
  };
  const t = [];
  const tIdx = new Map();
  const teamOf = (b) => {
    const name = b.pl?.team || info(b)?.team;
    if (!name) return null;
    if (!tIdx.has(name)) (tIdx.set(name, t.length), t.push(name));
    return tIdx.get(name);
  };
  const rows = [];
  for (const { origin, b } of seen.values()) {
    const sport = CORE_SPORTS.indexOf(b.sport);
    if (sport < 0) continue;
    const avg = avgs.get(`${b.eventId}|${b.market}`);
    rows.push([CORE_ORIGINS.indexOf(origin), sport, b.eventId, b.market, b.sel, b.line ?? null, CORE_STATUS[b.status] || 'p', Number.isFinite(b.odds) ? b.odds : null, leagueOf(b.eventId), avg?.x ?? null, avg && avg.n !== 10 ? avg.n : null, matchOf(b), b.pl?.pos || info(b)?.pos || null, teamOf(b)]);
  }
  return { m, t, rows };
}

// Guarda las listas de Core de esos días ({ fecha: lista }), un archivo por mes.
export async function saveCore(entries) {
  for (const [month, dates] of groupBy(Object.keys(entries), (d) => d.slice(0, 7))) {
    await store.update(
      corePath(month),
      (old) => {
        const file = old?.days ? old : { days: {} };
        for (const d of dates) file.days[d] = entries[d];
        return file;
      },
      `Core: listas de ${month}`,
    );
  }
}

// Totales de los días desde `from` (fecha; sin `from`, todos): por método (con sus
// niveles y combinadas), en conjunto, errores de cuota (también los de cada
// combinación de lugar, partidos y exigencia), Random Bets y tipo de mercado.
export function totals(index, { from = null } = {}) {
  const out = { all: emptyStats(), byLevel: {}, byMethod: {}, combos: emptyStats(), methods: {}, errores: { ...emptyStats(), bySport: {} }, erroresGrid: {}, random: { ...emptyStats(), bySport: {}, byKind: {} }, byMarket: {}, byMarketErrores: {}, byMarketFrom: {}, selector: Object.fromEntries(SELECTOR_SECTIONS.map(([id]) => [id, selectorStats([], id)])) };
  const add = (a, b) => {
    for (const k of Object.keys(emptyStats())) a[k] += b[k] || 0;
  };
  for (const [date, s] of Object.entries(index.days || {})) {
    if (from && date < from) continue;
    add(out.all, s);
    add(out.combos, s.combos || {});
    add(out.errores, s.errores || {});
    for (const [k, v] of Object.entries(s.errores?.bySport || {})) add((out.errores.bySport[k] ||= emptyStats()), v);
    for (const [id, c] of Object.entries(s.erroresGrid || {})) {
      const t = (out.erroresGrid[id] ||= { ...emptyStats(), bySport: {} });
      add(t, c);
      for (const [k, v] of Object.entries(c.bySport || {})) add((t.bySport[k] ||= emptyStats()), v);
    }
    add(out.random, s.random || {});
    for (const [k, v] of Object.entries(s.random?.bySport || {})) add((out.random.bySport[k] ||= emptyStats()), v);
    // Resúmenes de antes de los sorteos por vista: todos son del general.
    for (const [k, v] of Object.entries(s.random?.byKind || (s.random?.n ? { general: s.random } : {}))) add((out.random.byKind[k] ||= emptyStats()), v);
    for (const [k, v] of Object.entries(s.byMarket || {})) add((out.byMarket[k] ||= emptyStats()), v);
    for (const [k, v] of Object.entries(s.byMarketErrores || {})) add((out.byMarketErrores[k] ||= emptyStats()), v);
    for (const [m, types] of Object.entries(s.byMarketFrom || {})) for (const [k, v] of Object.entries(types)) add(((out.byMarketFrom[m] ||= {})[k] ||= emptyStats()), v);
    for (const [k, v] of Object.entries(s.byLevel || {})) add((out.byLevel[k] ||= emptyStats()), v);
    for (const [k, v] of Object.entries(s.byMethod || {})) add((out.byMethod[k] ||= emptyStats()), v);
    for (const [id] of SELECTOR_SECTIONS) for (const kind of Object.keys(out.selector[id])) add(out.selector[id][kind], s.selector?.[id]?.[kind] || {});
    for (const [method, m] of Object.entries(s.methods || {})) {
      const t = (out.methods[method] ||= methodStats());
      add(t, m);
      add(t.combos, m.combos || {});
      add(t.valor, m.valor || {});
      add(t.valorCombos, m.valorCombos || {});
      for (const [k, v] of Object.entries(m.byLevel || {})) add((t.byLevel[k] ||= emptyStats()), v);
    }
  }
  return out;
}

export const emptyMethodStats = methodStats;

export const hitRate = (s) => (s.won + s.lost ? s.won / (s.won + s.lost) : null);
export const roi = (s) => (s.staked ? s.profit / s.staked : null);
export { LEVELS };

// ---- Actualizar resultados ----

// Estado de una apuesta con el resultado; si el partido terminó pero no hay
// datos para esa apuesta (p. ej. sin estadísticas de córners), se anula
// pasado el plazo.
// Resultado con las estadísticas de los jugadores (de un partido terminado) en su
// registro. Sin marcador conocido el partido no se da por terminado: así solo se
// liquidan las de jugador y las demás esperan su resultado. Sin registro completo se
// arma con lo publicado (marcador por cuartos incluido): así también se liquidan el
// 1.er tiempo y los cuartos.
export function withPlayers(res = {}, players, sport, boxScore = null) {
  const score = res.score || boxScore || null;
  const final = score ? [score.home, score.away] : null;
  const base = res.record || recordFromResult(res, sport) || { sport };
  return {
    ...res,
    score,
    ...(score ? { state: res.state || 'finalizado' } : {}),
    record: { ...base, state: 'finalizado', ...(final && !base.final ? { final } : {}), players },
  };
}

// Resultado de una fila para la red: 1 ganó, 0 perdió, 0.75 / 0.25 medias apuestas;
// -1 nula (la red no la usa).
export const yOf = (status) => ({ won: 1, lost: 0, half_won: 0.75, half_lost: 0.25 })[status] ?? -1;

export function legStatus(leg, res, now) {
  const status = settle(leg, { ...res, final: now - leg.start > CANCEL_FINAL_MS }, leg.sport);
  if (status) return { status };
  if (res?.state === 'finalizado' && now - leg.start > NO_DATA_MS) return { status: 'void', noData: true };
  return null;
}

function resolveLeg(leg, results, now) {
  if (leg.status !== 'pending') return false;
  const res = results[leg.eventId];
  if (!res) return false;
  const r = legStatus(leg, res, now);
  if (!r) return false;
  leg.status = r.status;
  if (r.noData) leg.noData = true;
  leg.score = res.score;
  // Lo que salió de verdad (puntos del jugador, córners...), para ver por cuánto falló.
  const real = amountOf(leg.market, recordFromResult(res, leg.sport));
  if (Number.isFinite(real)) leg.real = real;
  return true;
}

// Liquida las apuestas pendientes de un día (picks, patas de combinadas, errores de
// cuota y sorteos) con los resultados: { resolved, changed }.
function settleDay(day, results, now) {
  let resolved = 0;
  let changed = false;
  for (const a of day.analyses || []) {
    for (const p of [...a.picks, ...(a.valuePicks || [])]) if (resolveLeg(p, results, now)) (resolved++, (changed = true));
    for (const k of [...(a.combos || []), ...(a.valueCombos || [])]) {
      for (const l of k.legs) if (resolveLeg(l, results, now)) changed = true;
      const st = comboStatus(k);
      if (st !== k.status) {
        k.status = st;
        k.odds = st === 'pending' ? k.odds : comboOdds(k);
        changed = true;
      }
    }
  }
  for (const e of [...(day.errores || []), ...(day.erroresGrid || [])]) if (resolveLeg(e, results, now)) (resolved++, (changed = true));
  for (const b of randomBetsOf(day)) if (resolveLeg(b, results, now)) (resolved++, (changed = true));
  for (const b of selectorBetsOf(day)) if (resolveLeg(b, results, now)) changed = true; // copias de picks: ya contados
  return { resolved, changed };
}

// Combinada: perdida si falla una; las medias apuestas multiplican su parte
// (media ganada: (cuota + 1) / 2; media perdida: 1/2).
export function comboStatus(combo) {
  const st = combo.legs.map((l) => l.status);
  if (st.includes('lost')) return 'lost';
  if (st.includes('pending')) return 'pending';
  return st.some((x) => x === 'won' || x === 'half_won' || x === 'half_lost') ? 'won' : 'void';
}

// Cuota final de la combinada: sin las anuladas y con las medias apuestas.
export function comboOdds(combo) {
  return combo.legs.reduce((x, l) => {
    if (l.status === 'void') return x;
    if (l.status === 'half_won') return (x * (l.price + 1)) / 2;
    if (l.status === 'half_lost') return x / 2;
    return x * l.price;
  }, 1);
}

const monthsBack = (n) => {
  const out = [];
  let d = limaToday();
  for (let i = 0; i < n; i++) {
    out.push(d.slice(0, 7));
    d = addDays(`${d.slice(0, 7)}-01`, -1);
  }
  return out;
};

// Apuestas de un día: picks y patas de combinadas de cada análisis, los errores de
// cuota (los elegidos y los de las 18 combinaciones) y las de los sorteos de Random Bets.
const legsOfDay = (day) => [
  ...day.analyses.flatMap((a) => [...a.picks, ...(a.combos || []).flatMap((k) => k.legs), ...(a.valuePicks || []), ...(a.valueCombos || []).flatMap((k) => k.legs)]),
  ...(day.errores || []),
  ...(day.erroresGrid || []),
  ...randomBetsOf(day),
  ...selectorBetsOf(day),
];

export async function updateResults({ onProgress = () => {} } = {}) {
  const now = Date.now();
  const today = limaToday();
  const index = await loadIndex();
  let skipped = 0; // partidos de Sofascore sin la extensión
  const due = (x) => x.status === 'pending' && x.start < now - GRACE_MS;

  onProgress('Buscando apuestas pendientes', 0.05);
  const dayFiles = [];
  const ids = new Set();
  const urls = {}; // para leer la página del partido si el API de Sofascore no responde
  const note = (x) => x.url && (urls[x.eventId] = x.url);
  for (const date of Object.keys(index.days).filter((d) => d <= today && index.days[d].pendingAll > 0)) {
    const day = await store.read(dayPath(date));
    if (!day) continue;
    dayFiles.push(day);
    for (const leg of legsOfDay(day)) {
      if (!due(leg)) continue;
      ids.add(leg.eventId);
      note(leg);
    }
  }
  const rowFiles = [];
  for (const month of monthsBack(2)) {
    const file = await readRows(month);
    if (!file) continue;
    const all = file.rows.length;
    file.rows = currentRows(file.rows);
    rowFiles.push({ month, file, pruned: file.rows.length !== all });
    for (const r of file.rows) {
      if (r.y != null || r.start >= now - GRACE_MS) continue;
      ids.add(r.eventId);
      note(r);
    }
  }

  const results = {};
  const fsRecords = {}; // registros de Flashscore de partidos de Sofascore
  const list = [...ids];
  // Partidos con apuestas que necesitan estadísticas o incidencias, y su deporte.
  const detailIds = new Set();
  const sports = new Map();
  for (const day of dayFiles)
    for (const leg of legsOfDay(day)) {
      sports.set(leg.eventId, leg.sport);
      if (due(leg) && needsRecord(leg.market)) detailIds.add(leg.eventId);
    }
  for (const { file } of rowFiles) for (const r of file.rows) if (r.y == null && needsRecord(r.market)) (detailIds.add(r.eventId), sports.set(r.eventId, r.sport));
  // Partidos con apuestas de jugador (necesitan las estadísticas de cada jugador)
  // y el resumen guardado de cada partido (liga, país, equipos) para buscarlos.
  const playerIds = new Set();
  // Campos de jugador que necesitan las apuestas pendientes de cada partido (p. ej. fga para pl_fga).
  const playerFields = new Map();
  const needFields = (id, market) => {
    const set = playerFields.get(id) || new Set();
    for (const f of playerFieldsOf(market)) set.add(f);
    playerFields.set(id, set);
  };
  const eventInfo = new Map();
  for (const day of dayFiles) {
    for (const a of day.analyses) for (const [id, e] of Object.entries(a.events || {})) eventInfo.set(String(id), e);
    for (const leg of legsOfDay(day)) if (due(leg) && isPlayerMarket(leg.market)) (playerIds.add(leg.eventId), needFields(leg.eventId, leg.market));
  }
  for (const { file } of rowFiles) for (const r of file.rows) if (r.y == null && isPlayerMarket(r.market) && r.start < now - GRACE_MS) (playerIds.add(r.eventId), needFields(r.eventId, r.market));

  // Liga de ESPN (NBA, WNBA) del partido: sus jugadores se liquidan con ESPN.
  const espnLeague = (id) => {
    const info = eventInfo.get(String(id));
    return info ? basketballLeague({ tournament: { name: info.league }, category: { name: info.country } }) : null;
  };
  // Agrega las estadísticas de los jugadores (de un partido terminado) al
  // registro. Sin marcador conocido el partido no se da por terminado: así solo
  // se liquidan las de jugador y las demás esperan su resultado.
  const attachPlayers = (id, players, boxScore = null) => (results[id] = withPlayers(results[id], players, sports.get(id), boxScore));
  // Partidos automáticos (Flashscore): resultados publicados cada 8 horas.
  const auto = list.filter(provider.isAuto);
  const starts = new Map();
  for (const day of dayFiles) for (const leg of legsOfDay(day)) starts.set(leg.eventId, leg.start);
  for (const { file } of rowFiles) for (const r of file.rows) starts.set(r.eventId, r.start);
  const dates = new Set(auto.filter((id) => Number.isFinite(starts.get(id))).flatMap((id) => [limaDateOf(starts.get(id)), limaDateOf(starts.get(id) + 86400000)]));
  if (auto.length) onProgress('Resultados publicados', 0.1);
  // Los partidos de Sofascore también pueden tener el registro de Flashscore
  // (GitHub Actions los cruza por nombre).
  const sofa = list.filter((id) => !provider.isAuto(id));
  for (const id of sofa) if (Number.isFinite(starts.get(id))) [0, 1].forEach((d) => dates.add(limaDateOf(starts.get(id) + d * 86400000)));
  for (const date of dates) {
    const published = await provider.loadResults(date, { force: true });
    for (const id of list) {
      const p = published[id];
      if (!p) continue;
      if (provider.isAuto(id)) {
        if (results[id]?.state !== 'finalizado') results[id] = p;
      } else if (p.record) fsRecords[id] ||= { ...p.record, state: p.state };
    }
  }
  // Partidos de Sofascore: con la extensión (y sus estadísticas e incidencias
  // si alguna apuesta las necesita).
  if (sofa.length && !ext.available()) skipped = sofa.filter((id) => !fsRecords[id]).length;
  for (let i = 0; ext.available() && i < sofa.length; i += 10) {
    onProgress(`Sofascore: resultados ${Math.min(i + 10, sofa.length)} de ${sofa.length}`, 0.1 + (0.6 * i) / Math.max(1, sofa.length));
    const chunk = sofa.slice(i, i + 10);
    const detail = chunk.filter((id) => detailIds.has(id));
    const players = chunk.filter((id) => playerIds.has(id) && !espnLeague(id));
    const r = await ext.call('sofascore', 'getEventResults', { ids: chunk, urls: Object.fromEntries(chunk.map((id) => [id, urls[id]])), detail, players }, { timeout: 300000 });
    for (const [id, res] of Object.entries(r.items || {})) {
      const { raw, players: box, ...rest } = res;
      results[id] = rest;
      if (raw) results[id].record = recordFromSofascore({ sport: sports.get(id), ...raw });
      if (box && rest.state === 'finalizado') attachPlayers(id, box);
    }
  }
  // Con la extensión: registros de Flashscore de los partidos de Sofascore que
  // los necesitan y que GitHub Actions no publicó (historial solo en el navegador).
  if (ext.available()) {
    const legs = [];
    for (const day of dayFiles) for (const leg of legsOfDay(day)) if (due(leg) && !provider.isAuto(leg.eventId) && detailIds.has(leg.eventId) && !fsRecords[leg.eventId]) legs.push(leg);
    if (legs.length) {
      onProgress('Flashscore: estadísticas de los partidos', 0.72);
      for (const [id, rec] of await flashscoreRecords(legs)) fsRecords[id] = rec;
    }
  }
  // Sofascore + Flashscore: se juntan los dos registros del partido.
  for (const id of sofa) {
    if (!fsRecords[id]) continue;
    const res = results[id] || { state: fsRecords[id].state, score: null };
    const fsRec = { ...fsRecords[id], state: res.state === 'finalizado' ? 'finalizado' : fsRecords[id].state };
    results[id] = { ...res, state: res.state || fsRec.state, record: mergeRecords(res.record || null, fsRec) };
    if (!results[id].record.final && res.score) results[id].record.final = [res.score.home, res.score.away];
  }
  // NBA y WNBA: estadísticas de los jugadores de ESPN (con la extensión) si no
  // vinieron en lo publicado por GitHub Actions (a Sofascore no se le piden: el
  // modelo de estas ligas usa los partidos de ESPN).
  if (ext.available()) {
    for (const id of playerIds) {
      if (hasPlayerFields(results[id]?.record?.players, playerFields.get(id))) continue;
      const league = espnLeague(id);
      if (!league) continue;
      const info = eventInfo.get(String(id));
      try {
        const box = await ext.call('espn', 'getBoxScore', { league, home: info.home, away: info.away, start: info.start }, { timeout: 60000 });
        if (box?.state === 'finalizado' && box.players) attachPlayers(id, box.players, box.score);
      } catch {
        // se reintenta en la próxima actualización
      }
    }
  }

  onProgress('Liquidando apuestas', 0.75);
  // Se liquida sobre lo último guardado de cada archivo (mientras se buscaban los
  // resultados otro dispositivo pudo guardar un análisis o un sorteo en ese día).
  let resolved = 0;
  const changedDays = [];
  for (const { date } of dayFiles) {
    let settled = { resolved: 0, changed: false };
    const saved = await store.update(
      dayPath(date),
      (day) => {
        settled = day ? settleDay(day, results, now) : { resolved: 0, changed: false };
        return settled.changed ? day : undefined;
      },
      `Historial: resultados del ${date}`,
    );
    resolved += settled.resolved;
    if (settled.changed) changedDays.push(saved);
  }
  let newRows = 0;
  for (const { month, pruned } of rowFiles) {
    let n = 0;
    await store.update(
      rowsPath(month),
      (old) => {
        const file = checkRows(old, month);
        if (!file) return undefined;
        const all = file.rows.length;
        file.rows = currentRows(file.rows);
        n = 0;
        for (const r of file.rows) {
          if (r.y != null) continue;
          const res = results[r.eventId];
          if (!res) continue;
          const st = legStatus(r, res, now);
          if (!st) continue;
          // Media ganada/perdida: 0.75 / 0.25 (la red aprende la probabilidad de ganar).
          r.y = yOf(st.status);
          n++;
        }
        return n || pruned || file.rows.length !== all ? file : undefined;
      },
      `Entrenamiento: resultados de ${month}`,
    );
    newRows += n;
  }
  if (changedDays.length) await refreshIndex(changedDays);
  // Las redes las reentrena GitHub Actions (scripts/historico/entrenar.mjs) con
  // estos resultados y los partidos históricos.
  onProgress('Listo', 1);
  return { checked: list.length, resolved, newRows, skipped };
}

// ---- Selector ----

// Apuestas que el Selector eligió de los picks de cada análisis (selector.js arma las
// reglas con Core y elige). Se guardan en el día, aparte en General y Por línea, como
// copias de los picks (se liquidan igual). Una inversa ("elegir inversa") guarda la
// apuesta original: acierta si la original pierde y se paga a invOdds, la cuota del
// lado contrario en Apuesta Total al momento del análisis (sin ella, cuenta en los
// aciertos pero no en la ganancia).
export const SELECTOR_SECTIONS = [
  ['calibradas', 'Calibradas NBA'],
  ['general', 'General'],
  ['linea', 'Por línea'],
  ['especial', 'Especial NBA'],
  ['jugadores', 'Jugadores'],
  ['jugadores5', 'Jugadores (últimos 5)'],
];
const INVERSE_STATUS = { won: 'lost', lost: 'won', half_won: 'half_lost', half_lost: 'half_won', void: 'void', pending: 'pending' };
// Resultado de lo que se apuesta: el de la original o, en una inversa, el contrario.
export const selectorStatus = (b) => (b?.inv ? INVERSE_STATUS[b.status] || 'pending' : b?.status);
export const selectorBetsOf = (day) => SELECTOR_SECTIONS.flatMap(([id]) => day?.selector?.[id] || []);
export const selectorKey = (b) => `${b.eventId}|${b.market}|${b.sel}|${b.line}`;

// Secciones con su propio modelo (los demás salen de Core): guardan la probabilidad (p) y
// la de la casa (q), y no tienen inversas.
export const isModelSection = (id) => id === 'calibradas' || id === 'especial';
// Grupos de cada sección: Elegir y Elegir inversa; en Especial NBA, la principal de cada
// jugador y las otras del mismo jugador (suelen ganar o perder juntas); en Calibradas NBA,
// por probabilidad.
export const CAL_HIGH = 0.75;
export const selectorKinds = (section) =>
  section === 'especial'
    ? [
        ['principal', 'Principales'],
        ['otra', 'Otras del mismo jugador'],
      ]
    : section === 'calibradas'
      ? [
          ['alta', '75% o más'],
          ['media', '70 a 75%'],
        ]
      : [
          ['elegir', 'Elegir'],
          ['inversa', 'Elegir inversa'],
        ];

// Destacadas del Selector de Jugadores (básquet): triples, rebotes + asistencias y puntos +
// rebotes. Del 19/11 al 22/12 acertaron 179 de 297 (60 %, ROI +4 %) y las demás 181 de 344
// (53 %, ROI -10 %). Se eligieron mirando esos días y una diferencia así sale por azar
// cerca de 4 de cada 10 veces: lo que vale para medirlas es desde HIGHLIGHT_SINCE.
export const HIGHLIGHT_STATS = new Set(['3pm', 'ra', 'pr']);
export const HIGHLIGHT_NAMES = 'triples, rebotes + asistencias y puntos + rebotes';
export const HIGHLIGHT_SINCE = '2026-12-23';
export const HIGHLIGHT_KINDS = [
  ['destacadas', '★ Destacadas'],
  ['demas', 'Las demás'],
];
export const isPlayerSection = (id) => id === 'jugadores' || id === 'jugadores5';
export const isHighlight = (b) => b?.sport === 'basketball' && HIGHLIGHT_STATS.has(/^OU\.pl_([^#]+)#/.exec(b.market || '')?.[1]);

export const selectorKindOf = (b, section) => (section === 'especial' ? (b.main ? 'principal' : 'otra') : section === 'calibradas' ? (b.p >= CAL_HIGH ? 'alta' : 'media') : b.inv ? 'inversa' : 'elegir');

// Resultados de una lista del Selector: { elegir, inversa } por separado (en las secciones
// con su propio modelo, los grupos de selectorKinds), a 1 u cada una.
// En las secciones de jugadores, además { destacadas, demas }: las mismas apuestas
// repartidas por estadística (isHighlight), sin sumarlas otra vez al total.
export function selectorStats(bets = [], section = 'general') {
  const stars = isPlayerSection(section) ? HIGHLIGHT_KINDS : [];
  const out = Object.fromEntries([...selectorKinds(section), ...stars].map(([id]) => [id, emptyStats()]));
  const put = (s, b) => {
    const status = selectorStatus(b);
    const odds = b.inv ? b.invOdds : b.odds;
    if (Number.isFinite(odds) || status === 'pending' || status === 'void') addResult(s, status, odds);
    else {
      // Inversa sin la cuota del otro lado: acierto o fallo, sin ganancia.
      s.n++;
      if (status === 'won' || status === 'half_won') s.won++;
      else s.lost++;
    }
  };
  for (const b of bets) {
    put(out[selectorKindOf(b, section)], b);
    if (stars.length) put(out[isHighlight(b) ? 'destacadas' : 'demas'], b);
  }
  return out;
}

// Une lo guardado con lo nuevo de cada sección: una apuesta (partido, mercado, lado y
// línea) una vez; se queda la primera (con la regla y el % de ese momento).
export function mergeSelector(old = {}, add = {}) {
  const out = { ...(old || {}) };
  for (const [id] of SELECTOR_SECTIONS) {
    const list = [...(out[id] || [])];
    const have = new Set(list.map(selectorKey));
    // Especial NBA: con otro análisis del mismo día, cada jugador sigue con una sola principal.
    const player = (b) => `${b.eventId}|${playerOf(b.market)}`;
    const mains = new Set(list.filter((b) => b.main).map(player));
    for (const b of add?.[id] || []) {
      if (have.has(selectorKey(b))) continue;
      // Calibradas NBA: hasta CAL_TOP por día y una por jugador en cada partido.
      if (id === 'calibradas' && (list.length >= CAL_TOP || list.some((x) => player(x) === player(b)))) continue;
      list.push(b.main && mains.has(player(b)) ? { ...b, main: false } : b);
      have.add(selectorKey(b));
    }
    if (list.length) out[id] = list;
  }
  return out;
}

// ---- Random Bets ----

// Tipos de sorteo: el general (Random Bets, todo lo del día) y el de cada vista del
// detalle de cada día, con lo elegido en ella (scope: { view, sport, level, method,
// type, combo }). "vs" ya no existe como vista; queda para nombrar sus sorteos guardados.
export const RANDOM_ORIGINS = { estadistico: 'Estadístico', red_neuronal: 'Red neuronal', errores: 'Error de cuota' };
export const DRAW_KINDS = { general: 'General', ambos: 'Ambos', estadistico: 'Estadístico', red_neuronal: 'Red neuronal', nivel: 'Nivel de confianza', vs: 'vs', mercado: 'Por tipo de mercado', errores: 'Errores de cuota' };
export const drawKind = (r) => (DRAW_KINDS[r?.scope?.view] ? r.scope.view : 'general');
// Nivel de un sorteo: 'todos', 'sinbaja' o uno de LEVELS.
export const DRAW_LEVELS = [['todos', 'Todos los niveles'], ['sinbaja', 'Sin Baja'], ...LEVELS.map((l) => [l.id, l.name])];
const levelOk = (level, want = 'todos') => want === 'todos' || (want === 'sinbaja' ? level !== 'baja' : level === want);
const LEVEL_OF_DRAW = Object.fromEntries(DRAW_LEVELS);
const SIDE_OF_DRAW = { todos: 'Todos los lados', over: 'Más', under: 'Menos', yes: 'Sí', no: 'No', home: 'Local', away: 'Visita' };

// Lo elegido en un sorteo, para verlo en Random Bets: "Errores de cuota · Últimos 10 · Media · Todos".
export function drawLabel(scope) {
  const view = DRAW_KINDS[scope?.view] ? scope.view : 'general';
  const sport = scope?.sport && scope.sport !== 'todos' ? [sportOf(scope.sport).name] : [];
  const method = scope?.method ? [METHOD_NAME[scope.method] ? METHOD_NAME[scope.method][0].toUpperCase() + METHOD_NAME[scope.method].slice(1) : scope.method] : [];
  const parts = {
    general: [],
    ambos: [LEVEL_OF_DRAW[scope?.level || 'todos'], ...sport],
    estadistico: [LEVEL_OF_DRAW[scope?.level || 'todos'], ...sport],
    red_neuronal: [LEVEL_OF_DRAW[scope?.level || 'todos'], ...sport],
    nivel: [...method, LEVEL_OF_DRAW[scope?.level || 'todos']],
    vs: [...method, SIDE_OF_DRAW[scope?.side || 'todos'], LEVEL_OF_DRAW[scope?.level || 'todos'], ...sport],
    mercado: scope?.type ? [`${sportOf(marketTypeOfKey(scope.type).sport).name}: ${marketTypeOfKey(scope.type).name}`] : [],
    errores: (() => {
      const [venue, n, level] = String(scope?.combo || '').split('|');
      return [`Últimos ${n}`, `Exigencia ${ERROR_LEVELS[level]?.name || level}`, `Lugar: ${VENUE_NAMES[venue] || venue}`, ...sport];
    })(),
  }[view];
  return [DRAW_KINDS[view], ...parts.filter(Boolean)].join(' · ');
}

// Apuestas del día que se pueden sortear, pendientes y de partidos que todavía no
// empiezan. Sin scope (el general): los picks de cada método (lo último de cada
// mercado, de todos los niveles) y los errores de cuota. Con scope, las de la vista:
// los picks de un método o de los dos (con su nivel, deporte o tipo de mercado),
// los de un tipo de mercado (también errores de cuota) o los errores de cuota de una de
// las 18 combinaciones. Una vez cada una: si dos métodos (o un método y un error de
// cuota) mandaron la misma, cuenta una vez, con la mejor cuota y de dónde salió.
export function randomPool(day, now = Date.now(), scope = null) {
  const view = DRAW_KINDS[scope?.view] ? scope.view : 'general';
  const sport = scope?.sport || 'todos';
  const pool = new Map();
  const add = (b, from) => {
    // Sin las de cuota menor a 1.5 (no cuentan en las estadísticas).
    if (!b || b.status !== 'pending' || !(b.start > now) || !(b.odds > 1) || lowOdds(b)) return;
    if (sport !== 'todos' && b.sport !== sport) return;
    const key = `${b.eventId}|${b.market}|${b.sel}|${b.line}`;
    const old = pool.get(key);
    if (old) {
      if (!old.from.includes(from)) old.from.push(from);
      if (b.odds > old.odds) Object.assign(old, { odds: b.odds, source: b.source });
      return;
    }
    pool.set(key, {
      key: b.key || `${b.market}|${b.sel}|${b.line}`,
      eventId: b.eventId,
      sport: b.sport,
      start: b.start,
      match: b.match,
      url: b.url || null,
      ...(b.fsId ? { fsId: b.fsId } : {}),
      market: b.market,
      sel: b.sel,
      line: b.line,
      label: b.label,
      ...(b.pl ? { pl: b.pl } : {}),
      status: 'pending',
      odds: b.odds,
      source: b.source,
      from: [from],
    });
  };
  const ofType = (b) => marketTypeOf(b.sport, b.market).key === scope.type;
  if (view === 'errores') {
    for (const e of day?.erroresGrid || []) if (e.combos?.[scope.combo]) add(e, 'errores');
    return [...pool.values()];
  }
  const only = SHOWN_METHODS.includes(view) ? view : view === 'nivel' ? scope.method : null;
  for (const [method, { picks }] of latestByMethod(day || {})) {
    if (only && method !== only) continue;
    for (const p of picks.values()) {
      if (!levelOk(p.level, scope?.level)) continue;
      if (view === 'mercado' && !ofType(p)) continue;
      add(p, method);
    }
  }
  if (view === 'general' || view === 'mercado') for (const e of day?.errores || []) if (view === 'general' || ofType(e)) add(e, 'errores');
  return [...pool.values()];
}

// Entero al azar en [0, n) con el generador criptográfico del navegador (no
// Math.random): los valores del final que harían más probable a unos que a otros se
// descartan y se vuelve a sacar.
export function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  let x;
  do x = crypto.getRandomValues(buf)[0];
  while (x >= limit);
  return x % n;
}

// Sorteo de `n` apuestas: cada mercado de cada partido tiene la misma probabilidad
// de salir. Se barajan los mercados (Fisher-Yates) y de cada uno de los primeros `n`
// sale una de las opciones que mandaron los análisis, también al azar: así no salen dos
// del mismo mercado (serían el otro lado o la otra línea de la misma apuesta).
export function drawRandom(pool, n, rand = randomInt) {
  const markets = [...groupBy(pool, (b) => `${b.eventId}|${b.market}`).values()];
  for (let i = markets.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [markets[i], markets[j]] = [markets[j], markets[i]];
  }
  return markets.slice(0, n).map((options) => {
    const b = options[options.length > 1 ? rand(options.length) : 0];
    return { ...b, from: [...b.from] };
  });
}

// Sortea y guarda en el historial del día: { day, draw, pool } (draw null si no hay
// apuestas por jugar). Cada sorteo queda aparte, con cuántas se pidieron y entre
// cuántas, y, si es el de una vista del detalle, lo que se eligió (scope y label).
export async function saveRandomDraw(date, n, { now = Date.now(), rand = randomInt, scope = null } = {}) {
  let draw = null;
  let size = 0;
  // Se sortea sobre lo último guardado del día (si cambió mientras tanto, se vuelve a sortear).
  const day = await store.update(
    dayPath(date),
    (old) => {
      const pool = randomPool(old, now, scope);
      size = pool.length;
      const tag = scope ? { scope, label: drawLabel(scope) } : {};
      draw = pool.length ? { id: `rb-${now.toString(36)}-${rand(1e6).toString(36)}`, created: new Date(now).toISOString(), asked: n, pool: pool.length, ...tag, bets: drawRandom(pool, n, rand) } : null;
      if (!draw) return undefined;
      old.random = [...(old.random || []), draw];
      return old;
    },
    `Historial: Random Bets del ${date}`,
  );
  if (draw) await refreshIndex([day]);
  return { day, draw, pool: size };
}

// ---- Redes especializadas ----

// Las redes que entrena GitHub Actions (lunes, miércoles y viernes; docs/data/modelo/redes.json). En
// modo local (solo el navegador) se usan las publicadas en la página.
export async function loadNetwork() {
  const json = store.getMode() === 'local' ? (await store.readPublished(MODEL)) ?? (await store.read(MODEL).catch(() => null)) : await store.read(MODEL).catch(() => null);
  return NetworkSet.fromJSON(json);
}

// Calibración de los mercados sin calibrar con el archivo diario (la escribe el flujo
// "Archivo diario"): la publicada en la página o, si no, la del repositorio.
export async function loadCalibration() {
  const json = (await store.readPublished(CALIBRATION_FILE)) ?? (await store.read(CALIBRATION_FILE).catch(() => null));
  setCalibration(json);
  return json;
}

// Datos del día de jugadores y equipos (los escribe el flujo "Archivo diario") y árboles de
// un modelo. Si lo publicado tiene más de un día, se lee el repositorio.
async function loadTrees(files, now) {
  const read = (path) => store.read(path).catch(() => null);
  const [published, trees] = await Promise.all(files.map((path) => store.readPublished(path)));
  const old = !published || now - Date.parse(published.generado) > 26 * 36e5;
  const fresh = old ? await read(files[0]) : null;
  const state = Date.parse(fresh?.generado) > (Date.parse(published?.generado) || 0) ? fresh : published;
  return { state, model: trees ?? (await read(files[1])) };
}
export const loadEspecial = (now = Date.now()) => loadTrees(ESPECIAL_FILES, now);

// Calibradas NBA: lo mismo y el parte de lesionados de ESPN de ahora (null si no se pudo leer).
export async function loadCalibradas(now = Date.now()) {
  const injuries = fetch(ESPN_INJURIES, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(10000) })
    .then((r) => (r.ok ? r.json() : null))
    .then((json) => (json?.injuries?.length ? parseInjuries(json) : null))
    .catch(() => null);
  return { ...(await loadTrees(CALIBRADAS_FILES, now)), injuries: await injuries };
}

// ---- Subir lo guardado en el navegador a GitHub ----

export async function uploadLocalToGithub({ onProgress = () => {} } = {}) {
  if (!store.isGithub()) throw new Error('Configura primero el token de GitHub (⚙ Ajustes)');
  const paths = (await store.localPaths()).filter((p) => p.startsWith('data/historial/2') || p.startsWith('data/entrenamiento/'));
  const days = [];
  for (const [i, path] of paths.entries()) {
    onProgress(`Subiendo ${path}`, i / Math.max(1, paths.length));
    const local = await store.readLocal(path);
    if (path.startsWith('data/historial/')) {
      const merged = await store.update(path, (remote) => mergeLocalDay(remote, local), `Historial: subir datos locales del ${local.date}`);
      days.push(merged);
    } else {
      await store.update(
        path,
        (remote) => {
          if (remote && !Array.isArray(remote.rows)) throw new Error(`No se pudo leer bien ${path} en GitHub; no se subió para no perder datos`);
          return { rows: mergeRows(remote?.rows || [], local.rows || []) };
        },
        'Entrenamiento: subir datos locales',
      );
    }
  }
  if (days.length) await refreshIndex(days);
  return { files: paths.length };
}

// Un día guardado en el navegador sobre el de GitHub: lo que falte de cada parte.
function mergeLocalDay(remote, local) {
  const merged = remote || { date: local.date, analyses: [] };
  const ids = new Set(merged.analyses.map((a) => a.id));
  merged.analyses.push(...local.analyses.filter((a) => !ids.has(a.id)));
  // Errores de cuota (aparte de los análisis): los que no estén ya en GitHub.
  const errorKey = (e) => `${e.run}|${e.eventId}|${e.key}`;
  const have = new Set((merged.errores || []).map(errorKey));
  const extra = (local.errores || []).filter((e) => !have.has(errorKey(e)));
  if (extra.length) merged.errores = [...(merged.errores || []), ...extra];
  const haveGrid = new Set((merged.erroresGrid || []).map(errorKey));
  const extraGrid = (local.erroresGrid || []).filter((e) => !haveGrid.has(errorKey(e)));
  if (extraGrid.length) merged.erroresGrid = [...(merged.erroresGrid || []), ...extraGrid];
  // Sorteos de Random Bets: los que no estén ya en GitHub.
  const draws = new Set((merged.random || []).map((r) => r.id));
  const moreDraws = (local.random || []).filter((r) => !draws.has(r.id));
  if (moreDraws.length) merged.random = [...(merged.random || []), ...moreDraws];
  if (local.selector) merged.selector = mergeSelector(merged.selector, local.selector);
  return merged;
}

export { METHOD_NAME };
