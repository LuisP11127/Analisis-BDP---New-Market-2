// Pestaña "Selector" (entre Análisis e Historial) y el bloque del Selector al final de la
// pestaña Análisis. Cinco secciones por separado (General, Por línea, Analista, Jugadores y
// Jugadores con los últimos 5 partidos), cada una con sus
// totales (las elegidas tal cual y las inversas aparte; en Analista, lo que la IA dijo
// apostar y no apostar), las reglas que salen hoy de Core y su historial por día.
import { lineLabel, sideName } from '../core.js';
import { HIGHLIGHT_KINDS, HIGHLIGHT_NAMES, HIGHLIGHT_SINCE, hitRate, isHighlight, isPlayerSection, roi, SELECTOR_SECTIONS, selectorKinds, selectorStats, selectorStatus, totals } from '../history.js';
import { ANALYST_MIN_ODDS, ANALYST_TOP } from '../analista.js';
import { BOOKMAKERS } from '../analysis/picks.js';
import { HIGH, LOW, MIN_RESOLVED, PL_HIGH, PL_LOW, playerRulesFromCore, RECENT_MIN, RECENT_WEIGHTS, rulesFromCore } from '../selector.js';
import { sportOf } from '../sports.js';
import { fmtDay, fmtTime, h, pct } from '../util.js';

const STATUS = { won: 'Ganada', lost: 'Perdida', void: 'Nula', pending: 'Pendiente', half_won: 'Medio ganada', half_lost: 'Medio perdida' };
const SPORT_ORDER = ['football', 'basketball', 'baseball'];
const METHOD_TAG = { estadistico: 'Est.', red_neuronal: 'Red' };

const money = (x) => h('span', { class: x > 0 ? 'pos' : x < 0 ? 'neg' : '' }, `${x > 0 ? '+' : ''}${x.toFixed(2)} u`);
const pill = (status) => h('span', { class: `status-pill ${status}` }, STATUS[status] || status);
const frac = ([won, res] = [0, 0]) => `${res ? Math.round((won * 100) / res) : 0}% (${won}/${res})`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const SHORT_NOTE = `Elige, de los picks de cada análisis, los lados de cada liga y tipo de mercado que en Core llevan ${HIGH}% o más ("Elegir") o ${LOW}% o menos ("Elegir inversa": acierta si la original pierde).`;
const RULES_NOTE = `Con todo Core (todos los días y los tres deportes, los % de "Por liga"): si un mercado de una liga tiene al menos ${MIN_RESOLVED} resueltas y ${HIGH}% o más, se elige su lado con mayor % (y el otro si también llega); si no llega, se elige un lado que solo tenga ${MIN_RESOLVED} resueltas y ${HIGH}% o más. Con ${LOW}% o menos, lo mismo al revés: "Elegir inversa" (se muestra la apuesta original; acierta si la original pierde). Por línea: de lo elegido en General, la línea de ese lado con mayor % (la de menor % en las inversas), sin mínimo; con empate, sin línea. Solo los picks del análisis (todos los niveles, también Baja), sin "Con valor", combinadas, Ganador ni Ambos anotan en el primer tiempo.`;

