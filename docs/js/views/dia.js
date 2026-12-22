// Arriba del Historial: cómo va un día (hoy, de entrada) por nivel de confianza y método,
// con lo que se perdió, lo que está en juego y en qué no coincidieron los dos métodos; y
// los últimos 7 días. El resumen sale del índice; las apuestas, del archivo del día, que
// se lee recién al tocar uno de sus botones.
import { MAIN_LEVELS } from '../analysis/picks.js';
import { disagreements, hitRate, lastDays, lostBets, missOf, openBets, statsOf, topLevel } from '../history.js';
import { sportOf } from '../sports.js';
import { fmtDay, fmtTime, groupBy, h, limaToday, pct } from '../util.js';
import { lazyFold } from './plegable.js';

const METHODS = [['estadistico', 'Estadístico'], ['red_neuronal', 'Red neuronal']];
const VIEWS = [['perdidas', 'Perdidas con nivel'], ['juego', 'En juego y próximas'], ['comparar', 'Estadístico vs Red']];
const EMPTY = { won: 0, lost: 0, pending: 0, staked: 0, profit: 0 };
const FIRST = 40; // apuestas que se muestran de entrada en una lista

const signed = (x, digits = 2) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(digits)}`;
const num = (x) => String(Math.round(x * 100) / 100).replace('-', '−');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Día del panel: el elegido o, si no, hoy; sin análisis hoy, el último que tenga.
export function panelDate(state) {
  const dates = Object.keys(state.index?.days || {}).filter((d) => Object.keys(state.index.days[d].methods || {}).length).sort();
  if (dates.includes(state.dayPanel.date)) return { date: state.dayPanel.date, dates };
  const today = limaToday();
  return { date: dates.filter((d) => d <= today).at(-1) || dates.at(-1) || null, dates };
}

// Una fila por nivel (y el total sin Baja) de un método.
function levelTable(name, m, money) {
  const row = (label, s = EMPTY, cls = '') =>
    h(
      'tr',
      { class: cls },
      h('td', {}, label),
      h('td', { class: 'num' }, String(s.won)),
      h('td', { class: 'num' }, String(s.lost)),
      h('td', { class: 'num' }, String(s.pending)),
      h('td', { class: 'num' }, hitRate(s) == null ? '–' : pct(hitRate(s))),
      h('td', { class: 'num' }, s.staked ? money(s.profit) : '–'),
    );
  return h(
    'div',
    { class: 'day-table' },
    h('h4', {}, name),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Nivel'), [['Ganadas', 'Gan.'], ['Perdidas', 'Perd.'], ['Pend.'], ['Acierto'], ['Ganancia']].map(([long, short]) => h('th', { class: 'num' }, short ? [h('span', { class: 'long' }, long), h('span', { class: 'short' }, short)] : long)))),
        h('tbody', {}, MAIN_LEVELS.map((l) => row(l.name === 'Moderada-alta' ? [h('span', { class: 'long' }, l.name), h('span', { class: 'short' }, 'Mod-alta')] : l.name, m?.byLevel?.[l.id])), row('Total', m, 'total')),
      ),
    ),
  );
}

// Por cuánto falló: "salió 1 · falló por 0.5" (en los hándicaps, la diferencia de su lado).
function missText(b) {
  const s = b.score && b.score.home != null ? `marcador ${b.score.home}-${b.score.away}` : '';
  const m = missOf(b);
  const real = m ? `${m.margin ? `diferencia ${signed(m.real, Number.isInteger(m.real) ? 0 : 1)}` : `salió ${num(m.real)}`} · falló por ${num(m.gap)}` : '';
  return [real, s].filter(Boolean).join(' · ');
}

const matchName = (b) => `${sportOf(b.sport)?.icon || ''} ${b.match || ''}`.trim();

// Lista con las primeras apuestas y un botón para ver el resto.
function shortList(items, line) {
  const ul = h('ul', { class: 'leg-list' }, items.slice(0, FIRST).map(line));
  if (items.length <= FIRST) return ul;
  const more = h('button', { class: 'btn small', onclick: () => (ul.append(...items.slice(FIRST).map(line)), more.remove()) }, `Ver las ${items.length - FIRST} que faltan`);
  return h('div', {}, ul, more);
}

function withMatch(li, b, extra = '') {
  li.append(h('div', { class: 'note bet-match' }, [matchName(b), fmtTime(b.start), extra].filter(Boolean).join(' · ')));
  return li;
}

function lostView(app, date, day, betLine) {
  const lost = lostBets(day);
  if (!lost.length) return h('p', { class: 'note' }, 'Ninguna apuesta con nivel perdida este día.');
  return [
    h('p', { class: 'note' }, 'Alta, Moderada-alta y Moderada perdidas con cualquiera de los dos métodos, una vez cada una. El número que salió en las de jugador, córners y tarjetas se guarda desde el 22/12/2026; en las anteriores solo está el marcador.'),
    MAIN_LEVELS.map((l) => {
      const list = lost.filter((b) => topLevel(b) === l.id);
      return list.length ? lazyFold(app, `panel|${date}|perdidas|${l.id}`, { open: true, summary: h('span', { class: 'fold-name' }, `${l.name}: ${plural(list.length, 'perdida', 'perdidas')}`), body: () => shortList(list, (b) => withMatch(betLine(b, '', true), b, missText(b))) }) : null;
    }),
  ];
}

function openView(app, date, day, betLine) {
  const { live, next, late } = openBets(day);
  if (!live.length && !next.length && !late.length) return h('p', { class: 'note' }, 'No quedan apuestas con nivel por jugar o por liquidar este día.');
  const group = (id, name, list, open, note) =>
    list.length
      ? lazyFold(app, `panel|${date}|juego|${id}`, {
          open,
          summary: h('span', { class: 'fold-name' }, `${name}: ${plural(list.length, 'apuesta', 'apuestas')}`),
          body: () => [
            note ? h('p', { class: 'note' }, note) : null,
            [...groupBy(list, (b) => b.eventId).values()].map((bets) => h('div', { class: 'open-match' }, h('div', { class: 'fold-sub' }, `${fmtTime(bets[0].start)} · ${matchName(bets[0])}`), h('ul', { class: 'leg-list' }, bets.map((b) => betLine(b, '', true))))),
          ],
        })
      : null;
  return [
    group('vivo', 'En juego', live, true),
    group('luego', 'Por empezar', next, !live.length),
    group('tarde', 'Ya deberían tener resultado', late, false, 'Toca "Actualizar resultados" para liquidarlas.'),
  ];
}

const scoreOf = (bets, money) => {
  const s = statsOf(bets);
  const r = s.won + s.lost;
  return [h('div', {}, r ? `${s.won}/${r} · ${pct(s.won / r)}` : bets.length ? 'sin resueltas' : '–'), s.staked ? h('div', {}, money(s.profit)) : null, s.pending ? h('div', { class: 'note' }, `${s.pending} pend.`) : null];
};

function compareView(app, date, day, betLine, money) {
  const { opposite, only, both } = disagreements(day);
  const line = (name, n, a, b) => h('tr', {}, h('td', {}, name, h('span', { class: 'note' }, ` (${n})`)), h('td', { class: 'num' }, a), h('td', { class: 'num' }, b));
  const list = (id, name, items, body) => (items.length ? lazyFold(app, `panel|${date}|comparar|${id}`, { summary: h('span', { class: 'fold-name' }, `${name} (${items.length})`), body }) : null);
  return [
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        { class: 'compare-table' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), METHODS.map(([, name]) => h('th', { class: 'num' }, name)))),
        h(
          'tbody',
          {},
          line('Eligieron distinto', opposite.length, scoreOf(opposite.map((g) => g.estadistico), money), scoreOf(opposite.map((g) => g.red_neuronal), money)),
          line('Solo uno le dio nivel', only.estadistico.length + only.red_neuronal.length, scoreOf(only.estadistico, money), scoreOf(only.red_neuronal, money)),
          h('tr', {}, h('td', {}, 'Con nivel en los dos', h('span', { class: 'note' }, ` (${both.length})`)), h('td', { class: 'num', colspan: 2 }, scoreOf(both, money))),
        ),
      ),
    ),
    h('p', { class: 'note' }, '"Eligieron distinto": en el mismo mercado del partido, otro lado u otra línea, con cualquier nivel (también Baja).'),
    list('distinto', 'Donde eligieron distinto', opposite, () => shortList(opposite, (g) => h('li', { class: 'versus' }, h('div', { class: 'fold-sub' }, `${fmtTime(g.estadistico.start)} · ${matchName(g.estadistico)}`), h('ul', { class: 'leg-list' }, METHODS.map(([m]) => betLine(g[m], '', true)))))),
    list('est', 'Con nivel solo en el estadístico', only.estadistico, () => shortList(only.estadistico, (b) => withMatch(betLine(b, '', true), b))),
    list('red', 'Con nivel solo en la red neuronal', only.red_neuronal, () => shortList(only.red_neuronal, (b) => withMatch(betLine(b, '', true), b))),
  ];
}

// betLine y money: los de Historial (una apuesta y una ganancia en unidades).
export function dayPanel(app, { betLine, money }) {
  const { state } = app;
  const { date, dates } = panelDate(state);
  if (!date) return null;
  const s = state.index.days[date];
  const i = dates.indexOf(date);
  const go = (d, label, sign) => h('button', { class: 'icon-btn', disabled: !d, 'aria-label': label, title: label, onclick: () => app.setDayPanel({ date: d }) }, sign);
  const { view } = state.dayPanel;
  let detail = null;
  if (view) {
    const loaded = state.dayCache.has(date);
    if (!loaded) app.ensureDay(date);
    const day = state.dayCache.get(date);
    detail = h(
      'div',
      { class: 'panel-detail' },
      !loaded ? h('p', { class: 'note' }, 'Cargando…') : !day ? h('p', { class: 'note' }, 'No se encontró el detalle de este día.') : view === 'perdidas' ? lostView(app, date, day, betLine) : view === 'juego' ? openView(app, date, day, betLine) : compareView(app, date, day, betLine, money),
    );
  }
  return h(
    'section',
    { class: 'panel today-panel' },
    h('div', { class: 'today-head' }, go(dates[i - 1], 'Día anterior con análisis', '‹'), h('h3', {}, date === limaToday() ? `Hoy, ${fmtDay(date).toLowerCase()}` : fmtDay(date)), go(dates[i + 1], 'Día siguiente con análisis', '›')),
    h('div', { class: 'day-tables' }, METHODS.filter(([id]) => s.methods[id]).map(([id, name]) => levelTable(name, s.methods[id], money))),
    h('div', { class: 'segmented wide today-views', role: 'group', 'aria-label': 'Qué ver de este día' }, VIEWS.map(([id, name]) => h('button', { class: view === id ? 'active' : '', 'aria-pressed': String(view === id), onclick: () => app.setDayPanel({ date, view: view === id ? null : id }) }, name))),
    detail,
  );
}

// Últimos 7 días (hasta el del panel): la ganancia de cada nivel por día en barras, con la
// misma escala en los tres, y su acierto debajo.
export function weekPanel(app) {
  const { state } = app;
  const { date } = panelDate(state);
  if (!date) return null;
  const method = state.pickMethod;
  const days = lastDays(state.index, date, method);
  const all = days.flatMap((d) => MAIN_LEVELS.map((l) => d.levels[l.id])).filter((s) => s?.staked);
  if (!all.length) return null;
  const top = Math.max(1, ...all.map((s) => Math.abs(s.profit)));
  const short = (d) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`;
  const chart = (l) => {
    const sum = days.reduce((a, d) => { const s = d.levels[l.id]; return s ? { won: a.won + s.won, lost: a.lost + s.lost, profit: a.profit + s.profit } : a; }, { won: 0, lost: 0, profit: 0 });
    return h(
      'figure',
      { class: 'week-chart' },
      h('figcaption', {}, h('b', {}, l.name), h('span', { class: 'note' }, sum.won + sum.lost ? ` ${sum.won}/${sum.won + sum.lost} · ${pct(hitRate(sum))} · ${signed(sum.profit)} u` : ' sin resueltas')),
      h(
        'div',
        { class: 'week-bars' },
        days.map((d) => {
          const s = d.levels[l.id];
          const has = s?.staked;
          const size = has ? (Math.abs(s.profit) / top) * 100 : 0;
          const text = has ? `${fmtDay(d.date)}: ${s.won} de ${s.won + s.lost} (${hitRate(s) == null ? '–' : pct(hitRate(s))}), ${signed(s.profit)} u${s.pending ? `, ${s.pending} pendientes` : ''}` : `${fmtDay(d.date)}: sin apuestas resueltas`;
          return h(
            'div',
            { class: 'week-day', tabindex: 0, role: 'img', 'aria-label': text },
            h('div', { class: 'week-plot' }, has ? h('span', { class: `week-bar ${s.profit < 0 ? 'down' : 'up'}`, style: `height:calc((50% - 16px) * ${(size / 100).toFixed(3)})` }) : null, has ? h('span', { class: `week-val ${s.profit < 0 ? 'down' : 'up'}`, style: `--h:${(size / 100).toFixed(3)}` }, signed(s.profit, 1)) : null),
            h('span', { class: 'week-date' }, short(d.date)),
            h('span', { class: 'week-hit' }, has && hitRate(s) != null ? pct(hitRate(s)) : '–'),
            h('span', { class: 'week-tip', 'aria-hidden': 'true' }, text),
          );
        }),
      ),
    );
  };
  return h(
    'section',
    { class: 'panel week-panel' },
    h('div', { class: 'week-head' }, h('h3', {}, 'Últimos 7 días'), h('div', { class: 'segmented', role: 'group', 'aria-label': 'Método' }, METHODS.map(([id, name]) => h('button', { class: id === method ? 'active' : '', 'aria-pressed': String(id === method), onclick: () => app.setPickMethod(id) }, name)))),
    h('p', { class: 'note' }, 'Ganancia de cada día en unidades (1 u por apuesta) y, debajo de la fecha, el porcentaje de aciertos.'),
    h('div', { class: 'week-charts' }, MAIN_LEVELS.map(chart)),
  );
}
