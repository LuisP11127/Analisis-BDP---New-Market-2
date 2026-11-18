// Pestaña "Core": aciertos de todo lo guardado en el historial desde el 18/10, de un día o
// de todos juntos. Cuatro secciones: todas las apuestas por tipo de mercado (global), los
// errores de cuota (por mercado y liga, por lado y por número de repeticiones), las
// apuestas con valor (por mercado y liga y por lado) y todas por liga.
import { byEdge, byLeague, byLine, byPair, byPlayer, byProb, byTeam, byRepeat, byType, clvBeatOf, clvOf, coreBets, corePlayerBets, coreStats, dateRows, FEW, hitOf, MAX_LINES, meanOddsOf, ouStats, probBets, probStats, REPEAT_FROM, resolvedOf, roiOf, rowsHit, sideName, sideRows } from '../core.js';
import { CORE_FROM } from '../history.js';
import { ACTIVE_SPORTS, sportOf } from '../sports.js';
import { fmtDay, h, pct } from '../util.js';

const SECTIONS = [
  ['global', 'Aciertos por tipo de mercado'],
  ['errores', 'Errores de cuota'],
  ['valor', 'Con valor'],
  ['liga', 'Por liga'],
  ['pct', '% de la apuesta'],
  ['jugadores', 'Jugadores'],
];
const DIVISIONS = {
  global: [
    ['mercado', 'Por tipo de mercado'],
    ['liga', 'Por mercado y liga'],
    ['lado', 'Por lado (Más/Menos, Sí/No…)'],
  ],
  errores: [
    ['liga', 'Por mercado y liga'],
    ['lado', 'Por lado (Más/Menos, Sí/No…)'],
    ['rn', 'Repetidos en últimos 5, 10 y 15'],
    ['rl', 'Repetidos en Alta, Media y Baja'],
  ],
  valor: [
    ['liga', 'Por mercado y liga'],
    ['lado', 'Por lado (Más/Menos, Sí/No…)'],
  ],
  jugadores: [
    ['mercado', 'Por mercado'],
    ['linea', 'Por línea'],
    ['fecha', 'Por línea y fecha'],
  ],
  pct: [
    ['general', 'General'],
    ['mercado', 'Por tipo de mercado'],
    ['lado', 'Por lado'],
    ['mercado-lado', 'Por tipo de mercado y lado'],
    ['cuota', 'Cuota y ROI'],
    ['grafico', 'Gráfico'],
    ['casa', 'Modelo vs casa'],
  ],
};
const ORIGIN = { global: null, errores: 'errores', valor: 'valor', liga: null, pct: 'picks', jugadores: null };
// "Jugadores": de qué origen (solo picks, con valor, errores de cuota o todos).
const PLAYER_ORIGINS = [
  ['picks', 'Picks'],
  ['valor', 'Con valor'],
  ['errores', 'Errores de cuota'],
  ['todos', 'Todos'],
];
// "% de la apuesta": con menos resueltas que esto el % real se mueve mucho por suerte (con 30, unos ±18 puntos).
const PCT_FEW = 30;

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
  ['CLV', 'vsep'],
  ['> cuota final', 'hide-sm'],
  ['Pendientes', 'vsep hide-sm'],
];
// CLV: cuánto más pagaba la cuota tomada que la última de la casa antes del partido
// (+2%: un 2 % más), de las apuestas que tienen esa cuota final; y cuántas le ganaron.
const clvText = (x) => (x == null ? '–' : `${x > 0 ? '+' : ''}${(x * 100).toFixed(1)}%`);
const clvCells = (s) => [
  h('td', { class: `num vsep ${clvOf(s) > 0 ? 'pos' : clvOf(s) < 0 ? 'neg' : ''}`.trim(), title: s.clvN ? `${s.clvN} con cuota final` : 'sin cuota final' }, clvText(clvOf(s))),
  h('td', { class: 'num hide-sm' }, clvBeatOf(s) == null ? '–' : pct(clvBeatOf(s))),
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
    clvCells(s),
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

function fold(app, id, title, bets, body, open = false) {
  const saved = app.state.folds.get(id);
  const el = h('details', { class: 'fold core-fold', open: saved ?? open }, h('summary', {}, h('span', { class: 'fold-name' }, title), headStats(bets)), body);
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
  liga: 'Todas las apuestas guardadas (picks del estadístico y de la red neuronal de todos los niveles, con valor y errores de cuota), sin combinadas ni Random Bets, por liga. Apuestas: todas, también las pendientes y las nulas. Toca una liga para ver sus tipos de mercado; debajo de cada uno, sus dos lados uno al costado del otro (Más y Menos, Sí y No, Local y Visita) con acertadas/resueltas y %, todas las líneas juntas (el empate no entra).',
  jugadores:
    'Los Más/Menos de jugador (básquet) de todo el historial, sin los filtros de las demás secciones: los de cada análisis del día (también si después se volvió a analizar), con cualquier cuota (también menor a 1.5) y los errores de cuota de cualquier lugar (Todos, Local o Visita). Sin Random Bets: son sorteos entre estas mismas apuestas. Cada apuesta (partido, jugador, mercado, lado y línea) cuenta una vez en cada origen. Por eso estos números no coinciden con los de las demás secciones.',
  pct: `El % que le dio el modelo a cada pick (el que se ve en el Historial) frente a lo que pasó: si dice 70% y se acierta 70 de cada 100, el modelo está bien calibrado. Solo los picks del estadístico, de la red neuronal y de RN All, de todos los niveles (sin "Con valor" ni errores de cuota). En "Todos", cada pick una vez con el promedio de los métodos que lo mandaron (casi siempre dicen lo mismo). En gris, los grupos con menos de ${PCT_FEW} resueltas: ahí el % real se mueve mucho por suerte.`,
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
  ['CLV', 'vsep'],
  ['> cuota final', 'hide-sm'],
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
    clvCells(s),
    h('td', { class: 'num vsep hide-sm' }, `${s.pending}`),
  );
}

