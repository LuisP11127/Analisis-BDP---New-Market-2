// Selector: elige, de los picks de cada análisis, los de las ligas, tipos de mercado y
// lados que mejor (o peor) salieron en Core ("Por liga", todos los días y los tres
// deportes, con picks, apuestas con valor y errores de cuota, como se ve ahí).
//
// General, por liga y tipo de mercado:
// - Si el mercado tiene al menos 10 resueltas y 67% o más, se elige su lado con mayor %
//   (aunque tenga menos de 10 resueltas) y el otro si también llega a 67%.
// - Si el mercado no llega, se elige un lado que solo tenga al menos 10 resueltas y 67%
//   o más.
// - Al revés, con 33% o menos, "elegir inversa": la apuesta original, que se cuenta como
//   acertada cuando pierde.
// Por línea: de cada lado elegido en General, la línea de ese lado con mayor % (la de
// menor % en las inversas) en la misma liga, sin mínimo de resueltas; si hay empate, no
// hay línea y la apuesta queda solo en General.
// Los % se comparan redondeados como se ven en Core (2/3 = 67%).
import { byLeague, byLine, byType, coreBets, corePlayerBets, coreStats, hitOf, resolvedOf, SIDE_PAIRS, sideName } from './core.js';
import { calibradasPicks } from './analysis/calibradas.js';
import { especialPicks, isNba } from './analysis/especial-nba.js';
import { compactAnalysis, coreLeagueOf, countsInStats, marketTypeOf, playerOf, storedLeg } from './history.js';

export const MIN_RESOLVED = 10;
export const HIGH = 67;
export const LOW = 33;
// Sin Ganador (básquet y béisbol) ni Ambos anotan en el primer tiempo.
export const EXCLUDED_TYPES = new Set(['basketball|ML', 'baseball|ML', 'football|BTTS@h1']);
const OPPOSITE = Object.fromEntries(SIDE_PAIRS.flatMap(([a, b]) => [[a, b], [b, a]]));

const shownPct = (s) => Math.round(hitOf(s) * 100);
const brief = (s) => [s.won, resolvedOf(s)];
// ¿a tiene más % que b? Con fracciones exactas (sin redondear).
const cmp = (a, b) => a.won * resolvedOf(b) - b.won * resolvedOf(a);

// Lados de un tipo de mercado con resueltas: [{ sel, stats }].
function sidesOf(bets) {
  const pair = SIDE_PAIRS.find((p) => p.some((sel) => bets.some((b) => b.sel === sel))) || [];
  return pair.map((sel) => ({ sel, stats: coreStats(bets.filter((b) => b.sel === sel)) })).filter((x) => resolvedOf(x.stats) > 0);
}

// La línea de un lado con mayor % (o menor, en una inversa), sin mínimo de resueltas.
// Con empate en el primer lugar, o sin líneas, null.
export function bestLine(bets, sel, inverse = false) {
  const byLine = new Map();
  for (const b of bets) {
    if (b.sel !== sel || b.line == null) continue;
    if (!byLine.has(b.line)) byLine.set(b.line, []);
    byLine.get(b.line).push(b);
  }
  const lines = [...byLine.entries()].map(([line, list]) => ({ line, stats: coreStats(list) })).filter((x) => resolvedOf(x.stats) > 0);
  if (!lines.length) return null;
  lines.sort((a, b) => (inverse ? cmp(a.stats, b.stats) : cmp(b.stats, a.stats)));
  if (lines.length > 1 && cmp(lines[0].stats, lines[1].stats) === 0) return null;
  return lines[0];
}