const PL_SHORT = `Elige, de los picks de jugador de cada análisis, los lados de cada jugador y estadística que en Core (Jugadores, solo picks) llevan ${PL_HIGH}% o más ("Elegir") o ${PL_LOW}% o menos ("Elegir inversa"), solo en una línea más exigente que las de su historial.`;
const PL_RULES = `Con Core → Jugadores, solo picks, todos los días: si un lado (Más o Menos) de un jugador en una estadística tiene al menos ${MIN_RESOLVED} resueltas y ${PL_HIGH}% o más, se elige ese lado solo en una línea igual o más alta que la más alta de su historial a Menos, o igual o más baja que la más baja a Más. Con ${PL_LOW}% o menos, "Elegir inversa": el pick de hoy de ese lado en una línea que favorezca al contrario (por ejemplo, Menos con 17% → el Menos de hoy en la línea más baja de su historial o menos, que se cuenta como Más). Una línea sola con ${MIN_RESOLVED} resueltas o más que llega a esos % también vale, con esa línea de referencia.`;
const RECENT_NOTE = ` Últimos 5: además, que haya cumplido lo que se apuesta en sus últimos 5 partidos con dato, con más peso los recientes (${RECENT_WEIGHTS.join(', ')}): al menos ${RECENT_MIN} de ${RECENT_WEIGHTS.reduce((a, b) => a + b, 0)}, que es 3/5 del peso.`;
const AN_SHORT = `Las ${ANALYST_TOP} mejores apuestas del día según el modelo (fútbol y básquet, cuota de ${ANALYST_MIN_ODDS} o más) y, para cada una, una IA (Gemini) busca el contexto en internet y dice Apostar o No apostar. Las dos se liquidan: si las de "No apostar" aciertan igual que las de "Apostar", la IA no está filtrando nada.`;
const AN_RULES = `Corre después de cada análisis, con la clave de Gemini de ⚙ Ajustes. Filtro: los picks del análisis (fútbol y, en básquet, solo las directas) con cuota de ${ANALYST_MIN_ODDS} o más, sin Ganador ni Ambos anotan en el primer tiempo, de partidos que no empezaron; las ${ANALYST_TOP} del día con mayor % del modelo (el promedio de los métodos que las mandaron). Por partido, la IA investiga con búsqueda en Google (bajas, alineaciones, rotaciones, motivación, clima, árbitro, cuotas) y después decide cada apuesta con nuestros números, lo encontrado y cómo le fue antes a sus veredictos (memoria). Un "Apostar" sin fuentes se guarda como "No apostar". Usa el nivel gratuito de Gemini: si un modelo se queda sin cupo del día, pasa al siguiente.`;
const shortNote = (id) => (id === 'analista' ? AN_SHORT : isPlayerSection(id) ? PL_SHORT + (id === 'jugadores5' ? ' Además, sus últimos 5 partidos con más peso los recientes.' : '') : SHORT_NOTE);
const rulesNote = (id) => (id === 'analista' ? AN_RULES : isPlayerSection(id) ? PL_RULES + RECENT_NOTE : RULES_NOTE);
const fmtLine = (x) => String(x).replace('.', ',');

// Etiqueta de lo que se apuesta: "Elegir" o "Elegir inversa".
const kindTag = (b) => h('span', { class: `sel-tag${b.inv ? ' inv' : ''}` }, b.inv ? 'Elegir inversa' : 'Elegir');

// Por qué la eligió: "Mercado 68% (28/41) · Sí 78% (21/27) · línea 3.5: 83% (5/6)".
function reason(b) {
  const r = b.rule || {};
  if (r.ref != null) {
    // Jugadores: el lado (todas las líneas o una sola) y la línea de referencia; los últimos 5.
    const bet = b.inv ? (b.sel === 'under' ? 'over' : 'under') : b.sel;
    const where = r.why === 'linea' ? ` en la línea ${fmtLine(r.line)}` : ' (todas las líneas)';
    const ref = `línea ${bet === 'under' ? 'igual o más alta que' : 'igual o más baja que'} ${fmtLine(r.ref)}`;
    return h('div', { class: 'note sel-reason' }, `${sideName(b.sel)} ${frac(r.s)}${where} · ${ref}`, recentLine(b));
  }
  const parts = [`Mercado ${frac(r.m)}`, `${sideName(b.sel)} ${frac(r.s)}`, r.l ? `línea ${lineLabel(b.market, r.line)}: ${frac(r.l)}` : null, r.why === 'lado' ? 'por el lado' : 'por el mercado'];
  return h('div', { class: 'note sel-reason' }, parts.filter(Boolean).join(' · '));
}

// Últimos 5 partidos frente a la línea, del más reciente al más antiguo, con lo que suma.
function recentLine(b) {
  if (!Array.isArray(b.last5)) return null;
  if (!b.last5.length) return h('div', { class: 'sel-recent' }, 'Últimos 5: sin datos');
  const hits = b.recent?.hits || [];
  return h(
    'div',
    { class: 'sel-recent' },
    'Últimos 5: ',
    b.last5.map((v, i) => h('span', { class: `sel-game ${hits[i] ? 'ok' : 'err'}`, title: hits[i] ? 'Cumplió' : 'No cumplió' }, fmtLine(v))),
    b.recent ? h('span', { class: `note${b.recent.ok ? ' pos' : ''}` }, ` ${b.recent.score}/${RECENT_WEIGHTS.reduce((a, x) => a + x, 0)}${b.last5.length < RECENT_WEIGHTS.length ? ` (solo ${b.last5.length} partidos)` : ''}`) : null,
  );
}

