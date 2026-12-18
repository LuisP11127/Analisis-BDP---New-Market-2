// Pestaña "Análisis": el último análisis estadístico y el último con red
// neuronal, comparados. Los partidos van por deporte y, dentro, por liga; cada
// partido muestra todos los mercados de la lista con su nivel de confianza
// (también Baja) o, si no se pudo apostar, el motivo; los de jugador van aparte;
// después, las combinadas.
import { MIN_SAMPLES } from '../analysis/neural.js';
import { NETWORKS } from '../analysis/networks.js';
import { BETANO_PAGES, BOOKMAKERS, DEFAULT_SETTINGS, isCalibrated, isPlayerMarket, LEVELS, marketInfo, MARKETS, MIN_LEVEL_ODDS, NO_LEVEL } from '../analysis/picks.js';
import { sportOf } from '../sports.js';
import { fmtDateTime, fmtTime, groupBy, h, pct } from '../util.js';
import { bySportAndLeague } from './grupos.js';
import { selectorBlock } from './selector.js';

const SOURCE_NAMES = { sofascore: 'Sofascore', flashscore: 'Flashscore', apuestatotal: 'Apuesta Total', betano: 'Betano', understat: 'Understat', jugadores: 'Jugadores', mlb: 'MLB', simulacion: 'Simulación' };
const UNITS = { simulacion: 'selecciones' };
const LEVEL_NAME = Object.fromEntries([...LEVELS, NO_LEVEL].map((l) => [l.id, l.name]));
const NO_LEVEL_TITLE = `Cuota menor a ${MIN_LEVEL_ODDS}: se muestra para saberlo, pero no tiene nivel de confianza ni cuenta en las estadísticas.`;
const TITLES = {
  simulacion: 'Primer tiempo del básquet: estimado simulando el partido con lo esperado del modelo',
  jugadores: 'Últimos partidos de cada jugador (ESPN en la NBA y la WNBA; Sofascore en las demás ligas) para los Más/Menos de jugador',
  mlb: 'Béisbol de la MLB: abridores con sus últimas aperturas, bullpen, estadio y clima (API oficial de la MLB)',
};
const MODE = { 'direct-api': 'directo', direct: 'directo', tab: 'pestaña', navigate: 'navegando' };
const PRICE_SHORT = { apuestatotal: 'AT', betano: 'Betano', sofascore: 'Sofascore' };

const TITLES_BY_METHOD = { estadistico: 'Análisis estadístico', red_neuronal: 'Análisis con red neuronal', red_unica: 'Análisis con RN All' };
export const methodTitle = (m) => TITLES_BY_METHOD[m] || TITLES_BY_METHOD.estadistico;
const BUTTON_OF = { estadistico: 'Análisis estadístico', red_neuronal: 'Análisis red neuronal', red_unica: 'Análisis RN All' };
const METHODS = [
  ['estadistico', 'Estadístico'],
  ['red_neuronal', 'Red neuronal'],
  ['red_unica', 'RN All'],
];

