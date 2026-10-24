// Pestaña Ruta: una presentación con los resultados del Historial (gráficos, lectura de
// cada uno y un consejo) que termina en la ruta (qué seguir y qué evitar) y en las
// apuestas por jugar del día que caen en lo que conviene seguir.
import { addSides, CURRENT_VERSION, DRAW_KINDS, marketTypeOfKey, savedRouteKeys, sidesOf, SIDES, sortedMarketTypes, totals } from '../history.js';
import { BOOKMAKERS, LEVELS } from '../analysis/picks.js';
import { GRID_LEVELS, GRID_NS, LEVELS as ERROR_LEVELS } from '../errores.js';
import { bestCombo, comboName, METHOD_NAMES, MIN_N, profitSeries, route, routeBets, segments, SERIES, verdictOf, VERDICTS } from '../ruta.js';
import { ACTIVE_SPORTS, sportOf } from '../sports.js';
import { clamp, fmtDay, fmtTime, h } from '../util.js';

const SLIDES = [
  ['inicio', 'Cómo vamos'],
  ['dinero', 'El dinero, día a día'],
  ['niveles', 'Nivel de confianza'],
  ['mercados', 'Tipos de mercado'],
  ['lados', 'vs: qué lado conviene'],
  ['errores', 'Errores de cuota'],
  ['azar', '¿Le ganamos al azar?'],
  ['ruta', 'La ruta'],
  ['hoy', 'Hoy, según la ruta'],
];
const SIDE_NAME = Object.fromEntries(SIDES);
const SIDE_PAIRS = [
  ['over', 'under'],
  ['yes', 'no'],
  ['home', 'away'],
];
const ZERO = { n: 0, won: 0, lost: 0, void: 0, pending: 0, profit: 0, staked: 0 };
const plus = (a = ZERO, b = ZERO) => Object.fromEntries(Object.keys(ZERO).map((k) => [k, (a[k] || 0) + (b[k] || 0)]));

// ---- Números y piezas pequeñas ----

