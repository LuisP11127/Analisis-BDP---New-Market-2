// Página principal: une la extensión, las vistas, el análisis y el historial.
import * as ext from './ext.js';
import * as gh from './github.js';
import * as provider from './provider.js';
import * as store from './storage.js';
import * as history from './history.js';
import { analyzeMany } from './analysis/engine.js';
import { DEFAULT_SETTINGS, MARKETS } from './analysis/picks.js';
import { isActiveSport, sportOf } from './sports.js';
import { addDays, h, limaToday, versionBefore } from './util.js';
import { PartidosView } from './views/partidos.js';
import { DatosView } from './views/datos.js';
import { ErroresView } from './views/errores.js';
import { analysisText, renderAnalisis, viewSport } from './views/analisis.js';
import { renderHistorial } from './views/historial.js';
import { renderCore } from './views/core.js';
import { renderSelector } from './views/selector.js';
import * as selector from './selector.js';
import * as gemini from './gemini.js';
import * as analista from './analista.js';

const $ = (sel) => document.querySelector(sel);
const LS = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // sin almacenamiento local: solo se pierde la preferencia
    }
  },
};

// Ajustes guardados. Antes se guardaban los mercados encendidos (`markets`, sin
// el de jugador); ahora los apagados, así un mercado nuevo sale encendido.
function savedSettings() {
  const { marketGroups, markets, ...saved } = LS.get('bdp:ajustes', {}) || {};
  if (Array.isArray(markets) && !saved.marketsOff) saved.marketsOff = MARKETS.filter((m) => m.id !== 'basketball:OU.player' && !markets.includes(m.id)).map((m) => m.id);
  // Desde el 18/12/2026 los cortes de nivel son de la nota de acierto, no de la probabilidad
  // del modelo (80 / 70 / 60), y desde el 19/12 son 63 / 60 / 57.5: los guardados con el
  // sentido de antes o con los cortes de fábrica anteriores (61 / 57.5 / 54) se dejan.
  if (saved.alta >= 0.7 || (saved.alta === 0.61 && saved.moderadaAlta === 0.575 && saved.moderada === 0.54)) {
    delete saved.alta;
    delete saved.moderadaAlta;
    delete saved.moderada;
  }
  return { ...DEFAULT_SETTINGS, ...saved };
}

const app = {
  extOk: false,
  storage: { mode: 'lectura', info: null },
  state: {
    date: limaToday(),
    sport: isActiveSport(LS.get('bdp:deporte', 'football')) ? LS.get('bdp:deporte', 'football') : 'football',
    source: LS.get('bdp:fuente', null), // 'auto' (datos publicados) o 'sofascore' (extensión)
    events: new Map(), // "fuente|fecha|deporte" -> { status, items, error, withOdds, generated }
    onlyOdds: LS.get('bdp:solo-cuotas', true),
    pinned: new Set(LS.get('bdp:fijadas', [])), // ligas fijadas arriba en Partidos (ver PartidosView.pinKey)
    selected: new Map(), // id -> evento (del día elegido)
    search: '',
    onlyPending: true,
    expanded: new Set(),
    analyses: { estadistico: null, red_neuronal: null }, // último análisis de cada método hecho en esta sesión
    analysesDate: null, // día elegido cuando se hicieron
    analysisView: 'estadistico', // método que se ve en la pestaña Análisis
    levelFilter: 'todos', // nivel de confianza que se ve en la pestaña Análisis
    sportFilter: 'todos', // deporte que se ve en Análisis y en el detalle de cada día del Historial
    dayPanel: { date: null, view: null }, // Historial, arriba: día (null: hoy) y lista abierta (views/dia.js)
    histDays: 14, // días de la lista del Historial que se muestran
    histMethod: 'ambos', // detalle de cada día en Historial: 'ambos' o un método
    histLevel: 'sinbaja', // nivel de las apuestas que se ven en cada día (history.LEVEL_FILTERS)
    histStatus: 'todas', // resultado de las apuestas que se ven en cada día (history.STATUS_FILTERS)
    histOrigin: null, // "Por tipo de mercado": solo las de un origen ('errores', 'estadistico', 'red_neuronal') o todas (null)
    folds: new Map(), // bloques del detalle de cada día abiertos o cerrados a mano (id → abierto)
    // Historial, vista "Errores de cuota": lugar de la tabla de 3 × 3 y combinaciones que se ven en cada día.
    grid: { venue: 'all', n: 'todos', level: 'todas' },
    pickMethod: 'estadistico', // Historial, vista "Nivel de confianza": método elegido
    // Historial: lo elegido en el sorteo de cada vista del detalle (history.randomPool, scope).
    draw: { sport: 'todos', level: 'todos', type: '', venue: 'all', n: '10', exig: 'media' },
    index: null,
    network: null,
    openDays: new Set(),
    dayCache: new Map(),
    localFiles: 0,
    tab: 'partidos',
    // Pestaña Datos: partido abierto, cuántos partidos, local/visita, estadística, de
    // quién y líneas elegidas con − y +; jugadores (básquet) y abridores (béisbol).
    datos: { id: null, n: 10, venue: 'all', comp: false, stat: null, who: 'total', line: {}, search: '', onlyOdds: false, open: {}, player: null, playerStat: null, playerN: 10, playerVs: false, playerVenue: false, playerQ1: false, pitcherStat: 'k', pitcherN: 10 },
    // La combinación de la pestaña es la que se guarda cada día en day.errores (la serie del
    // Historial desde el 18/10): últimos 10, exigencia Media; erroresGrid guarda las 18.
    errores: { n: 10, venue: 'all', level: 'media' },
    // Pestaña Core: sección, división de cada sección, día y deporte; days: listas de Core por fecha.
    core: { section: 'global', div: { global: 'mercado', errores: 'liga', valor: 'liga', pct: 'general', jugadores: 'mercado' }, plOrigin: 'picks', plSort: 'n', plQuery: '', plTeam: '', plShown: 8, method: 'ambos', bins: 'grupo', date: 'todos', sport: 'todos', split: [], splitAll: false, days: null, loading: false, progress: '' },
    // Pestaña Selector: sección (General o Por línea) y días abiertos; run: lo que eligió en el último análisis.
    selector: { section: 'general', open: new Set(), run: null },
    // Analista (IA) del último análisis: estado, avance y veredictos (se guardan al terminar).
    analista: { status: 'idle', date: null, results: null, total: 0, done: 0, match: '', items: [], errors: [], error: null },
    randomN: LS.get('bdp:random-n', 5), // cuántas apuestas sortea Random Bets (Historial)
    settings: savedSettings(),
  },
};