function sourceChip(id, s) {
  if (!s) return null;
  if (!s.ok) return h('span', { class: 'chip err', title: s.error || '' }, `${SOURCE_NAMES[id]}: error`);
  const extra = s.matched != null ? ` · ${s.matched} ${UNITS[id] || 'partidos'}` : s.mode ? ` · ${MODE[s.mode] || s.mode}` : '';
  let title = TITLES[id] || (s.published ? 'Cuotas publicadas por GitHub Actions (cada 3 horas)' : s.generated ? `Datos publicados el ${fmtDateTime(Date.parse(s.generated))}` : '');
  // Casas: cuántos mercados se leyeron y cuántos no se analizan (de jugador, de torneo...).
  const m = s.markets;
  if (m) {
    const parts = [[m.ok, 'analizados'], [m.player, 'de jugador'], [m.outright, 'de torneo'], [m.special, 'especiales sin datos'], [m.unknown, 'sin reconocer'], [m.empty, 'sin cuotas']].filter(([n]) => n);
    title = `Mercados: ${parts.map(([n, t]) => `${n} ${t}`).join(' · ')}${s.pages ? ` · páginas de partido abiertas: ${s.pages}` : ''}`;
  }
  // Por deporte (Betano): cuántos partidos trae su lista, cuántos se emparejaron y de qué ligas.
  const bySport = Object.entries(s.bySport || {}).map(([sport, x]) =>
    x.error ? `${sportOf(sport).name}: ${x.error}` : `${sportOf(sport).name}: ${x.matched} de ${x.of} emparejados (${x.listed} en su lista${x.leagues?.length ? `: ${x.leagues.join(', ')}` : ''})`,
  );
  if (bySport.length) title += `${title ? '\n' : ''}${bySport.join('\n')}`;
  if (s.partial?.length) title += `${title ? '\n' : ''}Con error: ${s.partial.join(' | ')}`;
  // Jugadores: cuántos llegaron con titular/suplente y con posición (si faltan en más de
  // la mitad, en amarillo: p. ej. una extensión desactualizada sin datos publicados).
  const info = id === 'jugadores' && s.info?.n ? s.info : null;
  const infoText = info ? ` · rol ${info.starts}/${info.n}` : '';
  if (info) title += `${title ? '\n' : ''}Jugadores con titular o suplente: ${info.starts} de ${info.n}; con posición: ${info.pos} de ${info.n}.`;
  // Partidos con cuotas sin los últimos partidos de algún equipo (sin modelo de equipo).
  const lost = s.missing?.length || 0;
  if (lost) title += `${title ? '\n' : ''}Sin últimos partidos (sin modelo de equipo):\n${s.missing.join('\n')}`;
  const warn = lost || (info && (info.starts * 2 < info.n || info.pos * 2 < info.n));
  return h('span', { class: `chip ${warn ? 'warn' : 'ok'}`, title }, `${SOURCE_NAMES[id]}${extra}${infoText}${lost ? ` · ${lost} sin últimos partidos` : ''}${s.published ? ' (publicadas)' : ''}`);
}

// Aviso visible (también en el celular, donde no hay "title"): partidos sin modelo de equipo.
function missingLastNote(s) {
  if (!s?.missing?.length) return null;
  return h(
    'details',
    { class: 'note warn-note' },
    h('summary', {}, `⚠ ${s.missing.length} ${s.missing.length === 1 ? 'partido quedó' : 'partidos quedaron'} sin los últimos partidos de los equipos: no tienen apuestas de equipo (ganador, hándicap, totales). Vuelve a analizarlos en unos minutos.`),
    h('ul', {}, s.missing.map((t) => h('li', {}, t))),
  );
}

const UNCALIBRATED_TITLE =
  'Mercado sin calibrar: su probabilidad solo se probó con líneas simuladas (la media reciente), más fáciles de ganar que las de la casa, y puede estar inflada. No llega a Alta ni entra en "Con valor" ni en las combinadas hasta calibrarlo con resultados reales.';

// Valor de una apuesta (probabilidad × cuota − 1): positivo, la cuota paga más de lo
// que dice la probabilidad; negativo, a la larga se pierde.
const valueTag = (ev) => (Number.isFinite(ev) ? h('span', { class: `value${ev < 0 ? ' neg' : ''}`, title: 'Probabilidad × cuota − 1' }, `${ev >= 0 ? '+' : '−'}${Math.abs(Math.round(ev * 100))}% de valor`) : null);