const signed = (x, d = 0) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}`;
const fmtRoi = (r) => (r == null ? '–' : `${signed(Math.round(r * 100))}%`);
const fmtU = (x) => `${signed(x || 0, 2)} u`;
const fmtHit = (v) => (v.hit == null ? '–' : `${Math.round(v.hit * 100)}%`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const dm = (ymd) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const money = (x) => h('span', { class: x > 0 ? 'money pos' : x < 0 ? 'money neg' : 'money' }, fmtU(x));

const verdictChip = (v) => h('span', { class: `chip verdict v-${v.id}`, title: VERDICTS[v.id].text }, h('span', { 'aria-hidden': 'true' }, `${VERDICTS[v.id].icon} `), VERDICTS[v.id].name);
const statText = (s) => {
  const v = verdictOf(s);
  return `${plural(v.n, 'resuelta', 'resueltas')} · ${fmtHit(v)} de aciertos · ROI ${fmtRoi(v.roi)}`;
};
const typeLabel = (key) => {
  const t = marketTypeOfKey(key);
  return `${sportOf(t.sport).icon} ${t.name}`;
};

// Lista desplegable con su nombre (como las del Historial).
const selectBox = (label, value, options, onchange) =>
  h(
    'label',
    { class: 'grid-select' },
    h('span', { class: 'note' }, label),
    h('select', { onchange: (e) => onchange(e.target.value) }, options.map(([v, name]) => h('option', { value: String(v), selected: String(v) === String(value) }, name))),
  );
const segmented = (label, options, value, set) =>
  h(
    'div',
    { class: 'segmented levels', role: 'group', 'aria-label': label },
    options.map(([id, name]) => h('button', { class: id === value ? 'active' : '', 'aria-pressed': String(id === value), onclick: () => set(id) }, name)),
  );
const sportChips = (value, set) => segmented('Deporte', [['todos', 'Todos'], ...ACTIVE_SPORTS.map((id) => [id, `${sportOf(id).icon} ${sportOf(id).name}`])], value, set);
const methodSelect = (app) => selectBox('Método', app.state.ruta.method, Object.entries(METHOD_NAMES), (v) => app.setRuta({ method: v }));

// Tabla con los datos de un gráfico (para leerlos sin el gráfico).
const dataTable = (head, rows) =>
  h(
    'details',
    { class: 'data-view' },
    h('summary', {}, 'Ver los datos en una tabla'),
    h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, head.map((x, i) => h('th', { class: i ? 'num' : '' }, x)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((x, i) => h('td', { class: i ? 'num' : '' }, x))))))),
  );

// ---- Gráficos ----

// Barras de ROI a los dos lados del cero (azul gana, rojo pierde; el número va al lado):
// rows [{ label, sub, stats }]. Cada fila con resueltas, aciertos y su veredicto.
function roiBars(rows, { verdicts = true } = {}) {
  const list = rows.map((r) => ({ ...r, v: verdictOf(r.stats) }));
  const max = Math.max(0.1, ...list.map((r) => Math.abs(r.v.roi ?? 0)));
  return h(
    'div',
    { class: 'dbars' },
    h('div', { class: 'dbar-row dbar-head' }, h('span', {}, ''), h('span', { class: 'dbar-axis' }, h('span', {}, 'pierde'), h('span', {}, 'ROI'), h('span', {}, 'gana')), h('span', { class: 'num' }, 'ROI · aciertos · resueltas'), verdicts ? h('span', {}, '') : null),
    list.map((r) => {
      const { roi } = r.v;
      const w = roi == null ? 0 : (Math.abs(roi) / max) * 50;
      return h(
        'div',
        { class: 'dbar-row', title: `${r.label}${r.sub ? ` · ${r.sub}` : ''}: ${statText(r.stats)}, ganancia ${fmtU(r.stats?.profit)}` },
        h('span', { class: 'dbar-label' }, r.label, r.sub ? h('span', { class: 'note' }, ` ${r.sub}`) : null),
        h('span', { class: 'dbar-track' }, h('span', { class: 'dbar-zero' }), roi == null ? null : h('span', { class: `dbar ${roi >= 0 ? 'pos' : 'neg'}`, style: `width:${w.toFixed(1)}%;${roi >= 0 ? 'left' : 'right'}:50%` })),
        h('span', { class: 'dbar-value num' }, h('b', {}, fmtRoi(roi)), h('span', { class: 'note' }, ` · ${fmtHit(r.v)} · ${r.v.n}`)),
        verdicts ? verdictChip(r.v) : null,
      );
    }),
  );
}

const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : String(c));
  return el;
}
const niceStep = (x) => {
  const p = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= x) || 10 * p;
};

// Ganancia acumulada por día de cada serie (líneas, una escala). Al pasar el dedo o el
// ratón, una línea vertical marca el día y una caja dice cuánto llevaba cada una.
function lineChart(rows, series, width) {
  const W = Math.round(width);
  const H = 250;
  const labels = W >= 560;
  const m = { l: 52, r: labels ? 150 : 22, t: 14, b: 30 };
  const vals = rows.flatMap((r) => series.map(([id]) => r[id]));
  let lo = Math.min(0, ...vals);
  let hi = Math.max(0, ...vals);
  const step = niceStep((hi - lo) / 4 || 1);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  if (hi === lo) hi = lo + step;
  const iw = W - m.l - m.r;
  const x = (i) => m.l + (rows.length === 1 ? iw / 2 : (i * iw) / (rows.length - 1));
  const y = (v) => m.t + ((hi - v) * (H - m.t - m.b)) / (hi - lo);
  const root = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'line-chart', role: 'img', 'aria-label': 'Ganancia acumulada por día de cada serie' });
  for (let v = lo; v <= hi + step / 1000; v += step) {
    root.append(svg('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: Math.abs(v) < step / 1000 ? 'zero' : 'grid' }), svg('text', { x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'tick' }, `${signed(Math.round(v))} u`));
  }
  const every = Math.ceil(rows.length / Math.max(2, Math.floor(iw / 52)));
  rows.forEach((r, i) => {
    const anchor = rows.length > 1 && i === rows.length - 1 && !labels ? 'end' : 'middle';
    if (i % every === 0 || i === rows.length - 1) root.append(svg('text', { x: x(i) + (anchor === 'end' ? 8 : 0), y: H - 9, 'text-anchor': anchor, class: 'tick' }, dm(r.date)));
  });
  for (const [id] of series) {
    root.append(svg('path', { d: rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r[id]).toFixed(1)}`).join(''), class: 'line', style: `stroke:var(--s-${id})` }));
    root.append(svg('circle', { cx: x(rows.length - 1), cy: y(rows.at(-1)[id]), r: 4, class: 'end-dot', style: `fill:var(--s-${id})` }));
  }
  // Nombres al final de cada línea, sin pisarse (en pantallas anchas; en el celular, la leyenda).
  if (labels) {
    const ends = series.map(([id, , short]) => ({ id, name: short, y: y(rows.at(-1)[id]), v: rows.at(-1)[id] })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 15);
    for (const e of ends) root.append(svg('text', { x: W - m.r + 10, y: e.y + 4, class: 'end-label' }, `${e.name} ${fmtU(e.v)}`));
  }
  const cross = svg('line', { y1: m.t, y2: H - m.b, class: 'cross', visibility: 'hidden' });
  const dots = series.map(([id]) => svg('circle', { r: 4, class: 'hover-dot', style: `fill:var(--s-${id})`, visibility: 'hidden' }));
  root.append(cross, ...dots);
  const tip = h('div', { class: 'chart-tip', hidden: true });
  const overlay = svg('rect', { x: m.l, y: m.t, width: iw, height: H - m.t - m.b, class: 'overlay' });
  const show = (e) => {
    const box = root.getBoundingClientRect();
    const px = ((e.clientX - box.left) * W) / box.width;
    const i = clamp(Math.round(rows.length === 1 ? 0 : ((px - m.l) * (rows.length - 1)) / iw), 0, rows.length - 1);
    const r = rows[i];
    cross.setAttribute('x1', x(i));
    cross.setAttribute('x2', x(i));
    cross.setAttribute('visibility', 'visible');
    series.forEach(([id], k) => {
      dots[k].setAttribute('cx', x(i));
      dots[k].setAttribute('cy', y(r[id]));
      dots[k].setAttribute('visibility', 'visible');
    });
    tip.replaceChildren(h('b', {}, fmtDay(r.date)), ...series.map(([id, name]) => h('div', { class: 'tip-row' }, h('span', { class: 'swatch', style: `background:var(--s-${id})` }), `${name}: `, h('b', {}, fmtU(r[id])))));
    tip.hidden = false;
    const left = (x(i) / W) * box.width;
    const want = left > box.width / 2 ? left - tip.offsetWidth - 12 : left + 12;
    tip.style.left = `${clamp(want, 4, Math.max(4, box.width - tip.offsetWidth - 4))}px`;
  };
  const hide = () => {
    cross.setAttribute('visibility', 'hidden');
    for (const d of dots) d.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  };
  overlay.addEventListener('pointermove', show);
  overlay.addEventListener('pointerdown', show);
  overlay.addEventListener('pointerleave', hide);
  root.append(overlay);
  const legend = h(
    'ul',
    { class: 'legend' },
    series.map(([id, name]) => h('li', {}, h('span', { class: 'swatch', style: `background:var(--s-${id})` }), name, h('b', {}, ` ${fmtU(rows.at(-1)[id])}`))),
  );
  return h('div', { class: 'chart' }, legend, h('div', { class: 'chart-box' }, root, tip));
}