// ---- Utilidades de interfaz ----

let toastTimer;
function toast(text, ms = 3500) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function busy(title, text = '', fraction = 0) {
  $('#busy').hidden = false;
  $('#busy-title').textContent = title;
  $('#busy-text').textContent = text;
  $('#busy-bar').style.width = `${Math.round(fraction * 100)}%`;
}
const idle = () => ($('#busy').hidden = true);

const views = {};

// Antigüedad de los datos automáticos ("hace 35 min").
app.ago = (iso) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!(min >= 0)) return '';
  if (min < 60) return `hace ${min} min`;
  const hours = Math.floor(min / 60);
  return hours < 24 ? `hace ${hours} h ${min % 60} min` : `hace ${Math.floor(hours / 24)} d`;
};

// Sin la extensión solo se pueden analizar los partidos automáticos.
app.canAnalyze = () => {
  const sel = [...app.state.selected.values()];
  return sel.length > 0 && (app.extOk || sel.every((e) => provider.isAuto(e.id)));
};

function chip(cls, text, title) {
  const el = document.createElement('span');
  el.className = `chip ${cls}`;
  el.textContent = text;
  el.title = title;
  return el;
}

// Versión de la extensión con todos los mercados de Betano y Flashscore.
const EXT_LATEST = '0.6.4';
// Compara mayor, menor y parche (0.5.8 < 0.5.9: la 0.5.9 pide ambos anotan en el 1.er tiempo a Apuesta Total y abre la pestaña Todo de Betano;
// la 0.6.0 trae la posición y si es titular o suplente de cada jugador de básquet, y ya no pide noticias ni FotMob).
const extOutdated = (v) => Boolean(v) && !/prueba/.test(v) && versionBefore(v, EXT_LATEST);

function renderHeader() {
  const n = app.state.selected.size;
  document.body.classList.toggle('has-sel', n > 0);
  $('#sel-count').textContent = `${n} ${n === 1 ? 'partido marcado' : 'partidos marcados'}`;
  for (const id of ['#run-stats', '#run-nn', '#run-both']) $(id).disabled = !app.canAnalyze();
  $('#date').value = app.state.date;
  const { mode } = app.storage;
  $('#ext-status').replaceChildren(
    ...[
      store.isGithub()
        ? chip('ok', 'GitHub ✓', 'El historial se guarda en el repositorio')
        : chip(
            mode === 'local' ? '' : 'warn',
            mode === 'local' ? 'Navegador' : 'Solo lectura',
            'El historial se guarda solo en este navegador. Pega tu token de GitHub en ⚙ Ajustes para verlo en cualquier dispositivo.',
          ),
      app.extOk
        ? extOutdated(app.extVersion)
          ? chip('warn', 'Extensión: actualizar', `Conector v${app.extVersion}: actualízalo (versión ${EXT_LATEST}) para leer todos los mercados de Betano, los disparos y los jugadores de básquet de Apuesta Total, las estadísticas de Flashscore y las de los jugadores (ESPN y Sofascore), con su posición y si son titulares o suplentes. Copia la carpeta extension actualizada y toca ↻ en chrome://extensions. Ver extension/README.md`)
          : chip('ok', 'Extensión ✓', `Análisis BDP - Conector v${app.extVersion}: suma Sofascore y Betano`)
        : null,
    ].filter(Boolean),
  );
}

function render() {
  renderHeader();
  if (app.state.tab === 'partidos') views.partidos.render();
  if (app.state.tab === 'datos') views.datos.render();
  if (app.state.tab === 'errores') views.errores.render();
  if (app.state.tab === 'analisis') renderAnalisis($('#tab-analisis'), app);
  if (app.state.tab === 'historial') renderHistorial($('#tab-historial'), app);
  if (app.state.tab === 'core' && $('#tab-core')) renderCore($('#tab-core'), app);
  if (app.state.tab === 'selector' && $('#tab-selector')) renderSelector($('#tab-selector'), app);
}