// Una fila por mercado: selección, cuota, probabilidad, valor, nivel y (al abrir) los
// datos. `value`: lista "Con valor" (se muestra también lo que cree la casa).
function marketRow(p, method, { value = false } = {}) {
  const others = Object.entries(p.prices || {})
    .filter(([src]) => src !== p.best.source)
    .map(([src, price]) => `${PRICE_SHORT[src] || src} ${price.toFixed(2)}`);
  const name = isPlayerMarket(p.market) ? 'Jugador' : marketInfo(p.sport, p.market)?.name || p.market;
  const nn = (method === 'red_neuronal' || method === 'red_unica') && Math.abs(p.p - p.pBase) >= 0.005;
  return h(
    'div',
    { class: `mrow ${p.level}` },
    h(
      'div',
      { class: 'mrow-head' },
      h('span', {}, name),
      isCalibrated(p.sport, p.market) ? null : h('span', { class: 'uncal', title: UNCALIBRATED_TITLE }, 'sin calibrar'),
      h('span', { class: `lvl-badge ${p.level}`, title: p.level === NO_LEVEL.id ? NO_LEVEL_TITLE : null }, LEVEL_NAME[p.level]),
    ),
    h(
      'div',
      { class: 'mrow-pick' },
      h('b', {}, p.label),
      h('span', { class: 'odds' }, p.best.price.toFixed(2)),
      h('span', { class: 'meta' }, BOOKMAKERS[p.best.source]),
      h('span', { class: 'prob' }, `Prob. ${pct(p.p)}`),
      valueTag(p.ev),
      value && p.pMarket != null ? h('span', { class: 'meta', title: 'Probabilidad según las cuotas, sin el margen de la casa' }, `la casa: ${pct(p.pMarket)}`) : null,
    ),
    h('div', { class: 'meter' }, h('span', { style: `width:${Math.round(p.p * 100)}%` })),
    nn ? h('div', { class: 'meta' }, `Estadístico ${pct(p.pBase)} → ${p.net || 'red'} ${pct(p.p)}`) : null,
    p.factors?.length || others.length
      ? h('details', {}, h('summary', {}, 'Datos'), h('ul', {}, [...(p.factors || []), ...(others.length ? [`Otras cuotas: ${others.join(' · ')}`] : [])].map((f) => h('li', {}, f))))
      : null,
  );
}

// Si de Betano no se leyó todo el partido, por qué: entonces no es que Betano no tenga
// la línea. Nada si se leyó su página (o el análisis es anterior a este dato).
// betano: cómo respondió Betano en el análisis ('ok', 'error' o 'no': sin la extensión).
function betanoNote(ev, betano) {
  if (betano === 'no') return 'Betano no se consultó: se lee solo con la extensión, en la PC.';
  if (betano === 'error') return 'Betano no respondió en este análisis.';
  if (ev?.betano === 'sin-partido') return 'Betano no tiene este partido en su lista (o no se pudo emparejar).';
  if (ev?.betano === 'lista')
    return `De Betano solo se leyeron sus mercados principales: no se abrió la página del partido (se abren hasta ${BETANO_PAGES} por análisis, primero los de básquet, y solo si está activado en ⚙ Ajustes).`;
  return null;
}

// Mercado de la lista sin apuesta en este partido, con el motivo.
function missingRow(m, ev, betano) {
  const note = betanoNote(ev, betano);
  const why = !Array.isArray(ev?.noData)
    ? 'Sin apuesta: sin línea .5 en las casas o sin datos suficientes.'
    : ev.noData.includes(m.market)
      ? 'Sin datos suficientes de los equipos para calcularlo.'
      : ev.wholeOnly?.includes(m.market)
        ? note
          ? `Apuesta Total solo tiene líneas enteras o asiáticas de este mercado (sin .5). ${note}`
          : 'Las casas solo tienen líneas enteras o asiáticas de este mercado (sin .5): no se apuesta.'
        : note
          ? `Apuesta Total no tiene una línea .5 de este mercado. ${note}`
          : 'Ni Apuesta Total ni Betano tienen una línea .5 de este mercado.';
  return h('div', { class: 'mrow missing' }, h('div', { class: 'mrow-head' }, h('span', {}, m.name), h('span', { class: 'lvl-badge none' }, 'Sin apuesta')), h('div', { class: 'meta' }, why));
}