// Tabla de 3 × 3 de errores de cuota de un lugar: el color va del rojo (pierde) al azul
// (gana) pasando por el gris; cada casilla con su ROI, aciertos y resueltas. Marcada, la
// de mejor ROI con al menos MIN_N resueltas.
function heatmap(grid, venue, sport) {
  const cells = Object.fromEntries(GRID_NS.flatMap((n) => GRID_LEVELS.map((l) => [`${venue}|${n}|${l}`, verdictOf(sport === 'todos' ? grid[`${venue}|${n}|${l}`] : grid[`${venue}|${n}|${l}`]?.bySport?.[sport])])));
  const best = Object.entries(cells)
    .filter(([, v]) => v.id !== 'pocas')
    .sort((a, b) => b[1].roi - a[1].roi)[0]?.[0];
  const cell = (id) => {
    const v = cells[id];
    if (v.id === 'pocas') return h('td', { class: 'heat few', title: `${comboName(id)}: ${plural(v.n, 'resuelta', 'resueltas')}` }, h('span', { class: 'heat-roi' }, v.n ? fmtRoi(v.roi) : '–'), h('span', { class: 'heat-sub' }, `${v.n} · pocas`));
    const k = Math.min(1, Math.abs(v.roi) / 0.3) * 75;
    return h(
      'td',
      { class: `heat${id === best ? ' best' : ''}`, style: `background:color-mix(in oklab, var(--div-${v.roi >= 0 ? 'pos' : 'neg'}) ${k.toFixed(0)}%, var(--div-mid))`, title: `${comboName(id)}: ${statText(sport === 'todos' ? grid[id] : grid[id]?.bySport?.[sport])}` },
      h('span', { class: 'heat-roi' }, fmtRoi(v.roi)),
      h('span', { class: 'heat-sub' }, `${fmtHit(v)} · ${v.n}`),
    );
  };
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'heatmap' },
      h('thead', {}, h('tr', {}, h('th', {}, venue === 'all' ? 'Todos los partidos' : 'Local / Visita'), GRID_LEVELS.map((l) => h('th', {}, `Exigencia ${ERROR_LEVELS[l].name}`)))),
      h('tbody', {}, GRID_NS.map((n) => h('tr', {}, h('th', {}, `Últimos ${n}`), GRID_LEVELS.map((l) => cell(`${venue}|${n}|${l}`))))),
    ),
  );
}

// Tarjeta de un grupo de la ruta: veredicto, nombre, números y dónde verlo en el Historial.
const segCard = (s) =>
  h(
    'li',
    { class: `seg-card v-${s.verdict.id}` },
    h('div', { class: 'seg-top' }, verdictChip(s.verdict), h('b', {}, s.name)),
    h('div', { class: 'note' }, `${statText(s.stats)} · ganancia `, money(s.stats.profit)),
    h('div', { class: 'note' }, `Dónde verlo: ${s.where}`),
  );

// ---- Diapositivas ----
// Cada una: { lead (qué muestra), body (gráfico o tabla), tip (el consejo) }.

const THE = { estadistico: 'los picks del estadístico', red_neuronal: 'los picks de la red neuronal', errores: 'los errores de cuota' };
const TILES = [
  ['estadistico', 'Estadístico', 'sin Baja'],
  ['red_neuronal', 'Red neuronal', 'sin Baja'],
  ['errores', 'Errores de cuota', 'los elegidos'],
  ['random', 'Random Bets', 'todos los sorteos'],
];
const tileStats = (t, id) => (id === 'errores' ? t.errores : id === 'random' ? t.random : t.methods[id]) || ZERO;

