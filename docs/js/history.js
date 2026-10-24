// Historial de apuestas, liquidación con los resultados (Sofascore vía la
// extensión o los publicados por GitHub Actions) y entrenamiento de la red
// neuronal.
//
// Archivos (dentro de docs/ en GitHub o en el navegador):
//   data/historial/index.json         resumen por día
//   data/historial/AAAA-MM-DD.json    análisis del día con sus picks y combinadas, los
//                                     errores de cuota (aparte: son los mismos en los dos métodos),
//                                     los sorteos de Random Bets y la ruta guardada (pestaña Ruta)
//   data/entrenamiento/AAAA-MM.json   selecciones analizadas + resultado real (para la red)
//   data/modelo/redes.json            pesos de las redes especializadas (una por mercado y por estadística de jugador)
import * as ext from './ext.js';
import * as provider from './provider.js';
import * as store from './storage.js';
import { addDays, groupBy, limaDateOf, limaToday } from './util.js';
import { FEATURE_VERSION } from './analysis/features.js';
import { recordFromResult, settle } from './analysis/markets.js';
import { parseMarketId, scopeLabel, STAT_NAME, TYPES } from './analysis/catalog.js';
import { profitOf } from './analysis/outcomes.js';
import { mergeRecords, recordFromSofascore } from './analysis/records.js';
import { flashscoreRecords } from './flashscore-link.js';
import { NetworkSet, networkOf } from './analysis/networks.js';
import { isPlayerMarket, LEVELS, MARKETS, marketInfo, setCalibration } from './analysis/picks.js';
import { LEVELS as ERROR_LEVELS, mergeTracked, VENUE_NAMES } from './errores.js';
import { sportOf } from './sports.js';
import { basketballLeague, PLAYER_STATS } from './analysis/players.js';

export const INDEX = 'data/historial/index.json';
export const MODEL = 'data/modelo/redes.json';
export const CALIBRATION_FILE = 'data/modelo/calibracion.json';
export const dayPath = (date) => `data/historial/${date}.json`;
export const rowsPath = (month) => `data/entrenamiento/${month}.json`;

const METHOD_NAME = { estadistico: 'estadístico', red_neuronal: 'red neuronal' };
const SUMMARY_VERSION = 6; // 3: nivel Baja fuera de los totales; 4: por tipo de mercado; 5: sin los mercados que ya no se analizan; 6: lados de cada tipo de mercado (vs) (los anteriores se recalculan)

// Versiones del análisis: los resultados de una no dicen nada de otra (otras líneas,
// otro modelo), así que el Historial cuenta por defecto desde la actual. `from`: primer
// día completo con esa versión. Al cambiar el modelo, se agrega una al final.
export const VERSIONS = [
  { id: 1, from: '2026-10-02', name: 'Primera versión: todas las líneas de cada mercado' },
  { id: 2, from: '2026-10-13', name: 'Línea más pareja de cada mercado, sin calibrar' },
  { id: 3, from: '2026-10-17', name: 'Calibrada con las líneas reales de la casa' },
  { id: 4, from: '2026-10-18', name: 'Fútbol con los últimos 30 partidos de cada equipo' },
];
export const CURRENT_VERSION = VERSIONS[VERSIONS.length - 1];
// Versión de un día (por su fecha).
export const versionOf = (date) => [...VERSIONS].reverse().find((v) => String(date) >= v.from) || VERSIONS[0];
const GRACE_MS = 2.5 * 3600000; // se consulta el resultado 2,5 h después del inicio
const CANCEL_FINAL_MS = 48 * 3600000; // aplazado/cancelado: nula tras 48 h
const NO_DATA_MS = 96 * 3600000; // terminado sin los datos de esa apuesta (p. ej. córners): nula tras 4 días

// ---- Guardar un análisis ----

function storedLeg(c, events) {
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
            value: Math.round(c.value * 1e4) / 1e4,
            odds: c.best.price,
            source: c.best.source,
          })),
          valueCombos: (result.valueCombos || []).map((k) => storedCombo(k, byKey, result.events)),
        }
      : {}),
  };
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
// Filas de otra versión de las variables: la red no las usa (upgradeFeatures) y no
// se pueden convertir (no guardan los datos del partido); se quitan al guardar.
export const currentRows = (rows = []) => rows.filter((r) => r.fv === FEATURE_VERSION);