// Debajo de cada tipo de mercado de una liga abierta: una fila por pareja de lados con los
// dos lados uno al costado del otro (acertadas/resueltas y %), sin separar por línea.
function sideCell(sel, bets) {
  const s = coreStats(bets);
  const res = resolvedOf(s);
  const p = hitOf(s);
  return h(
    'div',
    { class: `side-cell${res < FEW ? ' few' : ''}`, title: `${sideName(sel)}: ${s.n} apuestas, ${s.won} acertadas y ${s.lost} falladas${s.pending ? `, ${s.pending} pendientes` : ''}` },
    h('span', { class: 'side-name' }, sideName(sel)),
    h('span', { class: 'side-res' }, res ? `${s.won}/${res}` : '–'),
    h('span', { class: 'side-pct', style: `--w:${p == null ? 0 : (p * 100).toFixed(1)}%` }, p == null ? '–' : pct(p)),
  );
}
const sidePairRows = (bets) =>
  byPair(bets).map((g) =>
    h('tr', { class: 'lado' }, h('td', {}, g.name), h('td', { class: 'vsep', colspan: LEAGUE_HEAD.length }, h('div', { class: 'side-cmp' }, g.pair.map((sel) => sideCell(sel, ofSide(g.bets, sel)))))),
  );

function leagueSection(app, bets) {
  const open = (k) => app.state.folds.get(`core|liga|${k}`) === true;
  const toggle = (k) => () => {
    app.state.folds.set(`core|liga|${k}`, !open(k));
    app.setCore({});
  };
  const leagues = byLeague(bets).sort((a, b) => b.bets.length - a.bets.length || a.league.localeCompare(b.league, 'es'));
  const rows = leagues.flatMap((g) => [
    leagueRow([h('span', { class: 'caret' }, open(g.key) ? '▾ ' : '▸ '), ...leagueLabel(g)], g.bets, 'liga', toggle(g.key)),
    ...(open(g.key) ? byType(g.bets).flatMap((t) => [leagueRow(typeName(t), t.bets, 'linea'), ...sidePairRows(t.bets)]) : []),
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

// ---- "% de la apuesta": lo que dijo el modelo frente a lo que pasó (calibración) ----

const pts = (x) => (x == null ? '–' : `${(x * 100).toFixed(1)}%`);
const diffCell = (d) => h('td', { class: `num ${d > 0 ? 'pos' : d < 0 ? 'neg' : ''}`.trim() }, d == null ? '–' : `${d > 0 ? '+' : ''}${(d * 100).toFixed(1)}`);
const pctFew = (s, cls) => (s.n < PCT_FEW && !/total|aparte/.test(cls) ? ' few' : '');

// Columnas: resueltas, acertadas y falladas | % que dio el modelo, % real y la diferencia
// (real − modelo, en puntos: en rojo, el modelo dio más de lo que pasó) | pendientes.
const PCT_HEAD = [
  ['Resueltas', 'vsep'],
  ['Acertadas', ''],
  ['Falladas', ''],
  ['% del modelo', 'vsep'],
  ['% real', ''],
  ['Diferencia', ''],
  ['Pendientes', 'vsep hide-sm'],
];
function pctRow(name, bets, cls = '') {
  const s = probStats(bets);
  return h(
    'tr',
    { class: `${cls}${pctFew(s, cls)}`.trim() },
    h('td', {}, name),
    h('td', { class: 'num vsep' }, `${s.n}`),
    h('td', { class: 'num' }, `${s.won}`),
    h('td', { class: 'num' }, `${s.lost}`),
    h('td', { class: 'num vsep' }, pts(s.model)),
    pctCell(s.real),
    diffCell(s.diff),
    h('td', { class: 'num vsep hide-sm' }, `${s.pending}`),
  );
}

// "Por lado" del % de la apuesta: cada grupo de % en una fila y los dos lados en columnas
// (acertadas/resueltas y % real de cada uno), con el total, el % que dio el modelo y la
// diferencia: así se ve qué lado rinde mejor en cada grupo.
const pts1 = (x) => (x == null ? '–' : `${(x * 100).toFixed(1)}%`);
const pairHead = (pair) => [
  ...pair.flatMap((sel) => [[sideName(sel), 'vsep'], ['%', '']]),
  ['Total', 'vsep'],
  ['%', ''],
  ['% del modelo', 'vsep'],
  ['Diferencia', ''],
];
function pairRow(name, bets, pair, cls = '') {
  const s = probStats(bets);
  const side = (sel) => {
    const x = probStats(bets.filter((b) => b.sel === sel));
    return [h('td', { class: 'num vsep' }, x.n ? `${x.won}/${x.n}` : '0/0'), h('td', { class: `num pct bar${x.n && x.n < PCT_FEW ? ' few-cell' : ''}`, style: `--w:${x.real == null ? 0 : (x.real * 100).toFixed(1)}%` }, pts1(x.real))];
  };
  return h(
    'tr',
    { class: `${cls}${pctFew(s, cls)}`.trim() },
    h('td', {}, name),
    pair.map(side),
    h('td', { class: 'num vsep' }, `${s.won}/${s.n}`),
    h('td', { class: 'num pct bar', style: `--w:${s.real == null ? 0 : (s.real * 100).toFixed(1)}%` }, pts1(s.real)),
    h('td', { class: 'num vsep' }, pts1(s.model)),
    diffCell(s.diff),
  );
}
const pairTable = (bets, pair, mode) => table('% del modelo', [...byProb(bets, mode).map((g) => pairRow(g.name, g.bets, pair)), pairRow('Total', bets, pair, 'total')], pairHead(pair));

// "Cuota y ROI" y "Modelo vs casa": % del modelo, % real, cuota media, % de la casa
// (1 / cuota, con su margen), ganancia y ROI.
const MONEY_HEAD = [
  ['Resueltas', 'vsep'],
  ['% del modelo', 'vsep'],
  ['% real', ''],
  ['Cuota media', 'vsep'],
  ['% de la casa', ''],
  ['Ganancia', 'vsep'],
  ['ROI', ''],
];
function moneyRow(name, bets, cls = '') {
  const s = probStats(bets);
  return h(
    'tr',
    { class: `${cls}${pctFew(s, cls)}`.trim() },
    h('td', {}, name),
    h('td', { class: 'num vsep' }, `${s.n}`),
    h('td', { class: 'num vsep' }, pts(s.model)),
    pctCell(s.real),
    h('td', { class: 'num vsep' }, s.odds == null ? '–' : s.odds.toFixed(2)),
    h('td', { class: 'num' }, pts(s.house)),
    h('td', { class: 'num vsep' }, s.n ? money(s.profit) : '–'),
    roiCell(s.roi),
  );
}

const probRows = (bets, mode, row = pctRow) => byProb(bets, mode).map((g) => row(g.name, g.bets));

// Gráfico: cada grupo es un punto (% del modelo, % real); la diagonal es donde el modelo
// acierta lo que dice. Debajo de ella, el modelo dio más de lo que pasó. Los grupos con
// pocas resueltas van huecos.
function pctChart(bets, mode) {
  const groups = byProb(bets, mode)
    .map((g) => ({ ...g, s: probStats(g.bets) }))
    .filter((g) => g.s.n && g.from >= 50);
  if (!groups.length) return h('p', { class: 'note' }, 'Todavía no hay picks resueltos con lo elegido.');
  const W = 600;
  const H = 380;
  const m = { l: 62, r: 16, t: 14, b: 42 };
  const lo = Math.min(40, ...groups.map((g) => Math.floor((g.s.real * 100) / 10) * 10));
  const x = (v) => m.l + ((v - 50) / 50) * (W - m.l - m.r);
  const y = (v) => H - m.b - ((v - lo) / (100 - lo)) * (H - m.t - m.b);
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, text = null) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'calib-chart', role: 'img', 'aria-label': '% del modelo frente al % real de cada grupo' });
  for (let v = 50; v <= 100; v += 10) {
    svg.append(el('line', { x1: x(v), x2: x(v), y1: m.t, y2: H - m.b, class: 'grid' }), el('text', { x: x(v), y: H - m.b + 18, class: 'tick', 'text-anchor': 'middle' }, `${v}%`));
  }
  for (let v = lo; v <= 100; v += 10) {
    svg.append(el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'grid' }), el('text', { x: m.l - 8, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, `${v}%`));
  }
  svg.append(
    el('line', { x1: x(50), y1: y(50), x2: x(100), y2: y(100), class: 'diag' }),
    // Las dos zonas: encima de la diagonal el modelo dio menos de lo que pasó; debajo, más.
    el('text', { x: x(52), y: y(96), class: 'zone' }, 'Encima: acertó más de lo que dijo'),
    el('text', { x: W - m.r - 6, y: y(lo + 4), class: 'zone', 'text-anchor': 'end' }, 'Debajo: dijo más de lo que acertó'),
    el('text', { x: (m.l + W - m.r) / 2, y: H - 6, class: 'axis', 'text-anchor': 'middle' }, '% que dio el modelo'),
  );
  svg.append(el('text', { x: 12, y: (m.t + H - m.b) / 2, class: 'axis', 'text-anchor': 'middle', transform: `rotate(-90 12 ${(m.t + H - m.b) / 2})` }, '% real'));
  for (const g of groups) {
    const cx = x(g.s.model * 100);
    const cy = y(g.s.real * 100);
    const tip = `${g.name}: el modelo dio ${pts(g.s.model)} y se acertó ${pts(g.s.real)} (${g.s.won} de ${g.s.n})`;
    const few = g.s.n < PCT_FEW;
    const dot = el('g', { class: `dot${few ? ' few' : ''}`, tabindex: '0' });
    dot.append(el('title', {}, tip), el('circle', { cx, cy, r: 14, class: 'hit' }), el('circle', { cx, cy, r: few ? 4 : 5.5, class: 'mark' }));
    svg.append(dot);
  }
  return h(
    'div',
    { class: 'calib-wrap' },
    svg,
    h('p', { class: 'note' }, 'Cada punto es un grupo de picks. En la diagonal, el modelo acierta lo que dice; debajo, dio más de lo que pasó; encima, menos. Huecos: menos de ', String(PCT_FEW), ' resueltas. Toca o pasa el mouse por un punto para ver sus números (la tabla está en "General").'),
  );
}