// Enlace solo a direcciones web (las fuentes vienen de la búsqueda de Google).
const safeUrl = (u) => (/^https?:\/\//i.test(String(u)) ? String(u) : null);

// Una apuesta del Analista: resultado, veredicto de la IA, su % y el del modelo, el resumen
// y, al desplegar, los motivos y las fuentes.
function analystLine(b, { status = true } = {}) {
  const ia = b.ia || {};
  const yes = ia.veredicto === 'apostar';
  const odds = Number.isFinite(b.odds) ? `@ ${b.odds.toFixed(2)} ${BOOKMAKERS[b.source] || b.source || ''}` : '';
  const probs = [Number.isFinite(ia.prob) ? `IA ${pct(ia.prob)}` : null, Number.isFinite(b.an?.score) ? `modelo ${pct(b.an.score)}` : null, Number.isFinite(b.odds) ? `casa ${pct(1 / b.odds)}` : null].filter(Boolean).join(' · ');
  const list = (title, items) => (items?.length ? h('div', {}, h('b', {}, title), h('ul', {}, items.map((x) => h('li', {}, x)))) : null);
  const sources = (ia.fuentes || []).map((f) => (safeUrl(f.url) ? h('li', {}, h('a', { href: safeUrl(f.url), target: '_blank', rel: 'noopener noreferrer' }, f.title || f.url)) : null)).filter(Boolean);
  return h(
    'li',
    { class: 'sel-bet' },
    h('div', { class: 'sel-main' }, status ? pill(selectorStatus(b)) : null, h('span', { class: `sel-tag${yes ? '' : ' no'}` }, yes ? 'Apostar' : 'No apostar'), h('b', {}, b.label), (b.from || []).map((m) => h('span', { class: `method-tag ${m}` }, METHOD_TAG[m] || m))),
    h('div', { class: 'note' }, `${b.match || ''}${b.start ? ` ${fmtTime(b.start)}` : ''} ${odds}`, probs ? ` · ${probs}` : ''),
    ia.resumen ? h('div', { class: 'note sel-reason' }, ia.resumen) : null,
    ia.sinFuentes ? h('div', { class: 'note' }, 'La IA dijo apostar, pero la búsqueda no trajo fuentes: queda como No apostar.') : null,
    ia.a_favor?.length || ia.en_contra?.length || sources.length
      ? h('details', { class: 'ai-detail' }, h('summary', {}, 'Motivos y fuentes'), list('A favor', ia.a_favor), list('En contra', ia.en_contra), sources.length ? h('div', {}, h('b', {}, 'Fuentes'), h('ul', { class: 'ai-sources' }, sources)) : null)
      : null,
  );
}

// Una apuesta del Selector: resultado de lo que se apuesta, etiqueta, la original con su
// cuota (y la de la inversa) y la regla que la eligió.
function betLine(b, { status = true, stars = false } = {}) {
  if (b.ia) return analystLine(b, { status });
  const odds = Number.isFinite(b.odds) ? `@ ${b.odds.toFixed(2)} ${BOOKMAKERS[b.source] || b.source || ''}` : '';
  const inv = b.inv ? (Number.isFinite(b.invOdds) ? ` · inversa @ ${b.invOdds.toFixed(2)} Apuesta Total` : ' · sin cuota del otro lado: cuenta en aciertos, no en ganancia') : '';
  const original = b.inv && b.status !== 'pending' ? ` · la original: ${STATUS[b.status] || b.status}` : null;
  return h(
    'li',
    { class: `sel-bet${stars && isHighlight(b) ? ' star' : ''}` },
    h('div', { class: 'sel-main' }, status ? pill(selectorStatus(b)) : null, kindTag(b), h('b', {}, b.label), (b.from || []).map((m) => h('span', { class: `method-tag ${m}` }, METHOD_TAG[m] || m))),
    h('div', { class: 'note' }, `${b.match || ''}${b.start ? ` ${fmtTime(b.start)}` : ''} ${odds}${inv}`, original),
    reason(b),
  );
}

// Lista de un grupo. En jugadores (stars), primero las destacadas, con color, y después las
// demás, cada parte con sus aciertos.
function betList(list, opts) {
  const bets = [...list].sort((a, b) => (a.start || 0) - (b.start || 0) || String(a.label).localeCompare(String(b.label), 'es'));
  const ul = (part) => h('ul', { class: 'leg-list' }, part.map((b) => betLine(b, opts)));
  if (!opts?.stars || !bets.some(isHighlight)) return ul(bets);
  const s = selectorStats(bets, 'jugadores');
  return HIGHLIGHT_KINDS.map(([id, name]) => {
    const part = bets.filter((b) => isHighlight(b) === (id === 'destacadas'));
    return part.length ? h('div', { class: `sel-part ${id}` }, h('div', { class: 'sel-part-head' }, chips(name, s[id])), ul(part)) : null;
  });
}

// Apuestas por deporte y liga (un bloque por liga, abierto).
function betGroups(bets, opts) {
  const groups = new Map();
  for (const b of bets) {
    const k = `${b.sport}|${b.country}|${b.league}`;
    if (!groups.has(k)) groups.set(k, { sport: b.sport, country: b.country, league: b.league, bets: [] });
    groups.get(k).bets.push(b);
  }
  const rank = (sp) => (SPORT_ORDER.includes(sp) ? SPORT_ORDER.indexOf(sp) : SPORT_ORDER.length);
  return [...groups.values()]
    .sort((a, b) => rank(a.sport) - rank(b.sport) || a.league.localeCompare(b.league, 'es'))
    .map((g) =>
      h(
        'div',
        { class: 'sel-group' },
        h('div', { class: 'fold-sub' }, `${sportOf(g.sport).icon} ${g.league || 'Sin liga'}`, g.country ? h('span', { class: 'note' }, ` · ${g.country}`) : null),
        betList(g.bets, opts),
      ),
    );
}

// Acertadas/resueltas, % y ganancia de un grupo, en chips.
function chips(name, s) {
  const res = s.won + s.lost;
  if (!s.n) return null;
  return h(
    'span',
    { class: 'day-line' },
    h('b', {}, name),
    res ? h('span', { class: s.won >= s.lost ? 'chip ok' : 'chip err', title: 'Acertadas de las resueltas' }, `${s.won}/${res} · ${pct(s.won / res)}`) : h('span', { class: 'chip' }, plural(s.n, 'apuesta', 'apuestas')),
    s.pending ? h('span', { class: 'chip' }, `${s.pending} ${s.pending === 1 ? 'pendiente' : 'pendientes'}`) : null,
    s.staked ? money(s.profit) : null,
  );
}

function statsTable(rows) {
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'num hide-sm' }, 'Apuestas'), h('th', { class: 'num' }, 'Resueltas'), h('th', { class: 'num' }, 'Aciertos'), h('th', { class: 'num' }, 'Ganancia'), h('th', { class: 'num' }, 'ROI'), h('th', { class: 'num hide-sm' }, 'Pendientes'))),
      h(
        'tbody',
        {},
        rows.map(([name, s, cls = '']) => {
          const hr = hitRate(s);
          const r = roi(s);
          return h(
            'tr',
            { class: cls },
            h('td', {}, name),
            h('td', { class: 'num hide-sm' }, `${s.n}`),
            h('td', { class: 'num' }, `${s.won + s.lost}`),
            h('td', { class: 'num' }, hr == null ? '–' : pct(hr)),
            h('td', { class: 'num' }, s.staked ? money(s.profit) : '–'),
            h('td', { class: `num ${r > 0 ? 'pos' : r < 0 ? 'neg' : ''}`.trim() }, r == null ? '–' : `${r > 0 ? '+' : ''}${Math.round(r * 100)}%`),
            h('td', { class: 'num hide-sm' }, `${s.pending}`),
          );
        }),
      ),
    ),
  );
}