const browserHistory = window.history; // `history` es el módulo del historial de apuestas
// En el celular las siete pestañas entran sin deslizar: con una letra ancha (la del
// teléfono o una agrandada), se achican lo justo, hasta un 20%.
function fitTabs() {
  const nav = $('.tabs');
  nav.style.removeProperty('--fit');
  for (let fit = 0.96; fit >= 0.8 && nav.scrollWidth > nav.clientWidth; fit -= 0.04) nav.style.setProperty('--fit', fit.toFixed(2));
}

const TABS = ['partidos', 'datos', 'errores', 'analisis', 'selector', 'historial', 'core'];
const tabOfUrl = () => (TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'partidos');
const scrollOf = new Map(); // por dónde iba cada pestaña

// La pestaña va en la dirección (#historial): al recargar se queda en ella y el botón
// atrás vuelve a la anterior. push: false al llegar desde la dirección misma.
function showTab(tab, { push = true, draw = true } = {}) {
  const before = app.state.tab;
  if (tab !== before) scrollOf.set(before, window.scrollY);
  app.state.tab = tab;
  document.body.dataset.tab = tab;
  if (push && tab !== tabOfUrl()) browserHistory.pushState(null, '', `#${tab}`);
  for (const b of document.querySelectorAll('.tabs button')) {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  // Sin la sección (un index.html anterior todavía en la caché del navegador), se salta.
  for (const t of TABS) if ($(`#tab-${t}`)) $(`#tab-${t}`).hidden = t !== tab;
  if (draw) render();
  if (tab !== before) window.scrollTo?.({ top: scrollOf.get(tab) || 0 });
}
app.showTab = showTab;

// Abre un partido en la pestaña Datos (desde Errores de cuota) con su día y deporte.
app.openDatos = (patch, { date, sport }) => {
  Object.assign(app.state.datos, patch);
  if (date && date !== app.state.date) {
    app.state.date = date;
    app.state.expanded.clear();
    loadSelection();
  }
  if (sport && sport !== app.state.sport) {
    app.state.sport = sport;
    LS.set('bdp:deporte', sport);
  }
  showTab('datos');
  window.scrollTo?.({ top: 0 });
  app.loadSport(app.state.sport);
};

// ---- Partidos y selección ----

const selectionKey = () => `bdp:seleccion:${app.state.date}`;

function loadSelection() {
  app.state.selected = new Map(LS.get(selectionKey(), []).filter((e) => isActiveSport(e.sport)).map((e) => [e.id, e]));
}

function saveSelection() {
  LS.set(selectionKey(), [...app.state.selected.values()]);
}

app.toggle = (events, checked) => {
  for (const e of events) checked ? app.state.selected.set(e.id, e) : app.state.selected.delete(e.id);
  saveSelection();
  renderHeader();
  views.partidos.renderChips();
  views.partidos.renderList();
};

app.toast = toast;

app.clearSelection = () => {
  app.state.selected.clear();
  saveSelection();
  render();
};

app.eventsKey = (sport = app.state.sport) => `${app.state.source}|${app.state.date}|${sport}`;

app.setSource = (source) => {
  app.state.source = source;
  LS.set('bdp:fuente', source);
  app.loadSport(app.state.sport);
};

app.setOnlyOdds = (on) => {
  app.state.onlyOdds = on;
  LS.set('bdp:solo-cuotas', on);
};

app.togglePin = (key) => {
  const { pinned } = app.state;
  pinned.has(key) ? pinned.delete(key) : pinned.add(key);
  LS.set('bdp:fijadas', [...pinned]);
};

// Partidos automáticos (publicados cada 3 horas): hoy y mañana.
async function loadAuto(sport, force) {
  const day = await provider.loadDay(app.state.date, sport, { force });
  if (!day) {
    const index = provider.cachedIndex();
    return { status: 'nodata', index };
  }
  return { status: 'ok', items: day.events, withOdds: new Set(day.offers.keys()), generated: day.generated };
}

app.loadSport = async (sport, { force = false } = {}) => {
  const { state } = app;
  state.sport = sport;
  LS.set('bdp:deporte', sport);
  const key = app.eventsKey(sport);
  if (state.source === 'sofascore' && !app.extOk) return render();
  if (!force && state.events.get(key)?.status === 'ok') return render();
  state.events.set(key, { status: 'loading' });
  render();
  try {
    if (state.source === 'auto') {
      if (force) await provider.loadIndex({ force: true });
      state.events.set(key, await loadAuto(sport, force));
    } else {
      const { items } = await ext.call('sofascore', 'getSportEvents', { sport, date: state.date }, { timeout: 150000 });
      state.events.set(key, { status: 'ok', items });
    }
    // Actualiza los partidos ya marcados; los que ya empezaron o terminaron se desmarcan
    // (no se pueden analizar y su casilla queda bloqueada).
    for (const e of state.events.get(key).items || []) {
      if (!state.selected.has(e.id)) continue;
      if (e.state === 'pendiente') state.selected.set(e.id, e);
      else state.selected.delete(e.id);
    }
    saveSelection();
  } catch (e) {
    state.events.set(key, { status: 'error', error: e.message });
  }
  if (state.sport === sport) render();
};

function setDate(date) {
  app.state.date = date;
  app.state.expanded.clear();
  loadSelection();
  app.loadSport(app.state.sport);
}
app.setDate = setDate;

// ---- Análisis ----

app.canSave = () => store.canWrite();

// Lo que muestra la pestaña Análisis para el día elegido: lo hecho en esta sesión o, si no
// hay (se recargó la página, otro dispositivo), lo último guardado de ese día en el historial.
const savedOf = new WeakMap(); // día leído → sus últimos análisis
const NO_ANALYSES = { estadistico: null, red_neuronal: null };
app.shownAnalyses = () => {
  const { date, analyses, analysesDate, index, dayCache } = app.state;
  if (analysesDate === date && Object.values(analyses).some(Boolean)) return { analyses, live: true };
  if (!index) return { analyses: NO_ANALYSES, loading: !app.state.indexError };
  if (!index.days?.[date]) return { analyses: NO_ANALYSES };
  if (!dayCache.has(date)) {
    app.ensureDay(date);
    return { analyses: NO_ANALYSES, loading: true };
  }
  const day = dayCache.get(date);
  if (!day) return { analyses: NO_ANALYSES };
  if (!savedOf.has(day)) savedOf.set(day, history.lastAnalyses(day));
  return { analyses: savedOf.get(day), saved: true };
};
// Método que se ve: el elegido o, si ese día solo se guardó el otro, el otro.
app.shownView = ({ analyses, saved } = app.shownAnalyses()) => {
  const view = app.state.analysisView;
  return !saved || analyses[view] ? view : Object.keys(analyses).find((m) => analyses[m]) || view;
};

// Guarda en el historial los análisis que aún no se guardaron.
app.saveAnalyses = async (list = Object.values(app.state.analyses)) => {
  // También sin picks si tiene errores de cuota (el modelo pide más partidos que los errores).
  const pending = list.filter((a) => a && !a.saved && (a.candidates.length || a.errores?.length || a.erroresGrid?.length));
  if (!pending.length || !store.canWrite()) return;
  try {
    await history.saveAnalysis(pending);
    for (const a of pending) a.saved = true;
    app.state.index = await history.loadIndex();
    const { date } = pending[0];
    app.state.dayCache.delete(date);
    if (app.state.openDays.has(date) || app.state.selector.open.has(date)) loadDay(date); // el día abierto en Historial o en Selector se vuelve a leer
    const what = pending.length > 1 ? 'Análisis estadístico y de red neuronal guardados' : 'Análisis guardado';
    toast(`${what} ${store.isGithub() ? 'en GitHub' : 'en este navegador'}`);
  } catch (e) {
    toast(`No se pudo guardar: ${e.message}`, 6000);
  }
  render();
};

// Las aperturas de cuota que guardaba el Modo A+ Ultra (quitado el 19/12/2026) en este
// navegador ya no se usan: se borran.
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k?.startsWith('bdp:apertura:')) localStorage.removeItem(k);
  }
} catch {
  // sin almacenamiento local: no hay nada que borrar
}

