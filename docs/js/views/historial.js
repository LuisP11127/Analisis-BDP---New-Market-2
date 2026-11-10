// Pestaña "Historial": seguimiento por separado del análisis estadístico y del
// de red neuronal (aciertos, ganancia y ROI por nivel y de las combinadas), de los
// errores de cuota (aparte: son los mismos en los dos métodos), de Random Bets (sorteos
// entre todas las apuestas del día), apuestas guardadas por día (por método, por tipo
// de mercado o los sorteos) y estado de las redes especializadas. El detalle de cada
// día va en bloques plegables (deporte → liga → partido y, en el básquet, un bloque
// por jugador), filtrado por nivel y por resultado.
import { MIN_REAL_TEST, MIN_SAMPLES } from '../analysis/neural.js';
import { archiveResults, BOOKMAKERS, CALIBRATION_RESULTS, isCalibrated, isPlayerMarket, LEVELS, MAIN_LEVELS } from '../analysis/picks.js';
import { addSides, betFilter, byMarketType, compareBets, CURRENT_VERSION, dayBets, DRAW_KINDS, DRAW_LEVELS, drawKind, betAverage, drawLabel, dayPlayers, emptyMethodStats, hitRate, isCurrentMarket, latestByMethod, LEVEL_FILTERS, marketBets, playerOf, RANDOM_ORIGINS, randomPool, roi, sideOf, SIDES, sideStats, sidesOf, sortedMarketTypes, statsOf, STATUS_FILTERS, totals, versionOf } from '../history.js';
import { fatigueText } from '../analysis/cansancio.js';
import { POSITION_NAME } from '../analysis/players.js';
import { ACTIVE_SPORTS, sportOf } from '../sports.js';
import { fmtDateTime, fmtDay, fmtTime, groupBy, h, pct } from '../util.js';
import { bySportAndLeague } from './grupos.js';
import { GRID, GRID_LEVELS, GRID_NS, GRID_VENUES, LEVELS as ERROR_LEVELS, VENUE_NAMES } from '../errores.js';

const STATUS = { won: 'Ganada', lost: 'Perdida', void: 'Nula', pending: 'Pendiente', half_won: 'Medio ganada', half_lost: 'Medio perdida' };
const LEVEL_NAME = Object.fromEntries(LEVELS.map((l) => [l.id, l.name]));
const METHODS = [
  ['estadistico', 'Análisis estadístico', 'Estadístico'],
  ['red_neuronal', 'Análisis con red neuronal', 'Red neuronal'],
];
const SHORT = Object.fromEntries(METHODS.map(([id, , short]) => [id, short]));
// Qué muestra cada día: los dos métodos, uno, las apuestas por nivel de confianza, por lado
// (vs: Más/Menos, Sí/No, Local/Visita), por tipo de mercado, los errores de cuota de cada
// combinación de lugar, partidos y exigencia o los sorteos de Random Bets.
const DAY_VIEWS = [['ambos', 'Ambos'], ...METHODS.map(([id, , short]) => [id, short]), ['nivel', 'Nivel de confianza'], ['vs', 'vs'], ['mercado', 'Por tipo de mercado'], ['errores', 'Errores de cuota'], ['random', 'Random Bets']];
// Vistas que muestran los picks de un método elegido con una lista desplegable.
const PICK_VIEWS = new Set(['nivel', 'vs']);
const SIDE_NAME = Object.fromEntries(SIDES);
const SIDE_PAIRS = [
  ['over', 'under'],
  ['yes', 'no'],
  ['home', 'away'],
];
const VS_SPORTS = ['football', 'basketball']; // por tipo de mercado
const ZERO = { won: 0, lost: 0, pending: 0, staked: 0, profit: 0 };

const LEVEL_SHORT = { alta: 'Alta', moderada_alta: 'Mod-alta', moderada: 'Moderada', baja: 'Baja' };
const LEVEL_COLOR = { alta: 'alta', moderada_alta: 'modalta', moderada: 'mod', baja: 'baja' };

// Suma de dos resúmenes (lo de los tres niveles principales más lo de Baja).
const plus = (a = ZERO, b = ZERO) => Object.fromEntries(['n', 'won', 'lost', 'void', 'pending', 'profit', 'staked'].map((k) => [k, (a[k] || 0) + (b[k] || 0)]));

// Filas por nivel: los tres principales y su total, Baja (que hoy son casi todos los
// picks), el total con Baja y las combinadas.
const levelRows = (m) => [
  ...MAIN_LEVELS.map((l) => statsRow(l.name, m.byLevel?.[l.id] || ZERO)),
  statsRow('Total sin Baja', m, 'total'),
  statsRow('Baja', m.byLevel?.baja || ZERO, 'aparte'),
  statsRow('Total con Baja', plus(m, m.byLevel?.baja), 'total'),
  statsRow('Combinadas', m.combos || ZERO),
  // Aparte: la opción con más valor de cada mercado (no son los picks de arriba).
  statsRow('Con valor (aparte)', m.valor || ZERO, 'aparte'),
  statsRow('Combinadas con valor', m.valorCombos || ZERO),
];

// Porcentaje de acierto (acertadas de las resueltas), o nada si no hay resueltas.
const hitPct = (st) => (st.won + st.lost ? h('span', { class: 'lvl-pct' }, ` · ${pct(st.won / (st.won + st.lost))}`) : null);

// Aciertos de un día por nivel de confianza: "Alta 3/4 · 75%" (acertadas / resueltas).
function levelChips(m) {
  const items = [...LEVELS.map((l) => [l.id, LEVEL_SHORT[l.id] || l.name, m.byLevel?.[l.id]]), ['combo', 'Combinadas', m.combos], ['valor', 'Con valor', m.valor]];
  return items
    .filter(([, , st]) => st?.n)
    .map(([id, name, st]) => {
      const resolved = st.won + st.lost;
      const title = `${name}: ${st.won} acertadas de ${resolved} resueltas${st.pending ? `, ${st.pending} pendientes` : ''}${st.void ? `, ${st.void} nulas` : ''}`;
      return h('span', { class: `chip lvl lvl-${id}`, title }, h('span', { class: 'lvl-name' }, name), ` ${st.won}/${resolved}`, hitPct(st), st.pending ? h('span', { class: 'note' }, ` +${st.pending}`) : null);
    });
}

// Tabla del día por nivel (al abrir el día).
function dayTables(s, filter) {
  if (!s?.methods) return null;
  const list = METHODS.filter(([id]) => s.methods[id] && (filter === 'ambos' || filter === id));
  if (!list.length) return null;
  return h(
    'div',
    { class: 'day-tables' },
    list.map(([id]) => {
      const m = s.methods[id];
      return h(
        'div',
        { class: 'day-table' },
        h('h4', {}, `${SHORT[id]}: aciertos del día por nivel`),
        statsTable(levelRows(m)),
      );
    }),
  );
}

// Las tablas del día, en un bloque plegable (cerrado de fábrica: la cabecera del día ya
// trae los aciertos de cada nivel).
function dayTablesFold(app, date, s, filter) {
  const tables = dayTables(s, filter);
  return tables ? fold(app, `${date}|tablas`, false, h('span', { class: 'fold-name' }, 'Aciertos del día por nivel', h('span', { class: 'note' }, ' · con ganancia y ROI')), tables, 'day-tables-fold') : null;
}

const money = (x) => h('span', { class: x > 0 ? 'pos' : x < 0 ? 'neg' : '' }, `${x > 0 ? '+' : ''}${x.toFixed(2)} u`);
const pill = (status) => h('span', { class: `status-pill ${status}` }, STATUS[status] || status);

function statsRow(name, s, cls = '') {
  const hr = hitRate(s);
  const r = roi(s);
  return h(
    'tr',
    { class: cls },
    h('td', {}, name),
    h('td', { class: 'num' }, `${s.won + s.lost}`),
    h('td', { class: 'num' }, hr == null ? '–' : pct(hr)),
    h('td', { class: 'num' }, s.staked ? money(s.profit) : '–'),
    h('td', { class: 'num' }, r == null ? '–' : `${r > 0 ? '+' : ''}${Math.round(r * 100)}%`),
    h('td', { class: 'num hide-sm' }, `${s.pending}`),
  );
}

function statsTable(rows) {
  return h('div', { class: 'table-wrap' }, statsTableInner(rows));
}

function statsTableInner(rows) {
  return h(
    'table',
    {},
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', {}, ''),
        h('th', { class: 'num' }, 'Resueltas'),
        h('th', { class: 'num' }, 'Aciertos'),
        h('th', { class: 'num' }, 'Ganancia'),
        h('th', { class: 'num' }, 'ROI'),
        h('th', { class: 'num hide-sm' }, 'Pendientes'),
      ),
    ),
    h('tbody', {}, rows),
  );
}

// Errores de cuota: todos y por deporte.
function erroresPanel(s = ZERO) {
  const rows = [statsRow('Todos', s, 'total'), ...ACTIVE_SPORTS.filter((id) => s.bySport?.[id]?.n).map((id) => statsRow(`${sportOf(id).icon} ${sportOf(id).name}`, s.bySport[id]))];
  return h(
    'div',
    { class: 'panel' },
    h('h3', {}, 'Errores de cuota'),
    h('p', { class: 'note' }, 'La opción que favorecen los datos cuando la línea más pareja de la casa queda lejos de ellos (pestaña Errores de cuota), a 1 u cada una.'),
    statsTable(rows),
  );
}