function slideInicio({ t, from }) {
  const tiles = TILES.map(([id, name, sub]) => {
    const s = tileStats(t, id);
    const v = verdictOf(s);
    return h(
      'div',
      { class: 'tile' },
      h('div', { class: 'tile-name' }, h('span', { class: 'swatch', style: `background:var(--s-${id})` }), name, h('span', { class: 'note' }, ` · ${sub}`)),
      h('div', { class: `tile-hero ${v.roi > 0 ? 'pos' : v.roi < 0 ? 'neg' : ''}` }, fmtRoi(v.roi), h('span', { class: 'tile-unit' }, ' ROI')),
      h('div', { class: 'note' }, money(s.profit), ` · ${s.won} de ${s.won + s.lost} (${fmtHit(v)})`),
      verdictChip(v),
    );
  });
  const ranked = TILES.slice(0, 3)
    .map(([id, name]) => ({ id, name, v: verdictOf(tileStats(t, id)) }))
    .filter((x) => x.v.roi != null && x.v.n >= MIN_N)
    .sort((a, b) => b.v.roi - a.v.roi);
  const rnd = verdictOf(t.random || ZERO);
  const best = ranked[0];
  const period = from ? `Desde el ${dm(from)} (la versión actual del análisis)` : 'En todo el historial';
  const reading = !best
    ? `${period} todavía no hay ${MIN_N} apuestas resueltas de ninguna fuente para comparar.`
    : best.v.roi > 0
      ? `${period}, lo que mejor rinde son ${THE[best.id]}: ROI ${fmtRoi(best.v.roi)} en ${best.v.n} apuestas.`
      : `${period}, nada de lo que manda el análisis gana todavía. Lo que menos pierde son ${THE[best.id]}: ROI ${fmtRoi(best.v.roi)} en ${best.v.n} apuestas.`;
  const vsRandom = best && rnd.n ? ` Las apuestas al azar (Random Bets) van ${fmtRoi(rnd.roi)} en ${rnd.n}${rnd.n < MIN_N ? ', muy pocas para comparar' : ''}.` : '';
  return {
    lead: 'ROI es la ganancia por cada 1 u apostada: +10% es ganar 10 u por cada 100 apostadas. Las cuatro fuentes de apuestas del Historial, a 1 u cada apuesta:',
    body: [
      h('div', { class: 'tiles' }, tiles),
      h('p', { class: 'reading' }, reading, vsRandom),
      h('div', { class: 'verdict-legend' }, h('b', {}, 'Cómo leer los veredictos'), h('ul', {}, Object.entries(VERDICTS).map(([id, x]) => h('li', {}, verdictChip({ id }), ` ${x.text}`)))),
    ],
    tip:
      best && best.v.roi > 0
        ? `Si vas a apostar, que sea en lo que la ruta marca como Apostar o Prometedor (diapositiva 8) y con montos chicos: los resultados de pocos días cambian rápido.`
        : `Con estos números, apostar a todo lo que manda el análisis pierde dinero. Si vas a apostar, quédate solo con lo que la ruta marca como Apostar o Prometedor (diapositiva 8), con montos chicos, y revisa la ruta cada día.`,
  };
}

function slideDinero({ index, from, width }) {
  const rows = profitSeries(index, { from });
  if (!rows.length) return { lead: 'Todavía no hay días guardados.', body: [] };
  const last = rows.at(-1);
  const prev = rows.at(-4) || rows[0];
  const moves = SERIES.map(([id, , short]) => ({ name: short, d: last[id] - (rows.length > 3 ? prev[id] : 0) }));
  const up = moves.filter((x) => x.d > 0.005).map((x) => `${x.name} (${fmtU(x.d)})`);
  const down = moves.filter((x) => x.d < -0.005).map((x) => `${x.name} (${fmtU(x.d)})`);
  const span = rows.length > 3 ? 'En los últimos 3 días' : 'En estos días';
  return {
    lead: `Cuántas unidades lleva ganadas o perdidas cada fuente, sumando día por día${from ? ` desde el ${dm(from)}` : ''}. Solo cuentan las apuestas ya resueltas; el estadístico y la red neuronal, sin el nivel Baja.`,
    body: [lineChart(rows, SERIES, width), dataTable(['Día', ...SERIES.map(([, n]) => n)], rows.map((r) => [dm(r.date), ...SERIES.map(([id]) => fmtU(r[id]))]))],
    tip: `${span} ${up.length ? `subieron ${up.join(', ')}` : 'ninguna subió'}${down.length ? `; bajaron ${down.join(', ')}` : ''}. Una línea que baja sin parar es una fuente que conviene dejar de seguir; una que sube varios días seguidos, una para mirar con más atención.`,
  };
}

function slideNiveles({ app, t }) {
  const m = app.state.ruta.method;
  const ms = t.methods[m] || {};
  const rows = LEVELS.map((l) => ({ label: l.name, stats: ms.byLevel?.[l.id] || ZERO }));
  const all = [...rows, { label: 'Total sin Baja', stats: ms }, { label: 'Total con Baja', stats: plus(ms, ms.byLevel?.baja) }];
  const v = rows.map((r) => ({ ...r, v: verdictOf(r.stats) }));
  const good = v.filter((r) => r.v.id === 'apostar' || r.v.id === 'prometedor').map((r) => r.label);
  const bad = v.filter((r) => r.v.id === 'evitar').map((r) => r.label);
  const known = v.filter((r) => r.v.roi != null && r.v.n >= MIN_N);
  // ¿Ordena bien? Un nivel más alto debería rendir más que uno más bajo.
  const flips = known.slice(1).filter((r, i) => r.v.roi > known[i].v.roi + 0.03);
  const order = known.length < 2 ? '' : flips.length ? ` El nivel no está ordenando bien: ${flips.map((r) => `${r.label} rinde más que un nivel más alto`).join('; ')}.` : ' Los niveles más altos rinden más que los bajos, como debería ser.';
  return {
    lead: `ROI de los picks del ${METHOD_NAMES[m].toLowerCase()} según el nivel de confianza que les dio, de todos los deportes.`,
    controls: [methodSelect(app)],
    body: [roiBars(all), dataTable(['Nivel', 'Resueltas', 'Aciertos', 'Ganancia', 'ROI'], all.map((r) => [r.label, verdictOf(r.stats).n, fmtHit(verdictOf(r.stats)), fmtU(r.stats.profit), fmtRoi(verdictOf(r.stats).roi)]))],
    tip: `${good.length ? `Sigue el nivel ${good.join(' y ')}.` : 'Ningún nivel gana con claridad todavía.'}${bad.length ? ` Evita el nivel ${bad.join(' y ')}: pierde con muchas apuestas.` : ''}${order}`,
  };
}