const RUN_TITLE = { estadistico: 'Análisis estadístico', red_neuronal: 'Análisis con red neuronal', doble: 'Doble Análisis: estadístico y red neuronal' };

// methods: ['estadistico'], ['red_neuronal'] o los dos (Doble Análisis).
// Los datos se piden una sola vez y cada método se guarda por separado en el historial.
async function runAnalysis(methods) {
  const events = [...app.state.selected.values()];
  if (!events.length) return;
  const title = RUN_TITLE[methods.length > 1 ? 'doble' : methods[0]];
  busy(title, 'Preparando…', 0);
  try {
    if (methods.includes('red_neuronal') && !app.state.network) app.state.network = await history.loadNetwork();
    if (!app.state.calibration) app.state.calibration = await history.loadCalibration();
    const results = await analyzeMany(events, {
      methods,
      settings: app.state.settings,
      network: app.state.network,
      onProgress: (text, fraction) => busy(title, text, fraction),
    });
    if (app.state.analysesDate !== app.state.date) app.state.analyses = { estadistico: null, red_neuronal: null };
    app.state.analysesDate = app.state.date;
    Object.assign(app.state.analyses, results);
    app.state.analysisView = methods[0];
    idle();
    scrollOf.delete('analisis'); // un análisis nuevo se ve desde arriba
    showTab('analisis');
    // Errores de cuota (lee los datos de los partidos): van al historial con el análisis.
    const errores = await views.errores.track().catch(() => []);
    const erroresGrid = await views.errores.trackGrid().catch(() => []); // las 18 combinaciones, para compararlas
    for (const r of Object.values(results)) Object.assign(r, { errores, erroresGrid });
    // Selector: los picks de este análisis que cumplen las reglas de Core (se guardan con él).
    busy('Selector', 'Leyendo Core…', 1);
    app.state.selector.run = await app.selectorFor(Object.values(results)).catch((e) => ({ error: e.message }));
    if (app.state.selector.run?.general) for (const r of Object.values(results)) r.selector = Object.fromEntries(history.SELECTOR_SECTIONS.map(([id]) => [id, app.state.selector.run[id] || []]));
    render();
    idle();
    if (store.canWrite()) {
      busy('Guardando en el historial…', '', 1);
      await app.saveAnalyses(Object.values(results));
    }
    // Analista (IA): sigue en segundo plano con lo que ya está guardado.
    app.runAnalista(Object.values(results));
    // Analizados: se desmarcan (el análisis queda en la pestaña Análisis y en el Historial).
    app.state.selected.clear();
    saveSelection();
    renderHeader();
  } catch (e) {
    toast(`El análisis falló: ${e.message}`, 7000);
  } finally {
    idle();
  }
}