// Cansancio (NBA): las dos apuestas de cada partido en que el local jugó ayer y la visita descansó.
const FATIGUE_NAMES = { OU: 'Más del total', HCP: 'Hándicap de la visita' };
function cansancioPanel(s) {
  const rows = s?.n ? [statsRow('Todas', s, 'total'), ...Object.entries(FATIGUE_NAMES).filter(([m]) => s.byMarket?.[m]?.n).map(([m, name]) => statsRow(name, s.byMarket[m]))] : [];
  return h(
    'div',
    { class: 'panel' },
    h('h3', {}, 'Cansancio (NBA)'),
    h('p', { class: 'note' }, 'Partidos en que el local jugó el día anterior y la visita descansó 2 días o más: Más del total y la visita en el hándicap, en la línea más pareja de Apuesta Total, a 1 u cada una. En las líneas de 2018-19 a 2025-26 acertaron 63 % y 62 %, pero eran pocos partidos: se siguen aquí antes de apostarlos. No cambian los picks.'),
    rows.length ? statsTable(rows) : h('p', { class: 'note' }, 'Todavía no hay partidos marcados (unos 16 por temporada).'),
  );
}
const fatigueLine = (e) => h('li', {}, pill(e.status), h('b', {}, withPos(e)), h('span', { class: 'note' }, ` @ ${e.odds.toFixed(2)} ${BOOKMAKERS[e.source] || e.source} · ${fatigueText(e.rest)}`), e.noData ? h('span', { class: 'note' }, ' · sin datos para liquidarla') : null);

// Errores de cuota guardados del día (de cualquier método).
// Error de cuota dentro de su partido: cuota, lo que dicen los datos y los enfrentamientos.
// % de la apuesta que dio el análisis: el guardado con el error (probs) o, en los días de
// antes, el del pick o "Con valor" con el mismo partido, mercado, lado y línea. Una vez
// si los dos métodos dicen lo mismo; si no, "Est. 62% · Red 58%". Sin dato: nada.
function errorProb(e) {
  const probs = e.probs || PROB_OF.get(`${e.eventId}|${e.market}|${e.sel}|${e.line}`) || {};
  const list = Object.entries(probs).filter(([, p]) => Number.isFinite(p));
  if (!list.length) return '';
  if (list.every(([, p]) => Math.abs(p - list[0][1]) < 0.005)) return ` · ${pct(list[0][1])}`;
  return ` · ${list.map(([m, p]) => `${TAG[m] || m} ${pct(p)}`).join(' · ')}`;
}

function errorLine(e) {
  const data = e.kind === 'margin' ? `diferencia ${e.avg > 0 ? '+' : ''}${e.avg}` : `prom. ${e.avg}`;
  const h2h = e.h2h ? ` · enfrent. ${e.kind === 'margin' && e.h2h.avg > 0 ? '+' : ''}${e.h2h.avg} (${e.h2h.hits} de ${e.h2h.of})` : '';
  return h(
    'li',
    {},
    pill(e.status),
    h('b', {}, withPos(e)),
    h('span', { class: 'note' }, ` @ ${e.odds.toFixed(2)} ${BOOKMAKERS[e.source] || e.source}${errorProb(e)} · ${data} · ${e.hits} de ${e.of}${h2h}`),
    e.noData ? h('span', { class: 'note' }, ' · sin datos para liquidarla') : null,
  );
}

// Random Bets: resultados de todos los sorteos, en total, por tipo de sorteo (el general
// y el de cada vista del detalle) y por deporte.
function randomPanel(s = ZERO) {
  const kinds = Object.keys(DRAW_KINDS).filter((id) => s.byKind?.[id]?.n);
  const sports = ACTIVE_SPORTS.filter((id) => s.bySport?.[id]?.n);
  const rows = [
    statsRow('Todas', s, 'total'),
    ...kinds.map((id, i) => statsRow(`🎲 ${id === 'general' ? 'General' : `Sorteo: ${DRAW_KINDS[id]}`}`, s.byKind[id], i ? '' : 'sep')),
    ...sports.map((id, i) => statsRow(`${sportOf(id).icon} ${sportOf(id).name}`, s.bySport[id], i ? '' : 'sep')),
  ];
  return h('div', { class: 'panel' }, h('h3', {}, 'Random Bets'), h('p', { class: 'note' }, 'Las apuestas de todos los sorteos (el general y los de cada vista del detalle), a 1 u cada una.'), statsTable(rows));
}

// De dónde salió una apuesta (uno o varios métodos, o un error de cuota) y su cuota.
const originTags = (from = []) => from.map((f) => h('span', { class: `origin-tag o-${f}` }, RANDOM_ORIGINS[f] || f));
const oddsNote = (b) => h('span', { class: 'note' }, Number.isFinite(b.odds) ? `@ ${b.odds.toFixed(2)} ${BOOKMAKERS[b.source] || b.source || ''}` : '');
const randomLine = (b) => legLine(b, [], [oddsNote(b), ...originTags(b.from)]);
const byStart = (list) => list.slice().sort((a, b) => a.start - b.start);

// El sorteo: cuántas (las elige el usuario) entre las apuestas por jugar del día
// elegido arriba, y el último sorteo de ese día.
function randomDrawPanel(app) {
  const { state } = app;
  const date = state.date;
  const loaded = state.dayCache.has(date);
  if (!loaded) app.ensureDay(date);
  const day = state.dayCache.get(date);
  const pool = loaded ? randomPool(day) : [];
  const dayName = fmtDay(date).toLowerCase();
  const input = h('input', { type: 'number', class: 'random-n', min: 1, max: 99, step: 1, value: String(state.randomN), inputmode: 'numeric', onchange: (e) => app.setRandomN(e.target.value) });
  const count = (id) => pool.filter((b) => b.from.includes(id)).length;
  const origins = [
    [count('estadistico'), (n) => `${n} del estadístico`],
    [count('red_neuronal'), (n) => `${n} de la red neuronal`],
    [count('errores'), (n) => `${n} ${n === 1 ? 'error' : 'errores'} de cuota`],
  ]
    .filter(([n]) => n)
    .map(([n, text]) => text(n))
    .join(' · ');
  const status = !loaded
    ? 'Leyendo las apuestas del día…'
    : pool.length
      ? `${pool.length} ${pool.length === 1 ? 'apuesta' : 'apuestas'} por jugar del ${dayName} (${origins}).`
      : day?.analyses?.length || day?.errores?.length
        ? `Ya no quedan apuestas por jugar del ${dayName}: sus partidos empezaron o ya se liquidaron.`
        : `No hay análisis guardados del ${dayName}: lanza el análisis o elige otra fecha arriba.`;
  const last = (day?.random || []).filter((r) => drawKind(r) === 'general').at(-1);
  return h(
    'div',
    { class: 'panel random-panel' },
    h(
      'div',
      { class: 'random-head' },
      h('h3', {}, 'Random Bets'),
      h('label', { class: 'random-count' }, 'Cuántas', input),
      h('button', { class: 'btn primary', disabled: !app.canSave() || !pool.length, onclick: () => app.randomBets(input.value) }, h('span', { 'aria-hidden': 'true' }, '🎲 '), 'Random Bets'),
    ),
    h(
      'p',
      { class: 'note' },
      'Sortea las que elijas entre todas las apuestas que mandó el análisis del día elegido arriba: estadístico, red neuronal y errores de cuota. Cada mercado de cada partido tiene la misma probabilidad de salir (con el generador criptográfico del navegador); si los análisis mandaron dos opciones del mismo mercado, sale una de ellas, al azar. Solo las de partidos que todavía no empiezan. Cada sorteo se guarda en el historial del día y se liquida como las demás.',
    ),
    h('p', { class: 'note random-pool' }, status),
    last
      ? h(
          'div',
          { class: 'random-last' },
          h('h4', {}, `Último sorteo: ${fmtDateTime(Date.parse(last.created))} · ${last.bets.length} de ${last.pool} ${last.pool === 1 ? 'apuesta' : 'apuestas'}`),
          h('ul', { class: 'leg-list' }, byStart(last.bets).map(randomLine)),
        )
      : null,
  );
}

// Sorteos de Random Bets del día, del más reciente al más viejo.
function randomBody(day, sport = 'todos', ok = () => true) {
  const shown = (b) => (sport === 'todos' || b.sport === sport) && ok(b);
  const draws = (day?.random || []).filter((r) => r.bets.some(shown));
  if (!draws.length) return null;
  return draws
    .slice()
    .reverse()
    .map((r) =>
      h(
        'div',
        { class: 'analysis-block' },
        h(
          'h4',
          {},
          h('span', { class: 'method-tag random' }, drawKind(r) === 'general' ? 'Random Bets' : `Sorteo · ${DRAW_KINDS[drawKind(r)]}`),
          drawKind(r) === 'general' ? null : h('span', { class: 'draw-label' }, ` ${r.label || drawLabel(r.scope)}`),
          h('span', { class: 'note' }, ` · ${fmtDateTime(Date.parse(r.created))} · ${r.bets.length} de ${r.pool} ${r.pool === 1 ? 'apuesta' : 'apuestas'}`),
        ),
        h('ul', { class: 'leg-list' }, byStart(r.bets.filter(shown)).map(randomLine)),
      ),
    );
}

// ---- Sorteo de cada vista del detalle ----

// Vistas con su sorteo (Random Bets tiene el suyo, el general, arriba).
const DRAW_VIEWS = new Set(['ambos', 'estadistico', 'red_neuronal', 'nivel', 'vs', 'mercado', 'errores']);
const SIDE_OPTIONS = [['todos', 'Todos los lados'], ...SIDES];

// Lo elegido para el sorteo de una vista (scope de history.randomPool). En "Nivel de
// confianza" y "vs", del método elegido en la vista; en "Por tipo de mercado", type.
function drawScope(view, d, method, type) {
  if (view === 'nivel') return { view, method, level: d.level };
  if (view === 'vs') return { view, method, side: d.side, level: d.level, sport: d.sport };
  if (view === 'mercado') return { view, type };
  if (view === 'errores') return { view, combo: `${d.venue}|${d.n}|${d.exig}`, sport: d.sport };
  return { view, level: d.level, sport: d.sport };
}

