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
import { byLeague, byType, coreBets, coreStats, hitOf, resolvedOf, SIDE_PAIRS, sideName } from './core.js';
import { compactAnalysis, coreLeagueOf, countsInStats, marketTypeOf } from './history.js';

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
// Triple Análisis): { general: [...], linea: [...] }, cada apuesta una vez (con los
// métodos que la mandaron), como copia del pick con la regla que la eligió. Todos los
// niveles (también Baja); sin "Con valor", combinadas ni las de cuota menor a 1.5.
export function selectBets(results, rules) {
  const byKey = new Map(rules.map((r) => [r.key, r]));
  const picks = new Map();
  const price = new Map(); // cuota de Apuesta Total de cada selección (para las inversas)
  for (const r of results) {
    for (const c of r.candidates || []) if (Number.isFinite(c.prices?.apuestatotal)) price.set(`${c.eventId}|${c.market}|${c.sel}|${c.line}`, c.prices.apuestatotal);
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
  for (const { p, from, events, run } of picks.values()) {
    const ev = events?.[p.eventId] || {};
    const { country, league } = coreLeagueOf(ev);
    const type = marketTypeOf(p.sport, p.market).key;
    const rule = byKey.get(`${country}|${league}|${type}|${p.sel}`);
    if (!rule) continue;
    const { factors: _f, prices: _pr, pBase: _pb, reference: _r, score: _s, ...bet } = p;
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
  return { general, linea };
}

// Texto de un lado para las reglas: "Menos", "Sí", "Local".
export const ruleSide = (r) => sideName(r.sel);