// Reglas del Selector con las apuestas de Core (coreBets de todos los días, de todos los
// orígenes): [{ key, country, league, sport, type, typeName, sel, inverse, why, market,
// side, line, lineStats }]. why: 'mercado' (lo eligió el mercado) o 'lado' (el lado solo).
export function selectorRules(bets) {
  const out = [];
  for (const g of byLeague(bets)) {
    for (const t of byType(g.bets)) {
      if (EXCLUDED_TYPES.has(t.key)) continue;
      const market = coreStats(t.bets);
      const sides = sidesOf(t.bets);
      for (const inverse of [false, true]) {
        const ok = (s) => (inverse ? shownPct(s) <= LOW : shownPct(s) >= HIGH);
        const marketOk = resolvedOf(market) >= MIN_RESOLVED && ok(market);
        let chosen;
        if (marketOk) {
          const ranked = [...sides].sort((a, b) => (inverse ? cmp(a.stats, b.stats) : cmp(b.stats, a.stats)));
          chosen = ranked.filter((x, i) => i === 0 || ok(x.stats));
        } else chosen = sides.filter((x) => resolvedOf(x.stats) >= MIN_RESOLVED && ok(x.stats));
        for (const x of chosen) {
          const line = bestLine(t.bets, x.sel, inverse);
          out.push({
            key: `${g.key}|${t.key}|${x.sel}`,
            country: g.country,
            league: g.league,
            sport: t.sport,
            type: t.key,
            typeName: t.name,
            sel: x.sel,
            inverse,
            why: marketOk ? 'mercado' : 'lado',
            market: brief(market),
            side: brief(x.stats),
            line: line ? line.line : null,
            lineStats: line ? brief(line.stats) : null,
          });
        }
      }
    }
  }
  return out;
}

// Reglas con las listas de Core de cada día ({ fecha: lista }).
export const rulesFromCore = (days) => selectorRules(coreBets(days));

// Lo que eligió el Selector entre los picks de los análisis hechos juntos (individual o
// Doble Análisis): { general: [...], linea: [...] }, cada apuesta una vez (con los
// métodos que la mandaron), como copia del pick con la regla que la eligió. Todos los
// niveles (también Baja); sin "Con valor", combinadas ni las de cuota menor a 1.5.
export function selectBets(results, rules, plRules = []) {
  const byKey = new Map(rules.map((r) => [r.key, r]));
  const picks = new Map();
  const price = new Map(); // cuota de cada selección para las inversas: la de Apuesta Total; Betano solo si Apuesta Total no la tiene
  const last5 = new Map(); // últimos 5 valores del jugador en esa estadística (jugadores)
  for (const r of results) {
    for (const c of r.candidates || []) {
      const k = `${c.eventId}|${c.market}|${c.sel}|${c.line}`;
      // Donde se apuesta: Apuesta Total. La mejor de dos casas inflaría el ROI de las inversas.
      if (Number.isFinite(c.prices?.apuestatotal) && c.prices.apuestatotal > 1) price.set(k, c.prices.apuestatotal);
      else if (!price.has(k) && Number.isFinite(c.prices?.betano) && c.prices.betano > 1) price.set(k, c.prices.betano);
      if (Array.isArray(c.last5)) last5.set(k, c.last5);
    }
    const stored = compactAnalysis(r);
    for (const p of stored.picks) {
      if (!countsInStats(p)) continue;
      const k = `${p.eventId}|${p.market}|${p.sel}|${p.line}`;
      if (picks.has(k)) {
        const old = picks.get(k);
        if (!old.from.includes(r.method)) old.from.push(r.method);
        continue;
      }
      picks.set(k, { p, from: [r.method], events: stored.events, run: stored.run });
    }
  }
  const general = [];
  const linea = [];
  const jugadores = [];
  const jugadores5 = [];
  const plByKey = new Map();
  for (const r of plRules) {
    if (!plByKey.has(r.key)) plByKey.set(r.key, []);
    plByKey.get(r.key).push(r);
  }
  for (const { p, from, events, run } of picks.values()) {
    const ev = events?.[p.eventId] || {};
    const { country, league } = coreLeagueOf(ev);
    const type = marketTypeOf(p.sport, p.market).key;
    const { factors: _f, prices: _pr, pBase: _pb, reference: _r, score: _s, ...bet } = p;
    // Jugadores (aparte de General): la primera regla del jugador que cumple la línea de hoy.
    const plRule = (plByKey.get(`${playerOf(p.market)}|${type}|${p.sel}`) || []).find((x) => lineOk(x, p.line));
    if (plRule) {
      const invOdds = plRule.inverse ? (price.get(`${p.eventId}|${p.market}|${OPPOSITE[p.sel]}|${p.line}`) ?? null) : undefined;
      const values = last5.get(`${p.eventId}|${p.market}|${p.sel}|${p.line}`) || [];
      const recent = recentScore(values, betSide(plRule), p.line);
      const item = { ...bet, from, run, country, league, inv: plRule.inverse, ...(plRule.inverse ? { invOdds } : {}), rule: { why: plRule.why, s: plRule.stats, ref: plRule.ref, ...(plRule.line != null ? { line: plRule.line } : {}) }, last5: values, recent };
      jugadores.push(item);
      if (recent.ok) jugadores5.push(item);
    }
    const rule = byKey.get(`${country}|${league}|${type}|${p.sel}`);
    if (!rule) continue;
    const invOdds = rule.inverse ? (price.get(`${p.eventId}|${p.market}|${OPPOSITE[p.sel]}|${p.line}`) ?? null) : undefined;
    const base = {
      ...bet,
      from,
      run,
      country,
      league,
      inv: rule.inverse,
      ...(rule.inverse ? { invOdds } : {}),
      rule: { why: rule.why, m: rule.market, s: rule.side },
    };
    general.push(base);
    if (rule.line != null && p.line === rule.line) linea.push({ ...base, rule: { ...base.rule, line: rule.line, l: rule.lineStats } });
  }
  return { general, linea, jugadores, jugadores5 };
}