// Reglas de hoy de una sección (General: todas; Por línea: las que tienen línea).
function rulesPanel(app, section) {
  const c = app.state.core;
  const el = h('details', { class: 'fold sel-rules', open: app.state.selector.rulesOpen || false });
  el.addEventListener('toggle', () => {
    if (el.open === Boolean(app.state.selector.rulesOpen)) return;
    if (el.open && !c.days) app.loadCore();
    app.setSelector({ rulesOpen: el.open });
  });
  el.append(h('summary', {}, h('span', { class: 'fold-name' }, h('b', {}, 'Reglas de hoy'), h('span', { class: 'note' }, ' · con lo que hay en Core ahora'))));
  if (!el.open) return el;
  if (!c.days) {
    app.loadCore();
    el.append(h('p', { class: 'note' }, c.progress || 'Leyendo Core…'));
    return el;
  }
  if (isPlayerSection(section)) {
    el.append(playerRulesTable(c.days));
    return el;
  }
  const rules = rulesFromCore(c.days).filter((r) => section === 'general' || r.line != null);
  if (!rules.length) {
    el.append(h('p', { class: 'note' }, 'Ninguna liga cumple las reglas con lo que hay en Core.'));
    return el;
  }
  const rank = (sp) => (SPORT_ORDER.includes(sp) ? SPORT_ORDER.indexOf(sp) : SPORT_ORDER.length);
  rules.sort((a, b) => rank(a.sport) - rank(b.sport) || a.league.localeCompare(b.league, 'es') || a.typeName.localeCompare(b.typeName, 'es'));
  el.append(
    h('p', { class: 'note' }, `${plural(rules.length, 'regla', 'reglas')}: ${rules.filter((r) => !r.inverse).length} para elegir y ${rules.filter((r) => r.inverse).length} inversas. Cambian a medida que se liquidan las apuestas.`),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        { class: 'core-table sel-rules-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Liga'), h('th', {}, 'Mercado'), h('th', {}, 'Lado'), h('th', {}, ''), h('th', { class: 'num vsep' }, 'Mercado'), h('th', { class: 'num' }, 'Lado'), section === 'linea' ? h('th', { class: 'num vsep' }, 'Línea') : null)),
        h(
          'tbody',
          {},
          rules.map((r) =>
            h(
              'tr',
              {},
              h('td', {}, `${sportOf(r.sport).icon} ${r.league}`, h('span', { class: 'note league-country' }, r.country)),
              h('td', {}, r.typeName),
              h('td', {}, sideName(r.sel)),
              h('td', {}, kindTag({ inv: r.inverse }), h('span', { class: 'note' }, r.why === 'lado' ? ' por el lado' : ' por el mercado')),
              h('td', { class: 'num vsep' }, frac(r.market)),
              h('td', { class: 'num' }, frac(r.side)),
              section === 'linea' ? h('td', { class: 'num vsep' }, `${lineLabel(r.type.split('|')[1], r.line)}: ${frac(r.lineStats)}`) : null,
            ),
          ),
        ),
      ),
    ),
  );
  return el;
}

