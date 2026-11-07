// Pestaña "Core": aciertos de todo lo guardado en el historial desde el 18/10, de un día o
// de todos juntos. Cuatro secciones: todas las apuestas por tipo de mercado (global), los
// errores de cuota (por mercado y liga, por lado, por línea y por número de repeticiones),
// las apuestas con valor (por mercado y liga, por lado y por línea) y todas por liga.
import { byLeague, byLine, byRepeat, byType, coreBets, coreStats, FEW, hitOf, MAX_LINES, meanOddsOf, REPEAT_FROM, resolvedOf, roiOf, sideName, sideRows } from '../core.js';
import { CORE_FROM } from '../history.js';
import { ACTIVE_SPORTS, sportOf } from '../sports.js';
import { fmtDay, h, pct } from '../util.js';

const SECTIONS = [
  ['global', 'Aciertos por tipo de mercado'],
  ['errores', 'Errores de cuota'],
  ['valor', 'Con valor'],
  ['liga', 'Por liga'],
];
const DIVISIONS = {
  global: [
    ['mercado', 'Por tipo de mercado'],
    ['liga', 'Por mercado y liga'],
    ['lado', 'Por lado (Más/Menos, Sí/No…)'],
    ['linea', 'Por línea'],
  ],
  errores: [
    ['liga', 'Por mercado y liga'],
    ['lado', 'Por lado (Más/Menos, Sí/No…)'],
    ['linea', 'Por línea'],
    ['rn', 'Repetidos en últimos 5, 10 y 15'],
    ['rl', 'Repetidos en Alta, Media y Baja'],
  ],
  valor: [
    ['liga', 'Por mercado y liga'],
    ['lado', 'Por lado (Más/Menos, Sí/No…)'],
    ['linea', 'Por línea'],
  ],
};
const ORIGIN = { global: null, errores: 'errores', valor: 'valor', liga: null };

const money = (x) => h('span', { class: x > 0 ? 'pos' : x < 0 ? 'neg' : '' }, `${x > 0 ? '+' : ''}${x.toFixed(2)} u`);
const roiText = (r) => (r == null ? '–' : `${r > 0 ? '+' : ''}${Math.round(r * 100)}%`);

// Celda de porcentaje: en gris, con una barra fina debajo del largo del porcentaje.
const pctCell = (p, cls = '') => h('td', { class: `num pct bar ${cls}`.trim(), style: `--w:${p == null ? 0 : (p * 100).toFixed(1)}%` }, p == null ? '–' : pct(p));
const roiCell = (r, cls = '') => h('td', { class: `num ${cls} ${r > 0 ? 'pos' : r < 0 ? 'neg' : ''}`.trim() }, roiText(r));

// Columnas de las tablas: acertadas, resueltas y % | cuota media | ganancia y ROI | pendientes
// (las líneas verticales separan los grupos, como en "Aciertos por mercado y liga").
const HEAD = [
  ['Acertadas', 'vsep'],
  ['Resueltas', ''],
  ['%', ''],
  ['Cuota media', 'vsep'],
  ['Ganancia', 'vsep hide-sm'],
  ['ROI', ''],
  ['Pendientes', 'vsep hide-sm'],
];
const lowClass = (s, cls) => (resolvedOf(s) < FEW && !/total/.test(cls) ? ' few' : '');

function row(name, bets, cls = '') {
  const s = coreStats(bets);
  const odds = meanOddsOf(s);
  return h(
    'tr',
    { class: `${cls}${lowClass(s, cls)}`.trim() },
    h('td', {}, name),
    h('td', { class: 'num vsep' }, `${s.won}`),
    h('td', { class: 'num' }, `${resolvedOf(s)}`),
    pctCell(hitOf(s)),
    h('td', { class: 'num vsep' }, odds == null ? '–' : odds.toFixed(2)),
    h('td', { class: 'num vsep hide-sm' }, s.staked ? money(s.profit) : '–'),
    roiCell(roiOf(s)),
    h('td', { class: 'num vsep hide-sm' }, `${s.pending}`),
  );
}