app.setHistMethod = (method) => {
  app.state.histMethod = method;
  render();
};

app.setDayPanel = (patch) => {
  Object.assign(app.state.dayPanel, patch);
  render();
};

app.showMoreDays = () => {
  app.state.histDays += 14;
  render();
};

app.setPickMethod = (method) => {
  app.state.pickMethod = method;
  render();
};

app.setGrid = (patch) => {
  Object.assign(app.state.grid, patch);
  render();
};

app.setHistLevel = (level) => {
  app.state.histLevel = level;
  render();
};

app.setHistStatus = (status) => {
  app.state.histStatus = status;
  render();
};

app.setHistOrigin = (origin) => {
  app.state.histOrigin = app.state.histOrigin === origin ? null : origin;
  render();
};

// ---- Core ----

app.setCore = (patch) => {
  Object.assign(app.state.core, patch);
  render();
};

// Lee las listas de Core de cada día desde el 18/10 (un archivo por mes). Las que faltan
// o quedaron viejas (otro resumen del día) se rehacen desde el archivo del día y, si se
// puede escribir, se guardan.
let corePromise = null;
app.loadCore = () => {
  if (app.state.core.days || !app.state.index) return Promise.resolve();
  return (corePromise ||= readCore().finally(() => (corePromise = null)));
};
async function readCore() {
  const c = app.state.core;
  c.loading = true;
  const summaries = app.state.index.days || {};
  const dates = Object.keys(summaries)
    .filter((d) => d >= history.CORE_FROM)
    .sort();
  const days = {};
  try {
    const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
    const files = Object.fromEntries(await Promise.all(months.map(async (m) => [m, await store.read(history.corePath(m)).catch(() => null)])));
    const stale = [];
    for (const d of dates) {
      const entry = files[d.slice(0, 7)]?.days?.[d];
      if (entry?.v === history.CORE_VERSION && entry.sig === history.coreSig(summaries[d])) days[d] = entry;
      else stale.push(d);
    }
    const fresh = {};
    for (const [i, d] of stale.entries()) {
      c.progress = `Preparando las apuestas guardadas: día ${i + 1} de ${stale.length}…`;
      if (app.state.tab === 'core') render();
      const day = await store.read(history.dayPath(d));
      if (day) days[d] = fresh[d] = history.coreEntry(day);
    }
    if (Object.keys(fresh).length && store.canWrite()) await history.saveCore(fresh).catch(() => {});
    c.days = days;
  } catch (e) {
    toast(`No se pudo leer Core: ${e.message}`, 6000);
    c.days = days;
  }
  c.loading = false;
  c.progress = '';
  if (app.state.tab === 'core' || app.state.tab === 'selector') render();
}

// Selector: reglas con todo Core (todos los días y deportes) y los picks de los análisis
// hechos juntos que las cumplen: { date, rules, general, linea }.
app.selectorFor = async (results) => {
  if (!app.state.index) app.state.index = await history.loadIndex();
  await app.loadCore();
  const rules = selector.rulesFromCore(app.state.core.days || {});
  const plRules = selector.playerRulesFromCore(app.state.core.days || {});
  return { date: results[0]?.date, created: results[0]?.created, rules: rules.length, plRules: plRules.length, ...selector.selectBets(results, rules, plRules) };
};

// Veredictos del Analista de días anteriores (para la memoria de la IA): los últimos
// días del índice que tienen apuestas del Analista.
async function analistaHistory(before, days = 30) {
  const dates = Object.entries(app.state.index?.days || {})
    .filter(([d, s]) => d < before && Object.values(s.selector?.analista || {}).some((x) => x.n))
    .map(([d]) => d)
    .sort()
    .slice(-days);
  const out = [];
  for (const d of dates) {
    try {
      const day = app.state.dayCache.get(d) || (await store.read(history.dayPath(d)));
      out.push(...(day?.selector?.analista || []));
    } catch {
      // un día que no se puede leer no frena al Analista
    }
  }
  return out;
}