function pctSection(app, bets) {
  const c = app.state.core;
  const d = c.div.pct || 'general';
  const mode = c.bins || 'grupo';
  const list = probBets(bets, c.method || 'ambos');
  if (!list.length) return [h('p', { class: 'note' }, 'No hay picks con lo elegido.')];
  const total = (row = pctRow, head = PCT_HEAD) => table('', [row('Total', list, 'total')], head);
  const key = `pct|${d}`;
  const ptable = (first, rows) => table(first, rows, PCT_HEAD);
  if (d === 'general') return [ptable('% del modelo', [...probRows(list, mode), pctRow('Total', list, 'total')])];
  if (d === 'mercado')
    return [total(), foldAllBar(), ...byType(list).map((t) => fold(app, `core|${key}|${t.key}`, typeName(t), t.bets, ptable('% del modelo', [...probRows(t.bets, mode), pctRow('Total', t.bets, 'total')])))];
  // Por lado: Más/Menos, Sí/No y Local/Visita, cada pareja en columnas (abiertas de entrada).
  if (d === 'lado')
    return [
      h('p', { class: 'note' }, 'Cada celda: acertadas/resueltas y el % real de ese lado. En gris, los lados con menos de ', String(PCT_FEW), ' resueltas en ese grupo.'),
      ...byPair(list).map((g) => fold(app, `core|${key}|${g.pair.join('-')}`, g.name, g.bets, pairTable(g.bets, g.pair, mode), true)),
    ];
  if (d === 'mercado-lado')
    return [
      total(),
      foldAllBar(),
      ...byType(list).map((t) => {
        const pairs = byPair(t.bets);
        return fold(app, `core|${key}|${t.key}`, typeName(t), t.bets, pairs.length ? pairs.map((g) => pairTable(g.bets, g.pair, mode)) : ptable('% del modelo', [...probRows(t.bets, mode), pctRow('Total', t.bets, 'total')]));
      }),
    ];
  if (d === 'cuota') return [table('% del modelo', [...probRows(list, mode, moneyRow), moneyRow('Total', list, 'total')], MONEY_HEAD)];
  if (d === 'grafico') return [pctChart(list, mode)];
  if (d === 'casa')
    return [
      h('p', { class: 'note' }, 'Cuántos puntos le da el modelo por encima o por debajo de la casa (1 / cuota, que incluye el margen de la casa). Si el modelo acertara lo que dice, los grupos donde le da más que la casa serían los de ganancia.'),
      table('Modelo frente a la casa', [...byEdge(list).map((g) => moneyRow(g.name, g.bets)), moneyRow('Total', list, 'total')], MONEY_HEAD),
    ];
  return [];
}