function slideMercados({ app, t }) {
  const sport = app.state.ruta.mktSport;
  const types = sortedMarketTypes(t.byMarket || {}).filter((x) => sport === 'todos' || x.sport === sport);
  const enough = types.filter((x) => verdictOf(x.stats).n >= MIN_N).sort((a, b) => verdictOf(b.stats).roi - verdictOf(a.stats).roi);
  const few = types.length - enough.length;
  const top = enough.filter((x) => verdictOf(x.stats).roi > 0).slice(0, 3);
  const bottom = enough.filter((x) => verdictOf(x.stats).id === 'evitar').slice(-3).reverse();
  return {
    lead: 'ROI de cada tipo de mercado: cada apuesta una vez, venga del estadístico, de la red neuronal o de un error de cuota, de todos los niveles.',
    controls: [sportChips(sport, (v) => app.setRuta({ mktSport: v }))],
    body: [
      enough.length ? roiBars(enough.map((x) => ({ label: typeLabel(x.key), stats: x.stats }))) : h('p', { class: 'note' }, `Ningún tipo de mercado tiene ${MIN_N} apuestas resueltas todavía.`),
      few ? h('p', { class: 'note' }, `${plural(few, 'tipo de mercado tiene', 'tipos de mercado tienen')} menos de ${MIN_N} resueltas y no salen en el gráfico.`) : null,
      dataTable(['Tipo de mercado', 'Resueltas', 'Aciertos', 'Ganancia', 'ROI'], types.map((x) => [typeLabel(x.key), verdictOf(x.stats).n, fmtHit(verdictOf(x.stats)), fmtU(x.stats.profit), fmtRoi(verdictOf(x.stats).roi)])),
    ],
    tip: `${top.length ? `Los que mejor van: ${top.map((x) => `${typeLabel(x.key)} (${fmtRoi(verdictOf(x.stats).roi)})`).join(', ')}.` : 'Ningún tipo de mercado gana todavía.'}${bottom.length ? ` Los que más pierden: ${bottom.map((x) => `${typeLabel(x.key)} (${fmtRoi(verdictOf(x.stats).roi)})`).join(', ')}; mejor no apostarlos.` : ''}`,
  };
}

function slideLados({ app, t, segs }) {
  const m = app.state.ruta.method;
  const vs = t.methods[m]?.vs || {};
  const general = sidesOf(addSides(addSides({}, vs.main), vs.baja));
  const rows = SIDE_PAIRS.flatMap((pair) => pair.map((id) => ({ label: SIDE_NAME[id], stats: general[id] || ZERO }))).filter((r) => r.stats.n);
  const mine = segs.filter((s) => s.kind === 'lado' && (s.match.method === m || s.match.method === 'ambos') && s.verdict.id !== 'pocas');
  const best = mine
    .filter((s) => s.verdict.roi > 0)
    .sort((a, b) => b.verdict.z - a.verdict.z)
    .slice(0, 5);
  const worst = mine
    .filter((s) => s.verdict.roi < 0)
    .sort((a, b) => a.verdict.z - b.verdict.z)
    .slice(0, 5);
  const pairText = SIDE_PAIRS.map(([a, b]) => [verdictOf(general[a] || ZERO), verdictOf(general[b] || ZERO), a, b])
    .filter(([x, y]) => x.n >= MIN_N && y.n >= MIN_N)
    .map(([x, y, a, b]) => (x.roi >= y.roi ? `${SIDE_NAME[a]} rinde más que ${SIDE_NAME[b]} (${fmtRoi(x.roi)} contra ${fmtRoi(y.roi)})` : `${SIDE_NAME[b]} rinde más que ${SIDE_NAME[a]} (${fmtRoi(y.roi)} contra ${fmtRoi(x.roi)})`));
  const short = (s) => s.name.replace(/^(Estadístico y Red neuronal|Estadístico|Red neuronal) · /, '');
  return {
    lead: `Los picks del ${METHOD_NAMES[m].toLowerCase()} por lado (Más o Menos, Sí o No, Local o Visita), de todos los niveles; abajo, los tipos de mercado donde un lado va claramente mejor o peor.`,
    controls: [methodSelect(app)],
    body: [
      rows.length ? roiBars(rows) : h('p', { class: 'note' }, 'Sin apuestas resueltas.'),
      h(
        'div',
        { class: 'grid2 seg-cols' },
        h('div', {}, h('h4', {}, 'Donde un lado va mejor'), best.length ? h('ul', { class: 'seg-list' }, best.map((s) => h('li', {}, verdictChip(s.verdict), ` ${short(s)} · ${fmtRoi(s.verdict.roi)} en ${s.verdict.n}`))) : h('p', { class: 'note' }, 'Ninguno gana todavía.')),
        h('div', {}, h('h4', {}, 'Donde un lado va peor'), worst.length ? h('ul', { class: 'seg-list' }, worst.map((s) => h('li', {}, verdictChip(s.verdict), ` ${short(s)} · ${fmtRoi(s.verdict.roi)} en ${s.verdict.n}`))) : h('p', { class: 'note' }, 'Ninguno pierde con claridad.')),
      ),
    ],
    tip: `${pairText.length ? `${pairText.join('. ')}.` : 'Todavía hay pocas apuestas de cada lado para comparar.'} ${best[0] ? `Lo más firme para seguir: ${short(best[0])}.` : ''}${worst[0] ? ` Lo más claro para evitar: ${short(worst[0])}.` : ''}`.trim(),
  };
}