function table(first, rows, head = HEAD) {
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'core-table' },
      h('thead', {}, h('tr', {}, h('th', {}, first), head.map(([name, cls]) => h('th', { class: `num ${cls}`.trim() }, name)))),
      h('tbody', {}, rows),
    ),
  );
}

// "Por lado": acertadas/resueltas y % de cada lado, el total con su %, cuota media y ROI.
const sideHead = (pair) => [
  ...(pair || []).flatMap((sel) => [[sideName(sel), 'vsep'], ['%', '']]),
  ['Total', 'vsep'],
  ['%', ''],
  ['Cuota media', 'vsep'],
  ['ROI', ''],
  ['Pendientes', 'vsep hide-sm'],
];
const ofSide = (bets, sel) => bets.filter((b) => b.sel === sel);
function sideRow(name, bets, pair, cls = '') {
  const s = coreStats(bets);
  const odds = meanOddsOf(s);
  const cells = (list) => {
    const x = coreStats(list);
    return [h('td', { class: 'num vsep' }, resolvedOf(x) ? `${x.won}/${resolvedOf(x)}` : '–'), pctCell(hitOf(x))];
  };
  return h(
    'tr',
    { class: `${cls}${lowClass(s, cls)}`.trim() },
    h('td', {}, name),
    (pair || []).map((sel) => cells(ofSide(bets, sel))),
    cells(bets),
    h('td', { class: 'num vsep' }, odds == null ? '–' : odds.toFixed(2)),
    roiCell(roiOf(s)),
    h('td', { class: 'num vsep hide-sm' }, `${s.pending}`),
  );
}

// Cabecera de un bloque plegable: nombre, acertadas/resueltas, porcentaje y ROI.
function headStats(bets) {
  const s = coreStats(bets);
  const res = resolvedOf(s);
  const r = roiOf(s);
  return h(
    'span',
    { class: 'fold-stats' },
    res ? h('span', { class: s.won >= s.lost ? 'chip ok' : 'chip err' }, `${s.won}/${res} · ${pct(s.won / res)}`) : h('span', { class: 'chip' }, 'sin resueltas'),
    r == null ? null : h('span', { class: `chip ${r > 0 ? 'ok' : 'err'}` }, `ROI ${roiText(r)}`),
    s.pending ? h('span', { class: 'chip' }, `${s.pending} ${s.pending === 1 ? 'pendiente' : 'pendientes'}`) : null,
  );
}

function fold(app, id, title, bets, body) {
  const saved = app.state.folds.get(id);
  const el = h('details', { class: 'fold core-fold', open: saved ?? false }, h('summary', {}, h('span', { class: 'fold-name' }, title), headStats(bets)), body);
  el.addEventListener('toggle', () => app.state.folds.set(id, el.open));
  return el;
}

const typeName = (t) => `${sportOf(t.sport).icon} ${t.name}`;
// En el celular el país va debajo, en chico (hay ligas con el mismo nombre: Serie A de Brasil y de Italia).
const leagueLabel = (g) => [g.league || 'Sin liga', g.country ? h('span', { class: 'note league-country' }, g.country) : null];

const foldAllBar = () => {
  const all = (open) => (e) => {
    for (const el of e.currentTarget.closest('.core-body').querySelectorAll('details.core-fold')) if (el.open !== open) el.open = open;
  };
  return h('div', { class: 'toolbar fold-all' }, h('button', { class: 'btn small', onclick: all(true) }, '▾ Desplegar todo'), h('button', { class: 'btn small ghost', onclick: all(false) }, '▸ Plegar todo'));
};

// Una tabla por tipo de mercado (plegable) con las filas que da `rowsOf` y el total.
function typeFolds(app, key, bets, rowsOf, first) {
  return byType(bets).map((t) => fold(app, `core|${key}|${t.key}`, typeName(t), t.bets, table(first, [...rowsOf(t), row('Total', t.bets, 'total')])));
}