// ---- Especial NBA ----
//
// Tapones, robos y tiros libres de la NBA con su propio modelo (analysis/especial-nba.js),
// entre todas las líneas del análisis y no solo sus picks. Es aparte: una apuesta puede estar
// también en otras secciones, y no cambia los picks ni sus niveles. load: lee los datos del
// modelo, solo si hay partidos de la NBA.
export async function especialBets(results, load, { now = Date.now() } = {}) {
  const r = nbaResult(results);
  if (!r) return [];
  const { state, model } = await load();
  return especialPicks(r.candidates, r.events, state, model, { now }).map(({ c, main, ...b }) => ({ ...modelBet(c, b, r), main }));
}

// El análisis con sus opciones, si trae partidos de la NBA.
const nbaResult = (results) => results.find((x) => x?.candidates?.length && Object.values(x.events || {}).some(isNba));
// Lo que se guarda de una apuesta elegida por un modelo: p, la suya; q, la de la casa.
const modelBet = (c, { p, q, odds, source, ...rest }, r) => ({ ...storedLeg(c, r.events), ...coreLeagueOf(r.events[c.eventId]), p, q, odds, source, ...rest, run: r.run || r.created });

// ---- Calibradas NBA ----
//
// Las mejores del día en tapones, robos, pérdidas y tiros libres de la NBA con cuota de
// Betano (analysis/calibradas.js). También aparte: puede repetir apuestas de otras
// secciones. load: lee los datos del modelo y el parte de lesionados.
export async function calibradasBets(results, load, { now = Date.now() } = {}) {
  const r = nbaResult(results);
  if (!r) return { bets: [] };
  const { state, model, injuries } = await load();
  const bets = calibradasPicks(r.candidates, r.events, state, model, { now, injuries: injuries || {} }).map(({ c, ...b }) => modelBet(c, b, r));
  return { bets, note: injuries ? null : 'No se pudo leer el parte de lesionados de ESPN: las bajas de última hora no están descontadas.' };
}