function slideErrores({ app, t }) {
  const sport = app.state.ruta.errSport;
  const grid = t.erroresGrid || {};
  const has = Object.keys(grid).length;
  const best = ['all', 'split'].map((venue) => bestCombo(grid, venue, sport)).filter(Boolean);
  return {
    lead: 'ROI de los errores de cuota en cada una de las 18 combinaciones: cuántos partidos se miran (últimos 5, 10 o 15), cuánta exigencia (Baja, Media o Alta) y si se miran todos los partidos o solo los de local o de visita. Azul gana, rojo pierde; marcada, la mejor con al menos 20 resueltas.',
    controls: [sportChips(sport, (v) => app.setRuta({ errSport: v }))],
    body: has
      ? [h('div', { class: 'heat-pair' }, heatmap(grid, 'all', sport), heatmap(grid, 'split', sport)), h('p', { class: 'note heat-legend' }, h('span', { class: 'heat-scale' }), ' de −30% (rojo) a +30% (azul); en gris, cerca de 0.')]
      : [h('p', { class: 'note' }, 'Todavía no hay errores de cuota de las 18 combinaciones resueltos.')],
    tip: best.length
      ? best.map((x) => `${x.verdict.roi > 0 ? 'La mejor' : 'La que menos pierde'} con ${x.id.startsWith('all') ? 'todos los partidos' : 'local / visita'}: ${comboName(x.id).replace(/ · (Todos los partidos|Local \/ Visita)$/, '')} (${fmtRoi(x.verdict.roi)} en ${x.verdict.n}, ${VERDICTS[x.verdict.id].name.toLowerCase()}).`).join(' ') + (best.every((x) => x.verdict.roi <= 0) ? ' Ninguna combinación gana todavía: los errores de cuota no conviene apostarlos por ahora.' : '')
      : 'Faltan resultados para recomendar una combinación.',
  };
}

function slideAzar({ t }) {
  const est = t.methods.estadistico || {};
  const red = t.methods.red_neuronal || {};
  const rows = [
    { label: 'Estadístico', sub: 'sin Baja', stats: est },
    { label: 'Red neuronal', sub: 'sin Baja', stats: red },
    { label: 'Estadístico', sub: 'con Baja', stats: plus(est, est.byLevel?.baja) },
    { label: 'Red neuronal', sub: 'con Baja', stats: plus(red, red.byLevel?.baja) },
    { label: 'Errores de cuota', sub: '', stats: t.errores || ZERO },
    ...Object.keys(DRAW_KINDS)
      .filter((id) => t.random?.byKind?.[id]?.n)
      .map((id) => ({ label: id === 'general' ? 'Random Bets' : `Sorteo: ${DRAW_KINDS[id]}`, sub: id === 'general' ? 'general' : '', stats: t.random.byKind[id] })),
    ...(t.ruta?.n ? [{ label: 'Ruta guardada', sub: '', stats: t.ruta }] : []),
  ];
  const r = verdictOf(t.random || ZERO);
  const e = verdictOf(est);
  const text =
    r.n < MIN_N
      ? `Hay ${plural(r.n, 'apuesta resuelta', 'apuestas resueltas')} de Random Bets: muy pocas para comparar. Haz más sorteos (el general o los de cada vista) para tener contra qué medir el análisis.`
      : r.roi >= (e.roi ?? -1)
        ? `Las apuestas al azar van ${fmtRoi(r.roi)} y el estadístico sin Baja ${fmtRoi(e.roi)}: por ahora el análisis no le gana al azar. Hasta que lo haga, conviene apostar poco y solo lo que marca la ruta.`
        : `El estadístico sin Baja (${fmtRoi(e.roi)}) le gana a las apuestas al azar (${fmtRoi(r.roi)}): el análisis está encontrando algo de ventaja.`;
  return {
    lead: 'Random Bets sortea apuestas entre las que mandó el análisis, sin elegir. Si el análisis sirve, sus picks deberían rendir más que esas apuestas al azar.',
    body: [roiBars(rows)],
    tip: text,
  };
}