// Tarjeta de un partido: los mercados de la lista en su orden (con su apuesta o,
// si se muestran todos, el motivo por el que no hay) y los de jugador, ordenados
// por probabilidad.
function matchCard(picks, ev, method, { all = false, marketsOff = [], value = false, betano = 'no' } = {}) {
  const team = new Map(picks.filter((p) => !isPlayerMarket(p.market)).map((p) => [p.market, p]));
  const players = picks.filter((p) => isPlayerMarket(p.market)).sort((a, b) => b.p - a.p);
  const list = MARKETS.filter((m) => m.sport === ev.sport && m.market !== 'OU.player' && !marketsOff.includes(m.id));
  const rows = list.map((m) => (team.has(m.market) ? marketRow(team.get(m.market), method, { value }) : all ? missingRow(m, ev, betano) : null));
  // Mercados guardados con otro nombre de lista (análisis antiguos): al final.
  const known = new Set(list.map((m) => m.market));
  const extra = [...team.values()].filter((p) => !known.has(p.market)).map((p) => marketRow(p, method, { value }));
  return h(
    'div',
    { class: 'match-card' },
    h('div', { class: 'meta' }, fmtTime(ev.start)),
    h('div', { class: 'teams' }, `${ev.home} vs ${ev.away}`),
    rows,
    extra,
    players.length ? [h('h4', {}, `Jugadores (${players.length})`), ...players.map((p) => marketRow(p, method, { value }))] : null,
  );
}

function comboCard(k, analysis) {
  const byKey = new Map(analysis.candidates.map((c) => [`${c.eventId}|${c.key}`, c]));
  return h(
    'div',
    { class: 'card combo' },
    h('div', { class: 'meta' }, `${BOOKMAKERS[k.source]} · objetivo cuota ${k.target}+`),
    h(
      'div',
      { class: 'nums' },
      h('span', { class: 'odds' }, k.odds.toFixed(2)),
      h('span', { class: 'prob' }, `Prob. estimada ${pct(k.p)}`),
      h('span', { class: 'meta' }, `${k.legs.length} selecciones`),
    ),
    h('div', { class: 'meter' }, h('span', { style: `width:${Math.round(k.p * 100)}%` })),
    h(
      'ol',
      {},
      k.legs.map((leg) => {
        const c = byKey.get(`${leg.eventId}|${leg.key}`);
        const ev = analysis.events[leg.eventId];
        return h('li', {}, `${ev ? `${ev.home} vs ${ev.away}` : ''}: `, h('b', {}, c?.label || leg.key), ` @ ${leg.price.toFixed(2)} (${pct(leg.p)})`);
      }),
    ),
  );
}

// Deporte que se ve: el elegido si el análisis tiene partidos de ese deporte; si
// no (p. ej. se eligió en el Historial o en otro análisis), todos.
export function viewSport(app, a) {
  const s = app.state.sportFilter || 'todos';
  return Object.values(a?.events || {}).some((e) => e.sport === s) ? s : 'todos';
}
// Combinadas con alguna selección del deporte (las selecciones recién hechas no
// guardan el deporte: sale del partido).
const combosOf = (a, sport, value = false) => ((value ? a.valueCombos : a.combos) || []).filter((k) => sport === 'todos' || k.legs.some((l) => (l.sport || a.events[l.eventId]?.sport) === sport));
// Apuestas que se ven con un filtro de nivel: las de ese nivel o, con "Con valor", las de esa lista.
const picksOf = (a, filter) => (filter === 'valor' ? a.valuePicks || [] : a.picks.filter((p) => filter === 'todos' || p.level === filter));

// Texto para copiar y compartir (WhatsApp, notas...): por deporte y liga, cada
// partido con sus mercados y su nivel.
export function analysisText(a, filter = 'todos', sport = 'todos') {
  const lines = [`${methodTitle(a.method)} · ${a.date}`];
  const value = filter === 'valor';
  if (value) lines[0] += ' · Con valor';
  const picks = picksOf(a, filter).filter((p) => sport === 'todos' || p.sport === sport);
  const byEvent = groupBy(picks, (p) => String(p.eventId));
  const events = [...byEvent.keys()].map((id) => ({ ...a.events[id], id, start: a.events[id]?.start ?? byEvent.get(id)[0].start, sport: a.events[id]?.sport || byEvent.get(id)[0].sport }));
  for (const g of bySportAndLeague(events)) {
    lines.push('', `${sportOf(g.sport).icon} ${sportOf(g.sport).name}`);
    for (const l of g.leagues) {
      lines.push(`— ${l.name}`);
      for (const ev of l.events) {
        lines.push(`${ev.home} vs ${ev.away} (${fmtTime(ev.start)})`);
        for (const p of byEvent.get(ev.id)) lines.push(`• ${p.label} @ ${p.best.price.toFixed(2)} ${BOOKMAKERS[p.best.source]} · ${pct(p.p)} (${value ? `${p.ev >= 0 ? '+' : '−'}${Math.abs(Math.round(p.ev * 100))}% de valor` : LEVEL_NAME[p.level]})`);
      }
    }
  }
  const combos = combosOf(a, sport, value);
  if (combos.length) {
    lines.push('', value ? 'Combinadas con valor' : 'Combinadas');
    const byKey = new Map(a.candidates.map((c) => [`${c.eventId}|${c.key}`, c]));
    for (const k of combos) {
      lines.push(`${BOOKMAKERS[k.source]} · cuota ${k.odds.toFixed(2)} · prob. ${pct(k.p)}`);
      for (const leg of k.legs) {
        const ev = a.events[leg.eventId];
        lines.push(`   - ${ev.home} vs ${ev.away}: ${byKey.get(`${leg.eventId}|${leg.key}`)?.label} @ ${leg.price.toFixed(2)}`);
      }
    }
  }
  return lines.join('\n');
}

