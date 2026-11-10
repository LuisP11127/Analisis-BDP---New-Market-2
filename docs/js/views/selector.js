// Pestaña "Selector": las apuestas del último análisis que cumplen un patrón aprobado o
// en observación (docs/data/modelo/selector.json, del flujo "Archivo diario") y, debajo,
// los patrones con su registro día a día, la simulación del selector, el modelo
// combinado (casa + estadístico) y la base de cada mercado y lado.
import { predict, usable } from '../analysis/acierto.js';
import { BANDS, bandOfRank, bestSides, dayContextBets, levelName, unpackContext } from '../analysis/contexto.js';
import { wholeLinesOk } from '../analysis/engine.js';
import { analysisBets, dayBets, describe, isBaseline, marketName, selectBets, sourceName } from '../analysis/selector.js';
import { BOOKMAKERS } from '../analysis/picks.js';
import { ACTIVE_SPORTS, sportOf } from '../sports.js';
import { fmtDay, fmtTime, h, pct } from '../util.js';
import { bySportAndLeague } from './grupos.js';

const STATUS = {
  aprobado: ['Aprobado', 'ok'],
  observacion: ['En observación', 'warn'],
  descartado: ['Descartado', 'err'],
};
const roiText = (r) => (r == null ? '–' : `${r > 0 ? '+' : ''}${(r * 100).toFixed(1)}%`);
const roiCell = (r) => h('td', { class: `num ${r > 0 ? 'pos' : r < 0 ? 'neg' : ''}`.trim() }, roiText(r));
const pctCell = (x) => h('td', { class: 'num' }, x == null ? '–' : pct(x));
const statusChip = (s) => h('span', { class: `chip ${STATUS[s]?.[1] || ''}` }, STATUS[s]?.[0] || s);
const money = (x) => h('span', { class: x > 0 ? 'pos' : x < 0 ? 'neg' : '' }, `${x > 0 ? '+' : ''}${x.toFixed(2)} u`);

function table(head, rows) {
  return h(
    'div',
    { class: 'table-wrap' },
    h('table', { class: 'core-table' }, h('thead', {}, h('tr', {}, head.map((x, i) => h('th', { class: i ? 'num' : '' }, x)))), h('tbody', {}, rows)),
  );
}

// ---- Selección 70 % ----

const ORIGIN = { P: 'pick', V: 'con valor', E: 'error de cuota' };
const STATUS_MARK = { 1: ['Ganada', 'ok'], 0: ['Perdida', 'err'] };

// Lo que lanzó el análisis del día elegido: los análisis recién hechos o, si no hay, el día guardado.
function launchedDay(app) {
  const { state } = app;
  const fresh = [state.analyses.estadistico, state.analyses.red_neuronal].filter((a) => a && a.date === state.date);
  if (fresh.length) return { date: state.date, analyses: fresh, erroresGrid: fresh.find((a) => a.erroresGrid)?.erroresGrid || [], errores: fresh.find((a) => a.errores)?.errores || [] };
  if (!state.dayCache.has(state.date)) {
    if (state.index?.days?.[state.date]) app.ensureDay(state.date);
    return state.index?.days?.[state.date] ? undefined : null;
  }
  return state.dayCache.get(state.date);
}

function hitRow(x, events) {
  const { bet: b, p } = x;
  const ev = events[b.ev];
  const match = b.ref?.match || (ev ? `${ev.home} vs ${ev.away}` : '');
  const start = b.ref?.start ?? ev?.start;
  const mark = STATUS_MARK[b.win];
  const model = [b.pE != null ? `estadístico ${pct(b.pE)}` : null, b.pR != null && Math.abs(b.pR - (b.pE ?? -1)) > 0.005 ? `red ${pct(b.pR)}` : null].filter(Boolean);
  return h(
    'div',
    { class: `mrow ${b.win === 0 ? 'baja' : 'alta'}` },
    h('div', { class: 'mrow-head' }, h('span', {}, `${sportOf(b.sport).icon} ${match}${start ? ` · ${fmtTime(start)}` : ''}`), mark ? h('span', { class: `chip ${mark[1]}` }, mark[0]) : null),
    h(
      'div',
      { class: 'mrow-pick' },
      h('b', {}, b.ref?.label || `${b.market} ${b.side} ${b.line ?? ''}`),
      h('span', { class: 'odds' }, b.odds.toFixed(2)),
      h('span', { class: 'meta' }, BOOKMAKERS[b.ref?.best?.source || b.ref?.source] || ''),
      h('span', { class: 'prob', title: 'Probabilidad de acierto que estima el selector cruzando la cuota, el modelo, el nivel, el mercado, la liga y el origen de la apuesta' }, `Acierto estimado ${pct(p)}`),
    ),
    h('div', { class: 'meter' }, h('span', { style: `width:${Math.round(p * 100)}%` })),
    h('div', { class: 'meta' }, [b.or.split('').map((c) => ORIGIN[c]).join(' + '), ...model, `para no perder con esta cuota hace falta ${pct(1 / b.odds)}`].filter(Boolean).join(' · ')),
  );
}