// Método (el % de cuál) y grupos de 5 puntos o de a uno.
function pctControls(app) {
  const c = app.state.core;
  const d = c.div.pct || 'general';
  return h(
    'div',
    { class: 'toolbar pct-controls' },
    segmented(
      'Método',
      [
        ['ambos', 'Todos'],
        ['estadistico', 'Estadístico'],
        ['red_neuronal', 'Red neuronal'],
        ['red_unica', 'RN All'],
      ],
      c.method || 'ambos',
      (id) => app.setCore({ method: id }),
    ),
    d === 'casa'
      ? null
      : segmented(
          'Grupos',
          [
            ['grupo', 'De 5 puntos'],
            ['punto', 'Por punto'],
          ],
          c.bins || 'grupo',
          (id) => app.setCore({ bins: id }),
        ),
  );
}

// ---- "Jugadores": cada jugador con sus mercados, sus líneas y cada apuesta ----

// Columnas de "Por mercado" y "Por línea": Más, Menos y el total, cada uno con apuestas
// (resueltas), aciertos y %; y las pendientes.
const OU_GROUPS = [
  ['over', 'Más'],
  ['under', 'Menos'],
  ['total', 'Total'],
];
const PL_PAGE = 8; // equipos por página
const plPctCell = (won, lost) => {
  const n = won + lost;
  const p = n ? won / n : null;
  return pctCell(p, p == null ? '' : p >= 0.55 ? 'hi' : p < 0.45 ? 'lo' : '');
};
const ouCells = ({ won, lost }) =>
  won + lost ? [h('td', { class: 'num vsep' }, `${won + lost}`), h('td', { class: 'num' }, `${won}`), plPctCell(won, lost)] : [h('td', { class: 'num vsep dash' }, '–'), h('td', { class: 'num dash' }, '–'), h('td', { class: 'num dash' }, '–')];