// Bloque plegable "Sorteo de esta vista": sus listas desplegables, cuántas y el botón,
// entre las apuestas por jugar del día elegido arriba que cumplen lo elegido. Cada
// sorteo se guarda en el día y se ve (con lo elegido) en Random Bets.
function viewDrawPanel(app, view) {
  const { state } = app;
  const date = state.date;
  const loaded = state.dayCache.has(date);
  if (!loaded) app.ensureDay(date);
  const day = state.dayCache.get(date);
  const d = state.draw;
  const now = Date.now();
  const set = (key) => (v) => app.setDraw({ [key]: v });
  // Tipos de mercado con apuestas por jugar del día (los de la vista "Por tipo de mercado").
  const types = view === 'mercado' && loaded ? byMarketType(marketBets(day).filter((b) => b.status === 'pending' && b.start > now && b.odds > 1 && isCurrentMarket(b))) : [];
  const type = types.some((t) => t.key === d.type) ? d.type : types[0]?.key || '';
  const scope = drawScope(view, d, state.pickMethod, type);
  const pool = loaded && (view !== 'mercado' || type) ? randomPool(day, now, scope) : [];
  const sportBox = selectBox('Deporte', d.sport, [['todos', 'Todos'], ...ACTIVE_SPORTS.map((id) => [id, `${sportOf(id).icon} ${sportOf(id).name}`])], set('sport'));
  const levelBox = selectBox('Nivel', d.level, DRAW_LEVELS, set('level'));
  const boxes = {
    nivel: [levelBox],
    vs: [selectBox('Lado', d.side, SIDE_OPTIONS, set('side')), levelBox, sportBox],
    mercado: types.length ? [selectBox('Tipo de mercado', type, types.map((t) => [t.key, `${sportOf(t.sport).icon} ${t.name} (${t.bets.length})`]), set('type'))] : [],
    errores: [
      selectBox('Lugar', d.venue, GRID_VENUES.map((v) => [v, VENUE_NAMES[v]]), set('venue')),
      selectBox('Partidos', d.n, GRID_NS.map((n) => [String(n), `Últimos ${n}`]), set('n')),
      selectBox('Exigencia', d.exig, GRID_LEVELS.map((l) => [l, ERROR_LEVELS[l].name]), set('exig')),
      sportBox,
    ],
  }[view] || [levelBox, sportBox];
  const dayName = fmtDay(date).toLowerCase();
  const status = !loaded
    ? 'Leyendo las apuestas del día…'
    : pool.length
      ? `${plural(pool.length, 'apuesta', 'apuestas')} por jugar del ${dayName} con lo elegido.`
      : day?.analyses?.length || day?.errores?.length
        ? `No quedan apuestas por jugar del ${dayName} con lo elegido: sus partidos empezaron, ya se liquidaron o no hay de este tipo.`
        : `No hay análisis guardados del ${dayName}: lanza el análisis o elige otra fecha arriba.`;
  const input = h('input', { type: 'number', class: 'random-n', min: 1, max: 99, step: 1, value: String(state.randomN), inputmode: 'numeric', onchange: (e) => app.setRandomN(e.target.value) });
  const last = (day?.random || []).filter((r) => drawKind(r) === view).at(-1);
  const methodNote = ['nivel', 'vs'].includes(view) ? ` Del método elegido en la vista (${SHORT[state.pickMethod]}).` : '';
  return fold(
    app,
    `draw|${view}`,
    false,
    [h('span', { class: 'fold-name' }, h('b', {}, '🎲 Sorteo de esta vista'), h('span', { class: 'note' }, ` · ${fmtDay(date)}`)), h('span', { class: 'fold-stats' }, h('span', { class: 'chip' }, loaded ? `${pool.length} por jugar` : '…'))],
    [
      h('p', { class: 'note' }, `Sortea entre las apuestas por jugar del día elegido arriba que cumplen lo elegido aquí (igual que Random Bets: cada mercado de cada partido con la misma probabilidad).${methodNote} Cada sorteo se guarda en el historial del día y se sigue en la vista Random Bets.`),
      h('div', { class: 'toolbar grid-selects' }, boxes),
      h('div', { class: 'random-head' }, h('span', { class: 'draw-label' }, drawLabel(scope)), h('label', { class: 'random-count' }, 'Cuántas', input), h('button', { class: 'btn primary', disabled: !app.canSave() || !pool.length, onclick: () => app.randomBets(input.value, scope) }, h('span', { 'aria-hidden': 'true' }, '🎲 '), 'Sortear')),
      h('p', { class: 'note random-pool' }, status),
      last ? h('div', { class: 'random-last' }, h('h4', {}, `Último sorteo de esta vista: ${fmtDateTime(Date.parse(last.created))} · ${last.label || drawLabel(last.scope)} · ${last.bets.length} de ${last.pool}`), h('ul', { class: 'leg-list' }, byStart(last.bets).map(randomLine))) : null,
    ],
    'draw-block',
  );
}

// Por tipo de mercado: resultados de todos los días (cada apuesta una vez, de
// cualquier método o error de cuota, de todos los niveles).
function marketPanel(byMarket, sport = 'todos', onlyErrors = false) {
  const types = sortedMarketTypes(byMarket).filter((t) => sport === 'todos' || t.sport === sport);
  return h(
    'div',
    { class: 'panel market-panel' },
    h('h3', {}, onlyErrors ? 'Por tipo de mercado · errores de cuota' : 'Por tipo de mercado'),
    h(
      'p',
      { class: 'note' },
      onlyErrors
        ? 'Solo los errores de cuota de cada día (los de la combinación elegida en la pestaña Errores de cuota), por tipo de mercado, a 1 u cada uno. Si un error de cuota también salió como pick, cuenta aquí igual.'
        : `Todas las apuestas de cada día: las del estadístico, las de la red neuronal y los errores de cuota, de todos los niveles (también Baja), una vez cada una y a 1 u. Las de Random Bets van en su pestaña. Los mercados "sin calibrar" se calibran solos con ${CALIBRATION_RESULTS} resultados con la línea real de la casa (de todos los partidos con cuotas que guarda el archivo diario, no solo los analizados): al lado, cuántos van.`,
    ),
    types.length
      ? statsTable(
          types.map((t) => {
            const [, market] = t.key.split(/\|(.*)/s);
            // Resultados del archivo diario (o, sin él, los de las apuestas guardadas).
            const resolved = archiveResults(t.sport, market) ?? t.stats.won + t.stats.lost;
            const uncal = isCalibrated(t.sport, market) ? '' : ` · sin calibrar: ${Math.min(resolved, CALIBRATION_RESULTS)} de ${CALIBRATION_RESULTS}${resolved >= CALIBRATION_RESULTS ? ' (se calibra en la próxima corrida)' : ''}`;
            return statsRow(`${sportOf(t.sport).icon} ${t.name}${uncal}`, t.stats);
          }),
        )
      : h('p', { class: 'note' }, onlyErrors ? 'Todavía no hay errores de cuota guardados.' : 'Todavía no hay apuestas guardadas.'),
  );
}

// Aciertos, pendientes y ganancia de un grupo de apuestas (cabecera de cada tipo de mercado).
function statChips(st) {
  return [
    st.won + st.lost ? h('span', { class: st.won >= st.lost ? 'chip ok' : 'chip err', title: 'Acertadas de las resueltas' }, `${st.won}/${st.won + st.lost}`, hitPct(st)) : null,
    st.pending ? h('span', { class: 'chip' }, `${st.pending} ${st.pending === 1 ? 'pendiente' : 'pendientes'}`) : null,
    st.staked ? money(st.profit) : null,
  ];
}

// Aciertos de un día por tipo de mercado (vista "Por tipo de mercado"): "⚽ Goles 9/16 · 56%"
// (acertadas / resueltas), en el orden de la lista y del deporte elegido.
function marketChips(byMarket, sport = 'todos') {
  return sortedMarketTypes(byMarket)
    .filter((t) => sport === 'todos' || t.sport === sport)
    .map((t) => {
      const st = t.stats;
      const resolved = st.won + st.lost;
      const title = `${t.name}: ${st.won} acertadas de ${resolved} resueltas${st.pending ? `, ${st.pending} pendientes` : ''}${st.void ? `, ${st.void} nulas` : ''}`;
      return h(
        'span',
        { class: `chip market-chip${resolved ? (st.won >= st.lost ? ' ok' : ' err') : ''}`, title },
        `${sportOf(t.sport).icon} ${t.name} ${st.won}/${resolved}`,
        hitPct(st),
        st.pending ? h('span', { class: 'note' }, ` +${st.pending}`) : null,
      );
    });
}

// Apuesta dentro de su tipo de mercado: partido, selección, cuota, nivel y de dónde salió.
// El % del pick (como en "Ambos"): uno si los dos métodos dicen lo mismo, si no, el de cada uno.
function marketPct(b) {
  const ps = Object.entries(b.ps || {});
  if (!ps.length) return null;
  if (ps.every(([, p]) => Math.abs(p - ps[0][1]) < 0.005)) return h('span', { class: 'note' }, ` ${pct(ps[0][1])}`);
  return h('span', { class: 'note' }, ` ${ps.map(([m, p]) => `${TAG[m] || m} ${pct(p)}`).join(' · ')}`);
}
const marketLine = (b) =>
  legLine(b, [], [oddsNote(b), b.level ? h('span', { class: 'lvl', style: `color:var(--${LEVEL_COLOR[b.level] || 'mod'})` }, LEVEL_NAME[b.level]) : null, marketPct(b), ...originTags(b.from)]);

// Apuestas del día ordenadas por tipo de mercado (en el orden de la lista), cada tipo
// en un bloque plegable con sus resultados.
function marketDayBody(app, date, day, sport = 'todos', ok = () => true) {
  if (!day) return h('div', { class: 'note' }, 'No se encontró el detalle de este día.');
  const onlyErrors = app.state.histOnlyErrors;
  const groups = byMarketType(marketBets(day).filter((b) => (sport === 'todos' || b.sport === sport) && ok(b) && (!onlyErrors || b.from.includes('errores'))));
  if (!groups.length) return h('div', { class: 'note' }, `Sin ${onlyErrors ? 'errores de cuota' : 'apuestas'}${sport === 'todos' ? '' : ` de ${sportOf(sport).name.toLowerCase()}`} este día${filtersNote(app, false)}.`);
  return groups.map((g) =>
    fold(
      app,
      `${date}|mercado|${g.key}`,
      false,
      [
        h('h4', {}, `${sportOf(g.sport).icon} ${g.name}`, h('span', { class: 'note' }, ` · ${g.bets.length} ${g.bets.length === 1 ? 'apuesta' : 'apuestas'}${g.current ? '' : ' · ya no se analiza: no cuenta en los resultados'}`)),
        h('div', { class: 'day-line market-stats' }, statChips(statsOf(g.bets))),
      ],
      h('ul', { class: 'leg-list' }, byStart(g.bets).map(marketLine)),
      'market-group',
    ),
  );
}