function hitPanel(app, sel) {
  const hit = sel.hit;
  if (!hit) return null;
  const { state } = app;
  const t = hit.walk.total;
  const goal = Math.round(hit.target * 100);
  const panel = h('div', { class: 'panel' }, h('h3', {}, `Selección ${goal} %`));
  panel.append(
    h(
      'p',
      { class: 'note' },
      `De todo lo que lanza el análisis (picks, con valor y errores de cuota) se queda solo con las apuestas cuyo acierto estimado llega a ${pct(hit.threshold)} y pagan cuota ${(hit.minOdds ?? 1).toFixed(2)} o más. No usa ambos anotan en el 1.er tiempo: casi siempre es "No" a cuota muy baja y su acierto inflaría el resultado. La estimación cruza la cuota, la probabilidad del estadístico y de la red, el nivel, el mercado y el lado, la liga y de dónde salió la apuesta; se reentrena cada día con los resultados nuevos y el umbral se mueve solo para sostener el ${goal} %.`,
    ),
    h(
      'p',
      { class: hit.ok && t.hit >= hit.target ? 'note ok' : 'note' },
      t.n
        ? `Comprobado día a día (cada día con los anteriores): ${t.w} de ${t.n} elegidas acertaron, ${(t.hit * 100).toFixed(1)} % (con margen, al menos ${(t.low * 100).toFixed(1)} %); ${t.daysOk} de ${t.daysWith} días con ${goal} % o más. Eligió ${t.n} de ${t.of} apuestas.`
        : 'Todavía no hay días suficientes para comprobarlo.',
    ),
    t.n
      ? h(
          'p',
          { class: 'note' },
          `Cuota media de las elegidas: ${t.odds.toFixed(2)}. Con esa cuota hace falta acertar ${(t.need * 100).toFixed(1)} % para no perder; el resultado a 1 u por apuesta fue ${roiText(t.roi)}. Acertar mucho no es lo mismo que ganar: son apuestas de cuota baja.`,
        )
      : null,
  );
  const day = launchedDay(app);
  if (day === undefined) {
    panel.append(h('p', { class: 'note' }, 'Cargando el análisis guardado de ese día…'));
    return panel;
  }
  if (!day || !(day.analyses || []).length) {
    panel.append(h('p', { class: 'note' }, `No hay análisis del ${fmtDay(state.date).toLowerCase()}: lanza uno (estadístico, red neuronal o ambos) y aquí salen las apuestas elegidas.`));
    return panel;
  }
  const events = Object.assign({}, ...day.analyses.map((a) => a.events || {}));
  const all = dayBets(day).filter(usable);
  const minOdds = hit.minOdds ?? 1;
  const chosen = all
    .filter((b) => b.odds >= minOdds)
    .map((bet) => ({ bet, p: predict(hit.model, bet) }))
    .filter((x) => x.p >= hit.threshold)
    .sort((a, b) => b.p - a.p);
  const done = chosen.filter((x) => x.bet.win === 0 || x.bet.win === 1);
  const won = done.filter((x) => x.bet.win === 1).length;
  panel.append(
    h(
      'p',
      { class: 'note' },
      `${fmtDay(state.date)}: ${chosen.length} elegidas de ${all.length} apuestas de ${Object.keys(events).length} partidos.`,
      done.length ? ` Ya resueltas: ${won} de ${done.length} acertadas (${pct(won / done.length)}).` : '',
    ),
    chosen.length ? h('div', { class: 'sel-picked' }, chosen.map((x) => hitRow(x, events))) : h('p', { class: 'note' }, 'Ninguna apuesta de este análisis llega al umbral.'),
  );
  // Las más probables a cuota normal: una por partido, de cualquier mercado.
  const normal = hit.normal;
  if (normal?.tops?.length) {
    const k = normal.tops.some(([n]) => n === state.selectorView.top) ? state.selectorView.top : normal.tops[0][0];
    const record = normal.tops.find(([n]) => n === k)[1];
    const seen = new Set();
    const best = all
      .filter((b) => b.odds >= normal.odds)
      .map((bet) => ({ bet, p: predict(hit.model, bet) }))
      .sort((a, b) => b.p - a.p)
      .filter((x) => !seen.has(x.bet.ev) && seen.add(x.bet.ev))
      .slice(0, k);
    const res = best.filter((x) => x.bet.win === 0 || x.bet.win === 1);
    panel.append(
      h('h4', { class: 'sel-sport' }, `Las más probables a cuota ${normal.odds.toFixed(2)} o más`),
      h(
        'p',
        { class: 'note' },
        `De cualquier mercado, una por partido: las ${k} con mayor acierto estimado. No llegan a ${goal} %: comprobado día a día, las ${k} mejores de cada día acertaron ${record.w} de ${record.n} (${pct(record.hit)}), con cuota media ${record.odds.toFixed(2)} (hace falta ${pct(record.need)}; resultado ${roiText(record.roi)}). Llegaron a ${goal} % o más en ${record.daysOk} de ${record.daysWith} días: pasa, pero por suerte y no todos los días.`,
        res.length ? ` De este día ya resueltas: ${res.filter((x) => x.bet.win === 1).length} de ${res.length}.` : '',
      ),
      h('div', { class: 'toolbar' }, segmented('Cuántas', normal.tops.map(([n]) => [n, String(n)]), k, (id) => app.setSelectorView({ top: id }))),
      best.length ? h('div', { class: 'sel-picked' }, best.map((x) => hitRow(x, events))) : h('p', { class: 'note' }, 'Este análisis no tiene apuestas a esa cuota.'),
    );
  }
  return panel;
}