// ---- Jugadores ----
//
// Con Core → Jugadores, solo los picks (todas las líneas de cada jugador y estadística):
// - Si un lado (Más o Menos) tiene al menos 10 resueltas y 66% o más, se elige ese lado
//   en una línea más exigente que todas las de su historial: Menos, igual o más alta
//   que la más alta; Más, igual o más baja que la más baja.
// - Con 34% o menos, "elegir inversa": el pick de hoy de ese mismo lado, en una línea que
//   favorezca al contrario (Menos con 17% → el Menos de hoy en la línea más baja o menos,
//   que se cuenta como Más).
// - Una línea sola con 10 o más resueltas que llega a 66% (o 34% o menos) también vale,
//   tomando esa línea como referencia.
// "Últimos 5": además, que haya cumplido lo que se apuesta en sus últimos 5 partidos con
// dato, con más peso los recientes (5, 4, 3, 2 y 1): al menos 9 de 15 (3/5 del peso).
export const PL_HIGH = 66;
export const PL_LOW = 34;
export const RECENT_WEIGHTS = [5, 4, 3, 2, 1];
export const RECENT_MIN = 9;

// Lado que se apuesta con una regla: el de la regla o, en una inversa, el contrario.
const betSide = (r) => (r.inverse ? OPPOSITE[r.sel] : r.sel);
// ¿La línea de hoy es al menos tan exigente como la referencia? A Menos, igual o más alta; a Más, igual o más baja.
const lineOk = (r, line) => line != null && (betSide(r) === 'under' ? line >= r.ref : line <= r.ref);

// Últimos partidos frente a la línea, del más reciente al más antiguo: { hits: [true...], score, ok }.
export function recentScore(values = [], side, line) {
  const hits = values.slice(0, RECENT_WEIGHTS.length).map((v) => (side === 'under' ? v < line : v > line));
  const score = hits.reduce((n, hit, i) => n + (hit ? RECENT_WEIGHTS[i] : 0), 0);
  return { hits, score, ok: hits.length === RECENT_WEIGHTS.length && score >= RECENT_MIN };
}

// Reglas de jugadores con sus apuestas de Core (corePlayerBets, solo picks):
// [{ key, player, sport, type, typeName, sel, inverse, why: 'total' | 'linea', stats, ref, line }].
export function playerRules(bets) {
  const groups = new Map();
  for (const b of bets) {
    const t = marketTypeOf(b.sport, b.market);
    const k = `${b.player}|${t.key}`;
    if (!groups.has(k)) groups.set(k, { player: b.player, team: b.team, type: t.key, typeName: t.name, sport: b.sport, bets: [] });
    const g = groups.get(k);
    g.bets.push(b);
    if (b.team) g.team = b.team;
  }
  const out = [];
  for (const g of groups.values()) {
    for (const sel of ['over', 'under']) {
      const side = g.bets.filter((b) => b.sel === sel);
      const lines = byLine(side)
        .map((l) => ({ line: l.line, stats: coreStats(l.bets) }))
        .filter((l) => l.line != null && resolvedOf(l.stats) > 0);
      if (!lines.length) continue;
      const total = coreStats(side);
      const add = (stats, inverse, why, line = null) => {
        const r = { key: `${g.player}|${g.type}|${sel}`, player: g.player, team: g.team, sport: g.sport, type: g.type, typeName: g.typeName, sel, inverse, why, stats: brief(stats), line };
        // Referencia: la línea más alta (a Menos) o más baja (a Más) del lado; con una línea sola, esa.
        const bet = inverse ? OPPOSITE[sel] : sel;
        r.ref = line != null ? line : bet === 'under' ? Math.max(...lines.map((l) => l.line)) : Math.min(...lines.map((l) => l.line));
        out.push(r);
      };
      const check = (stats, why, line) => {
        if (resolvedOf(stats) < MIN_RESOLVED) return;
        if (shownPct(stats) >= PL_HIGH) add(stats, false, why, line);
        else if (shownPct(stats) <= PL_LOW) add(stats, true, why, line);
      };
      check(total, 'total', null);
      for (const l of lines) check(l.stats, 'linea', l.line);
    }
  }
  return out;
}

// Reglas de jugadores con las listas de Core de cada día (solo picks).
export const playerRulesFromCore = (days) => playerRules(corePlayerBets(days, { origin: 'picks' }));

// Texto de un lado para las reglas: "Menos", "Sí", "Local".
export const ruleSide = (r) => sideName(r.sel);