// Cuántos picks de cada nivel y combinadas dio cada método hecho (dos o los tres), y
// cuántos coinciden.
function comparison(app) {
  const list = METHODS.map(([id, name]) => ({ id, name, a: app.state.analyses[id] })).filter((x) => x.a);
  if (list.length < 2) return null;
  const count = (a, level) => a.picks.filter((p) => p.level === level).length;
  const keys = (a) => new Set(a.picks.map((p) => `${p.eventId}|${p.key}`));
  const sets = list.map((x) => keys(x.a));
  const all = [...sets[0]].filter((k) => sets.every((s) => s.has(k))).length;
  const row = (name, f) => h('tr', {}, h('td', {}, name), list.map((x) => h('td', { class: 'num' }, f(x.a))));
  const sameRun = list.every((x) => x.a.run && x.a.run === list[0].a.run);
  const only = list.map((x, i) => `${[...sets[i]].filter((k) => sets.every((s, j) => j === i || !s.has(k))).length} solo en ${x.name.toLowerCase() === 'rn all' ? 'RN All' : `el ${x.name.toLowerCase()}`}`);
  const rn = app.state.analyses.red_neuronal?.network;
  const ru = app.state.analyses.red_unica?.network;
  return h(
    'div',
    { class: 'panel compare' },
    h('h3', {}, 'Comparación'),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, ''), list.map((x) => h('th', { class: 'num' }, x.name)))),
        h(
          'tbody',
          {},
          LEVELS.map((l) => row(l.name, (a) => count(a, l.id))),
          row('Combinadas', (a) => a.combos.length),
          list.every((x) => x.a.valuePicks) ? row('Con valor', (a) => a.valuePicks.length) : null,
          row('Partidos', (a) => Object.keys(a.events).length),
        ),
      ),
    ),
    h(
      'p',
      { class: 'note' },
      sameRun
        ? `Mismos partidos (${fmtDateTime(Date.parse(list[0].a.created))}). Coinciden ${all} picks en ${list.length === 2 ? 'los dos' : 'los tres'}; ${only.join('; ')}.`
        : `Hechos por separado: ${list.map((x) => `${x.name.toLowerCase() === 'rn all' ? 'RN All' : x.name.toLowerCase()} ${fmtDateTime(Date.parse(x.a.created))}`).join(', ')}.`,
      rn ? ` Redes especializadas que corrigen: ${rn.trained || 0} de ${rn.total || NETWORKS.length}; en los demás mercados la red neuronal da lo mismo que el estadístico.` : '',
      ru ? (ru.trained ? ' RN All corrige todos los mercados.' : ' RN All todavía no aprobó el examen: da lo mismo que el estadístico.') : '',
    ),
  );
}

function methodSwitch(app) {
  const { analyses, analysisView } = app.state;
  return h(
    'div',
    { class: 'segmented wide', role: 'group', 'aria-label': 'Análisis a mostrar' },
    METHODS.map(([id, name]) =>
      h(
        'button',
        { class: id === analysisView ? 'active' : '', title: analyses[id] ? `${analyses[id].picks.length} picks` : 'Sin hacer', onclick: () => app.setAnalysisView(id) },
        name,
        h('span', { class: 'n' }, analyses[id] ? ` ${analyses[id].picks.length}` : ' –'),
      ),
    ),
  );
}