// Analista: elige las mejores del día entre los picks de estos análisis y la IA (Gemini)
// dice Apostar o No apostar. Corre en segundo plano; al terminar, se guarda en el día.
app.runAnalista = async (results) => {
  const st = app.state.analista;
  const date = results?.[0]?.date;
  if (!date) return;
  if (st.status === 'running') return toast('El Analista ya está trabajando');
  if (!gemini.hasKey()) {
    Object.assign(st, { status: 'sin-clave', date, results, total: 0, done: 0, items: [], errors: [], error: null });
    return render();
  }
  Object.assign(st, { status: 'running', date, results, total: 0, done: 0, match: 'Eligiendo las candidatas…', items: [], errors: [], error: null });
  render();
  try {
    // Lo ya analizado ese día no se repite; el top es por día.
    let day = null;
    try {
      day = await store.read(history.dayPath(date));
    } catch {
      // sin el día guardado: se analizan todas
    }
    const before = day?.selector?.analista || [];
    const cands = analista.analystCandidates(results, { taken: new Set(before.map(history.selectorKey)), already: before.length });
    st.total = cands.length;
    if (!cands.length) {
      st.status = 'done';
      st.match = before.length >= analista.ANALYST_TOP ? `Ya hay ${before.length} apuestas analizadas hoy.` : 'Ninguna apuesta de este análisis pasa el filtro.';
      return render();
    }
    st.match = 'Leyendo la memoria…';
    render();
    const memory = analista.memoryText(await analistaHistory(date));
    const out = await analista.runAnalyst(cands, {
      ask: gemini.ask,
      research: gemini.RESEARCH_MODELS,
      verdict: gemini.VERDICT_MODELS,
      memory,
      onProgress: ({ done, match, items }) => {
        Object.assign(st, { done, match, items: [...items] });
        render();
      },
    });
    Object.assign(st, { items: out.items, errors: out.errors });
    if (out.items.length && store.canWrite()) {
      await history.saveSelectorAdd(date, { analista: out.items });
      app.state.index = await history.loadIndex();
      app.state.dayCache.delete(date);
      if (app.state.selector.open.has(date)) loadDay(date);
    }
    st.status = 'done';
    const apostar = out.items.filter((b) => b.ia.veredicto === 'apostar').length;
    toast(`Analista: ${apostar} para apostar de ${out.items.length}${out.errors.length ? ` · ${out.errors.length} sin analizar` : ''}`, 5000);
  } catch (e) {
    Object.assign(st, { status: 'error', error: e.message });
    toast(`Analista: ${e.message}`, 7000);
  }
  render();
};

app.setSelector = (patch) => {
  Object.assign(app.state.selector, patch);
  render();
};

app.toggleSelectorDay = (date) => {
  const { open } = app.state.selector;
  if (open.has(date)) open.delete(date);
  else {
    open.add(date);
    app.ensureDay(date);
  }
  render();
};

app.setLevelFilter = (level) => {
  app.state.levelFilter = level;
  render();
};

app.setSportFilter = (sport) => {
  app.state.sportFilter = sport;
  render();
};

app.setAnalysisView = (method) => {
  app.state.analysisView = method;
  render();
};

app.copyAnalysis = async () => {
  try {
    const shown = app.shownAnalyses();
    const a = shown.analyses[app.shownView(shown)];
    await navigator.clipboard.writeText(analysisText(a, app.state.levelFilter, viewSport(app, a)));
    toast('Picks copiados');
  } catch {
    toast('No se pudo copiar');
  }
};

// ---- Historial ----

app.reloadHistory = async () => {
  app.state.indexError = null;
  try {
    const before = app.state.index?.days || {};
    app.state.index = await history.loadIndex({ upgrade: true });
    // Los días ya leídos cuyo resumen no cambió se quedan: volver a descargarlos no trae nada nuevo.
    const { days } = app.state.index;
    for (const date of [...app.state.dayCache.keys()]) {
      const same = app.state.dayCache.get(date) && before[date] && JSON.stringify(before[date]) === JSON.stringify(days[date]);
      if (!same) app.state.dayCache.delete(date);
    }
    app.state.network = await history.loadNetwork();
    app.state.calibration = await history.loadCalibration();
    app.state.core.days = null; // Core se vuelve a leer al abrirla
    if (store.isGithub()) {
      const paths = await store.localPaths();
      app.state.localFiles = paths.filter((p) => p.startsWith('data/historial/2') || p.startsWith('data/entrenamiento/')).length;
    }
  } catch (e) {
    app.state.indexError = e.message;
    toast(`No se pudo leer el historial: ${e.message}`, 6000);
  }
  for (const date of new Set([...app.state.openDays, ...app.state.selector.open])) app.ensureDay(date);
  render();
};

// Solo queda la última lectura pedida de cada día (una anterior puede terminar después).
const dayTurn = new Map();
async function loadDay(date) {
  const turn = (dayTurn.get(date) || 0) + 1;
  dayTurn.set(date, turn);
  let day = null;
  try {
    day = await store.read(history.dayPath(date));
  } catch (e) {
    toast(e.message);
  }
  if (dayTurn.get(date) !== turn) return;
  app.state.dayCache.set(date, day);
  if (['analisis', 'historial', 'selector'].includes(app.state.tab)) render();
}

// Lee el día (una vez) aunque no esté abierto: Random Bets sortea entre sus apuestas.
const dayLoading = new Set();
app.ensureDay = (date) => {
  if (app.state.dayCache.has(date) || dayLoading.has(date)) return;
  dayLoading.add(date);
  loadDay(date).finally(() => dayLoading.delete(date));
};

app.setRandomN = (n) => {
  app.state.randomN = Math.min(99, Math.max(1, Math.round(Number(n)) || 1));
  LS.set('bdp:random-n', app.state.randomN);
};

app.setDraw = (patch) => {
  Object.assign(app.state.draw, patch);
  render();
};