export function mergeRows(oldRows = [], newRows = []) {
  const map = new Map(oldRows.map((r) => [r.key, r]));
  for (const r of newRows) {
    const old = map.get(r.key);
    if (!old || old.y == null) map.set(r.key, r);
  }
  return [...map.values()];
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
  const names = results.map((r) => METHOD_NAME[r.method]).join(' y ');
  // Sobre lo último guardado (otro dispositivo pudo guardar otro análisis del mismo día).
  const day = await store.update(
    dayPath(date),
    (old) => {
      const next = old || { date, analyses: [] };
      next.analyses = next.analyses.filter((a) => !ids.has(a.id)).concat(stored);
      if (withErrors) next.errores = mergeTracked(next.errores, withErrors.errores, Object.keys(withErrors.events || {}));
      if (withErrors?.erroresGrid?.length) next.erroresGrid = mergeTracked(next.erroresGrid, withErrors.erroresGrid, Object.keys(withErrors.events || {}));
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
  const list = (day.analyses || []).slice().sort((a, b) => String(a.created).localeCompare(String(b.created)));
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

// Apuestas del día para verlas por tipo de mercado: los picks de los dos métodos (lo
// último de cada mercado, de todos los niveles) y los errores de cuota, una vez cada
// una, con de dónde salió (from) y su nivel. Sin las de Random Bets: son copias de estas.
export function marketBets(day) {
  const bets = new Map();
  const add = (b, from, level = null) => {
    const key = `${b.eventId}|${b.market}|${b.sel}|${b.line}`;
    const old = bets.get(key);
    if (old) {
      if (!old.from.includes(from)) old.from.push(from);
      old.level ||= level;
      return;
    }
    bets.set(key, { ...b, from: [from], level });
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
      out.get(k).by[m] = { level: p.level, p: p.p };
    }
  }
  return [...out.values()];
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

// Orden de las apuestas de un partido: por tipo de mercado (el de la lista) y por texto.
export const compareBets = (a, b) => compareTypes(marketTypeOf(a.sport, a.market), marketTypeOf(b.sport, b.market)) || String(a.label).localeCompare(String(b.label), 'es');

// ---- "vs": Más/Menos, Sí/No y Local/Visita ----

// Lado de una apuesta: Más o Menos (Más/Menos, también de jugador), Sí o No (ambos
// anotan) y Local o Visita (hándicap, también de córners, y ganador). Las demás
// selecciones (empate...) no tienen lado.
export const SIDES = [
  ['over', 'Más'],
  ['under', 'Menos'],
  ['yes', 'Sí'],
  ['no', 'No'],
  ['home', 'Local'],
  ['away', 'Visita'],
];
const SIDE_IDS = new Set(SIDES.map(([id]) => id));
export const sideOf = (b) => (SIDE_IDS.has(b?.sel) ? b.sel : null);

// Resultados por lado de cada tipo de mercado: { 'football|OU': { over: stats, under: stats }, ... }.
export function sideStats(bets = []) {
  const out = {};
  for (const b of bets) {
    const side = sideOf(b);
    if (!side || !isCurrentMarket(b)) continue;
    addResult(((out[marketTypeOf(b.sport, b.market).key] ||= {})[side] ||= emptyStats()), b.status, b.odds);
  }
  return out;
}

// En el resumen de cada día, cada resultado de "vs" va como [n, ganadas, perdidas,
// nulas, pendientes, ganancia, apostadas] (el índice ocupa menos).
const packStats = (s) => [s.n, s.won, s.lost, s.void, s.pending, Math.round(s.profit * 1000) / 1000, s.staked];
const unpackStats = (a) => (Array.isArray(a) ? { n: a[0], won: a[1], lost: a[2], void: a[3], pending: a[4], profit: a[5], staked: a[6] } : a || emptyStats());
const packSides = (byMarket) => Object.fromEntries(Object.entries(byMarket).map(([key, sides]) => [key, Object.fromEntries(Object.entries(sides).map(([side, s]) => [side, packStats(s)]))]));

// Suma de resultados por lado de cada tipo de mercado (de varios días o de los dos
// grupos de nivel), guardados o no como [n, ganadas...].
export function addSides(into = {}, from = {}) {
  for (const [key, sides] of Object.entries(from || {})) {
    for (const [side, s] of Object.entries(sides)) {
      const t = ((into[key] ||= {})[side] ||= emptyStats());
      const u = unpackStats(s);
      for (const k of Object.keys(t)) t[k] += u[k] || 0;
    }
  }
  return into;
}

// Lados de todos los tipos de mercado (o de los de un deporte): { over: stats, ... }.
export function sidesOf(byMarket = {}, sport = 'todos') {
  const out = {};
  for (const [key, sides] of Object.entries(byMarket)) {
    if (sport !== 'todos' && !key.startsWith(`${sport}|`)) continue;
    addSides(out, { all: sides });
  }
  return out.all || {};
}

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
const routeBetsOf = (day) => (day.ruta || []).flatMap((r) => r.bets); // apuestas guardadas de la ruta (pestaña Ruta)

// Resumen de un día: por método (methods) y la suma de ambos. Los picks de
// nivel Baja tienen su fila (byLevel.baja) pero no entran en los totales.
export function daySummary(day) {
  const out = { ...emptyStats(), v: SUMMARY_VERSION, byLevel: {}, byMethod: {}, combos: emptyStats(), methods: {} };
  for (const [method, { picks, combos, valuePicks, valueCombos }] of latestByMethod(day)) {
    const m = (out.methods[method] = methodStats());
    for (const p of picks.values()) {
      if (!isCurrentMarket(p)) continue;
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
    for (const p of valuePicks.values()) if (isCurrentMarket(p)) addResult(m.valor, p.status, p.odds);
    for (const k of valueCombos.values()) if (k.legs.every(isCurrentMarket)) addResult(m.valorCombos, k.status, k.odds);
    // "vs": por lado de cada tipo de mercado, aparte los de nivel Baja.
    const list = [...picks.values()];
    m.vs = { main: packSides(sideStats(list.filter((p) => p.level !== 'baja'))), baja: packSides(sideStats(list.filter((p) => p.level === 'baja'))) };
    const { byLevel: _levels, combos: _combos, valor: _valor, valorCombos: _valorCombos, vs: _vs, ...plain } = m;
    out.byMethod[method] = plain;
  }
  // Errores de cuota: aparte de los métodos y de los totales de picks, también por deporte.
  if (day.errores?.length) {
    out.errores = { ...emptyStats(), bySport: {} };
    for (const e of day.errores) {
      addResult(out.errores, e.status, e.odds);
      addResult((out.errores.bySport[e.sport] ||= emptyStats()), e.status, e.odds);
    }
  }
  // Errores de cuota de cada combinación de lugar, partidos y exigencia (errores.GRID), también por deporte.
  if (day.erroresGrid?.length) {
    out.erroresGrid = {};
    for (const e of day.erroresGrid) {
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
      for (const b of r.bets) {
        addResult(out.random, b.status, b.odds);
        addResult((out.random.bySport[b.sport] ||= emptyStats()), b.status, b.odds);
        addResult((out.random.byKind[drawKind(r)] ||= emptyStats()), b.status, b.odds);
      }
    }
  }
  // Ruta: las apuestas guardadas desde la pestaña Ruta, también por deporte.
  if (day.ruta?.length) {
    out.ruta = { ...emptyStats(), bySport: {}, saves: day.ruta.length };
    for (const b of routeBetsOf(day)) {
      addResult(out.ruta, b.status, b.odds);
      addResult((out.ruta.bySport[b.sport] ||= emptyStats()), b.status, b.odds);
    }
  }
  // Por tipo de mercado: cada apuesta del día una vez (de cualquier método o error de cuota).
  const bets = marketBets(day).filter(isCurrentMarket);
  if (bets.length) {
    out.byMarket = {};
    for (const b of bets) addResult((out.byMarket[marketTypeOf(b.sport, b.market).key] ||= emptyStats()), b.status, b.odds);
  }
  const valorPending = Object.values(out.methods).reduce((n, m) => n + m.valor.pending + m.valorCombos.pending, 0);
  const gridPending = (day.erroresGrid || []).filter((e) => e.status === 'pending').length;
  out.pendingAll = out.pending + out.combos.pending + (out.byLevel.baja?.pending || 0) + (out.errores?.pending || 0) + (out.random?.pending || 0) + (out.ruta?.pending || 0) + valorPending + gridPending;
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

// Totales de los días desde `from` (fecha; sin `from`, todos): por método (con sus
// niveles y combinadas), en conjunto, errores de cuota (también los de cada
// combinación de lugar, partidos y exigencia), Random Bets y tipo de mercado.
export function totals(index, { from = null } = {}) {
  const out = { all: emptyStats(), byLevel: {}, byMethod: {}, combos: emptyStats(), methods: {}, errores: { ...emptyStats(), bySport: {} }, erroresGrid: {}, random: { ...emptyStats(), bySport: {}, byKind: {} }, ruta: { ...emptyStats(), bySport: {} }, byMarket: {} };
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
    add(out.ruta, s.ruta || {});
    for (const [k, v] of Object.entries(s.ruta?.bySport || {})) add((out.ruta.bySport[k] ||= emptyStats()), v);
    for (const [k, v] of Object.entries(s.byMarket || {})) add((out.byMarket[k] ||= emptyStats()), v);
    for (const [k, v] of Object.entries(s.byLevel || {})) add((out.byLevel[k] ||= emptyStats()), v);
    for (const [k, v] of Object.entries(s.byMethod || {})) add((out.byMethod[k] ||= emptyStats()), v);
    for (const [method, m] of Object.entries(s.methods || {})) {
      const t = (out.methods[method] ||= methodStats());
      add(t, m);
      add(t.combos, m.combos || {});
      add(t.valor, m.valor || {});
      add(t.valorCombos, m.valorCombos || {});
      for (const [k, v] of Object.entries(m.byLevel || {})) add((t.byLevel[k] ||= emptyStats()), v);
      t.vs ||= { main: {}, baja: {} };
      addSides(t.vs.main, m.vs?.main);
      addSides(t.vs.baja, m.vs?.baja);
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
  for (const b of [...randomBetsOf(day), ...routeBetsOf(day)]) if (resolveLeg(b, results, now)) (resolved++, (changed = true));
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
// cuota (los elegidos y los de las 18 combinaciones), las de los sorteos de Random Bets y
// las de la ruta guardada.
const legsOfDay = (day) => [
  ...day.analyses.flatMap((a) => [...a.picks, ...(a.combos || []).flatMap((k) => k.legs), ...(a.valuePicks || []), ...(a.valueCombos || []).flatMap((k) => k.legs)]),
  ...(day.errores || []),
  ...(day.erroresGrid || []),
  ...randomBetsOf(day),
  ...routeBetsOf(day),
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
  // Partidos automáticos (Flashscore): resultados publicados cada 3 horas.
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

// ---- Random Bets ----

// Tipos de sorteo: el general (Random Bets, todo lo del día) y el de cada vista del
// detalle de cada día, con lo elegido en ella (scope: { view, sport, level, method,
// side, type, combo }).
export const RANDOM_ORIGINS = { estadistico: 'Estadístico', red_neuronal: 'Red neuronal', errores: 'Error de cuota', ruta: 'Ruta' };
export const DRAW_KINDS = { general: 'General', ambos: 'Ambos', estadistico: 'Estadístico', red_neuronal: 'Red neuronal', nivel: 'Nivel de confianza', vs: 'vs', mercado: 'Por tipo de mercado', errores: 'Errores de cuota', ruta: 'Ruta' };
export const drawKind = (r) => (DRAW_KINDS[r?.scope?.view] ? r.scope.view : 'general');
// Nivel de un sorteo: 'todos', 'sinbaja' o uno de LEVELS.
export const DRAW_LEVELS = [['todos', 'Todos los niveles'], ['sinbaja', 'Sin Baja'], ...LEVELS.map((l) => [l.id, l.name])];
const levelOk = (level, want = 'todos') => want === 'todos' || (want === 'sinbaja' ? level !== 'baja' : level === want);
const LEVEL_OF_DRAW = Object.fromEntries(DRAW_LEVELS);
const SIDE_OF_DRAW = { todos: 'Todos los lados', over: 'Más', under: 'Menos', yes: 'Sí', no: 'No', home: 'Local', away: 'Visita' };
// Veredicto de las apuestas de la ruta guardada que entran en su sorteo.
export const DRAW_VERDICTS = [['todos', 'Apostar y Prometedor'], ['apostar', 'Solo Apostar'], ['prometedor', 'Solo Prometedor']];
const VERDICT_OF_DRAW = Object.fromEntries(DRAW_VERDICTS);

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
    ruta: [VERDICT_OF_DRAW[scope?.verdict || 'todos'], ...sport],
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
// los picks de un método o de los dos (con su nivel, deporte, lado o tipo de mercado),
// los de un tipo de mercado (también errores de cuota), los errores de cuota de una de
// las 18 combinaciones o las de la ruta guardada del día. Una vez cada una: si dos métodos (o un método y un error de
// cuota) mandaron la misma, cuenta una vez, con la mejor cuota y de dónde salió.
export function randomPool(day, now = Date.now(), scope = null) {
  const view = DRAW_KINDS[scope?.view] ? scope.view : 'general';
  const sport = scope?.sport || 'todos';
  const pool = new Map();
  const add = (b, from) => {
    if (!b || b.status !== 'pending' || !(b.start > now) || !(b.odds > 1)) return;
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
  if (view === 'ruta') {
    const want = scope.verdict || 'todos';
    for (const b of routeBetsOf(day || {})) if (want === 'todos' || b.why?.some((w) => w.verdict === want)) for (const f of b.from?.length ? b.from : ['ruta']) add(b, f);
    return [...pool.values()];
  }
  const only = ['estadistico', 'red_neuronal'].includes(view) ? view : ['nivel', 'vs'].includes(view) ? scope.method : null;
  for (const [method, { picks }] of latestByMethod(day || {})) {
    if (only && method !== only) continue;
    for (const p of picks.values()) {
      if (!levelOk(p.level, scope?.level)) continue;
      if (view === 'vs' && !(sideOf(p) && isCurrentMarket(p) && (!scope.side || scope.side === 'todos' || sideOf(p) === scope.side))) continue;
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

// ---- Ruta guardada ----

const betKey = (b) => `${b.eventId}|${b.market}|${b.sel}|${b.line}`;
// Lo que se guarda de cada apuesta de la ruta: lo necesario para liquidarla y verla, y
// por qué la recomendó (why) o la desaconsejaba otro grupo (warn), con su veredicto.
const routeEntry = (b) => ({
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
  status: 'pending',
  odds: b.odds,
  source: b.source,
  from: [...(b.from || [])],
  why: (b.why || []).map((x) => ({ name: x.name, verdict: x.verdict?.id || x.verdict })),
  ...(b.warn?.length ? { warn: b.warn.map((x) => ({ name: x.name, verdict: x.verdict?.id || x.verdict })) } : {}),
});

// Guarda en el historial del día las apuestas que la ruta dice seguir (pestaña Ruta,
// diapositiva 9). pick(day) las da sobre lo último guardado del día (ruta.routeBets).
// Cada vez se agregan solo las que no estaban: una apuesta cuenta una vez aunque la ruta
// se guarde varias veces. from: desde qué día contaba los resultados la ruta (null: todo).
// { day, save, found } (save null si no había nada nuevo).
export async function saveRoute(date, pick, { now = Date.now(), from = null } = {}) {
  let save = null;
  let found = 0;
  const day = await store.update(
    dayPath(date),
    (old) => {
      if (!old) return undefined;
      const saved = new Set(routeBetsOf(old).map(betKey));
      const list = pick(old) || [];
      found = list.length;
      const bets = list.filter((b) => !saved.has(betKey(b))).map(routeEntry);
      if (!bets.length) return undefined;
      save = { id: `ru-${now.toString(36)}`, created: new Date(now).toISOString(), from, bets };
      old.ruta = [...(old.ruta || []), save];
      return old;
    },
    `Historial: ruta del ${date}`,
  );
  if (save) await refreshIndex([day]);
  return { day, save, found };
}

// Claves (partido, mercado, lado y línea) de las apuestas de la ruta ya guardadas de un día.
export const savedRouteKeys = (day) => new Set(routeBetsOf(day || {}).map(betKey));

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
  // Ruta guardada: lo que no esté ya en GitHub.
  const saves = new Set((merged.ruta || []).map((r) => r.id));
  const moreSaves = (local.ruta || []).filter((r) => !saves.has(r.id));
  if (moreSaves.length) merged.ruta = [...(merged.ruta || []), ...moreSaves];
  return merged;
}

export { METHOD_NAME };