// "Por lado": cada tipo de mercado plegable, con sus ligas y las líneas de cada liga debajo
// (en rangos si son muchas; el botón de cada bloque las separa o las agrupa).
function sideFolds(app, key, bets) {
  const c = app.state.core;
  const split = (k) => Boolean(c.splitAll) !== (c.split || []).includes(k);
  const toggle = (k) => app.setCore({ split: (c.split || []).includes(k) ? c.split.filter((x) => x !== k) : [...(c.split || []), k] });
  return byType(bets).map((t) => {
    const sep = split(t.key);
    const { pair, leagues } = sideRows(t.bets, { split: sep });
    const groupable = leagues.some((g) => g.groupable);
    const rows = leagues.flatMap((g) => [sideRow(leagueLabel(g), g.bets, pair, 'liga'), ...g.lines.map((l) => sideRow(l.name, l.bets, pair, 'linea'))]);
    return fold(
      app,
      `core|${key}|${t.key}`,
      typeName(t),
      t.bets,
      h(
        'div',
        {},
        h(
          'p',
          { class: 'note side-note' },
          `${leagues.length} ${leagues.length === 1 ? 'liga' : 'ligas'}. Cada celda: acertadas/resueltas.`,
          /^HCP/.test(t.bets[0]?.market) ? ' En las líneas, L es la del local y V la de la visita.' : '',
          groupable ? ` Las ligas con más de ${MAX_LINES} líneas van en rangos. ` : '',
          groupable ? h('button', { class: 'btn small', onclick: () => toggle(t.key) }, sep ? 'Agrupar en rangos' : 'Separar por línea') : null,
        ),
        table('Liga / línea', [...rows, sideRow('Total', t.bets, pair, 'total')], sideHead(pair)),
      ),
    );
  });
}

const lineRows = (t) => byLine(t.bets).map((g) => row(g.name, g.bets));
const leagueRows = (t) => byLeague(t.bets).map((g) => row(leagueLabel(g), g.bets));

// Errores de cuota por número de veces: todos juntos y en cada tipo de mercado.
function repeatBody(app, key, bets, field) {
  const all = byRepeat(bets, field);
  const rowsOf = (list) => {
    const r = byRepeat(list, field);
    return [...r.rows.map((x) => row(x.name, x.bets)), row('Repetidos (2 o 3)', r.repeated, 'aparte'), row('Total con dato', r.withData, 'total')];
  };
  const note =
    field === 'rn'
      ? 'En cuántos de los últimos 5, 10 y 15 salió cada error de cuota (con cualquier exigencia y el lugar Todos). Las exigencias no cuentan como repetición aquí.'
      : 'En cuántas exigencias salió cada error de cuota (con cualquiera de los últimos 5, 10 y 15 y el lugar Todos). Lo que sale en Alta siempre sale también en Media y Baja, y lo que sale en Media sale en Baja: 1 exigencia es solo Baja, 2 es Baja y Media, 3 es las tres.';
  return [
    h('p', { class: 'note' }, note, ` Desde el ${fmtShort(REPEAT_FROM)}: antes solo se guardaba la combinación de últimos 10 con exigencia Media.`, all.noData ? ` Sin dato (días antes del ${fmtShort(REPEAT_FROM)}): ${all.noData}, no entran.` : ''),
    table('Veces', rowsOf(bets)),
    h('h4', {}, 'En cada tipo de mercado'),
    foldAllBar(),
    ...byType(all.withData).map((t) => fold(app, `core|${key}|${t.key}`, typeName(t), t.bets, table('Veces', rowsOf(t.bets)))),
  ];
}