function slideRuta({ segs }) {
  const r = route(segs);
  return {
    lead: `Todos los grupos de apuestas del Historial (cada nivel de confianza, cada tipo de mercado y lado de cada método, y cada combinación de errores de cuota por deporte), ordenados por qué tan firme es su resultado. Para seguir: Apostar o Prometedor. Para evitar: los que pierden con muchas apuestas.`,
    body: h(
      'div',
      { class: 'grid2 seg-cols' },
      h('div', {}, h('h4', {}, `Para seguir (${r.followAll})`), r.follow.length ? h('ul', { class: 'seg-cards' }, r.follow.map(segCard)) : h('p', { class: 'note' }, 'Todavía nada gana con suficientes apuestas.')),
      h('div', {}, h('h4', {}, `Para evitar (${r.avoidAll})`), r.avoid.length ? h('ul', { class: 'seg-cards' }, r.avoid.map(segCard)) : h('p', { class: 'note' }, 'Nada pierde con claridad.')),
    ),
    tip: r.follow.length
      ? `Empieza por ${r.follow[0].name}. Antes de apostar algo de la lista "Para evitar", piénsalo dos veces: ya perdió muchas veces. La diapositiva siguiente busca estas apuestas en el día elegido.`
      : 'La ruta todavía no encuentra nada que gane con claridad: lo prudente es no apostar o hacerlo con montos muy chicos mientras se juntan más resultados.',
  };
}

function slideHoy({ app, segs }) {
  const { state } = app;
  const date = state.date;
  const loaded = state.dayCache.has(date);
  if (!loaded) app.ensureDay(date);
  const day = state.dayCache.get(date);
  const bets = loaded ? routeBets(day, segs) : [];
  const shown = bets.slice(0, 40);
  // Lo ya guardado de la ruta del día (se sigue en Historial › Ruta).
  const saved = savedRouteKeys(day);
  const isSaved = (b) => saved.has(`${b.eventId}|${b.market}|${b.sel}|${b.line}`);
  const fresh = bets.filter((b) => !isSaved(b)).length;
  const lastSave = day?.ruta?.at(-1);
  const saveBar = h(
    'div',
    { class: 'route-save' },
    h(
      'button',
      { class: 'btn primary', disabled: !app.canSave() || !fresh, onclick: () => app.saveRoute() },
      h('span', { 'aria-hidden': 'true' }, '💾 '),
      fresh && fresh < bets.length ? `Guardar las ${fresh} nuevas` : 'Guardar la ruta del día',
    ),
    h(
      'span',
      { class: 'note' },
      lastSave
        ? `Guardadas: ${plural(saved.size, 'apuesta', 'apuestas')} (la última vez a las ${fmtTime(Date.parse(lastSave.created))}). Se liquidan como las demás y se siguen en Historial › Ruta.`
        : 'Guarda esta lista en el historial del día: se liquida como las demás apuestas y se sigue en Historial › Ruta, con su propio sorteo.',
    ),
  );
  const body = !loaded
    ? h('p', { class: 'note' }, 'Leyendo las apuestas del día…')
    : !day
      ? h('p', { class: 'note' }, `No hay análisis guardados del ${fmtDay(date).toLowerCase()}: lánzalo o elige otra fecha arriba.`)
      : !bets.length
        ? h('p', { class: 'note' }, `Ninguna apuesta por jugar del ${fmtDay(date).toLowerCase()} cae en lo que la ruta dice seguir.${saved.size ? ` Guardaste ${plural(saved.size, 'apuesta', 'apuestas')} de la ruta de este día: se siguen en Historial › Ruta.` : ''}`)
        : [
            saveBar,
            h(
              'ul',
              { class: 'leg-list route-bets' },
              shown.map((b) =>
                h(
                  'li',
                  {},
                  isSaved(b) ? h('span', { class: 'chip saved' }, '✓ guardada') : null,
                  h('span', { class: 'note' }, `${fmtTime(b.start)} · ${sportOf(b.sport).icon} ${b.match}`),
                  h('b', {}, b.label),
                  h('span', { class: 'note' }, `@ ${b.odds.toFixed(2)} ${BOOKMAKERS[b.source] || b.source || ''}`),
                  h('span', { class: 'route-why' }, b.why.slice(0, 2).map((s) => h('span', { class: 'why' }, verdictChip(s.verdict), ` ${s.name}`))),
                  b.warn.length ? h('span', { class: 'route-why' }, b.warn.slice(0, 1).map((s) => h('span', { class: 'why' }, verdictChip(s.verdict), ` ${s.name}`))) : null,
                ),
              ),
            ),
            bets.length > shown.length ? h('p', { class: 'note' }, `Y ${bets.length - shown.length} más.`) : null,
          ];
  return {
    lead: `Las apuestas por jugar del ${fmtDay(date).toLowerCase()} (la fecha de arriba) que caen en un grupo para seguir, de la más firme a la menos. Si además caen en un grupo para evitar, se avisa.`,
    body,
    tip: bets.length ? `Son ${plural(bets.length, 'apuesta', 'apuestas')}. Si son muchas, quédate con las primeras (las de grupos más firmes) o guárdalas y usa el sorteo de la vista Ruta del Historial para elegir unas pocas.` : 'Sin apuestas para hoy: no apostar también es una decisión de la ruta.',
  };
}