// ---- Errores de cuota por combinación de lugar, partidos y exigencia ----

const gridOf = (id) => GRID.find((g) => g.id === id);
const gridName = (id) => {
  const g = gridOf(id);
  return g ? `Últimos ${g.n} · ${ERROR_LEVELS[g.level].name} · ${VENUE_NAMES[g.venue]}` : id;
};
const ofSport = (c, sport) => (sport === 'todos' ? c : c?.bySport?.[sport]) || ZERO;
// Combinaciones elegidas con las listas desplegables (state.grid): las del lugar elegido,
// todas o solo las de esos partidos y esa exigencia.
const gridSelected = ({ venue, n, level }) => GRID.filter((g) => g.venue === venue && (n === 'todos' || g.n === Number(n)) && (level === 'todas' || g.level === level));

// Lista desplegable con su nombre: options [[valor, texto]].
const selectBox = (label, value, options, onchange) =>
  h(
    'label',
    { class: 'grid-select' },
    h('span', { class: 'note' }, label),
    h('select', { onchange: (e) => onchange(e.target.value) }, options.map(([v, name]) => h('option', { value: String(v), selected: String(v) === String(value) }, name))),
  );

// Listas desplegables: lugar (el de la tabla), partidos y exigencia (los de cada día).
function gridSelects(app) {
  const sel = app.state.grid;
  const box = (label, key, options) => selectBox(label, sel[key], options, (v) => app.setGrid({ [key]: v }));
  return h(
    'div',
    { class: 'toolbar grid-selects' },
    box('Lugar', 'venue', GRID_VENUES.map((v) => [v, VENUE_NAMES[v]])),
    box('Partidos', 'n', [['todos', 'Todos'], ...GRID_NS.map((n) => [n, `Últimos ${n}`])]),
    box('Exigencia', 'level', [['todas', 'Todas'], ...GRID_LEVELS.map((l) => [l, ERROR_LEVELS[l].name])]),
  );
}

// Tabla de 3 × 3 del lugar elegido: aciertos, ganancia y ROI de los errores de cuota de
// cada combinación (filas: últimos 5, 10 y 15; columnas: exigencia Baja, Media y Alta),
// de todos los días o de uno. La de mejor ROI (con al menos 10 resueltos) va marcada;
// tocar una casilla la elige en las listas desplegables.
function gridTable(app, grid = {}, sport = 'todos') {
  const sel = app.state.grid;
  const mine = GRID.filter((g) => g.venue === sel.venue);
  const chosen = new Set(gridSelected(sel).map((g) => g.id));
  const cells = Object.fromEntries(mine.map((g) => [g.id, ofSport(grid[g.id], sport)]));
  const resolved = (s) => s.won + s.lost;
  const best = mine
    .map((g) => g.id)
    .filter((id) => resolved(cells[id]) >= 10 && cells[id].staked)
    .sort((a, b) => roi(cells[b]) - roi(cells[a]))[0];
  const cell = (g) => {
    const s = cells[g.id];
    const r = hitRate(s);
    const cls = `grid-cell${s.n ? '' : ' empty'}${g.id === best ? ' best' : ''}${chosen.size < mine.length && chosen.has(g.id) ? ' sel' : ''}`;
    return h(
      'td',
      { class: cls, title: s.n ? `${gridName(g.id)}: ${s.won} acertados de ${resolved(s)} resueltos${s.pending ? `, ${s.pending} pendientes` : ''}` : gridName(g.id), onclick: () => app.setGrid({ n: String(g.n), level: g.level }) },
      s.n
        ? [
            h('b', { class: r == null ? '' : r >= 0.5 ? 'pos' : 'neg' }, r == null ? '–' : pct(r)),
            h('span', { class: 'note' }, `${s.won}/${resolved(s)}`),
            s.staked ? h('span', {}, money(s.profit), h('span', { class: 'note' }, ` · ROI ${roi(s) > 0 ? '+' : ''}${Math.round(roi(s) * 100)}%`)) : null,
            s.pending ? h('span', { class: 'note' }, plural(s.pending, 'pendiente', 'pendientes')) : null,
            g.id === best ? h('span', { class: 'note best-tag' }, 'mejor ROI') : null,
          ]
        : '–',
    );
  };
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'grid-table' },
      h('thead', {}, h('tr', {}, h('th', {}, VENUE_NAMES[sel.venue]), GRID_LEVELS.map((l) => h('th', {}, `Exigencia ${ERROR_LEVELS[l].name}`)))),
      h('tbody', {}, GRID_NS.map((n) => h('tr', {}, h('th', {}, `Últimos ${n}`), GRID_LEVELS.map((l) => cell(gridOf(`${sel.venue}|${n}|${l}`)))))),
    ),
  );
}

// Panel de arriba: la tabla de todos los días, con las listas desplegables.
function erroresGridPanel(app, grid = {}, sport = 'todos') {
  return h(
    'div',
    { class: 'panel grid-panel' },
    h('h3', {}, 'Errores de cuota por combinación'),
    h(
      'p',
      { class: 'note' },
      'Los errores de cuota de cada análisis con las 18 combinaciones de lugar (Todos, o el local solo de local y la visita solo de visita), partidos (últimos 5, 10 o 15 de cada equipo o jugador) y exigencia, a 1 u cada uno. Una misma apuesta puede salir en varias combinaciones. Con las listas se elige el lugar de la tabla y qué combinaciones ver en cada día (o se toca una casilla). Esta tabla suma todos los días; cada día tiene la suya. Se guardan desde esta versión: los días anteriores solo tienen la combinación elegida en la pestaña Errores de cuota.',
    ),
    gridSelects(app),
    gridTable(app, grid, sport),
  );
}

// Aciertos de un día en cada combinación elegida (cabecera del día en la vista "Errores de cuota").
const gridChips = (grid = {}, sport = 'todos', chosen = GRID) =>
  chosen
    .filter((g) => ofSport(grid[g.id], sport).n)
    .map((g) => {
      const s = ofSport(grid[g.id], sport);
      const resolved = s.won + s.lost;
      return h('span', { class: `chip market-chip${resolved ? (s.won >= s.lost ? ' ok' : ' err') : ''}` }, `${g.n}·${ERROR_LEVELS[g.level].name} ${s.won}/${resolved}`, hitPct(s), s.pending ? h('span', { class: 'note' }, ` +${s.pending}`) : null);
    });

// Error de cuota dentro de una combinación: con lo que dijeron los datos en ella.
const gridLine = (id) => (e) => {
  const [avg, hits, of] = e.combos[id];
  return errorLine({ ...e, avg, hits, of, h2h: null });
};

// Detalle del día: su tabla de 3 × 3 (abierta) y un bloque por combinación elegida
// (abierto si es una sola), con sus errores por deporte, liga y partido.
function erroresGridBody(app, date, day, summary, sport = 'todos', ok = () => true) {
  if (!day) return h('div', { class: 'note' }, 'No se encontró el detalle de este día.');
  const table = fold(app, `${date}|grid-tabla`, true, h('span', { class: 'fold-name' }, 'Tabla del día por combinación', h('span', { class: 'note' }, ` · ${VENUE_NAMES[app.state.grid.venue]}`)), gridTable(app, summary?.erroresGrid, sport), 'grid-day');
  const chosen = gridSelected(app.state.grid);
  const list = (day.erroresGrid || []).filter((e) => (sport === 'todos' || e.sport === sport) && ok(e) && chosen.some((g) => e.combos?.[g.id]));
  if (!list.length) return [table, h('div', { class: 'note' }, `Sin errores de cuota${sport === 'todos' ? '' : ` de ${sportOf(sport).name.toLowerCase()}`} de ${chosen.length === 1 ? 'esta combinación' : 'estas combinaciones'} este día${filtersNote(app, false)}.`)];
  const events = dayEvents(day);
  return [table, ...chosen.map((g) => {
    const bets = list.filter((e) => e.combos?.[g.id]);
    return bets.length ? fold(app, `${date}|grid|${g.id}`, chosen.length === 1, foldHead(h('span', { class: 'fold-name' }, gridName(g.id)), bets), betTree(app, `${date}|grid|${g.id}`, bets, events, gridLine(g.id)), 'grid-block') : null;
  })];
}

// ---- Nivel de confianza y vs: los picks de un método ----

// Método de las vistas "Nivel de confianza" y "vs" (cada uno tiene sus niveles).
const methodSelect = (app) =>
  h(
    'div',
    { class: 'toolbar grid-selects' },
    selectBox('Método', app.state.pickMethod, METHODS.map(([id, name]) => [id, name]), (v) => app.setPickMethod(v)),
  );

// Arriba de "Nivel de confianza": los resultados de cada nivel del método elegido, en todos los días.
function levelPanel(app, t) {
  const m = t.methods[app.state.pickMethod] || emptyMethodStats();
  return h(
    'div',
    { class: 'panel level-panel' },
    h('h3', {}, 'Nivel de confianza'),
    h('p', { class: 'note' }, 'Los picks del método elegido por nivel de confianza, de todos los deportes juntos, a 1 u cada uno. En cada día, un bloque desplegable por nivel con sus apuestas.'),
    methodSelect(app),
    statsTable([
      ...LEVELS.map((l) => statsRow(l.name, m.byLevel?.[l.id] || ZERO, l.id === 'baja' ? 'sep' : '')),
      statsRow('Total sin Baja', m, 'total'),
      statsRow('Total con Baja', plus(m, m.byLevel?.baja), 'total'),
    ]),
  );
}