const fmtShort = (ymd) => new Intl.DateTimeFormat('es-PE', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${ymd}T12:00:00Z`));

const NOTES = {
  global:
    'Todas las apuestas guardadas: picks del estadístico y de la red neuronal (de todos los niveles), apuestas con valor y errores de cuota (lugar Todos, cualquier combinación). Sin combinadas ni Random Bets. Si una apuesta salió en dos orígenes (por ejemplo, pick y error de cuota), cuenta en cada uno; dentro de un mismo origen, una sola vez.',
  errores: 'Errores de cuota con el lugar Todos, de cualquiera de los últimos 5, 10 y 15 y cualquier exigencia; cada apuesta una vez.',
  valor: 'La opción con más valor de cada mercado (del estadístico y de la red neuronal, una vez cada una). Sin las combinadas con valor.',
  liga: 'Todas las apuestas guardadas (picks del estadístico y de la red neuronal de todos los niveles, con valor y errores de cuota), sin combinadas ni Random Bets, por liga. Apuestas: todas, también las pendientes y las nulas. Toca una liga para ver sus tipos de mercado.',
};

// "Por liga": una fila por liga (de más a menos apuestas) con apuestas, acertadas,
// falladas, %, cuota media, ganancia, ROI y pendientes; al tocar una liga se abren
// debajo sus tipos de mercado.
const LEAGUE_HEAD = [
  ['Apuestas', 'vsep'],
  ['Acertadas', 'vsep'],
  ['Falladas', ''],
  ['%', ''],
  ['Cuota media', 'vsep hide-sm'],
  ['Ganancia', 'vsep'],
  ['ROI', ''],
  ['Pendientes', 'vsep hide-sm'],
];
function leagueRow(name, bets, cls = '', onclick = null) {
  const s = coreStats(bets);
  const odds = meanOddsOf(s);
  return h(
    'tr',
    { class: `${cls}${lowClass(s, cls)}${onclick ? ' clickable' : ''}`.trim(), onclick },
    h('td', {}, name),
    h('td', { class: 'num vsep' }, `${s.n}`),
    h('td', { class: 'num vsep' }, `${s.won}`),
    h('td', { class: 'num' }, `${s.lost}`),
    pctCell(hitOf(s)),
    h('td', { class: 'num vsep hide-sm' }, odds == null ? '–' : odds.toFixed(2)),
    h('td', { class: 'num vsep' }, s.staked ? money(s.profit) : '–'),
    roiCell(roiOf(s)),
    h('td', { class: 'num vsep hide-sm' }, `${s.pending}`),
  );
}

function leagueSection(app, bets) {
  const open = (k) => app.state.folds.get(`core|liga|${k}`) === true;
  const toggle = (k) => () => {
    app.state.folds.set(`core|liga|${k}`, !open(k));
    app.setCore({});
  };
  const leagues = byLeague(bets).sort((a, b) => b.bets.length - a.bets.length || a.league.localeCompare(b.league, 'es'));
  const rows = leagues.flatMap((g) => [
    leagueRow([h('span', { class: 'caret' }, open(g.key) ? '▾ ' : '▸ '), ...leagueLabel(g)], g.bets, 'liga', toggle(g.key)),
    ...(open(g.key) ? byType(g.bets).map((t) => leagueRow(typeName(t), t.bets, 'linea')) : []),
  ]);
  const anyOpen = leagues.some((g) => open(g.key));
  const all = (value) => () => {
    for (const g of leagues) app.state.folds.set(`core|liga|${g.key}`, value);
    app.setCore({});
  };
  return [
    h('div', { class: 'toolbar fold-all' }, h('button', { class: 'btn small', onclick: all(true) }, '▾ Abrir todas'), anyOpen ? h('button', { class: 'btn small ghost', onclick: all(false) }, '▸ Cerrar todas') : null),
    table('Liga', [...rows, leagueRow('Total', bets, 'total')], LEAGUE_HEAD),
  ];
}

function sectionBody(app, bets) {
  const { section, div } = app.state.core;
  const d = div[section];
  const key = `${section}|${d}`;
  if (!bets.length) return [h('p', { class: 'note' }, 'No hay apuestas con lo elegido.')];
  if (section === 'liga') return leagueSection(app, bets);
  const total = table('', [row('Total', bets, 'total')]);
  if (section === 'global' && d === 'mercado') return [table('Tipo de mercado', [...byType(bets).map((t) => row(typeName(t), t.bets)), row('Total', bets, 'total')])];
  if (d === 'linea') return [total, foldAllBar(), ...typeFolds(app, key, bets, lineRows, 'Línea')];
  if (d === 'liga') return [total, foldAllBar(), ...typeFolds(app, key, bets, leagueRows, 'Liga')];
  if (d === 'lado') {
    const all = h('button', { class: 'btn small ghost', onclick: () => app.setCore({ splitAll: !app.state.core.splitAll, split: [] }) }, app.state.core.splitAll ? 'Agrupar todo en rangos' : 'Separar todas las líneas');
    return [total, h('div', { class: 'toolbar' }, foldAllBar(), all), ...sideFolds(app, key, bets)];
  }
  if (d === 'rn' || d === 'rl') return repeatBody(app, key, bets, d);
  return [];
}

function segmented(label, options, current, onclick, cls = '') {
  return h(
    'div',
    { class: `segmented levels ${cls}`.trim(), role: 'group', 'aria-label': label },
    options.map(([id, name]) => h('button', { class: id === current ? 'active' : '', 'aria-pressed': String(id === current), onclick: () => onclick(id) }, name)),
  );
}

export function renderCore(root, app) {
  const { state } = app;
  const c = state.core;
  root.replaceChildren();
  if (!state.index) {
    root.append(h('p', { class: 'note' }, state.indexError ? `No se pudo leer el historial: ${state.indexError}` : 'Cargando el historial…'));
    return;
  }
  if (!c.days) {
    app.loadCore();
    root.append(h('p', { class: 'note' }, c.progress || 'Cargando las apuestas guardadas…'));
    return;
  }
  const dates = Object.keys(c.days).sort().reverse();
  const date = c.date === 'todos' || dates.includes(c.date) ? c.date : 'todos';
  root.append(
    h(
      'div',
      { class: 'panel core-filters' },
      h(
        'div',
        { class: 'toolbar' },
        h(
          'label',
          { class: 'grid-select' },
          h('span', { class: 'note' }, 'Día'),
          h(
            'select',
            { onchange: (e) => app.setCore({ date: e.target.value }) },
            h('option', { value: 'todos', selected: date === 'todos' }, `Todos los días (desde el ${fmtShort(CORE_FROM)})`),
            dates.map((d) => h('option', { value: d, selected: d === date }, fmtDay(d))),
          ),
        ),
        segmented('Deporte', [['todos', 'Todos'], ...ACTIVE_SPORTS.map((id) => [id, `${sportOf(id).icon} ${sportOf(id).name}`])], c.sport, (id) => app.setCore({ sport: id }), 'sports'),
      ),
    ),
    h('div', { class: 'segmented wide core-sections', role: 'group', 'aria-label': 'Sección' }, SECTIONS.map(([id, name]) => h('button', { class: id === c.section ? 'active' : '', 'aria-pressed': String(id === c.section), onclick: () => app.setCore({ section: id }) }, name))),
  );
  const bets = coreBets(c.days, { date, sport: c.sport, origin: ORIGIN[c.section] });
  root.append(
    h(
      'div',
      { class: 'panel core-body' },
      DIVISIONS[c.section] ? segmented('División', DIVISIONS[c.section], c.div[c.section], (id) => app.setCore({ div: { ...c.div, [c.section]: id } }), 'core-divisions') : null,
      h('p', { class: 'note' }, NOTES[c.section], ` Acierto: acertadas de las resueltas (las medio ganadas cuentan como acertadas); a 1 u por apuesta. En gris, las filas con menos de ${FEW} resueltas.`),
      ...sectionBody(app, bets),
    ),
  );
}