// Reglas de jugadores de hoy: jugador, estadística, lado, si es inversa, su % y la línea de referencia.
function playerRulesTable(days) {
  const rules = playerRulesFromCore(days).sort((a, b) => a.player.localeCompare(b.player, 'es') || a.typeName.localeCompare(b.typeName, 'es') || a.sel.localeCompare(b.sel));
  if (!rules.length) return h('p', { class: 'note' }, 'Ningún jugador cumple las reglas con lo que hay en Core.');
  return [
    h('p', { class: 'note' }, `${plural(rules.length, 'regla', 'reglas')}: ${rules.filter((r) => !r.inverse).length} para elegir y ${rules.filter((r) => r.inverse).length} inversas. Cambian a medida que se liquidan las apuestas.`),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        { class: 'core-table sel-rules-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Jugador'), h('th', {}, 'Estadística'), h('th', {}, 'Lado'), h('th', {}, ''), h('th', { class: 'num vsep' }, '%'), h('th', { class: 'num vsep' }, 'Línea de hoy'))),
        h(
          'tbody',
          {},
          rules.map((r) => {
            const bet = r.inverse ? (r.sel === 'under' ? 'over' : 'under') : r.sel;
            return h(
              'tr',
              {},
              h('td', {}, `${sportOf(r.sport).icon} ${r.player}`, r.team ? h('span', { class: 'note league-country' }, r.team) : null),
              h('td', {}, r.typeName.replace(/^Jugador:\s*/, '')),
              h('td', {}, sideName(r.sel)),
              h('td', {}, kindTag({ inv: r.inverse })),
              h('td', { class: 'num vsep' }, frac(r.stats), h('span', { class: 'note' }, r.why === 'linea' ? ` en ${fmtLine(r.line)}` : ' en todas')),
              h('td', { class: 'num vsep' }, `${sideName(r.sel)} ${bet === 'under' ? '≥' : '≤'} ${fmtLine(r.ref)}`),
            );
          }),
        ),
      ),
    ),
  ];
}