function ouLine(name, bets, cls = '') {
  const s = ouStats(bets);
  const few = s.won + s.lost < FEW && !/total/.test(cls) ? ' few' : '';
  return h('tr', { class: `${cls}${few}`.trim() }, h('td', {}, name), ouCells(s.over), ouCells(s.under), ouCells(s), h('td', { class: 'num vsep hide-sm' }, `${s.pending}`));
}
function ouTable(first, rows) {
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'core-table pl-table' },
      h(
        'thead',
        {},
        h('tr', { class: 'pl-groups' }, h('th', {}), OU_GROUPS.map(([, name]) => h('th', { class: 'vsep center', colspan: 3 }, name)), h('th', { class: 'vsep hide-sm' })),
        h('tr', {}, h('th', {}, first), OU_GROUPS.map(() => [h('th', { class: 'num vsep' }, 'Apuestas'), h('th', { class: 'num' }, 'Aciertos'), h('th', { class: 'num' }, '%')]), h('th', { class: 'num vsep hide-sm' }, 'Pendientes')),
      ),
      h('tbody', {}, rows),
    ),
  );
}

// "Por línea y fecha": cada línea con su acierto a Más y a Menos y, debajo, sus apuestas.
const RESULT = { won: ['Acertó', 'ok'], half_won: ['Acertó', 'ok'], lost: ['Falló', 'err'], half_lost: ['Falló', 'err'], void: ['Nula', ''], pending: ['Pendiente', ''] };
const resultCell = (st) => (st ? h('td', { class: 'vsep center' }, h('span', { class: `chip ${RESULT[st]?.[1] || ''}`.trim() }, RESULT[st]?.[0] || st)) : h('td', { class: 'vsep center dash' }, '–'));
const fmtNum = (x) => String(x).replace('.', ',');
const shortDay = (ymd) => `${Number(ymd.slice(8))}/${Number(ymd.slice(5, 7))}`;
function hitCell(rows, side) {
  const { won, lost } = rowsHit(rows, side);
  if (!won && !lost) return h('td', { class: 'vsep center dash' }, '–');
  return h('td', { class: 'vsep center' }, h('strong', {}, `${won}/${won + lost}`), ' ', h('span', { class: won / (won + lost) >= 0.55 ? 'pos' : won / (won + lost) < 0.45 ? 'neg' : '' }, pct(won / (won + lost))));
}
function dateTable(bets) {
  const rows = byLine(bets).flatMap(({ line, bets: list }) => {
    const items = dateRows(list);
    return [
      h('tr', { class: 'pl-line' }, h('td', {}, `Línea ${fmtNum(line)} `, h('span', { class: 'note' }, `${items.length} ${items.length === 1 ? 'apuesta' : 'apuestas'}`)), h('td', { class: 'vsep' }), hitCell(items, 'over'), hitCell(items, 'under')),
      ...items.map((r) => {
        const trend = r.avg == null ? '' : r.avg > line ? 'pos' : r.avg < line ? 'neg' : '';
        return h(
          'tr',
          { class: 'pl-bet' },
          h('td', {}, h('span', { class: 'pl-date' }, shortDay(r.date)), h('span', { class: 'note pl-match' }, r.match)),
          h('td', { class: `num vsep ${trend}`.trim() }, r.avg == null ? '–' : fmtNum(r.avg), r.avgN ? h('span', { class: 'note' }, ` (${r.avgN} p.)`) : null),
          resultCell(r.over),
          resultCell(r.under),
        );
      }),
    ];
  });
  return h(
    'div',
    { class: 'table-wrap' },
    h('table', { class: 'core-table pl-table pl-dates' }, h('thead', {}, h('tr', {}, h('th', {}, 'Línea / fecha'), h('th', { class: 'num vsep' }, 'Prom. últ. 10'), h('th', { class: 'vsep center' }, 'Más'), h('th', { class: 'vsep center' }, 'Menos'))), h('tbody', {}, rows)),
  );
}