export function renderAnalisis(root, app) {
  const { analyses, analysisView } = app.state;
  root.replaceChildren();
  if (!analyses.estadistico && !analyses.red_neuronal && !analyses.red_unica) {
    root.append(
      h(
        'div',
        { class: 'empty' },
        'Marca partidos o ligas en la pestaña Partidos y pulsa ',
        h('b', {}, 'Análisis estadístico'),
        ', ',
        h('b', {}, 'Análisis red neuronal'),
        ', ',
        h('b', {}, 'Análisis RN All'),
        ' o ',
        h('b', {}, 'Triple Análisis'),
        '. Cada uno se guarda por separado en el historial.',
      ),
    );
    return;
  }
  root.append(...[comparison(app), methodSwitch(app)].filter(Boolean));
  const a = analyses[analysisView];
  if (!a) {
    root.append(
      h(
        'div',
        { class: 'empty' },
        `Todavía no hiciste el ${methodTitle(analysisView).toLowerCase()} con estos partidos. Pulsa `,
        h('b', {}, BUTTON_OF[analysisView] || BUTTON_OF.estadistico),
        ' o ',
        h('b', {}, 'Triple Análisis'),
        '.',
      ),
    );
    return;
  }
  renderMethod(root, app, a);
  // Selector: lo que eligió de los picks del último análisis (individual o Triple Análisis).
  const block = selectorBlock(app);
  if (block) root.append(block);
}

// Filtro por nivel: Todos, Alta, Moderada-alta, Moderada o Baja (con cuántos hay de cada uno).
function levelFilter(app, a) {
  const current = app.state.levelFilter || 'todos';
  const s = a.settings;
  const ranges = { alta: `≥ ${pct(s.alta)}`, moderada_alta: `${pct(s.moderadaAlta)}–${pct(s.alta)}`, moderada: `${pct(s.moderada)}–${pct(s.moderadaAlta)}`, baja: `< ${pct(s.moderada)}` };
  const btn = (id, name, n, title) => h('button', { class: id === current ? 'active' : '', title, onclick: () => app.setLevelFilter(id) }, name, h('span', { class: 'n' }, ` ${n}`));
  // Cuenta solo los del deporte que se está viendo.
  const sport = viewSport(app, a);
  const picks = a.picks.filter((p) => sport === 'todos' || p.sport === sport);
  const valueMin = s.valueMin ?? DEFAULT_SETTINGS.valueMin;
  return h(
    'div',
    { class: 'segmented levels', role: 'group', 'aria-label': 'Nivel de confianza a mostrar' },
    btn('todos', 'Todos', picks.length, 'Todos los mercados'),
    LEVELS.map((l) => btn(l.id, l.name, picks.filter((p) => p.level === l.id).length, `Confianza ${l.name.toLowerCase()}: nota de acierto ${ranges[l.id]} (cuota sin margen, modelo y lado de la apuesta)`)),
    picks.some((p) => p.level === NO_LEVEL.id) ? btn(NO_LEVEL.id, NO_LEVEL.name, picks.filter((p) => p.level === NO_LEVEL.id).length, NO_LEVEL_TITLE) : null,
    a.valuePicks ? btn('valor', 'Con valor', a.valuePicks.filter((p) => sport === 'todos' || p.sport === sport).length, `La opción con más valor de cada mercado, si llega a ${pct(valueMin)} (probabilidad × cuota − 1)`) : null,
  );
}

// Filtro por deporte: Todos y cada deporte del análisis (con cuántos partidos tiene).
function sportFilter(app, a) {
  const current = viewSport(app, a);
  const events = Object.values(a.events || {});
  const sports = bySportAndLeague(events).map((g) => g.sport);
  const btn = (id, name, n) => h('button', { class: id === current ? 'active' : '', title: `${n} partidos`, onclick: () => app.setSportFilter(id) }, name, h('span', { class: 'n' }, ` ${n}`));
  return h(
    'div',
    { class: 'segmented levels sports', role: 'group', 'aria-label': 'Deporte a mostrar' },
    btn('todos', 'Todos', events.length),
    sports.map((id) => btn(id, `${sportOf(id).icon} ${sportOf(id).name}`, events.filter((e) => e.sport === id).length)),
  );
}