// Qué son las destacadas y cómo van desde que se marcaron (los días de antes sirvieron para
// elegirlas, así que no prueban nada).
function highlightNote(index, section) {
  const s = totals(index, { from: HIGHLIGHT_SINCE }).selector[section].destacadas;
  const res = s.won + s.lost;
  const r = roi(s);
  const now = res ? `${s.won}/${res} (${pct(s.won / res)}${r == null ? '' : `, ROI ${r > 0 ? '+' : ''}${Math.round(r * 100)}%`})` : 'todavía sin resueltas';
  return h('p', { class: 'note sel-star-note' }, `★ Destacadas: ${HIGHLIGHT_NAMES}. Se eligieron con los resultados hasta el 22/12; desde el 23/12: `, h('b', {}, now), '.');
}

export function renderSelector(root, app) {
  const { state } = app;
  const sel = state.selector;
  root.replaceChildren();
  if (!state.index) {
    root.append(h('p', { class: 'note' }, state.indexError ? `No se pudo leer el historial: ${state.indexError}` : 'Cargando el historial…'));
    return;
  }
  const section = sel.section;
  const KINDS = selectorKinds(section);
  const t = totals(state.index).selector[section];
  const stars = isPlayerSection(section);
  const all = { ...t[KINDS[0][0]] };
  for (const k of Object.keys(all)) all[k] += t[KINDS[1][0]][k] || 0;
  root.append(
    h('div', { class: 'segmented wide sel-sections', role: 'group', 'aria-label': 'Sección' }, SELECTOR_SECTIONS.map(([id, name]) => h('button', { class: id === section ? 'active' : '', 'aria-pressed': String(id === section), onclick: () => app.setSelector({ section: id }) }, name))),
    h(
      'div',
      { class: 'panel' },
      h('h3', {}, `Selector: ${SELECTOR_SECTIONS.find(([id]) => id === section)?.[1] || section}`),
      h('p', { class: 'note' }, shortNote(section), section === 'analista' ? ' A 1 u cada una, a la cuota del pick.' : ' A 1 u cada una; las inversas, a la cuota del lado contrario en Apuesta Total al momento del análisis (sin ella, cuentan en los aciertos y no en la ganancia).'),
      h('details', { class: 'fold sel-how' }, h('summary', {}, h('span', { class: 'fold-name' }, 'Cómo elige')), h('p', { class: 'note' }, rulesNote(section))),
      statsTable([...KINDS.map(([id, name]) => [name, t[id]]), ['Total', all, 'total'], ...(stars ? HIGHLIGHT_KINDS.map(([id, name]) => [name, t[id], id === 'destacadas' ? 'star' : '']) : [])]),
      stars ? highlightNote(state.index, section) : null,
      section === 'analista' ? analystLive(app) : rulesPanel(app, section),
    ),
  );
  const dates = Object.keys(state.index.days || {})
    .filter((d) => Object.values(state.index.days[d].selector?.[section] || {}).some((x) => x?.n))
    .sort()
    .reverse();
  if (!dates.length) {
    root.append(h('div', { class: 'empty' }, `Todavía no hay apuestas del Selector en ${SELECTOR_SECTIONS.find(([id]) => id === section)?.[1] || section}: se eligen y se guardan con cada análisis individual o Doble Análisis.`));
    return;
  }
  for (const date of dates) {
    const s = state.index.days[date].selector[section];
    const open = sel.open.has(date);
    const box = h(
      'div',
      { class: 'day' },
      h('button', { class: 'day-head', onclick: () => app.toggleSelectorDay(date) }, h('span', { class: 'date' }, fmtDay(date)), h('span', { class: 'day-lines' }, [...KINDS, ...(stars ? [HIGHLIGHT_KINDS[0]] : [])].map(([id, name]) => chips(name, s[id] || {})))),
    );
    if (open) {
      const day = state.dayCache.get(date);
      const bets = day?.selector?.[section] || [];
      box.append(
        h(
          'div',
          { class: 'day-body' },
          !state.dayCache.has(date) ? h('div', { class: 'note' }, 'Cargando…') : bets.length ? betGroups(bets, { stars }) : h('div', { class: 'note' }, 'No se encontró el detalle de este día.'),
        ),
      );
    }
    root.append(box);
  }
}