function hitDetails(sel) {
  const hit = sel.hit;
  if (!hit?.walk?.days?.length) return null;
  const goal = Math.round(hit.target * 100);
  const [sport, mk, side] = [0, 1, 2];
  return h(
    'details',
    { class: 'fold panel-fold' },
    h('summary', {}, h('span', {}, h('b', {}, `Selección ${goal} %: registro y cómo se comprueba`)), h('span', { class: 'meta' }, `${hit.walk.total.w}/${hit.walk.total.n}`)),
    h('p', { class: 'note' }, 'Cada día: el selector entrenado solo con los días anteriores, con el umbral que tenía ese día, y lo que les pasó a las apuestas que eligió. Los primeros días usa un umbral alto hasta tener con qué fijarlo.'),
    table(
      ['Día', 'Umbral', 'Elegidas', 'Acertadas', 'Acierto', 'Ganancia', 'De cuántas'],
      hit.walk.days
        .slice()
        .reverse()
        .map(([d, thr, n, w, pr, of]) => h('tr', {}, h('td', {}, fmtDay(d)), h('td', { class: 'num' }, pct(thr)), h('td', { class: 'num' }, n), h('td', { class: 'num' }, w), h('td', { class: `num ${n && w / n >= hit.target ? 'pos' : n ? 'neg' : ''}` }, n ? pct(w / n) : '–'), h('td', { class: 'num' }, n ? money(pr) : '–'), h('td', { class: 'num' }, of))),
    ),
    h('p', { class: 'note' }, 'Lo que estima frente a lo que pasó (todas las apuestas de los días de prueba, por tramo de acierto estimado):'),
    table(
      ['Acierto estimado', 'Apuestas', 'Acertaron', 'Cuota media', 'Hace falta', 'ROI'],
      hit.bands.filter(([, x]) => x.n).map(([lo, x], i, list) => h('tr', {}, h('td', {}, i === list.length - 1 ? `${Math.round(lo * 100)} % o más` : `${Math.round(lo * 100)}–${Math.round(lo * 100) + 5} %`), h('td', { class: 'num' }, x.n), pctCell(x.hit), h('td', { class: 'num' }, x.odds.toFixed(2)), pctCell(x.need), roiCell(x.roi))),
    ),
    h('p', { class: 'note' }, 'De qué mercados salieron las elegidas:'),
    table(
      ['Mercado y lado', 'Elegidas', 'Acertadas', 'Acierto', 'Cuota media'],
      hit.markets.map(([k, n, w, odds]) => {
        const parts = k.split('~');
        return h('tr', {}, h('td', {}, describe(`a~${parts[sport]}~${parts[mk]}~${parts[side]}`)), h('td', { class: 'num' }, n), h('td', { class: 'num' }, w), pctCell(w / n), h('td', { class: 'num' }, odds.toFixed(2)));
      }),
    ),
    (hit.frontier || []).length
      ? [
          h('p', { class: 'note' }, `Hasta qué cuota se sostiene el ${goal} %: la misma simulación exigiendo una cuota mínima más alta. Mientras no haya un umbral que cumpla, no se puede ofrecer el ${goal} % con esas cuotas.`),
          table(
            ['Cuota mínima', 'Elegidas', 'Acertadas', 'Acierto', 'Con margen', 'Cuota media', 'ROI', `Sostiene el ${goal} %`],
            [[hit.minOdds, { ...hit.walk.total, ok: hit.ok }], ...hit.frontier].map(([min, x]) =>
              h('tr', {}, h('td', {}, min.toFixed(2)), h('td', { class: 'num' }, x.n), h('td', { class: 'num' }, x.w), pctCell(x.hit), pctCell(x.low), h('td', { class: 'num' }, x.odds ? x.odds.toFixed(2) : '–'), roiCell(x.roi), h('td', { class: `num ${x.ok ? 'pos' : 'neg'}` }, x.ok ? 'Sí' : 'Todavía no')),
            ),
          ),
        ]
      : null,
    hit.evens?.top?.n
      ? h(
          'p',
          { class: 'note' },
          `Apuestas de cuota ${(hit.evens.odds ?? 1.6).toFixed(2)} o más (donde la casa ya no da la apuesta por casi hecha): acertaron ${pct(hit.evens.all.hit)} en total y ${pct(hit.evens.top.hit)} las ${hit.evens.top.n} que el cruce veía más probables. Entran en la selección cuando su acierto estimado llegue al umbral; con los datos de hoy ninguna combinación de datos las separa hasta ${goal} %.`,
        )
      : null,
  );
}