// Estado de las redes especializadas en un análisis con red neuronal (el resumen
// guardado con el análisis: las redes que había cuando se hizo).
function networksBanner(net) {
  if (!net?.nets) return h('div', { class: 'banner warn' }, 'Sin redes especializadas cargadas: las probabilidades son las del análisis estadístico.');
  const order = new Map(NETWORKS.map((n, i) => [n.id, i]));
  const trained = Object.keys(net.nets)
    .filter((id) => net.nets[id]?.trained)
    .sort((a, b) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size));
  const total = net.total || Object.keys(net.nets).length || NETWORKS.length;
  return h(
    'div',
    { class: `banner nets-banner${trained.length ? '' : ' warn'}` },
    `Redes especializadas que corrigen: ${trained.length} de ${total}`,
    trained.length
      ? ` (${trained.join(', ')}). En los demás mercados la probabilidad es la del análisis estadístico.`
      : `. Cada una necesita ${MIN_SAMPLES} resultados de su mercado y mejorar en partidos que no usó para entrenar; por ahora las probabilidades son las del análisis estadístico.`,
  );
}

// RN All: si su red aprobó el examen (corrige todos los mercados) o no (da lo del estadístico).
function uniqueBanner(net) {
  if (!net) return h('div', { class: 'banner warn' }, 'RN All sin cargar: las probabilidades son las del análisis estadístico.');
  return net.trained
    ? h('div', { class: 'banner nets-banner' }, 'RN All: una sola red neuronal para todos los mercados; aprobó el examen y corrige la probabilidad estadística.')
    : h('div', { class: 'banner warn' }, `RN All todavía no aprobó el examen (mejorar con al menos ${MIN_SAMPLES} apuestas de cuotas reales en partidos que no usó para entrenar): por ahora da las probabilidades del análisis estadístico.`);
}

