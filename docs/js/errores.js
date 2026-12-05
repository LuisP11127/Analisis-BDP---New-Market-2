// Pestaña "Errores de cuota": la línea más pareja de cada casa (la del análisis, con sus
// dos cuotas) frente a lo que dicen los datos del partido (pestaña Datos). Si el promedio
// de los últimos partidos queda lejos de la línea y lo confirma cuántas veces la pasó,
// la opción que favorecen los datos es un error de cuota. Sin interfaz.
//
// "Lejos" depende de cuánto varía cada mercado: la diferencia entre el promedio y la
// línea se mide en desviaciones de esos mismos partidos (un gol en los goles pesa lo
// que unos 8 puntos en el total del básquet).
//
// Los enfrentamientos entre ambos (o los partidos del jugador contra el rival de hoy)
// tienen que decir lo mismo: si hay al menos 3, su promedio también queda del lado del
// error y al menos la mitad pasó la línea hacia ese lado.
import * as D from './datos.js';
import { parseMarketId } from './analysis/catalog.js';
import { matchPlayer, positionOf } from './analysis/players.js';

// Estadística de la pestaña Datos de cada mercado (total del partido o hándicap).
const TEAM_STAT = {
  football: { OU: 'goals', 'OU.corners': 'corners', 'OU.cards': 'cards', 'OU.shots': 'shots', 'OU.shots_on': 'shots_on', 'OU.corners@h1': 'corners_h1', HCP: 'goals', 'HCP.corners': 'corners' },
  basketball: { OU: 'points', HCP: 'points' },
  baseball: { OU: 'runs', HCP: 'runs' },
};

// Exigencia: diferencia mínima (en desviaciones) y parte mínima de los partidos que
// pasaron la línea hacia ese lado.
export const LEVELS = {
  baja: { name: 'Baja', z: 0.25, hit: 0.55 },
  media: { name: 'Media', z: 0.4, hit: 0.6 },
  alta: { name: 'Alta', z: 0.6, hit: 0.7 },
};
// Partidos mínimos (en el hándicap, pares de partidos de uno y otro equipo).
const MIN_N = { total: 6, margin: 5 };
// Desviación mínima (con pocos partidos muy parecidos no se exagera la diferencia).
const MIN_SD = { total: 0.5, margin: 1 };
// Enfrentamientos mínimos para que cuenten (con menos, solo los últimos partidos).
const MIN_H2H = 3;

// Muestra de un mercado: { kind: 'total' | 'margin', values, stat, player }.
//  - total: el total del partido en los últimos `n` de cada equipo (todos, o el local
//    de local y la visita de visita), o lo del jugador en sus últimos `n`;
//  - margin (hándicap): diferencia del local en cada par (su partido i menos el i de
//    la visita), es decir, lo que suele sacar el local menos lo que suele sacar la visita.
export function sampleOf(data, sport, market, { n = 10, venue = 'all' } = {}) {
  const spec = parseMarketId(market);
  if (!data || !spec) return null;
  if (spec.t === 'OU' && /^pl_/.test(spec.stat)) {
    const player = matchPlayer(String(spec.n ?? ''), data.players || []);
    if (!player) return null;
    return { kind: 'total', values: D.playerSeries(D.playerGames(player, { n }), spec.stat).map((x) => x.value), stat: spec.stat, player: player.name, side: player.side, pos: positionOf(player.pos) };
  }
  const statId = TEAM_STAT[sport]?.[market];
  if (!statId || (spec.t !== 'OU' && spec.t !== 'HCP')) return null;
  const stat = D.statById(sport, statId);
  const home = D.pickMatches(data.home?.last, { n, venue: venue === 'split' ? 'home' : 'all' });
  const away = D.pickMatches(data.away?.last, { n, venue: venue === 'split' ? 'away' : 'all' });
  if (spec.t === 'OU') return { kind: 'total', values: [...D.seriesOf(home, stat, 'total'), ...D.seriesOf(away, stat, 'total')].map((x) => x.value), stat: statId };
  const margins = (list) => list.map((m) => stat.of(m)).filter(Boolean).map(([f, a]) => f - a);
  const mh = margins(home);
  const ma = margins(away);
  const k = Math.min(mh.length, ma.length);
  return { kind: 'margin', values: Array.from({ length: k }, (_, i) => mh[i] - ma[i]), stat: statId };
}