// Estado del Analista del último análisis: avance, veredictos que van saliendo, errores y
// el botón para volver a intentar (las ya analizadas ese día no se repiten).
function analystLive(app, { block = false } = {}) {
  const st = app.state.analista;
  if (!st || st.status === 'idle') return block ? h('p', { class: 'note' }, 'El Analista corre después de cada análisis.') : null;
  const retry = st.results && st.status !== 'running' ? h('button', { class: 'btn small', onclick: () => app.runAnalista(st.results) }, 'Analizar con IA de nuevo') : null;
  if (st.status === 'sin-clave') return h('div', { class: 'ai-live' }, h('p', { class: 'note' }, 'Falta la clave de Gemini: pégala en ⚙ Ajustes y vuelve a intentar.'), retry);
  const head =
    st.status === 'running'
      ? `Analista trabajando (${st.date}): ${st.done}/${st.total}${st.match ? ` · ${st.match}` : ''}`
      : st.status === 'error'
        ? `El Analista falló: ${st.error}`
        : `Analista del ${st.date}: ${st.items.length} ${st.items.length === 1 ? 'apuesta analizada' : 'apuestas analizadas'}${st.match && !st.items.length ? ` · ${st.match}` : ''}`;
  return h(
    'div',
    { class: 'ai-live' },
    h('p', { class: `note${st.status === 'error' ? ' err' : ''}` }, head),
    st.items.length ? betGroups(st.items, { status: false }) : null,
    st.errors?.length ? h('details', { class: 'ai-detail' }, h('summary', {}, `${st.errors.length} sin analizar`), h('ul', {}, st.errors.map((e) => h('li', {}, `${e.match}${e.label ? ` · ${e.label}` : ''}: ${e.error}`)))) : null,
    retry,
  );
}

// Bloque del Selector al final de la pestaña Análisis: lo que eligió en el último análisis.
const EMPTY = {
  general: 'Ningún pick de este análisis cumple las reglas.',
  linea: 'Ninguna de las elegidas es de la mejor línea de su lado.',
  jugadores: 'Ningún pick de jugador de este análisis cumple las reglas (o su línea no es más exigente que las de su historial).',
  jugadores5: 'Ninguno de los elegidos en Jugadores cumplió en sus últimos 5 partidos.',
};

export function selectorBlock(app) {
  const run = app.state.selector.run;
  if (!run) return null;
  const body = run.error
    ? [h('p', { class: 'note' }, `No se pudo armar el Selector: ${run.error}`)]
    : SELECTOR_SECTIONS.map(([id, name]) => {
        if (id === 'analista') return h('div', { class: 'sel-section ai-section' }, h('h4', {}, name), analystLive(app, { block: true }));
        const bets = run[id] || [];
        const s = selectorStats(bets);
        return h(
          'div',
          { class: 'sel-section' },
          h('h4', {}, name, h('span', { class: 'note' }, ` · ${s.elegir.n} para elegir y ${plural(s.inversa.n, 'inversa', 'inversas')}`)),
          bets.length ? betGroups(bets, { status: false, stars: isPlayerSection(id) }) : h('p', { class: 'note' }, EMPTY[id] || 'Ningún pick de este análisis cumple las reglas.'),
        );
      });
  return h(
    'div',
    { class: 'panel selector-block' },
    h('h3', {}, 'Selector'),
    h('p', { class: 'note' }, run.error ? '' : `${plural(run.rules || 0, 'regla', 'reglas')} de ligas y ${plural(run.plRules || 0, 'regla', 'reglas')} de jugadores con todo Core. `, SHORT_NOTE, ' Jugadores: lo mismo por jugador y estadística, en una línea más exigente que las de su historial. Se guarda en la pestaña Selector, con las reglas y cómo elige.'),
    body,
  );
}