// Random Bets: sortea entre las apuestas por jugar del día elegido arriba y lo guarda en su
// historial. scope: lo elegido en el sorteo de una vista del detalle (sin scope, el general).
app.randomBets = async (n, scope = null) => {
  app.setRandomN(n);
  const { date, randomN } = app.state;
  busy(scope ? 'Sorteo' : 'Random Bets', 'Sorteando y guardando…', 0.5);
  try {
    const r = await history.saveRandomDraw(date, randomN, { scope });
    app.state.dayCache.set(date, r.day ?? null);
    if (!r.draw) toast('No quedan apuestas por jugar de ese día');
    else {
      app.state.index = await history.loadIndex();
      const k = r.draw.bets.length;
      const short = k < randomN ? ` (solo había ${k} de mercados distintos)` : '';
      toast(`${scope ? r.draw.label : 'Random Bets'}: ${k} ${k === 1 ? 'apuesta sorteada' : 'apuestas sorteadas'} de ${r.pool}${short}, guardadas en el historial (vista Random Bets)`, 6000);
    }
  } catch (e) {
    toast(`No se pudo sortear: ${e.message}`, 6000);
  } finally {
    idle();
  }
  render();
};

app.toggleDay = (date) => {
  const { openDays } = app.state;
  if (openDays.has(date)) openDays.delete(date);
  else {
    openDays.add(date);
    app.ensureDay(date);
  }
  render();
};

app.updateResults = async () => {
  busy('Actualizando resultados', 'Preparando…', 0);
  try {
    const r = await history.updateResults({ onProgress: (text, f) => busy('Actualizando resultados', text, f) });
    await app.reloadHistory();
    const parts = [
      r.checked ? `Resultados: ${r.resolved} apuestas liquidadas` : 'No hay partidos terminados pendientes de liquidar',
      r.skipped ? `${r.skipped} partidos de Sofascore esperan a la extensión` : '',
    ];
    toast(parts.filter(Boolean).join(' · '), 7000);
  } catch (e) {
    toast(`No se pudieron actualizar: ${e.message}`, 7000);
  } finally {
    idle();
  }
};

app.uploadLocal = async () => {
  busy('Subiendo a GitHub', '', 0);
  try {
    const r = await history.uploadLocalToGithub({ onProgress: (text, f) => busy('Subiendo a GitHub', text, f) });
    toast(`${r.files} archivos subidos a GitHub`);
    await app.reloadHistory();
  } catch (e) {
    toast(e.message, 6000);
  } finally {
    idle();
  }
};

// ---- Ajustes ----

function openSettings() {
  const s = app.state.settings;
  const f = $('#settings-form');
  f.alta.value = Math.round(s.alta * 1000) / 10;
  f.moderadaAlta.value = Math.round(s.moderadaAlta * 1000) / 10;
  f.moderada.value = Math.round(s.moderada * 1000) / 10;
  f.minOdds.value = s.minOdds;
  f.comboTargets.value = s.comboTargets.join(', ');
  f.comboMinProb.value = Math.round(s.comboMinProb * 100);
  f.valueMin.value = Math.round((s.valueMin ?? DEFAULT_SETTINGS.valueMin) * 1000) / 10;
  f.comboMaxLegs.value = s.comboMaxLegs;
  const off = s.marketsOff || [];
  const sports = [...new Set(MARKETS.map((m) => m.sport))];
  $('#market-groups').replaceChildren(
    ...sports.map((sport) =>
      h(
        'div',
        { class: 'market-sport' },
        h('b', {}, `${sportOf(sport).icon} ${sportOf(sport).name}`),
        ...MARKETS.filter((m) => m.sport === sport).map((m) =>
          h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'market', value: m.id, checked: !off.includes(m.id) }), ` ${m.name}`),
        ),
      ),
    ),
  );
  f.betanoAllMarkets.checked = s.betanoAllMarkets !== false;
  f.ghToken.value = '';
  renderGithubStatus();
  f.geminiKey.value = '';
  renderGeminiStatus();
  $('#settings').showModal();
}

// ---- Clave de Gemini (Analista) en el navegador ----

function renderGeminiStatus(text, cls = 'note') {
  const el = $('#gemini-status');
  el.className = cls;
  el.textContent = text || (gemini.hasKey() ? 'Clave guardada en este navegador. El Analista corre después de cada análisis.' : 'Sin clave: el Analista no corre.');
  $('#gemini-forget').hidden = !gemini.hasKey();
}

async function saveGeminiKey() {
  const input = $('#settings-form').geminiKey;
  const key = input.value.trim();
  if (!key) return renderGeminiStatus('Pega la clave primero.');
  renderGeminiStatus('Probando la clave…');
  try {
    const found = await gemini.testKey(key);
    gemini.setKey(key);
    input.value = '';
    if (!found.research.length || !found.verdict.length) return renderGeminiStatus(`Clave guardada, pero faltan modelos: investigación ${found.research.join(', ') || 'ninguno'}; veredicto ${found.verdict.join(', ') || 'ninguno'}.`, 'note err');
    renderGeminiStatus(`Clave guardada. Investigación: ${found.research.join(', ')}. Veredicto: ${found.verdict.join(', ')}.`, 'note ok');
  } catch (e) {
    renderGeminiStatus(`La clave no funciona: ${e.message}`, 'note err');
  }
}

function forgetGeminiKey() {
  gemini.forget();
  gemini.resetModels();
  renderGeminiStatus();
  toast('Clave de Gemini borrada de este navegador');
}

// ---- Token de GitHub en el navegador ----