// Enfrentamientos: la misma estadística en los últimos `n` entre ambos (como en la
// pestaña Datos; en el hándicap, la diferencia del local de hoy en cada uno), o lo del
// jugador en todos sus partidos contra el rival de hoy. { kind, values } o null.
export function h2hSampleOf(data, sport, market, { n = 10 } = {}) {
  const spec = parseMarketId(market);
  if (!data || !spec) return null;
  if (spec.t === 'OU' && /^pl_/.test(spec.stat)) {
    const player = matchPlayer(String(spec.n ?? ''), data.players || []);
    const rival = player && data.abbr ? data.abbr[player.side === 'home' ? 1 : 0] : null;
    if (!rival) return null;
    return { kind: 'total', values: D.playerSeries(D.playerGames(player, { vs: rival }), spec.stat).map((x) => x.value) };
  }
  const statId = TEAM_STAT[sport]?.[market];
  if (!statId || (spec.t !== 'OU' && spec.t !== 'HCP')) return null;
  const stat = D.statById(sport, statId);
  const total = spec.t === 'OU';
  return { kind: total ? 'total' : 'margin', values: D.seriesOf((data.h2h || []).slice(0, n), stat, total ? 'total' : 'diff').map((x) => x.value) };
}

// Frente a la línea: { n, avg, sd, gap, z, up, down, upN, downN }. gap > 0 favorece
// Más (o al local en el hándicap, cuya línea es la del local: gana si diferencia +
// línea > 0); up/down: parte de los partidos que quedaron de cada lado.
export function evaluate(values, line, kind = 'total') {
  const xs = (values || []).filter(Number.isFinite);
  const n = xs.length;
  if (!n || !Number.isFinite(line)) return null;
  const avg = xs.reduce((s, x) => s + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((s, x) => s + (x - avg) ** 2, 0) / (n - 1)) : 0;
  const shift = kind === 'margin' ? line : -line;
  const gap = avg + shift;
  const upN = xs.filter((x) => x + shift > 0).length;
  const downN = xs.filter((x) => x + shift < 0).length;
  return { n, avg, sd, gap, z: gap / Math.max(sd, MIN_SD[kind] ?? 0.5), up: upN / n, down: downN / n, upN, downN };
}

// Líneas de un partido (las del análisis) agrupadas por mercado y línea, con la
// mejor cuota de cada opción: [{ market, line, sides: { over: oferta, under: ... } }].
export function lineGroups(lines = []) {
  const groups = new Map();
  for (const o of lines) {
    if (o.line == null || !Number.isFinite(o.price)) continue;
    const key = `${o.market}|${o.line}`;
    if (!groups.has(key)) groups.set(key, { market: o.market, line: o.line, sides: {} });
    const g = groups.get(key);
    if (!g.sides[o.sel] || o.price > g.sides[o.sel].price) g.sides[o.sel] = o;
  }
  return [...groups.values()];
}

// Filtro HCA (ventaja de localía) en el hándicap de básquet: un error a favor del local
// que da 4.5 puntos o más se descarta si su margen promedio, encogido al 65 %, no le
// deja al menos 3 puntos sobre la línea (avg: diferencia promedio del local, sin la línea).
// Lo usan los errores de cuota y el Modo A+ Ultra (la misma regla en los dos).
export const HCA_SHRINK = 0.65;
export const HCA_CUSHION = 3.0;
export function hcaBlocked(sport, market, sel, line, avg) {
  return sport === 'basketball' && market === 'HCP' && sel === 'home' && Number.isFinite(line) && line <= -4.5 && Number.isFinite(avg) && avg * HCA_SHRINK + line < HCA_CUSHION;
}

// Errores de cuota de un análisis: por partido y mercado, el más fuerte, del más
// fuerte al más débil (h2h: lo de los enfrentamientos, si hay al menos 3). dataOf(eventId) → datos del partido (expandMatchData) o null.
export function findErrors(analysis, dataOf, { n = 10, venue = 'all', level = 'media' } = {}) {
  const L = LEVELS[level] || LEVELS.media;
  const out = [];
  for (const [eventId, lines] of Object.entries(analysis?.lines || {})) {
    const ev = analysis.events?.[eventId];
    const data = ev ? dataOf(eventId) : null;
    if (!data) continue;
    const samples = new Map();
    const h2hSamples = new Map();
    const best = new Map();
    for (const g of lineGroups(lines)) {
      if (!samples.has(g.market)) samples.set(g.market, sampleOf(data, ev.sport, g.market, { n, venue }));
      const s = samples.get(g.market);
      if (!s || s.values.length < MIN_N[s.kind]) continue;
      const r = evaluate(s.values, g.line, s.kind);
      const [up, down] = s.kind === 'margin' ? ['home', 'away'] : ['over', 'under'];
      const sel = r.z >= L.z && r.up >= L.hit ? up : r.z <= -L.z && r.down >= L.hit ? down : null;
      if (!sel || !g.sides[sel]) continue;
      // Filtro HCA en hándicap de básquet (hcaBlocked): local favorito por mucho sin margen real tras encogerlo.
      if (hcaBlocked(ev.sport, g.market, sel, g.line, r.avg)) continue;
      // Los enfrentamientos no pueden decir lo contrario.
      if (!h2hSamples.has(g.market)) h2hSamples.set(g.market, h2hSampleOf(data, ev.sport, g.market, { n }));
      const hs = h2hSamples.get(g.market);
      const vs = hs && hs.values.length >= MIN_H2H ? evaluate(hs.values, g.line, hs.kind) : null;
      if (vs && !(sel === up ? vs.gap > 0 && vs.up >= 0.5 : vs.gap < 0 && vs.down >= 0.5)) continue;
      const pick = g.sides[sel];
      const other = g.sides[sel === up ? down : up] || null;
      const h2h = vs ? { n: vs.n, avg: vs.avg, hits: sel === up ? vs.upN : vs.downN } : null;
      const e = { eventId, ev, market: g.market, line: g.line, sel, label: pick.label, price: pick.price, source: pick.source, other, kind: s.kind, stat: s.stat, player: s.player || null, side: s.side || null, pos: s.pos || null, ...r, hits: sel === up ? r.upN : r.downN, h2h, strength: Math.abs(r.z) };
      if (!best.has(g.market) || e.strength > best.get(g.market).strength) best.set(g.market, e);
    }
    out.push(...best.values());
  }
  return out.sort((a, b) => b.strength - a.strength);
}