// Detalle del día por nivel: un bloque por nivel (cerrados) con sus apuestas por deporte, liga y partido.
function levelDayBody(app, date, day, sport = 'todos', ok = () => true) {
  if (!day) return h('div', { class: 'note' }, 'No se encontró el detalle de este día.');
  const pm = app.state.pickMethod;
  const bets = dayBets(day, pm).filter((b) => (sport === 'todos' || b.sport === sport) && ok(b));
  if (!bets.length) return h('div', { class: 'note' }, `Sin picks del ${SHORT[pm].toLowerCase()}${sport === 'todos' ? '' : ` de ${sportOf(sport).name.toLowerCase()}`} este día${filtersNote(app, false)}.`);
  const events = dayEvents(day);
  return LEVELS.map((l) => {
    const list = bets.filter((b) => b.by[pm]?.level === l.id);
    if (!list.length) return null;
    return fold(app, `${date}|nivel|${pm}|${l.id}`, false, foldHead(h('span', { class: 'fold-name lvl-head', style: `color:var(--${LEVEL_COLOR[l.id] || 'mod'})` }, l.name), list), betTree(app, `${date}|nivel|${l.id}`, list, events, (b, name) => betLine(b, name)), 'level-block');
  });
}

// Resultados por lado del nivel elegido: sin Baja, solo Baja o todos (los dos grupos sumados).
const vsOfLevel = (vs = {}, level = 'sinbaja') => (level === 'baja' ? addSides({}, vs.baja) : level === 'todos' ? addSides(addSides({}, vs.main), vs.baja) : addSides({}, vs.main));

// Tablas de "vs": en general (Más/Menos, Sí/No, Local/Visita) y por tipo de mercado de
// fútbol y de básquet, cada lado con sus aciertos, ganancia y ROI.
function vsTables(byMarket = {}, sport = 'todos') {
  const general = sidesOf(byMarket, sport);
  const pairs = SIDE_PAIRS.filter((pair) => pair.some((id) => general[id]?.n));
  if (!pairs.length) return h('p', { class: 'note' }, 'Sin apuestas con estos filtros.');
  const types = sortedMarketTypes(byMarket);
  return [
    h('h4', {}, 'En general', sport === 'todos' ? h('span', { class: 'note' }, ' · todos los deportes') : h('span', { class: 'note' }, ` · ${sportOf(sport).name}`)),
    statsTable(pairs.flatMap((pair, j) => pair.map((id, i) => statsRow(SIDE_NAME[id], general[id] || ZERO, j && !i ? 'sep' : '')))),
    VS_SPORTS.filter((sp) => sport === 'todos' || sport === sp).map((sp) => {
      // Cada tipo de mercado con sus pares de lados (Más/Menos, Sí/No o Local/Visita).
      const rows = types
        .filter((t) => t.sport === sp)
        .flatMap((t) => SIDE_PAIRS.filter((pair) => pair.some((id) => byMarket[t.key][id]?.n)).map((pair) => [t, pair]))
        .flatMap(([t, pair], j) => pair.map((id, i) => statsRow(`${t.name} · ${SIDE_NAME[id]}`, byMarket[t.key][id] || ZERO, j && !i ? 'sep' : '')));
      return rows.length ? [h('h4', {}, `${sportOf(sp).icon} ${sportOf(sp).name}: por tipo de mercado`), statsTable(rows)] : null;
    }),
  ];
}

// Arriba de "vs": los lados del método elegido en todos los días (con el filtro de nivel y de deporte).
function vsPanel(app, t, sport = 'todos') {
  const m = t.methods[app.state.pickMethod];
  return h(
    'div',
    { class: 'panel vs-panel' },
    h('h3', {}, 'vs'),
    h(
      'p',
      { class: 'note' },
      'Los picks del método elegido por lado: cuántas apuestas Más y cuántas Menos se ganaron, y lo mismo con Sí y No (ambos anotan) y con Local y Visita (hándicap, también de córners, y ganador), a 1 u cada una. Primero en general y después por tipo de mercado de fútbol y de básquet. Sigue los filtros de nivel y de deporte.',
    ),
    methodSelect(app),
    vsTables(vsOfLevel(m?.vs, app.state.histLevel), sport),
  );
}

// Aciertos de un día por lado (cabecera del día en la vista "vs").
const vsChips = (vs, level, sport) => {
  const general = sidesOf(vsOfLevel(vs, level), sport);
  return SIDES.filter(([id]) => general[id]?.n).map(([id, name]) => {
    const st = general[id];
    const resolved = st.won + st.lost;
    const title = `${name}: ${st.won} acertadas de ${resolved} resueltas${st.pending ? `, ${st.pending} pendientes` : ''}${st.void ? `, ${st.void} nulas` : ''}`;
    return h('span', { class: `chip market-chip${resolved ? (st.won >= st.lost ? ' ok' : ' err') : ''}`, title }, `${name} ${st.won}/${resolved}`, hitPct(st), st.pending ? h('span', { class: 'note' }, ` +${st.pending}`) : null);
  });
};

// Detalle del día en "vs": su tabla (abierta) y un bloque por lado con sus apuestas.
function vsDayBody(app, date, day, sport = 'todos') {
  if (!day) return h('div', { class: 'note' }, 'No se encontró el detalle de este día.');
  const pm = app.state.pickMethod;
  const ok = betFilter({ level: app.state.histLevel, status: app.state.histStatus });
  const bets = dayBets(day, pm).filter((b) => (sport === 'todos' || b.sport === sport) && ok(b) && sideOf(b) && isCurrentMarket(b));
  if (!bets.length) return h('div', { class: 'note' }, `Sin picks del ${SHORT[pm].toLowerCase()}${sport === 'todos' ? '' : ` de ${sportOf(sport).name.toLowerCase()}`} este día${filtersNote(app)}.`);
  const events = dayEvents(day);
  return [
    fold(app, `${date}|vs-tabla|${pm}`, true, h('span', { class: 'fold-name' }, 'Tabla del día', h('span', { class: 'note' }, ` · ${SHORT[pm]}`)), vsTables(sideStats(bets), sport), 'vs-day'),
    ...SIDES.map(([id, name]) => {
      const list = bets.filter((b) => sideOf(b) === id);
      return list.length ? fold(app, `${date}|vs|${pm}|${id}`, false, foldHead(h('span', { class: 'fold-name' }, name), list), betTree(app, `${date}|vs|${id}`, list, events, (b, n) => betLine(b, n)), 'vs-block') : null;
    }),
  ];
}

// Resultados de un método: por nivel, combinadas y total de picks.
function methodPanel(title, m = emptyMethodStats()) {
  return h(
    'div',
    { class: 'panel' },
    h('h3', {}, title),
    statsTable(levelRows(m)),
  );
}

function storageBanner(app) {
  const { mode, info, tokenError } = app.storage;
  if (mode === 'github-web' || mode === 'github')
    return h(
      'div',
      { class: 'banner' },
      h('b', {}, 'Guardando en GitHub: '),
      `${info.repo} (rama ${info.branch}). Lo ves desde cualquier dispositivo donde hayas pegado tu token.`,
    );
  const settings = h('button', { class: 'btn small', onclick: () => document.querySelector('#open-settings').click() }, '⚙ Pegar token');
  if (mode === 'local')
    return h(
      'div',
      { class: 'banner warn' },
      h('b', {}, tokenError ? `El token de GitHub no funciona (${tokenError}). ` : 'Guardando solo en este navegador. '),
      'Para verlo en el celular y en la PC y no perderlo, pega tu token de GitHub en Ajustes. ',
      settings,
    );
  return h('div', { class: 'banner warn' }, h('b', {}, 'Este navegador no permite guardar datos '), '(¿modo incógnito?). Pega tu token de GitHub para guardar en el repositorio. ', settings);
}

// Id de la red con puntos de corte (tras "_" y entre palabras) para que quepa en el celular.
const fmtInt = (n) => Number(n || 0).toLocaleString('es-PE');

const breakable = (id) => id.split(/(?<=_)|(?<=[a-z])(?=[A-Z])/).flatMap((part, i) => (i ? [h('wbr'), part] : [part]));

// Estado de cada red especializada (una por mercado y una por estadística de
// jugador), agrupadas: resultados, si corrige y cuánto mejora. Dos tablas (las de
// mercado y las de jugador): lado a lado en la PC, una debajo de otra en el celular.
function networkPanel(app) {
  const list = app.state.network?.status?.() || [];
  const row = (n) => {
    const m = n.meta || {};
    const better = n.trained && m.baseLoss ? ((m.baseLoss - m.nnLoss) / m.baseLoss) * 100 : null;
    // Sin cuotas reales para el examen (mercados que solo tienen líneas simuladas) o aprobada con el examen anterior.
    const state = n.trained
      ? 'Corrige'
      : m.realTest == null && m.scale > 0
        ? 'Por reentrenar'
        : m.realTest != null && m.realTest < MIN_REAL_TEST
          ? `Sin cuotas reales (${m.realTest}/${MIN_REAL_TEST})`
          : n.samples >= MIN_SAMPLES
            ? 'Aún no mejora'
            : `${n.samples}/${MIN_SAMPLES}`;
    return h(
      'tr',
      { title: n.markets.join(' · ') },
      h('td', { class: 'net-id' }, h('code', {}, breakable(n.id)), h('div', { class: 'note' }, n.name)),
      h('td', { class: 'num' }, `${n.samples}`),
      h('td', { class: n.trained ? 'pos' : '' }, state, better == null ? null : h('div', { class: 'note net-gain-sm' }, `${better.toFixed(1)}% menos error`)),
      h('td', { class: 'num hide-sm' }, better == null ? '–' : `${better.toFixed(1)}%`),
    );
  };
  const groupHead = (group, nets) => {
    const on = nets.filter((n) => n.trained).length;
    const count = `${nets.length} ${nets.length === 1 ? 'red' : 'redes'}${on ? `, ${on} ${on === 1 ? 'corrige' : 'corrigen'}` : ''}`;
    return h('tr', { class: 'net-group' }, h('th', { colspan: 4, scope: 'colgroup' }, group, h('span', { class: 'note' }, ` · ${count}`)));
  };
  const table = (nets) =>
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        { class: 'nets-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Red'), h('th', { class: 'num' }, 'Resultados'), h('th', {}, 'Estado'), h('th', { class: 'num hide-sm' }, 'Menos error'))),
        h('tbody', {}, [...groupBy(nets, (n) => n.group || '').entries()].map(([group, same]) => [groupHead(group, same), same.map(row)])),
      ),
    );
  const blocks = [list.filter((n) => !n.code), list.filter((n) => n.code)].filter((b) => b.length);
  const on = list.filter((n) => n.trained).length;
  const info = app.state.network?.info;
  const when = info?.trainedAt ? new Date(info.trainedAt).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
  // Los resultados guardados en GitHub (en modo local, los de este navegador no cuentan hasta subirlos).
  const own = app.storage.mode === 'local' ? 'resultados guardados en GitHub (los de este navegador cuentan al subirlos con «Subir a GitHub lo guardado en el navegador»)' : 'resultados de tus análisis';
  const origin = info?.rows
    ? ` Última vez: ${when}, con ${fmtInt(info.rows.used ?? info.rows.imported + info.rows.real)} selecciones: ${fmtInt(info.rows.real)} ${own} y el resto de partidos históricos de fútbol, NBA y MLB (cada red usa las 15 000 más recientes de su mercado).`
    : '';
  return h(
    'div',
    { class: 'panel nets-panel' },
    h('h3', {}, 'Redes especializadas'),
    h(
      'p',
      { class: 'note' },
      `Una red por mercado y, en los Más/Menos de jugador, una por estadística con cuotas reales de la casa (puntos, rebotes, asistencias, triples y los combinados; las demás estadísticas de jugador usan la probabilidad estadística): ninguna aprende de otro mercado. Cada una empieza a corregir con ${MIN_SAMPLES} resultados de su mercado y solo si mejora en los partidos más recientes, que no usó para entrenar, con cuotas reales de la casa (al menos ${MIN_REAL_TEST} apuestas: ganarle a una línea simulada no cuenta); mientras tanto, su mercado usa la probabilidad estadística. Se reentrenan los lunes, miércoles y viernes en GitHub Actions con los resultados de tus análisis y los partidos históricos.`,
      origin,
      list.length ? ` Corrigen ${on} de ${list.length}.` : '',
    ),
    h('div', { class: 'nets-tables' }, blocks.map(table)),
  );
}