function renderGithubStatus(text) {
  const el = $('#gh-status');
  const { mode, info, tokenError } = app.storage;
  el.className = 'note';
  if (text) el.textContent = text;
  else if (mode === 'github-web') {
    el.textContent = `Conectado a ${info.repo} (rama ${info.branch}). El historial se guarda en GitHub.`;
    el.className = 'note ok';
  } else if (tokenError) {
    el.textContent = `El token guardado no funciona: ${tokenError}.`;
    el.className = 'note err';
  } else if (mode === 'github') el.textContent = 'Guardando en GitHub con el token de la extensión. Pega aquí un token para usarlo también en el celular.';
  else el.textContent = 'Sin token: el historial se guarda solo en este navegador.';
  $('#gh-forget').hidden = !gh.hasToken();
}

async function saveToken() {
  const input = $('#settings-form').ghToken;
  const token = input.value.trim();
  if (!token) return renderGithubStatus('Pega el token primero.');
  renderGithubStatus('Probando el token…');
  try {
    gh.setConfig({ token });
  } catch (e) {
    return renderGithubStatus(e.message);
  }
  app.storage = await store.init();
  input.value = '';
  renderGithubStatus();
  if (app.storage.mode === 'github-web') toast('Token guardado: el historial se guarda en GitHub');
  await app.reloadHistory();
}

async function forgetToken() {
  gh.forget();
  app.storage = await store.init();
  renderGithubStatus();
  toast('Token borrado de este navegador');
  await app.reloadHistory();
}

function closeSettings(action) {
  const f = $('#settings-form');
  if (action === 'reset') app.state.settings = { ...DEFAULT_SETTINGS };
  if (action === 'save') {
    const targets = f.comboTargets.value
      .split(/[,;\s]+/)
      .map(Number)
      .filter((x) => x > 1);
    const next = {
      alta: Number(f.alta.value) / 100,
      moderadaAlta: Number(f.moderadaAlta.value) / 100,
      moderada: Number(f.moderada.value) / 100,
      minOdds: Number(f.minOdds.value),
      comboTargets: targets.length ? targets : DEFAULT_SETTINGS.comboTargets,
      comboMinProb: Number(f.comboMinProb.value) / 100,
      valueMin: Math.max(0, Number(f.valueMin.value) || 0) / 100,
      comboMaxLegs: Math.round(Number(f.comboMaxLegs.value)),
      marketsOff: [...f.querySelectorAll('input[name=market]:not(:checked)')].map((x) => x.value),
      betanoAllMarkets: f.betanoAllMarkets.checked,
    };
    if (next.marketsOff.length === MARKETS.length) {
      toast('Elige al menos un mercado para los picks', 6000);
      return;
    }
    if (!(next.alta > next.moderadaAlta && next.moderadaAlta > next.moderada)) {
      toast('Los niveles deben ir de mayor a menor: alta > moderada-alta > moderada', 6000);
      return;
    }
    app.state.settings = next;
  }
  LS.set('bdp:ajustes', app.state.settings);
  if (action !== 'cancel') toast('Ajustes guardados. Se aplican en el próximo análisis.');
}

// ---- Inicio ----

async function init() {
  views.partidos = new PartidosView($('#tab-partidos'), app);
  views.datos = new DatosView($('#tab-datos'), app);
  views.errores = new ErroresView($('#tab-errores'), app);
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab));
  if ('scrollRestoration' in browserHistory) browserHistory.scrollRestoration = 'manual'; // cada pestaña recuerda su lugar (scrollOf)
  fitTabs();
  window.addEventListener('resize', fitTabs);
  window.addEventListener('popstate', () => showTab(tabOfUrl(), { push: false }));
  showTab(tabOfUrl(), { push: false, draw: false }); // se dibuja más abajo, ya con la fuente y el guardado
  $('#date').addEventListener('change', (e) => e.target.value && setDate(e.target.value));
  $('#prev-day').addEventListener('click', () => setDate(addDays(app.state.date, -1)));
  $('#next-day').addEventListener('click', () => setDate(addDays(app.state.date, 1)));
  $('#today').addEventListener('click', () => setDate(limaToday()));
  $('#run-stats').addEventListener('click', () => runAnalysis(['estadistico']));
  $('#run-nn').addEventListener('click', () => runAnalysis(['red_neuronal']));
  $('#run-both').addEventListener('click', () => runAnalysis(['estadistico', 'red_neuronal']));
  $('#open-settings').addEventListener('click', openSettings);
  $('#settings').addEventListener('close', () => closeSettings($('#settings').returnValue));

  $('#gh-save').addEventListener('click', saveToken);
  $('#gh-forget').addEventListener('click', forgetToken);
  $('#gemini-save').addEventListener('click', saveGeminiKey);
  $('#gemini-forget').addEventListener('click', forgetGeminiKey);

  loadSelection();
  renderHeader();
  const info = await ext.detect();
  app.extOk = Boolean(info);
  app.extVersion = info?.version;
  // Sin extensión (p. ej. en el celular) se usan los datos automáticos.
  if (!app.state.source) app.state.source = app.extOk ? 'sofascore' : 'auto';
  if (app.state.source === 'sofascore' && !app.extOk) app.state.source = 'auto';
  app.storage = await store.init();
  if (app.storage.tokenError) toast(`El token de GitHub no funciona: ${app.storage.tokenError}. Revísalo en ⚙ Ajustes.`, 8000);
  render();
  app.loadSport(app.state.sport);
  await app.reloadHistory();
}

init();