function renderMethod(root, app, a) {
  const analyzed = Object.keys(a.events).length;
  const net = a.network;
  const summary = h(
    'div',
    { class: 'summary' },
    h('h2', {}, methodTitle(a.method)),
    h(
      'div',
      { class: 'row note' },
      `${analyzed} partidos analizados · ${a.picks.length} picks${a.valuePicks ? ` · ${a.valuePicks.length} con valor` : ''} · ${a.combos.length} combinadas · ${fmtDateTime(Date.parse(a.created))}`,
      a.skipped ? ` · ${a.skipped} omitidos (ya empezaron)` : '',
    ),
    h('div', { class: 'row' }, ['sofascore', 'flashscore', 'apuestatotal', 'betano', 'understat', 'jugadores', 'mlb', 'simulacion'].map((id) => sourceChip(id, a.sources[id]))),
    missingLastNote(a.sources.flashscore),
    levelFilter(app, a),
    sportFilter(app, a),
    a.method === 'red_neuronal' ? networksBanner(net) : a.method === 'red_unica' ? uniqueBanner(net) : null,
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'btn small', onclick: () => app.copyAnalysis() }, 'Copiar picks'),
      a.saved
        ? h('span', { class: 'chip ok' }, 'Guardado en el historial')
        : app.canSave() && a.candidates.length
          ? h('button', { class: 'btn small', onclick: () => app.saveAnalyses([a]) }, 'Guardar en historial')
          : h('span', { class: 'chip warn' }, 'Sin guardar'),
    ),
  );
  root.append(summary);

  if (!a.picks.length && !a.combos.length) {
    root.append(
      h(
        'div',
        { class: 'banner' },
        'No hubo mercados para mostrar. Solo se analiza la línea .5 más pareja de cada mercado de la lista (⚙ Ajustes), con cuota de Apuesta Total o Betano, y hacen falta al menos 4 partidos con datos de cada equipo (5 de cada jugador). Prueba con más partidos.',
      ),
    );
  }
  const s = a.settings;
  const filter = app.state.levelFilter === 'valor' && !a.valuePicks ? 'todos' : app.state.levelFilter || 'todos';
  const sport = viewSport(app, a);
  const all = filter === 'todos';
  const value = filter === 'valor';
  const shown = picksOf(a, filter);
  const byEvent = groupBy(shown, (p) => String(p.eventId));
  // Con "Todos" se ven todos los partidos analizados (también los que no tuvieron
  // ninguna apuesta); con un nivel, solo los que tienen mercados de ese nivel.
  const events = Object.entries(a.events || {})
    .map(([id, ev]) => ({ ...ev, id }))
    .filter((ev) => (sport === 'todos' || ev.sport === sport) && (all || byEvent.has(ev.id)));
  const groups = bySportAndLeague(events);
  // ¿Se consultó Betano en este análisis? (Sin la extensión, no.)
  const betano = a.sources?.betano ? (a.sources.betano.ok ? 'ok' : 'error') : 'no';
  const opts = { all, marketsOff: s.marketsOff || [], value, betano };
  if (value)
    root.append(
      h(
        'div',
        { class: 'banner' },
        `Con valor: de cada mercado, la opción que paga más de lo que dice su probabilidad (valor de ${pct(s.valueMin ?? DEFAULT_SETTINGS.valueMin)} o más). Puede ser el lado menos probable. Se sigue aparte en el Historial para ver si rinde mejor que los picks; "la casa" es la probabilidad según las cuotas, sin su margen.`,
      ),
    );
  root.append(
    groups.length
      ? h(
          'div',
          { class: 'sport-groups' },
          groups.map((g) =>
            h(
              'section',
              { class: 'sport-group' },
              h('h3', { class: 'grp-sport' }, `${sportOf(g.sport).icon} ${sportOf(g.sport).name}`, h('span', { class: 'note' }, ` ${g.leagues.reduce((n, l) => n + l.events.length, 0)} partidos`)),
              g.leagues.map((l) =>
                h(
                  'div',
                  { class: 'league-group' },
                  h('h4', { class: 'grp-league' }, l.name, h('span', { class: 'note' }, ` · ${l.events.length}`)),
                  h('div', { class: 'match-cards' }, l.events.map((ev) => matchCard(byEvent.get(ev.id) || [], ev, a.method, opts))),
                ),
              ),
            ),
          ),
        )
      : a.picks.length
        ? h('div', { class: 'note' }, value ? `Ningún mercado ${sport === 'todos' ? '' : `de ${sportOf(sport).name.toLowerCase()} `}llega al valor mínimo en este análisis.` : `Sin mercados ${all ? '' : `de nivel ${LEVEL_NAME[filter]?.toLowerCase()} `}${sport === 'todos' ? '' : `de ${sportOf(sport).name.toLowerCase()} `}en este análisis.`)
        : null,
  );
  root.append(
    h(
      'div',
      { class: 'level' },
      h('span', { class: 'bar', style: 'background:var(--nn)' }),
      h('h3', {}, value ? 'Combinadas con valor' : 'Combinadas'),
      h('span', { class: 'note' }, `cuota ${s.comboTargets.join(' y ')} o más${value ? ', solo con apuestas con valor en esa casa' : ''}`),
    ),
  );
  root.append(
    combosOf(a, sport, value).length
      ? h('div', { class: 'cards' }, combosOf(a, sport, value).map((k) => comboCard(k, a)))
      : h('div', { class: 'note' }, 'No se pudo armar una combinada: hacen falta más selecciones con cuota en la misma casa.'),
  );
  root.append(
    h(
      'p',
      { class: 'note' },
      'Las probabilidades salen de la estadística de los equipos (no de las cuotas) y son estimaciones, no garantías. Los mercados "sin calibrar" (hándicap de córners, córners del 1.er tiempo, remates, tiros al arco, jugadores y run line) solo se probaron con líneas simuladas: no llegan a Alta ni entran en "Con valor" ni en las combinadas. Una combinada de cuota 5 tiene, según el propio mercado, alrededor de 20% de probabilidad: la página busca la combinación con la mayor probabilidad estimada para esa cuota. Apuesta solo lo que estés dispuesto a perder.',
    ),
  );
}