const BUILD = { inicio: slideInicio, dinero: slideDinero, niveles: slideNiveles, mercados: slideMercados, lados: slideLados, errores: slideErrores, azar: slideAzar, ruta: slideRuta, hoy: slideHoy };

// ---- Presentación ----

function slideEl(app, s, k, n, swipe) {
  const el = h(
    'section',
    { class: 'slide panel', id: `ruta-${s.id}`, 'aria-roledescription': 'diapositiva', 'aria-label': `${k + 1} de ${n}: ${s.title}` },
    h('div', { class: 'slide-kicker' }, `${k + 1} / ${n}`),
    h('h2', {}, s.title),
    h('p', { class: 'slide-lead' }, s.lead),
    s.controls ? h('div', { class: 'toolbar grid-selects' }, s.controls) : null,
    h('div', { class: 'slide-body' }, s.body),
    s.tip ? h('div', { class: 'tip' }, h('b', {}, 'Consejo'), h('p', {}, s.tip)) : null,
  );
  if (swipe) {
    let start = null;
    el.addEventListener('touchstart', (e) => (start = e.touches[0] ? [e.touches[0].clientX, e.touches[0].clientY] : null), { passive: true });
    el.addEventListener('touchend', (e) => {
      const end = e.changedTouches[0];
      if (!start || !end) return;
      const dx = end.clientX - start[0];
      const dy = end.clientY - start[1];
      if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) app.setRuta({ slide: clamp(app.state.ruta.slide + (dx < 0 ? 1 : -1), 0, n - 1) });
    });
  }
  return el;
}

// Flechas del teclado (en modo presentación) y nuevo tamaño de los gráficos al girar el celular.
let listening = false;
function listen(app) {
  if (listening) return;
  listening = true;
  document.addEventListener('keydown', (e) => {
    if (app.state.tab !== 'ruta' || app.state.ruta.all || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) return;
    if (e.key === 'ArrowRight') app.setRuta({ slide: Math.min(SLIDES.length - 1, app.state.ruta.slide + 1) });
    if (e.key === 'ArrowLeft') app.setRuta({ slide: Math.max(0, app.state.ruta.slide - 1) });
  });
  let timer;
  let lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (app.state.tab !== 'ruta' || window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      const root = document.getElementById('tab-ruta');
      if (root) renderRuta(root, app);
    }, 250);
  });
}

export function renderRuta(root, app) {
  listen(app);
  const { state } = app;
  const r = state.ruta;
  root.replaceChildren();
  if (!state.index) {
    root.append(h('div', { class: 'empty' }, 'Leyendo el historial…'));
    return;
  }
  const all = Boolean(state.histAll);
  const from = all ? null : CURRENT_VERSION.from;
  const t = totals(state.index, { from });
  const width = Math.min(900, Math.max(280, (root.clientWidth || document.documentElement.clientWidth || 900) - 34));
  const ctx = { app, t, index: state.index, from, segs: segments(t), width };
  const slides = SLIDES.map(([id, title]) => ({ id, title, ...BUILD[id](ctx) }));
  const n = slides.length;
  const i = clamp(r.slide, 0, n - 1);
  const go = (k) => app.setRuta({ slide: clamp(k, 0, n - 1) });
  root.append(
    h(
      'div',
      { class: 'ruta-head' },
      h('div', {}, h('h2', {}, 'Ruta'), h('p', { class: 'note' }, 'Los resultados del Historial explicados, con lo que conviene seguir y lo que conviene evitar. Se recalcula con cada resultado nuevo.')),
      h(
        'div',
        { class: 'toolbar' },
        segmented(
          'Desde cuándo contar los resultados',
          [
            [false, `Versión actual (desde el ${dm(CURRENT_VERSION.from)})`],
            [true, 'Todo el historial'],
          ],
          all,
          (v) => app.setHistAll(v),
        ),
        segmented(
          'Cómo ver las diapositivas',
          [
            [false, 'Presentación'],
            [true, 'Todo seguido'],
          ],
          Boolean(r.all),
          (v) => app.setRuta({ all: v }),
        ),
      ),
    ),
    h(
      'nav',
      { class: 'ruta-steps', 'aria-label': 'Diapositivas' },
      slides.map((s, k) => h('button', { class: `ruta-step${!r.all && k === i ? ' active' : ''}`, 'aria-current': !r.all && k === i ? 'step' : null, onclick: () => (r.all ? document.getElementById(`ruta-${s.id}`)?.scrollIntoView({ behavior: 'smooth' }) : go(k)) }, `${k + 1}. ${s.title}`)),
    ),
  );
  if (r.all) {
    root.append(...slides.map((s, k) => slideEl(app, s, k, n, false)));
    return;
  }
  root.append(
    slideEl(app, slides[i], i, n, true),
    h(
      'div',
      { class: 'ruta-nav' },
      h('button', { class: 'btn', disabled: i === 0, onclick: () => go(i - 1) }, '← Anterior'),
      h('span', { class: 'ruta-dots', 'aria-hidden': 'true' }, slides.map((_, k) => h('span', { class: `dot${k === i ? ' on' : ''}` }))),
      h('button', { class: 'btn primary', disabled: i === n - 1, onclick: () => go(i + 1) }, 'Siguiente →'),
    ),
  );
}