// Cuerpo de la ficha de un jugador en la división elegida (los mercados sin "Jugador:", que sobra en su ficha).
function playerBody(bets, d) {
  const types = byType(bets).map((t) => ({ ...t, name: t.name.replace(/^Jugador:\s*/, '') }));
  if (d === 'fecha') return types.map((t) => [h('h5', { class: 'pl-type' }, typeName(t)), dateTable(t.bets)]);
  if (d === 'linea') return ouTable('Línea', types.flatMap((t) => [h('tr', { class: 'liga' }, h('td', { colspan: 11 }, typeName(t))), ...byLine(t.bets).map((l) => ouLine(fmtNum(l.line), l.bets, 'linea')), ouLine('Todas las líneas', t.bets, 'linea sub')]));
  return ouTable('Mercado', [...types.map((t) => ouLine(typeName(t), t.bets)), types.length > 1 ? ouLine('Total', bets, 'total') : null]);
}

const PL_SORTS = [
  ['n', 'Más apuestas'],
  ['pct', 'Mayor % de aciertos'],
  ['pctlow', 'Menor % de aciertos'],
  ['name', 'Nombre'],
];
const PL_NOTES = {
  mercado: 'Cada fila, un tipo de mercado del jugador con todas sus líneas juntas.',
  linea: 'En cada tipo de mercado, una fila por línea; al final, todas sus líneas juntas.',
  fecha: 'En cada tipo de mercado, las líneas de menor a mayor. En la fila de cada línea, su acierto a Más y a Menos (acertadas/resueltas y %). Debajo, cada apuesta de la más reciente a la más antigua, con lo que promediaba el jugador en esa estadística en sus últimos 10 partidos antes de ese día (en verde si estaba por encima de la línea, en rojo si por debajo; si había jugado menos, con los que tenía, entre paréntesis) y el resultado en la columna del lado apostado. Si la misma apuesta salió en dos orígenes, aquí cuenta una vez.',
};