function legLine(l, extra = [], after = []) {
  const sport = sportOf(l.sport);
  const score = l.score ? ` · ${l.score.homeNT ?? l.score.home}-${l.score.awayNT ?? l.score.away}` : '';
  return h(
    'li',
    {},
    pill(l.status),
    ...extra,
    h('span', {}, `${sport.icon} ${l.match} (${fmtTime(l.start)}): `),
    h('b', {}, withPos(l)),
    h('span', { class: 'note' }, `${avgNote(l)}${score}`),
    ...after,
    l.noData ? h('span', { class: 'note' }, ' · sin datos para liquidarla') : null,
  );
}

// ---- Detalle de cada día: bloques plegables ----

const TAG = { estadistico: 'Est.', red_neuronal: 'Red' };
const levelTag = (level) => h('span', { class: 'lvl', style: `color:var(--${LEVEL_COLOR[level] || 'mod'})` }, LEVEL_NAME[level] || level);
const scoreOf = (bets) => {
  const sc = bets.find((b) => b.score)?.score;
  return sc ? ` · ${sc.homeNT ?? sc.home}-${sc.awayNT ?? sc.away}` : '';
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Desplegar o plegar todos los bloques del día (se recuerda como si se tocaran uno por uno).
const foldAllBar = () => {
  const all = (open) => (e) => {
    for (const el of e.currentTarget.closest('.day-body').querySelectorAll('details.fold')) if (el.open !== open) el.open = open;
  };
  return h('div', { class: 'toolbar fold-all' }, h('button', { class: 'btn small', onclick: all(true) }, '▾ Desplegar todo'), h('button', { class: 'btn small ghost', onclick: all(false) }, '▸ Plegar todo'));
};

// Bloque plegable (deporte, liga, partido, jugador...). Lo que se abre o se cierra
// se recuerda mientras la página está abierta (state.folds); si no, `open` de fábrica.
function fold(app, id, open, summary, body, cls = '') {
  const saved = app.state.folds.get(id);
  const el = h('details', { class: `fold ${cls}`.trim(), open: saved ?? open }, h('summary', {}, summary), body);
  el.addEventListener('toggle', () => app.state.folds.set(id, el.open));
  return el;
}

// Cabecera de un bloque: su nombre y el resumen de sus apuestas.
const foldHead = (title, bets, extra = '') => [
  title,
  h('span', { class: 'fold-stats' }, extra ? h('span', { class: 'note' }, extra) : null, h('span', { class: 'chip' }, plural(bets.length, 'apuesta', 'apuestas')), statChips(statsOf(bets))),
];

// Apuesta dentro de su partido: resultado, selección, cuota y, de cada método, nivel y
// probabilidad (una vez si los dos dicen lo mismo; en "Ambos", "solo Est." o "solo Red"
// si la mandó uno, y los dos por separado si no coinciden). name: el jugador del
// bloque, que se quita del texto.
function betLine(b, name = '', ambos = false) {
  const label = name && String(b.label).startsWith(`${name}: `) ? b.label.slice(name.length + 2) : withPos(b);
  const methods = Object.keys(b.by);
  const first = b.by[methods[0]];
  const same = methods.every((m) => b.by[m].level === first.level && Math.abs(b.by[m].p - first.p) < 0.005);
  const opinions = same
    ? [
        ambos && methods.length === 1 ? h('span', { class: `method-tag ${methods[0]}` }, `solo ${TAG[methods[0]] || methods[0]}`) : null,
        levelTag(first.level),
        h('span', { class: 'note' }, pct(first.p)),
      ]
    : methods.map((m) => h('span', { class: 'opinion' }, h('span', { class: `method-tag ${m}` }, TAG[m] || m), levelTag(b.by[m].level), h('span', { class: 'note' }, pct(b.by[m].p))));
  return h(
    'li',
    {},
    pill(b.status),
    h('b', {}, label),
    h('span', { class: 'note' }, `@ ${b.odds.toFixed(2)} ${BOOKMAKERS[b.source] || b.source || ''}${avgNote(b)}`),
    opinions,
    b.noData ? h('span', { class: 'note' }, ' · sin datos para liquidarla') : null,
    isCurrentMarket(b) ? null : h('span', { class: 'note' }, ' · mercado que ya no se analiza: no cuenta en los resultados'),
  );
}

// Datos de cada partido guardados con los análisis del día (liga, país, equipos). Con
// ellos queda el equipo y la posición de cada jugador del día (history.dayPlayers), que
// se muestran en su bloque.
const PLAYERS = new WeakMap();
const dayEvents = (day) => {
  const events = Object.assign({}, ...(day.analyses || []).map((a) => a.events || {}));
  const info = dayPlayers(day);
  PLAYERS.set(events, info);
  // Factores de cada pick (el promedio de las apuestas que no los guardan).
  for (const a of day.analyses || []) for (const p of a.picks || []) if (p.factors?.length) FACTORS_OF.set(`${p.eventId}|${p.market}`, p.factors);
  // % de cada pick y "Con valor" de cada método (para los errores de cuota guardados sin él).
  for (const [m, lists] of latestByMethod(day)) {
    for (const p of [...lists.picks.values(), ...lists.valuePicks.values()]) {
      if (!Number.isFinite(p.p)) continue;
      const k = `${p.eventId}|${p.market}|${p.sel}|${p.line}`;
      PROB_OF.set(k, { ...(PROB_OF.get(k) || {}), [m]: p.p });
    }
  }
  // Posición de cada jugador del día (para las apuestas guardadas sin ella, p. ej. sorteos viejos).
  for (const b of [...(day.analyses || []).flatMap((a) => a.picks || []), ...(day.errores || []), ...(day.erroresGrid || [])]) {
    const pos = isPlayerMarket(b.market) ? info(b)?.pos : null;
    if (pos) POS_OF.set(`${b.eventId}|${playerOf(b.market)}`, pos);
  }
  return events;
};

// Letra de la posición (G, F o C) al lado del nombre del jugador, en todo el Historial.
const POS_OF = new Map(); // 'partido|jugador' -> posición
const PROB_OF = new Map(); // 'partido|mercado|lado|línea' -> { método: % } de los picks del día
const FACTORS_OF = new Map(); // 'partido|mercado' -> factores del pick (de donde sale el promedio)
// " · prom. 25.5" (o " · esperado 2.64"): de los factores de la apuesta o, si no los
// guarda ("Con valor", combinadas, sorteos), los del pick del mismo partido y mercado.
function avgNote(b) {
  const factors = b.factors?.length ? b.factors : FACTORS_OF.get(`${b.eventId}|${b.market}`);
  const a = factors ? betAverage(b.market, factors, b.sel) : null;
  return a ? ` · ${a.text}` : '';
}
const posTag = (pos) => (pos ? h('span', { class: 'pos-tag', title: POSITION_NAME[pos] || pos }, pos) : null);
const posOfBet = (b) => (isPlayerMarket(b?.market) ? b.pl?.pos || POS_OF.get(`${b.eventId}|${playerOf(b.market)}`) || null : null);
// Texto de una apuesta con la letra después del nombre: "AJ Dybantsa [F]: Menos de 1.5 triples".
function withPos(b) {
  const pos = posOfBet(b);
  const name = pos ? playerOf(b.market) : '';
  const label = String(b.label ?? '');
  if (!pos || !label.startsWith(name)) return label;
  return [name, posTag(pos), label.slice(name.length)];
}

// " · Washington Wizards (visita) · Base / escolta (G) · Titular (8 de 10)"; sin posición,
// "· sin posición"; sin dato de titular, nada.
function playerNote(info) {
  if (!info?.team) return null;
  const pos = info.pos ? ` · ${POSITION_NAME[info.pos] || info.pos} (${info.pos})` : ' · sin posición';
  const starts = info.starts ? ` (${info.starts[0]} de ${info.starts[1]})` : '';
  const role = info.starter == null ? '' : ` · ${info.starter ? 'Titular' : 'Suplente'}${starts}`;
  return h('span', { class: 'note hist-player-info' }, ` · ${info.team} (${info.side === 'away' ? 'visita' : 'local'})${pos}${role}`);
}

// Un partido: sus apuestas o, en el básquet, las de equipo y un bloque por jugador.
// Abierto de fábrica si tiene pocas y ninguna de jugador.
function matchFold(app, id, ev, bets, line, infoOf = () => null) {
  const team = bets.filter((b) => !isPlayerMarket(b.market)).sort(compareBets);
  const players = [...groupBy(bets.filter((b) => isPlayerMarket(b.market)), (b) => playerOf(b.market)).entries()].sort((a, b) => a[0].localeCompare(b[0], 'es'));
  const teamList = h('ul', { class: 'leg-list' }, team.map((b) => line(b)));
  const body = players.length
    ? [
        team.length ? [h('div', { class: 'fold-sub' }, 'Equipo'), teamList] : null,
        h('div', { class: 'fold-sub' }, `Jugadores (${players.length})`),
        players.map(([name, list]) => fold(app, `${id}|${name}`, false, foldHead(h('span', { class: 'fold-name' }, name, posTag(infoOf(list[0])?.pos || posOfBet(list[0])), playerNote(infoOf(list[0]))), list), h('ul', { class: 'leg-list' }, list.sort(compareBets).map((b) => line(b, name))), 'hist-player')),
      ]
    : teamList;
  const head = h('span', { class: 'fold-name' }, h('b', {}, `${ev.home} vs ${ev.away}`), h('span', { class: 'note' }, ` ${fmtTime(ev.start)}${scoreOf(bets)}`));
  return fold(app, id, !players.length && bets.length <= 8, foldHead(head, bets), body, 'hist-match');
}

// Apuestas por deporte → liga → partido, en bloques plegables con sus resultados. El
// deporte viene abierto si es el único; las ligas, cerradas. scope: prefijo de los bloques.
function betTree(app, scope, bets, events, line) {
  const byEvent = groupBy(bets, (b) => String(b.eventId));
  const list = [...byEvent.entries()].map(([id, l]) => {
    const ev = events[id] || {};
    const [home, away] = String(l[0].match || '').split(' vs ');
    return { id, sport: l[0].sport, start: l[0].start, home: ev.home || home, away: ev.away || away, league: ev.league, country: ev.country };
  });
  const groups = bySportAndLeague(list);
  const of = (evs) => evs.flatMap((ev) => byEvent.get(ev.id));
  return groups.map((g) => {
    const all = g.leagues.flatMap((l) => l.events);
    return fold(
      app,
      `${scope}|${g.sport}`,
      groups.length === 1,
      foldHead(h('span', { class: 'grp-sport' }, `${sportOf(g.sport).icon} ${sportOf(g.sport).name}`), of(all), plural(all.length, 'partido', 'partidos')),
      g.leagues.map((l) =>
        fold(
          app,
          `${scope}|${g.sport}|${l.name}`,
          false,
          foldHead(h('span', { class: 'grp-league' }, l.name), of(l.events), plural(l.events.length, 'partido', 'partidos')),
          l.events.map((ev) => matchFold(app, `${scope}|${ev.id}`, ev, byEvent.get(ev.id), line, PLAYERS.get(events))),
          'hist-league',
        ),
      ),
      'hist-sport',
    );
  });
}

// Combinadas (o combinadas con valor) del día: cada una con sus partidos.
const comboList = (combos, name, ambos) =>
  combos.map((k) =>
    h(
      'div',
      { class: 'combo-item' },
      h('div', { class: 'note' }, pill(k.status), ambos ? h('span', { class: `method-tag ${k.method}` }, TAG[k.method] || k.method) : null, ` ${name} ${BOOKMAKERS[k.source]} · cuota ${k.odds.toFixed(2)} · prob. ${pct(k.p)}`),
      h('ul', { class: 'leg-list' }, k.legs.map((l) => legLine(l, [h('span', { class: 'note' }, `@ ${l.price.toFixed(2)}`)]))),
    ),
  );

// Combinadas vigentes de los métodos elegidos (kind: 'combos' o 'valueCombos').
const dayCombos = (day, filter, kind) => [...latestByMethod(day)].filter(([m]) => filter === 'ambos' || m === filter).flatMap(([m, lists]) => [...lists[kind].values()].map((k) => ({ ...k, method: m })));

// "Con valor" del día: la opción con más valor de cada mercado y sus combinadas (aparte de los picks).
function valueFold(app, date, picks, combos, ambos) {
  if (!picks.length && !combos.length) return null;
  const lines = byStart(picks).map((p) => {
    const m = Object.values(p.by)[0];
    return legLine(p, ambos ? Object.keys(p.by).map((id) => h('span', { class: `method-tag ${id}` }, TAG[id] || id)) : [], [
      h('span', { class: 'note' }, `@ ${p.odds.toFixed(2)} ${BOOKMAKERS[p.source] || p.source} · ${pct(m.p)}${p.pMarket != null ? ` (la casa: ${pct(p.pMarket)})` : ''}`),
      h('span', { class: 'value-chip' }, `+${Math.round(p.value * 100)}% de valor`),
    ]);
  });
  return fold(app, `${date}|valor`, false, foldHead(h('span', { class: 'fold-name' }, `Con valor (${picks.length})`, h('span', { class: 'note' }, ' · aparte de los picks')), picks), [h('ul', { class: 'leg-list' }, lines), comboList(combos, 'Combinada con valor', ambos)], 'value-block');
}

// Qué filtros de nivel y resultado están puestos (para los mensajes de "sin apuestas").
function filtersNote(app, withLevel = true) {
  const name = (list, v) => list.find(([id]) => id === v)?.[1];
  const parts = [withLevel && app.state.histLevel !== 'todos' ? name(LEVEL_FILTERS, app.state.histLevel) : null, app.state.histStatus !== 'todas' ? name(STATUS_FILTERS, app.state.histStatus) : null].filter(Boolean);
  return parts.length ? ` con estos filtros (${parts.join(' · ')})` : '';
}

// Detalle del día de un método o de los dos: errores de cuota, picks (una vez cada
// uno, con lo que dijo cada método), combinadas y "Con valor", en bloques plegables.
function dayBody(app, date, day, filter, sport = 'todos') {
  if (!day) return h('div', { class: 'note' }, 'No se encontró el detalle de este día.');
  const { histLevel: level, histStatus: status } = app.state;
  const inSport = (b) => sport === 'todos' || b.sport === sport || b.legs?.some((l) => l.sport === sport);
  const ok = betFilter({ level, status });
  const okStatus = betFilter({ level: 'todos', status });
  const errores = (day.errores || []).filter((e) => inSport(e) && okStatus(e));
  const cansancio = (day.cansancio || []).filter((e) => inSport(e) && okStatus(e));
  const events = dayEvents(day);
  const out = [
    errores.length ? fold(app, `${date}|errores`, false, foldHead(h('span', { class: 'method-tag errores' }, 'Errores de cuota'), errores), betTree(app, `${date}|errores`, errores, events, errorLine), 'errores-block') : null,
    cansancio.length ? fold(app, `${date}|cansancio`, false, foldHead(h('span', { class: 'method-tag errores' }, 'Cansancio (NBA)'), cansancio), betTree(app, `${date}|cansancio`, cansancio, events, fatigueLine), 'errores-block') : null,
  ];
  const list = day.analyses.filter((a) => filter === 'ambos' || a.method === filter);
  if (!list.length) return [...out, h('div', { class: 'note' }, `Sin análisis ${SHORT[filter]?.toLowerCase() || ''} este día.`)];
  const ambos = filter === 'ambos';
  const last = list.map((a) => String(a.created)).sort().at(-1);
  const methods = METHODS.filter(([id]) => list.some((a) => a.method === id));
  const bets = dayBets(day, filter).filter((b) => inSport(b) && ok(b));
  const combos = dayCombos(day, filter, 'combos').filter((k) => inSport(k) && okStatus(k));
  const line = (b, name) => betLine(b, name, ambos);
  return [
    h(
      'p',
      { class: 'note day-intro' },
      methods.map(([id]) => h('span', { class: `method-tag ${id}` }, SHORT[id])),
      ` ${plural(list.length, 'análisis', 'análisis')} · el último a las ${fmtTime(Date.parse(last))}. De cada mercado de cada partido se ve la última apuesta, la que cuenta en los resultados${ambos && methods.length > 1 ? '; si los dos métodos la mandaron va una vez, y si no coinciden en el nivel se ve lo que dijo cada uno' : ''}.`,
    ),
    ...out,
    bets.length ? betTree(app, `${date}|picks`, bets, events, line) : h('div', { class: 'note' }, `Sin picks${sport === 'todos' ? '' : ` de ${sportOf(sport).name.toLowerCase()}`}${filtersNote(app)}.`),
    combos.length ? fold(app, `${date}|combos`, false, foldHead(h('span', { class: 'fold-name' }, `Combinadas (${combos.length})`), combos), comboList(combos, 'Combinada', ambos)) : null,
    valueFold(app, date, dayBets(day, filter, 'valuePicks').filter((p) => inSport(p) && okStatus(p)), dayCombos(day, filter, 'valueCombos').filter((k) => inSport(k) && okStatus(k)), ambos),
  ];
}

// Filtros de nivel (solo en los métodos) y de resultado del detalle de cada día.
function betFilters(app, filter) {
  const group = (label, options, value, set) =>
    h(
      'div',
      { class: 'segmented levels', role: 'group', 'aria-label': label },
      options.map(([id, name]) => h('button', { class: id === value ? 'active' : '', 'aria-pressed': String(id === value), onclick: () => set(id) }, name)),
    );
  return h(
    'div',
    { class: 'toolbar bet-filters' },
    ['nivel', 'mercado', 'errores', 'random'].includes(filter) ? null : [h('span', { class: 'note' }, 'Nivel:'), group('Nivel de las apuestas', LEVEL_FILTERS, app.state.histLevel, app.setHistLevel)],
    h('span', { class: 'note' }, 'Resultado:'),
    group('Resultado de las apuestas', STATUS_FILTERS, app.state.histStatus, app.setHistStatus),
    // Por tipo de mercado: solo los errores de cuota (se combina con el resultado).
    filter === 'mercado'
      ? h(
          'div',
          { class: 'segmented levels', role: 'group', 'aria-label': 'Solo los errores de cuota' },
          h('button', { class: app.state.histOnlyErrors ? 'active' : '', 'aria-pressed': String(Boolean(app.state.histOnlyErrors)), onclick: () => app.setHistOnlyErrors(!app.state.histOnlyErrors) }, 'Errores de cuota'),
        )
      : null,
  );
}

// Filtro por deporte del detalle de cada día.
function sportSwitch(app) {
  const current = app.state.sportFilter || 'todos';
  const sports = ['todos', ...ACTIVE_SPORTS];
  return h(
    'div',
    { class: 'segmented levels sports', role: 'group', 'aria-label': 'Deporte a mostrar en cada día' },
    sports.map((id) => h('button', { class: id === current ? 'active' : '', onclick: () => app.setSportFilter(id) }, id === 'todos' ? 'Todos' : `${sportOf(id).icon} ${sportOf(id).name}`)),
  );
}

export function renderHistorial(root, app) {
  const { state } = app;
  root.replaceChildren();
  root.append(storageBanner(app));
  const actions = h(
    'div',
    { class: 'toolbar' },
    h('button', { class: 'btn primary', disabled: app.storage.mode === 'lectura', onclick: () => app.updateResults() }, 'Actualizar resultados'),
    app.storage.mode.startsWith('github') && state.localFiles > 0
      ? h('button', { class: 'btn', onclick: () => app.uploadLocal() }, `Subir a GitHub lo guardado en el navegador (${state.localFiles})`)
      : null,
    h('button', { class: 'btn small ghost', onclick: () => app.reloadHistory() }, '↻'),
  );
  root.append(actions);
  root.append(randomDrawPanel(app));

  // Mientras se lee el índice (la primera vez después de una actualización recalcula el
  // resumen de cada día y tarda), no se muestra vacío: parecería que no hay historial.
  if (!state.index) {
    root.append(
      h(
        'div',
        { class: 'empty' },
        state.indexError
          ? `No se pudo leer el historial (${state.indexError}). Los datos siguen guardados: toca ↻ para intentar de nuevo.`
          : 'Cargando el historial… Después de una actualización de la página, la primera vez recalcula el resumen de cada día y puede tardar un poco.',
      ),
    );
    return;
  }
  const index = state.index;
  // Los resultados de la versión actual del análisis: las anteriores usaban otras líneas u
  // otro modelo y no se mezclan (sus días se siguen viendo, con la marca "versión anterior").
  const t = totals(index, { from: CURRENT_VERSION.from });
  root.append(
    h(
      'div',
      { class: 'toolbar version-bar' },
      h('span', { class: 'chip' }, `Versión actual (desde el ${CURRENT_VERSION.from.slice(8, 10)}/${CURRENT_VERSION.from.slice(5, 7)})`),
      h('span', { class: 'note' }, `${CURRENT_VERSION.name}. Los resultados cuentan desde ese día; los días de versiones anteriores siguen en la lista de días, sin sumar.`),
    ),
    h(
      'div',
      { class: 'grid2' },
      METHODS.map(([id, title]) => methodPanel(title, t.methods[id])),
      erroresPanel(t.errores),
      cansancioPanel(t.cansancio),
      randomPanel(t.random),
      networkPanel(app),
    ),
  );

  const dates = Object.keys(index.days).sort().reverse();
  if (!dates.length) {
    root.append(h('div', { class: 'empty' }, 'Todavía no hay análisis guardados. Cada análisis que hagas se guarda aquí con sus resultados.'));
    return;
  }
  const filter = state.histMethod || 'ambos';
  const sport = filter === 'nivel' ? 'todos' : state.sportFilter || 'todos';
  root.append(
    h(
      'div',
      { class: 'toolbar' },
      h('span', { class: 'note' }, 'Detalle de cada día:'),
      h(
        'div',
        { class: 'segmented levels day-views', role: 'group', 'aria-label': 'Qué mostrar en cada día' },
        DAY_VIEWS.map(([id, name]) => h('button', { class: id === filter ? 'active' : '', 'aria-pressed': String(id === filter), onclick: () => app.setHistMethod(id) }, name)),
      ),
    ),
    // "Nivel de confianza": todos los deportes juntos.
    filter === 'nivel' ? null : sportSwitch(app),
    betFilters(app, filter),
  );
  const okStatus = betFilter({ level: 'todos', status: state.histStatus });
  if (filter === 'mercado') root.append(state.histOnlyErrors ? marketPanel(t.byMarketErrores, sport, true) : marketPanel(t.byMarket, sport));
  if (filter === 'errores') root.append(erroresGridPanel(app, t.erroresGrid, sport));
  if (filter === 'nivel') root.append(levelPanel(app, t));
  if (filter === 'vs') root.append(vsPanel(app, t, sport));
  if (DRAW_VIEWS.has(filter)) root.append(viewDrawPanel(app, filter));
  // Random Bets: solo los días con sorteos; errores por combinación, solo los días que los tienen.
  const shown = filter === 'random' ? dates.filter((d) => index.days[d].random?.n) : filter === 'errores' ? dates.filter((d) => index.days[d].erroresGrid) : dates;
  if (!shown.length && filter === 'random') root.append(h('div', { class: 'empty' }, 'Todavía no hay sorteos de Random Bets: hazlos con el botón Random Bets de arriba.'));
  if (!shown.length && filter === 'errores') root.append(h('div', { class: 'empty' }, 'Todavía no hay errores de cuota de las 18 combinaciones: se guardan con cada análisis desde esta versión.'));
  for (const date of shown) {
    const s = index.days[date];
    const open = state.openDays.has(date);
    const byMethod = filter === 'ambos' || filter === 'mercado' ? () => true : (id) => filter === id;
    const pm = state.pickMethod;
    const lines = filter === 'nivel' ? (s.methods?.[pm] ? [[SHORT[pm], s.methods[pm]]] : []) : ['random', 'errores', 'vs'].includes(filter) ? [] : s.methods ? METHODS.filter(([id]) => s.methods[id] && byMethod(id)).map(([id]) => [SHORT[id], s.methods[id]]) : [['', s]];
    const markets = filter === 'mercado' ? marketChips(state.histOnlyErrors ? s.byMarketErrores : s.byMarket, sport) : [];
    const combos = filter === 'errores' ? gridChips(s.erroresGrid, sport, gridSelected(state.grid)) : [];
    const sides = filter === 'vs' ? vsChips(s.methods?.[pm]?.vs, state.histLevel, sport) : [];
    const head = h(
      'button',
      { class: 'day-head', onclick: () => app.toggleDay(date) },
      h('span', { class: 'date' }, fmtDay(date), versionOf(date).id === CURRENT_VERSION.id ? null : h('span', { class: 'chip version-old', title: versionOf(date).name }, 'versión anterior')),
      h(
        'span',
        { class: 'day-lines' },
        lines.map(([name, m]) =>
          h(
            'span',
            { class: 'day-line' },
            name ? h('b', {}, name) : null,
            h('span', { class: 'chip' }, `${m.n} picks`),
            m.won + m.lost ? h('span', { class: m.won >= m.lost ? 'chip ok' : 'chip err', title: 'Acertadas de las resueltas' }, `${m.won}/${m.won + m.lost} aciertos`) : null,
            ...levelChips(m),
            m.pending ? h('span', { class: 'chip' }, `${m.pending} pendientes`) : null,
            m.staked ? money(m.profit) : null,
          ),
        ),
        s.errores?.n && !['random', 'nivel', 'vs'].includes(filter)
          ? h(
              'span',
              { class: 'day-line' },
              h('b', {}, 'Errores de cuota'),
              h('span', { class: 'chip', title: 'Acertados de los resueltos' }, `${s.errores.won}/${s.errores.won + s.errores.lost}`, hitPct(s.errores)),
              s.errores.pending ? h('span', { class: 'chip' }, `${s.errores.pending} pendientes`) : null,
              s.errores.staked ? money(s.errores.profit) : null,
            )
          : null,
        markets.length ? h('span', { class: 'day-line' }, h('b', {}, state.histOnlyErrors ? 'Errores de cuota por mercado' : 'Por mercado'), ...markets) : null,
        combos.length ? h('span', { class: 'day-line' }, h('b', {}, 'Por combinación'), ...combos) : null,
        sides.length ? h('span', { class: 'day-line' }, h('b', {}, `vs · ${SHORT[pm]}`), ...sides) : null,
        s.random?.n && filter === 'random'
          ? h(
              'span',
              { class: 'day-line' },
              h('b', {}, 'Random Bets'),
              s.random.draws ? h('span', { class: 'chip' }, `${s.random.draws} ${s.random.draws === 1 ? 'sorteo' : 'sorteos'}`) : null,
              h('span', { class: 'chip', title: 'Acertadas de las resueltas' }, `${s.random.won}/${s.random.won + s.random.lost}`, hitPct(s.random)),
              s.random.pending ? h('span', { class: 'chip' }, `${s.random.pending} pendientes`) : null,
              s.random.staked ? money(s.random.profit) : null,
            )
          : null,
      ),
    );
    const box = h('div', { class: 'day' }, head);
    if (open) {
      const day = state.dayCache.get(date);
      const loading = h('div', { class: 'note' }, 'Cargando…');
      const body =
        filter === 'random'
          ? [state.dayCache.has(date) ? randomBody(day, sport, okStatus) || h('div', { class: 'note' }, `Sin Random Bets${sport === 'todos' ? '' : ` de ${sportOf(sport).name.toLowerCase()}`} este día${filtersNote(app, false)}.`) : loading]
          : filter === 'mercado'
            ? [state.dayCache.has(date) ? marketDayBody(app, date, day, sport, okStatus) : loading]
            : filter === 'errores'
              ? [state.dayCache.has(date) ? erroresGridBody(app, date, day, s, sport, okStatus) : loading]
              : filter === 'nivel'
                ? [state.dayCache.has(date) ? levelDayBody(app, date, day, sport, okStatus) : loading]
                : filter === 'vs'
                  ? [state.dayCache.has(date) ? vsDayBody(app, date, day, sport) : loading]
            : [dayTablesFold(app, date, s, filter), state.dayCache.has(date) ? dayBody(app, date, day, filter, sport) : loading];
      box.append(h('div', { class: 'day-body' }, state.dayCache.has(date) ? foldAllBar() : null, body));
    }
    root.append(box);
  }
}