// ---- Mejores apuestas por contexto ----

const points = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x * 100).toFixed(1)}`;
const bandName = (f) => `Mejor ${Math.round(f * 100)} %`;
const COUNTS = [10, 20, 50, 100];

function segmented(label, options, current, onclick) {
  return h(
    'div',
    { class: 'segmented levels', role: 'group', 'aria-label': label },
    options.map(([id, name]) => h('button', { class: id === current ? 'active' : '', 'aria-pressed': String(id === current), onclick: () => onclick(id) }, name)),
  );
}

// Las líneas por jugar del día elegido, de mayor a menor puntaje (se recuerda mientras no cambien los datos).
function rankedDay(app, ctx, stamp) {
  const day = app.state.selectorDay;
  if (day.ranked?.stamp === stamp) return day.ranked.list;
  const { model, on } = unpackContext(ctx);
  const bets = day.days.flatMap((d) => dayContextBets(d, { wholeOk: wholeLinesOk }));
  const list = bestSides(model, bets, on).map((x, i, all) => ({ ...x, rank: i + 1, band: bandOfRank(i, all.length) }));
  day.ranked = { stamp, list };
  return list;
}

function contextRow(x) {
  const ev = x.bet.event;
  const league = [ev.category?.name, ev.tournament?.name].filter(Boolean).join(' · ');
  return h(
    'div',
    { class: `mrow ${x.band != null && x.band <= 0.05 ? 'alta' : x.band != null ? 'moderada' : 'baja'}` },
    h('div', { class: 'mrow-head' }, h('span', {}, `${sportOf(ev.sport).icon} ${ev.home?.name} vs ${ev.away?.name} · ${fmtTime(ev.start)}`), x.band != null ? h('span', { class: 'chip warn' }, bandName(x.band)) : null),
    h(
      'div',
      { class: 'mrow-pick' },
      h('b', {}, `${x.rank}. ${x.bet.label}`),
      h('span', { class: 'odds' }, x.bet.odds.toFixed(2)),
      h('span', { class: 'meta' }, BOOKMAKERS.apuestatotal),
      h('span', { class: 'prob', title: 'Ganancia esperada por cada 1 u según cómo les fue a las apuestas con este contexto' }, `ROI esperado ${points(x.score)} %`),
    ),
    h('div', { class: 'meta' }, [league, ...x.parts.map((p) => `${levelName(p.id)} ${points(p.e)}`)].filter(Boolean).join(' · ')),
  );
}

function bandsTable(walk) {
  const row = (name, t) =>
    h('tr', {}, h('td', {}, name), h('td', { class: 'num' }, t.n ? `${t.w}/${t.n}` : '–'), pctCell(t.n ? t.w / t.n : null), pctCell(t.need), roiCell(t.roi), h('td', { class: 'num' }, t.se == null ? '–' : `±${(t.se * 100).toFixed(1)}`), h('td', { class: 'num' }, t.daysWith ? `${t.daysUp} de ${t.daysWith}` : '–'));
  return table(['Qué se apuesta', 'Acertadas', 'Acierto', 'Hace falta', 'ROI', 'Margen de error', 'Días con ganancia'], [...walk.bands.map(([f, t]) => row(bandName(f).replace('Mejor', 'El mejor'), t)), row('La mejor de cada partido', walk.match), row('Todas', walk.all)]);
}

function contextPanel(app, sel) {
  const ctx = sel.context;
  if (!ctx) return null;
  const { state } = app;
  const view = state.selectorView;
  const panel = h('div', { class: 'panel' }, h('h3', {}, 'Mejores apuestas por contexto'));
  panel.append(
    h(
      'p',
      { class: 'note' },
      'Ordena todas las líneas por jugar del día solo por su contexto, sin la probabilidad del modelo ni el nivel de confianza. El puntaje es la ganancia esperada por cada 1 u según cómo les fue a las apuestas con ese mismo contexto. Casi siempre es negativo por el margen de la casa: sirve para ordenar, no promete ganancia. ',
      `Hoy entran en el puntaje: ${ctx.levels.filter((l) => l.on).map((l) => levelName(l.id).toLowerCase()).join(' y ')}. Los demás contextos (liga, equipo, jugador, movimiento de la cuota...) entran solos cuando demuestren mejorar la predicción.`,
    ),
    h('p', { class: 'note' }, `Comprobado día a día (cada día con los anteriores, ${ctx.walk.days.length} días):`),
    bandsTable(ctx.walk),
  );
  const day = state.selectorDay;
  if (!day || day.date !== state.date || !day.days) {
    app.loadSelectorDay();
    panel.append(h('p', { class: 'note' }, 'Cargando los partidos del día…'));
    return panel;
  }
  const all = rankedDay(app, ctx, `${sel.generated}|${day.days.map((d) => d.generated).join('|')}`);
  if (!all.length) {
    panel.append(h('p', { class: 'note' }, `No hay partidos por jugar con cuotas publicadas el ${fmtDay(state.date).toLowerCase()} (se publican hoy y mañana).`));
    return panel;
  }
  const sports = ACTIVE_SPORTS.filter((s) => all.some((x) => x.bet.sport === s));
  let list = all.filter((x) => view.sport === 'todos' || x.bet.sport === view.sport);
  if (view.mode === 'partido') {
    const seen = new Set();
    list = list.filter((x) => !seen.has(x.bet.ev) && seen.add(x.bet.ev));
  }
  panel.append(
    h(
      'div',
      { class: 'toolbar' },
      segmented('Vista', [['dia', 'Las mejores del día'], ['partido', 'La mejor de cada partido']], view.mode, (id) => app.setSelectorView({ mode: id })),
      sports.length > 1 ? segmented('Deporte', [['todos', 'Todos'], ...sports.map((s) => [s, `${sportOf(s).icon} ${sportOf(s).name}`])], view.sport, (id) => app.setSelectorView({ sport: id })) : null,
      segmented('Cuántas', COUNTS.map((n) => [n, String(n)]), view.n, (id) => app.setSelectorView({ n: id })),
    ),
    h('p', { class: 'note' }, `${all.length} líneas por jugar de ${new Set(all.map((x) => x.bet.ev)).size} partidos (${fmtDay(state.date).toLowerCase()}). La parte de cada apuesta ("${bandName(BANDS[0])}"...) es su lugar entre todas ellas. Cuotas de Apuesta Total publicadas; revisa la cuota antes de apostar.`),
    h('div', { class: 'sel-context' }, list.slice(0, view.n).map(contextRow)),
  );
  return panel;
}

function levelsPanel(sel) {
  const ctx = sel.context;
  if (!ctx) return null;
  return h(
    'details',
    { class: 'fold panel-fold' },
    h('summary', {}, h('span', {}, h('b', {}, 'Qué contextos importan')), h('span', { class: 'meta' }, `${ctx.levels.filter((l) => l.on).length} de ${ctx.levels.length} en el puntaje`)),
    h(
      'p',
      { class: 'note' },
      `Con ${ctx.bets} apuestas de ${ctx.events} partidos en ${ctx.days} días. "Diferencia real" es cuánto cambia el ROI entre las casillas de ese contexto (entre una liga y otra, un equipo y otro...) descontando el azar: se mide solo entre partidos distintos. En 0, las diferencias que se ven todavía no se distinguen de la suerte. `,
      'Un contexto entra en el puntaje cuando, además, en los días de prueba (cada uno con los anteriores) su efecto acertó la dirección de lo que quedaba sin explicar: al menos 5 días y 2 errores estándar de evidencia; sale si baja de 1.',
    ),
    table(
      ['Contexto', 'En el puntaje', 'Diferencia real', 'Casillas', 'Días de prueba', 'Evidencia (errores estándar)'],
      ctx.levels.map((l) =>
        h('tr', {}, h('td', {}, levelName(l.id)), h('td', { class: 'num' }, l.on ? 'Sí' : 'No'), h('td', { class: 'num' }, l.sd ? `${(l.sd * 100).toFixed(1)} puntos` : '0'), h('td', { class: 'num' }, l.cells), h('td', { class: 'num' }, l.days), h('td', { class: `num ${l.t > 0 ? 'pos' : l.t < 0 ? 'neg' : ''}` }, l.t ? `${l.t > 0 ? '+' : ''}${l.t.toFixed(1)}` : '–')),
      ),
    ),
  );
}

// ---- Apuestas del análisis ----

function hitLine(p) {
  if (p.model) return h('li', {}, statusChip(p.status), ' ', describe(p.id), ` · probabilidad combinada ${pct(p.p)}`);
  return h(
    'li',
    {},
    statusChip(p.status),
    ' ',
    describe(p.id),
    h('span', { class: 'meta' }, ` · ${p.w}/${p.n} (${pct(p.hit)}) · cuota media ${p.odds.toFixed(2)} · ROI ${roiText(p.roi)} · ${sourceName(p.id[0])}`),
  );
}

function betRow(x) {
  const prices = [x.at ? `${x.at.toFixed(2)} ${BOOKMAKERS.apuestatotal}` : null, x.best && x.best !== x.at ? `${x.best.toFixed(2)} ${BOOKMAKERS[x.source] || 'mejor cuota'}` : null].filter(Boolean);
  const approved = x.hits.some((p) => p.status === 'aprobado');
  return h(
    'div',
    { class: `mrow ${approved ? 'alta' : 'moderada'}` },
    h('div', { class: 'mrow-pick' }, h('b', {}, x.label || `${x.market} ${x.side} ${x.line ?? ''}`), h('span', { class: 'odds' }, prices.join(' · '))),
    h('ul', { class: 'sel-hits' }, x.hits.map(hitLine)),
  );
}

function selectionPanel(app, sel) {
  const { estadistico, red_neuronal } = app.state.analyses;
  const analyses = [estadistico, red_neuronal].filter(Boolean);
  const panel = h('div', { class: 'panel' }, h('h3', {}, 'Apuestas del análisis que cumplen un patrón'));
  if (!analyses.length) {
    panel.append(h('p', { class: 'note' }, 'Lanza un análisis (estadístico, red neuronal o ambos): aquí salen sus apuestas que cumplen un patrón aprobado o en observación.'));
    return panel;
  }
  const active = (sel.patterns || []).length + Object.values(sel.model || {}).filter((m) => m.approved).length;
  if (!active) {
    panel.append(h('p', { class: 'note' }, 'Hoy ningún patrón está aprobado ni en observación: el selector no marca ninguna apuesta.'));
    return panel;
  }
  const chosen = selectBets(analysisBets(analyses), sel);
  const anyApproved = chosen.some((x) => x.hits.some((p) => p.status === 'aprobado'));
  panel.append(
    h(
      'p',
      { class: 'note' },
      anyApproved
        ? 'Las de borde verde cumplen un patrón aprobado; las amarillas, solo patrones en observación (todavía no demostrados).'
        : 'Ningún patrón está aprobado todavía. Estas apuestas cumplen patrones en observación: no están demostrados y pueden ser suerte. Sirven para seguirlos, no para apostar más.',
      ' Los patrones del archivo se midieron con la cuota de Apuesta Total: con otra cuota, el resultado cambia.',
    ),
  );
  if (!chosen.length) {
    panel.append(h('p', { class: 'note' }, `Ninguna apuesta de este análisis (${Object.keys(analyses[0].events || {}).length} partidos) cumple los patrones activos.`));
    return panel;
  }
  const events = Object.assign({}, ...analyses.map((a) => a.events || {}));
  const byEvent = new Map();
  for (const x of chosen) (byEvent.get(x.eventId) || byEvent.set(x.eventId, []).get(x.eventId)).push(x);
  const evs = [...byEvent.keys()].map((id) => ({ ...events[id], id, sport: events[id]?.sport || byEvent.get(id)[0].sport, start: events[id]?.start ?? byEvent.get(id)[0].start }));
  for (const g of bySportAndLeague(evs)) {
    panel.append(h('h4', { class: 'sel-sport' }, `${sportOf(g.sport).icon} ${sportOf(g.sport).name}`));
    for (const l of g.leagues) {
      panel.append(
        h('div', { class: 'note' }, l.name),
        h(
          'div',
          { class: 'match-cards' },
          l.events.map((ev) => h('div', { class: 'match-card' }, h('div', { class: 'meta' }, ev.start ? fmtTime(ev.start) : ''), h('div', { class: 'teams' }, `${ev.home || ''} vs ${ev.away || ''}`), byEvent.get(ev.id).map(betRow))),
        ),
      );
    }
  }
  return panel;
}

// ---- Patrones ----

function recordTable(p) {
  return table(
    ['Día', 'Apuestas', 'Acertadas', 'Ganancia'],
    p.record
      .slice()
      .reverse()
      .map(([d, n, w, pr]) => h('tr', { class: d > p.since ? 'sel-after' : '' }, h('td', {}, `${fmtDay(d)}${d > p.since ? ' · después' : ''}`), h('td', { class: 'num' }, n), h('td', { class: 'num' }, w), h('td', { class: 'num' }, money(pr)))),
  );
}

function patternFold(p) {
  const f = p.forward || {};
  return h(
    'details',
    { class: 'fold' },
    h('summary', {}, h('span', {}, statusChip(p.status), ' ', describe(p.id)), h('span', { class: 'meta' }, `${p.w}/${p.n} · ${pct(p.hit)} · ROI ${roiText(p.roi)}`)),
    h(
      'p',
      { class: 'note' },
      `${sourceName(p.id[0])}. ${p.n} apuestas de ${p.events} partidos; acierto ${pct(p.hit)} con cuota media ${p.odds.toFixed(2)} (para no perder hace falta ${pct(1 / p.odds)}). `,
      `z = ${p.z} (agrupado por partido); q = ${p.q} (falsos descubrimientos, hace falta ≤ 0.10); con ganancia ${Math.round(p.dayShare * 100)} % de ${p.ndays} días; mitades del periodo: ${roiText(p.halves[0])} y ${roiText(p.halves[1])}. `,
      `Se sigue desde el ${fmtDay(p.since)}; después: ${f.n ? `${f.w}/${f.n}, ROI ${roiText(f.roi)}` : 'todavía sin apuestas'}.`,
    ),
    recordTable(p),
  );
}

function patternsPanel(sel) {
  const list = sel.patterns || [];
  const by = (s) => list.filter((p) => p.status === s).length;
  return h(
    'div',
    { class: 'panel' },
    h('h3', {}, 'Patrones'),
    h(
      'p',
      { class: 'note' },
      `Probados: ${sel.tested} · aprobados: ${by('aprobado')} · en observación: ${by('observacion')} · descartados: ${(sel.discarded || []).length}. `,
      'Para aprobar un patrón: ganancia que no se explica por azar entre todos los probados (q ≤ 0.10), con ganancia en la mayoría de los días y en las dos mitades del periodo, y que siga ganando en al menos ',
      `${sel.rules?.forwardBets ?? 60} apuestas posteriores a su detección. En observación: ganancia con z ≥ ${sel.rules?.watchZ ?? 1.5} y en la mayoría de los días, sin lo demás.`,
    ),
    list.length ? h('div', { class: 'folds' }, list.map(patternFold)) : h('p', { class: 'note' }, 'Ningún patrón cumple por ahora.'),
    (sel.discarded || []).length
      ? h(
          'details',
          { class: 'fold' },
          h('summary', {}, h('span', {}, `Descartados (${sel.discarded.length})`), h('span', {})),
          table(
            ['Patrón', 'Desde', 'Hasta', 'Apuestas', 'ROI', 'Después'],
            sel.discarded.map((d) => h('tr', {}, h('td', {}, describe(d.id)), h('td', { class: 'num' }, fmtDay(d.since)), h('td', { class: 'num' }, fmtDay(d.until)), h('td', { class: 'num' }, d.n), roiCell(d.roi), h('td', { class: 'num' }, d.forward?.n ? `${d.forward.n} · ${roiText(d.forward.roi)}` : '–'))),
          ),
        )
      : null,
  );
}

// ---- Simulación ----

function walkPanel(sel) {
  const w = sel.walk;
  if (!w?.days?.length) return null;
  const rows = w.days
    .slice()
    .reverse()
    .map(([d, n, won, pr, na, wa, pa]) => h('tr', {}, h('td', {}, fmtDay(d)), h('td', { class: 'num' }, n ? `${won}/${n}` : '–'), h('td', { class: 'num' }, n ? money(pr) : '–'), h('td', { class: 'num' }, na ? `${wa}/${na}` : '–'), h('td', { class: 'num' }, na ? money(pa) : '–')));
  const t = (x) => (x.n ? `${x.w}/${x.n} (${pct(x.w / x.n)}) · ROI ${roiText(x.roi)} · con ganancia ${x.daysUp} de ${x.daysWith} días` : 'ninguna');
  return h(
    'details',
    { class: 'fold panel-fold' },
    h('summary', {}, h('span', {}, h('b', {}, 'Si el selector se hubiera usado cada día')), h('span', { class: 'meta' }, w.all.n ? `ROI ${roiText(w.all.roi)}` : '')),
    h('p', { class: 'note' }, 'Cada día, el selector armado solo con los días anteriores y lo que les pasó a las apuestas que habría marcado ese día (una vez cada una). Es la prueba más honesta del selector: nada de ese día se usó para elegir.'),
    h('p', { class: 'note' }, `Marcadas (aprobados y en observación): ${t(w.all)}. Solo aprobados: ${t(w.approved)}.`),
    table(['Día', 'Marcadas', 'Ganancia', 'Aprobadas', 'Ganancia'], rows),
  );
}

// ---- Modelo combinado ----

const GROUP_NAME = (g) => {
  const [sport, mk] = g.split(':');
  return `${sportOf(sport).name} · ${marketName(sport, mk)}`;
};

function modelPanel(sel) {
  const entries = Object.entries(sel.model || {});
  if (!entries.length) return null;
  return h(
    'details',
    { class: 'fold panel-fold' },
    h('summary', {}, h('span', {}, h('b', {}, '¿El estadístico sabe algo que la casa no?')), h('span', { class: 'meta' }, `${entries.filter(([, m]) => m.approved).length} de ${entries.length} mercados`)),
    h(
      'p',
      { class: 'note' },
      'Modelo combinado de cada mercado: la probabilidad de Apuesta Total sin su margen más la del estadístico, aprendida cada día con los días anteriores. Pérdida logarítmica (menos es mejor): si el combinado no baja la de la casa, el estadístico no agrega información que la casa no tenga. Se usa en el selector si mejora al menos 0.002 y sus apuestas con valor ganan en la mayoría de los días.',
    ),
    table(
      ['Mercado', 'Líneas', 'Casa', 'Combinado', 'Mejora', 'Con valor', 'ROI', 'Se usa'],
      entries.map(([g, m]) =>
        h(
          'tr',
          {},
          h('td', {}, GROUP_NAME(g)),
          h('td', { class: 'num' }, m.n),
          h('td', { class: 'num' }, m.house.toFixed(4)),
          h('td', { class: 'num' }, m.model.toFixed(4)),
          h('td', { class: `num ${m.gain > 0 ? 'pos' : m.gain < 0 ? 'neg' : ''}` }, `${m.gain > 0 ? '+' : ''}${m.gain.toFixed(4)}`),
          h('td', { class: 'num' }, m.ev.n ? `${m.ev.w}/${m.ev.n}` : '–'),
          roiCell(m.ev.roi),
          h('td', { class: 'num' }, m.approved ? 'Sí' : 'No'),
        ),
      ),
    ),
  );
}

// ---- Base ----

function baselinePanel(sel) {
  const list = (sel.baseline || []).filter((b) => isBaseline(b.id) || b.id.startsWith('h~'));
  if (!list.length) return null;
  const rows = list
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((b) => h('tr', {}, h('td', {}, `${b.id.startsWith('h~') ? 'Historial · ' : ''}${describe(b.id)}`), h('td', { class: 'num' }, b.n), h('td', { class: 'num' }, b.events), pctCell(b.hit), h('td', { class: 'num' }, b.odds.toFixed(2)), pctCell(1 / b.odds), roiCell(b.roi)));
  return h(
    'details',
    { class: 'fold panel-fold' },
    h('summary', {}, h('span', {}, h('b', {}, 'Base: cada mercado y lado')), h('span', { class: 'meta' }, `${list.length} filas`)),
    h('p', { class: 'note' }, 'Sin condiciones: todas las líneas de Apuesta Total del archivo (y, en el historial, cada origen de las apuestas). "Hace falta" es el acierto para no perder con esa cuota media.'),
    table(['Mercado y lado', 'Apuestas', 'Partidos', 'Acierto', 'Cuota media', 'Hace falta', 'ROI'], rows),
  );
}

export function renderSelector(root, app) {
  root.replaceChildren();
  const sel = app.state.selector;
  if (sel === undefined) {
    app.loadSelector();
    root.append(h('p', { class: 'note' }, 'Cargando el selector…'));
    return;
  }
  if (!sel) {
    root.append(h('p', { class: 'note' }, 'Todavía no hay selector: lo escribe el flujo "Archivo diario" (docs/data/modelo/selector.json).'));
    return;
  }
  const src = sel.sources || {};
  root.append(
    h(
      'div',
      { class: 'panel' },
      h('h3', {}, 'Selector de apuestas'),
      h(
        'p',
        { class: 'note' },
        'Filtra lo que lanza el análisis. Tres partes: la selección por acierto estimado (las que tienen más probabilidad real de salir bien), las mejores líneas del día por contexto (dónde se pierde menos por el margen de la casa) y los patrones que se repiten. Todo se vuelve a calcular cada día con los resultados nuevos y cada parte muestra cómo le fue en días que no se usaron para ajustarla.',
      ),
      h(
        'p',
        { class: 'note' },
        `Datos hasta el ${fmtDay(sel.through).toLowerCase()}: archivo ${src.a?.bets ?? 0} apuestas de ${src.a?.events ?? 0} partidos en ${src.a?.days ?? 0} días; historial ${src.h?.bets ?? 0} apuestas en ${src.h?.days ?? 0} días.`,
      ),
    ),
    hitPanel(app, sel),
    hitDetails(sel),
    contextPanel(app, sel),
    levelsPanel(sel),
    selectionPanel(app, sel),
    patternsPanel(sel),
    walkPanel(sel),
    modelPanel(sel),
    baselinePanel(sel),
  );
}