function playerSection(app, all) {
  const c = app.state.core;
  const d = c.div.jugadores || 'mercado';
  const origin = c.plOrigin || 'picks';
  const query = (c.plQuery || '').trim().toLowerCase();
  const shown = c.plShown || PL_PAGE;
  const bets = origin === 'todos' ? all : all.filter((b) => b.origin === origin);
  const sort = c.plSort || 'n';
  const players = byPlayer(bets, sort);
  const teamNames = [...new Set(players.map((g) => g.team).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const team = teamNames.includes(c.plTeam) ? c.plTeam : '';
  const list = players.filter((g) => (!team || g.team === team) && (!query || g.name.toLowerCase().includes(query) || (g.team || '').toLowerCase().includes(query)));
  const teams = byTeam(list, sort);
  const s = ouStats(list.flatMap((g) => g.bets));
  const n = s.won + s.lost;
  const search = h('input', {
    type: 'search',
    id: 'core-pl-q',
    class: 'pl-search',
    placeholder: 'Buscar jugador o equipo…',
    value: c.plQuery || '',
    'aria-label': 'Buscar jugador o equipo',
    oninput: (e) => {
      const el = e.target;
      const pos = el.selectionStart;
      app.setCore({ plQuery: el.value, plShown: PL_PAGE });
      const again = document.getElementById('core-pl-q');
      if (again) (again.focus(), again.setSelectionRange(pos, pos));
    },
  });
  const sideChip = (name, x) => (x.won + x.lost ? h('span', { class: 'chip' }, `${name} ${x.won}/${x.won + x.lost} · ${pct(x.won / (x.won + x.lost))}`) : null);
  const playerFold = (g) =>
    fold(app, `core|jugadores|${g.name}`, h('span', {}, h('strong', {}, g.name), g.pos ? h('span', { class: 'pos-tag' }, g.pos) : null, g.league ? h('span', { class: 'note' }, ` · ${g.league}`) : null), g.bets, playerBody(g.bets, d), true);
  // Cada equipo, plegable, con su total (también a Más y a Menos) y sus jugadores dentro.
  const teamFold = (t) => {
    const id = `core|jugadores|equipo|${t.name}`;
    const saved = app.state.folds.get(id);
    const el = h(
      'details',
      { class: 'fold core-fold pl-team', open: saved ?? true },
      h('summary', {}, h('span', { class: 'fold-name pl-team-name' }, t.name), h('span', { class: 'note' }, `${t.players.length} ${t.players.length === 1 ? 'jugador' : 'jugadores'}`), headStats(t.bets), sideChip('Más', t.stats.over), sideChip('Menos', t.stats.under)),
      h('div', { class: 'pl-team-body' }, t.players.map(playerFold)),
    );
    el.addEventListener('toggle', (e) => e.target === el && app.state.folds.set(id, el.open));
    return el;
  };
  return [
    h(
      'div',
      { class: 'toolbar pl-tools' },
      segmented('Origen', PLAYER_ORIGINS, origin, (id) => app.setCore({ plOrigin: id, plShown: PL_PAGE })),
      search,
      h('label', { class: 'grid-select' }, h('span', { class: 'note' }, 'Equipo'), h('select', { onchange: (e) => app.setCore({ plTeam: e.target.value, plShown: PL_PAGE }) }, h('option', { value: '', selected: !team }, 'Todos los equipos'), teamNames.map((name) => h('option', { value: name, selected: name === team }, name)))),
      h('label', { class: 'grid-select' }, h('span', { class: 'note' }, 'Ordenar'), h('select', { onchange: (e) => app.setCore({ plSort: e.target.value, plShown: PL_PAGE }) }, PL_SORTS.map(([id, name]) => h('option', { value: id, selected: id === sort }, name)))),
    ),
    h('p', { class: 'note' }, PL_NOTES[d], ` Los jugadores van agrupados por su equipo (el de su apuesta más reciente: si cambió de equipo, todas sus apuestas van con el nuevo); el orden elegido vale para los equipos y para los jugadores de cada uno. Apuestas: resueltas (acertadas y falladas); las pendientes y nulas no entran en el %. En verde, 55 % o más; en rojo, menos de 45 %.${d === 'fecha' ? '' : ` En gris, las filas con menos de ${FEW} resueltas.`}`, origin === 'todos' && d !== 'fecha' ? ' Con "Todos", una apuesta que salió en dos orígenes cuenta en cada uno.' : ''),
    list.length
      ? h(
          'div',
          { class: 'pl-summary' },
          h('span', {}, h('strong', {}, `${teams.length}`), ` ${teams.length === 1 ? 'equipo' : 'equipos'}`),
          h('span', {}, h('strong', {}, `${list.length}`), ` ${list.length === 1 ? 'jugador' : 'jugadores'}`),
          h('span', {}, h('strong', {}, `${n}`), ' apuestas'),
          h('span', {}, h('strong', {}, `${s.won}`), ' aciertos'),
          h('span', {}, h('strong', {}, n ? pct(s.won / n) : '–'), ' de acierto'),
          h('span', {}, h('strong', {}, `${s.over.won}/${s.over.won + s.over.lost}`), ' a Más'),
          h('span', {}, h('strong', {}, `${s.under.won}/${s.under.won + s.under.lost}`), ' a Menos'),
          s.pending ? h('span', {}, h('strong', {}, `${s.pending}`), ' pendientes') : null,
        )
      : h('p', { class: 'note' }, query ? `Ningún jugador ni equipo con "${c.plQuery.trim()}".` : 'No hay apuestas de jugador con lo elegido.'),
    list.length ? foldAllBar() : null,
    ...teams.slice(0, shown).map(teamFold),
    teams.length > shown ? h('button', { class: 'btn pl-more', onclick: () => app.setCore({ plShown: shown + PL_PAGE }) }, `Mostrar más equipos (${teams.length - shown} más)`) : null,
  ];
}

function sectionBody(app, bets) {
  const { section, div } = app.state.core;
  const d = div[section];
  const key = `${section}|${d}`;
  if (section === 'jugadores') return playerSection(app, bets);
  if (!bets.length) return [h('p', { class: 'note' }, 'No hay apuestas con lo elegido.')];
  if (section === 'liga') return leagueSection(app, bets);
  if (section === 'pct') return pctSection(app, bets);
  const total = table('', [row('Total', bets, 'total')]);
  if (section === 'global' && d === 'mercado') return [table('Tipo de mercado', [...byType(bets).map((t) => row(typeName(t), t.bets)), row('Total', bets, 'total')])];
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
  const bets = c.section === 'jugadores' ? corePlayerBets(c.days, { date, sport: c.sport }) : coreBets(c.days, { date, sport: c.sport, origin: ORIGIN[c.section] });
  root.append(
    h(
      'div',
      { class: 'panel core-body' },
      DIVISIONS[c.section] ? segmented('División', DIVISIONS[c.section], c.div[c.section] || DIVISIONS[c.section][0][0], (id) => app.setCore({ div: { ...c.div, [c.section]: id } }), 'core-divisions') : null,
      c.section === 'pct' ? pctControls(app) : null,
      h('p', { class: 'note' }, NOTES[c.section], c.section === 'jugadores' ? '' : c.section === 'pct' ? ' Las medio ganadas cuentan como acertadas; ganancia a 1 u por apuesta.' : ` Acierto: acertadas de las resueltas (las medio ganadas cuentan como acertadas); a 1 u por apuesta. En gris, las filas con menos de ${FEW} resueltas. CLV: cuánto más pagaba la cuota tomada que la última cuota de Apuesta Total guardada antes del partido (de 0 a unas 4 horas antes), en las apuestas que la tienen (las de Betano y las líneas que se movieron, no); positivo y sostenido es la mejor señal de que se le gana a la casa, aunque el ROI todavía no lo muestre. "> cuota final": cuántas se tomaron a mejor cuota.`),
      ...sectionBody(app, bets),
    ),
  );
}