// Qué tan grande es la diferencia, en palabras.
export const strengthName = (z) => (Math.abs(z) >= 1 ? 'muy grande' : Math.abs(z) >= 0.6 ? 'grande' : 'moderada');

// Errores para el seguimiento (Historial): una apuesta por error, con la cuota de la
// casa y lo que dijeron los datos; se liquidan con los mismos resultados que los picks.
export function trackedErrors(errors, { n, venue, level, run, created } = {}) {
  const r1 = (x) => Math.round(x * 100) / 100;
  return errors.map((e) => ({
    key: `${e.market}|${e.sel}|${e.line}`,
    eventId: e.eventId,
    sport: e.ev.sport,
    start: e.ev.start,
    match: `${e.ev.home} vs ${e.ev.away}`,
    url: e.ev.url || null,
    ...(e.ev.fsId ? { fsId: e.ev.fsId } : {}),
    market: e.market,
    sel: e.sel,
    line: e.line,
    label: e.label,
    // Jugador: local o visita, su equipo y su posición (si la hay).
    ...(e.player && e.side ? { pl: { side: e.side, team: e.side === 'home' ? e.ev.home : e.ev.away, ...(e.pos ? { pos: e.pos } : {}) } } : {}),
    status: 'pending',
    odds: e.price,
    source: e.source,
    kind: e.kind,
    avg: r1(e.avg),
    hits: e.hits,
    of: e.n,
    ...(e.h2h ? { h2h: { avg: r1(e.h2h.avg), hits: e.h2h.hits, of: e.h2h.n } } : {}),
    z: r1(e.z),
    settings: { n, venue, level },
    run: run || null,
    created: created || null,
  }));
}

// Combinaciones de lugar, partidos y exigencia que se siguen todas a la vez en el
// Historial (vista "Errores de cuota" del detalle de cada día): 9 con los partidos de
// todos los lugares y 9 con el local de local y la visita de visita ('all|5|baja',
// 'all|5|media'... 'split|15|alta').
export const GRID_VENUES = ['all', 'split'];
export const VENUE_NAMES = { all: 'Todos', split: 'Local / Visita' };
export const GRID_NS = [5, 10, 15];
export const GRID_LEVELS = ['baja', 'media', 'alta'];
export const GRID = GRID_VENUES.flatMap((venue) => GRID_NS.flatMap((n) => GRID_LEVELS.map((level) => ({ id: `${venue}|${n}|${level}`, venue, n, level }))));

// Errores de las 18 combinaciones para el seguimiento: cada apuesta una vez, con lo que
// dijeron los datos en cada combinación que la encontró (combos: { 'all|5|baja':
// [promedio, partidos del lado del error, partidos] }).
export function gridErrors(analysis, dataOf, { run, created } = {}) {
  const out = new Map();
  for (const g of GRID) {
    const found = trackedErrors(findErrors(analysis, dataOf, { n: g.n, venue: g.venue, level: g.level }), { run, created });
    for (const { settings: _settings, avg, hits, of, h2h: _h2h, z: _z, ...e } of found) {
      const key = `${e.eventId}|${e.key}`;
      if (!out.has(key)) out.set(key, { ...e, combos: {} });
      out.get(key).combos[g.id] = [avg, hits, of];
    }
  }
  return [...out.values()];
}

// Junta los errores guardados del día con los de un análisis nuevo: los pendientes de
// los partidos que se volvieron a analizar se reemplazan (cuenta lo último).
export function mergeTracked(old = [], fresh = [], eventIds = []) {
  const again = new Set(eventIds.map(String));
  return old.filter((e) => e.status !== 'pending' || !again.has(String(e.eventId))).concat(fresh);
}
