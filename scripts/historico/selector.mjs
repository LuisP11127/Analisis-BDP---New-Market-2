// Selector de apuestas (flujo "Archivo diario", después de la calibración): evalúa cada
// día los patrones del catálogo (docs/js/analysis/selector.js) con las apuestas ya
// resueltas y escribe docs/data/modelo/selector.json, que la pestaña Selector aplica a
// las apuestas del análisis.
//  - Archivo diario (data/historico/flashscore): cada línea de Apuesta Total con la
//    probabilidad del estadístico (kp), los dos lados, liquidada como en la página.
//  - Historial (docs/data/historial, desde el 18/10): picks de los dos métodos, "Con
//    valor" y errores de cuota (lugar Todos), una vez cada apuesta.
// Además:
//  - puntaje de contexto (docs/js/analysis/contexto.js): todas las líneas más parejas del
//    archivo, con o sin probabilidad del estadístico, ajustado por niveles y validado
//    día a día; es lo que ordena las líneas del día en la pestaña;
//  - simulación del selector día a día (últimos 30 días): cada día con lo que se sabía
//    antes de ese día, cómo les fue a las apuestas que habría marcado;
//  - modelo combinado (casa + estadístico) por mercado, validado en el tiempo: si el
//    estadístico agrega algo a la probabilidad de la casa, se ve aquí.
// Uso: node scripts/historico/selector.mjs [--sin-simulacion]
import fs from 'node:fs';
import path from 'node:path';
import { EXCLUDED, hitStats, MIN_ODDS, pickThreshold, predict, START_THRESHOLD, TARGET, train, usable } from '../../docs/js/analysis/acierto.js';
import { BANDS, BASE_LEVEL, bestSides, contextBet, fitContext, LEVELS, levelGains, moveOf, packContext, topShare, tracked } from '../../docs/js/analysis/contexto.js';
import { wholeLinesOk } from '../../docs/js/analysis/engine.js';
import { mainLine, settle } from '../../docs/js/analysis/markets.js';
import { marketInfo } from '../../docs/js/analysis/picks.js';
import { CORE_FROM } from '../../docs/js/history.js';
import { addDays, limaDateOf } from '../../docs/js/util.js';
import {
  archiveBet,
  dayBets,
  evaluate,
  fitStack,
  leagueKey,
  noVig,
  profitOfBet,
  RULES,
  segmentKeys,
  sidesOf,
  STACK_EV,
  stackFeatures,
  stackGroup,
  stackProb,
} from '../../docs/js/analysis/selector.js';
import { archiveResult } from './calibracion.mjs';
import { ROOT, log } from './comun.mjs';

const OUT = path.resolve('docs/data/modelo/selector.json');
const HISTORY = path.resolve('docs/data/historial');
const SPORTS = ['football', 'basketball', 'baseball'];
const WALK_DAYS = 30;
const STACK_MIN = 300; // líneas para probar el modelo combinado de un mercado
const STACK_START = 7; // días de entrenamiento antes del primer día de prueba
const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);

// Partidos del archivo diario desde `from`, una vez cada uno: uno que terminó tarde queda
// también en el archivo del día siguiente (se queda la copia más completa). Su fecha es
// la de su inicio en Lima, no la del archivo. [{ m, sport, date }]
export function archiveMatches(from = '0000-00-00', root = ROOT) {
  const byId = new Map();
  for (const sport of SPORTS) {
    const dir = path.join(root, 'flashscore', sport);
    if (!fs.existsSync(dir)) continue;
    for (const year of fs.readdirSync(dir).sort()) {
      for (const f of fs.readdirSync(path.join(dir, year)).sort()) {
        const day = JSON.parse(fs.readFileSync(path.join(dir, year, f), 'utf8'));
        for (const m of day.matches) {
          const date = Number.isFinite(m.t) ? limaDateOf(m.t * 1000) : day.date;
          if (date < from) continue;
          const size = (m.kp ? 1e9 : 0) + JSON.stringify(m).length;
          const old = byId.get(m.id);
          if (!old || size > old.size) byId.set(m.id, { m, sport, date, size });
        }
      }
    }
  }
  return [...byId.values()];
}

// Apuestas del archivo diario para los patrones (las líneas con probabilidad del estadístico).
export const archiveBets = (matches) => matches.flatMap(({ m, sport, date }) => matchBets(m, sport, date));

// Apuestas de contexto de un partido archivado: los dos lados de la línea más pareja de
// cada mercado analizado, tenga o no probabilidad del estadístico.
export function matchContextBets(m, sport, date) {
  if (!m.k) return [];
  const res = archiveResult(m, sport);
  if (!res) return [];
  const moved = tracked(m.k0a, m.ka);
  const out = [];
  for (const [market, lines] of Object.entries(m.k)) {
    const sides = sidesOf(market);
    if (!sides || !marketInfo(sport, market)) continue;
    const row = mainLine(lines, { whole: wholeLinesOk(sport, market) });
    if (!row) continue;
    const status = settle({ market, sel: sides[0], line: row[0] }, res, sport);
    if (status !== 'won' && status !== 'lost') continue;
    const y = status === 'won' ? 1 : 0;
    for (const [i, side] of sides.entries()) {
      const move = moved ? moveOf(market, side, row, m.k0?.[market] || row) : null;
      const b = contextBet({ date, ev: m.id, sport, country: m.l?.[0], league: m.l?.[1], market, side, line: row[0], odds: row[1 + i], other: row[2 - i], home: m.h?.[1], away: m.a?.[1], move });
      b.win = i ? 1 - y : y;
      out.push(b);
    }
  }
  return out;
}

// Los dos lados de cada línea con probabilidad del estadístico de un partido archivado.
export function matchBets(m, sport, date) {
  if (!m.kp || !m.k) return [];
  const res = archiveResult(m, sport);
  if (!res) return [];
  const ctx = { goals: m.kp.OU?.[0]?.[0], spread: m.kp.HCP?.[0]?.[0] };
  const league = leagueKey(m.l?.[0], m.l?.[1]);
  const out = [];
  for (const [market, lines] of Object.entries(m.kp)) {
    const sides = sidesOf(market);
    if (!sides || !marketInfo(sport, market)) continue;
    for (const [line, p1] of lines) {
      const k = (m.k[market] || []).find((x) => (x[0] ?? null) === (line ?? null));
      if (!k || !(k[1] > 1) || !(k[2] > 1)) continue;
      const status = settle({ market, sel: sides[0], line }, res, sport);
      if (status !== 'won' && status !== 'lost') continue;
      const y = status === 'won' ? 1 : 0;
      for (const [i, side] of sides.entries()) {
        const b = archiveBet({ date, ev: m.id, sport, league, market, side, line, odds: k[1 + i], other: k[2 - i], p: i ? 1 - p1 : p1, ctx });
        b.win = i ? 1 - y : y;
        out.push(b);
      }
    }
  }
  return out;
}

export function historyBets(from = CORE_FROM, dir = HISTORY) {
  if (!fs.existsSync(dir)) return [];
  const bets = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort()) {
    const date = f.slice(0, 10);
    if (date < from || date < CORE_FROM) continue;
    bets.push(...dayBets(readJson(path.join(dir, f))).filter((b) => b.win != null && b.odds > 1));
  }
  return bets;
}

// Simulación: cada día de prueba, el selector armado con los días anteriores (llevando
// desde cuándo se sigue cada patrón, como cada día del flujo) y las apuestas de ese día
// que habría marcado. Una apuesta que salió en el archivo y en el historial cuenta una
// vez (la del archivo: su cuota es la de Apuesta Total).
export function walkForward(bets, { days = WALK_DAYS, r = RULES } = {}) {
  const dates = [...new Set(bets.map((b) => b.date))].sort();
  const test = dates.slice(Math.max(STACK_START, dates.length - days));
  let state = null;
  const rows = [];
  for (const d of test) {
    const past = bets.filter((b) => b.date < d);
    const prevDay = dates[dates.indexOf(d) - 1];
    state = evaluate(past, { old: state, today: prevDay, r });
    const status = new Map(state.patterns.map((p) => [p.id, p.status]));
    const chosen = new Map();
    for (const b of bets.filter((x) => x.date === d).sort((x, y) => x.src.localeCompare(y.src))) {
      const hits = segmentKeys(b).map((k) => status.get(k)).filter(Boolean);
      if (!hits.length) continue;
      const k = `${b.ev}|${b.market}|${b.side}|${b.line ?? ''}`;
      if (!chosen.has(k)) chosen.set(k, { b, approved: hits.includes('aprobado') });
    }
    const sum = (list) => [list.length, list.reduce((n, x) => n + x.b.win, 0), Math.round(list.reduce((n, x) => n + profitOfBet(x.b), 0) * 100) / 100];
    const all = [...chosen.values()];
    rows.push([d, ...sum(all), ...sum(all.filter((x) => x.approved))]);
  }
  const total = (i) => {
    const n = rows.reduce((s, x) => s + x[i], 0);
    const w = rows.reduce((s, x) => s + x[i + 1], 0);
    const p = rows.reduce((s, x) => s + x[i + 2], 0);
    return { n, w, profit: Math.round(p * 100) / 100, roi: n ? Math.round((p / n) * 1000) / 1000 : null, daysUp: rows.filter((x) => x[i] && x[i + 2] > 0).length, daysWith: rows.filter((x) => x[i]).length };
  };
  return { days: rows, all: total(1), approved: total(4) };
}

// Resumen de unas apuestas: acierto, lo que hace falta para no perder con sus cuotas, ROI
// con su error estándar agrupado por partido y días con ganancia.
function tally(list) {
  const n = list.length;
  if (!n) return { n: 0, w: 0, roi: null, need: null, se: null, daysUp: 0, daysWith: 0 };
  const w = list.reduce((s, b) => s + b.win, 0);
  const profit = list.reduce((s, b) => s + profitOfBet(b), 0);
  const m = profit / n;
  const byEv = new Map();
  const byDay = new Map();
  for (const b of list) {
    const e = byEv.get(b.ev) || byEv.set(b.ev, [0, 0]).get(b.ev);
    e[0] += profitOfBet(b);
    e[1]++;
    byDay.set(b.date, (byDay.get(b.date) || 0) + profitOfBet(b));
  }
  const se = Math.sqrt([...byEv.values()].reduce((s, [p, k]) => s + (p - k * m) ** 2, 0)) / n;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  return { n, w, roi: r3(m), need: r3(list.reduce((s, b) => s + 1 / b.odds, 0) / n), se: r3(se), daysUp: [...byDay.values()].filter((x) => x > 0).length, daysWith: byDay.size };
}

const GATE_DAYS = 5; // días de prueba antes de decidir si un nivel entra
const GATE_IN = 2; // errores estándar de evidencia para entrar en el puntaje
const GATE_OUT = 1; // y para seguir en él

// ¿El nivel entra en el puntaje? El de mercado y lado, siempre; los demás, cuando en los
// días de prueba ya jugados su efecto acertó la dirección de lo que quedaba sin explicar
// (acc: { nivel: { lin, lin2, days } } acumulado; was: los que estaban).
function gateOf(acc, was = new Set([BASE_LEVEL])) {
  const on = new Set([BASE_LEVEL]);
  const stats = {};
  for (const { id } of LEVELS) {
    const a = acc[id] || { lin: 0, lin2: 0, days: 0 };
    const t = a.lin2 > 0 ? a.lin / Math.sqrt(a.lin2) : 0;
    stats[id] = { days: a.days, t };
    if (a.days >= GATE_DAYS && t >= (was.has(id) ? GATE_OUT : GATE_IN)) on.add(id);
  }
  return { on, stats };
}

// Puntaje de contexto validado día a día: cada día de prueba se ajusta con los días
// anteriores (y con los niveles que para entonces habían demostrado acertar) y se miran las apuestas de mayor puntaje de ese día (de cada línea, su mejor lado). Devuelve el modelo
// final (con todos los días), los niveles con lo que se sabe de cada uno y la simulación.
export function contextWalk(bets, { days = WALK_DAYS } = {}) {
  const dates = [...new Set(bets.map((b) => b.date))].sort();
  const test = dates.slice(Math.max(STACK_START, dates.length - days));
  const acc = {};
  let gate = gateOf(acc);
  const picked = { all: [], match: [], ...Object.fromEntries(BANDS.map((f) => [f, []])) };
  const rows = [];
  for (const d of test) {
    const train = bets.filter((b) => b.date < d);
    const today = bets.filter((b) => b.date === d);
    const model = fitContext(train, gate.on);
    const ranked = bestSides(model, today, gate.on);
    const row = [d];
    const add = (key, list) => {
      picked[key].push(...list);
      row.push(list.length, list.reduce((s, b) => s + b.win, 0), Math.round(list.reduce((s, b) => s + profitOfBet(b), 0) * 100) / 100);
    };
    add('all', ranked.map((x) => x.bet));
    for (const f of BANDS) add(f, topShare(ranked, f).map((x) => x.bet));
    const seen = new Set();
    add('match', ranked.filter((x) => !seen.has(x.bet.ev) && seen.add(x.bet.ev)).map((x) => x.bet));
    rows.push(row);
    // Lo que acertó cada nivel ese día, para decidir los días siguientes.
    const gains = levelGains(model, today, gate.on);
    for (const { id } of LEVELS) {
      const a = (acc[id] ||= { lin: 0, lin2: 0, days: 0 });
      a.lin += gains[id].lin;
      a.lin2 += gains[id].lin2;
      a.days++;
    }
    gate = gateOf(acc, gate.on);
  }
  const model = fitContext(bets, gate.on);
  const r = (x, d = 4) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);
  return {
    ...packContext(model, gate.on),
    levels: model.levels.map((l) => ({ id: l.id, on: gate.on.has(l.id), sd: r(l.sd), k: Number.isFinite(l.K) ? Math.round(l.K) : null, cells: l.count, days: gate.stats[l.id].days, t: r(gate.stats[l.id].t, 2) })),
    walk: { days: rows, all: tally(picked.all), match: tally(picked.match), bands: BANDS.map((f) => [f, tally(picked[f])]) },
  };
}

const HIT_START = 7; // días de entrenamiento antes del primer día de prueba
const HIT_DAYS = 5; // días de prueba antes de mover el umbral
const HIT_BANDS = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 1.01];

// Selector 70 %, simulado como se usa: cada día se entrena con los días anteriores, el
// umbral se fija con lo que pasó en los días de prueba ya jugados y se anotan las
// apuestas de ese día que habría elegido (con cuota de MIN_ODDS o más). Devuelve el
// modelo final (con todos los días), el umbral de hoy, la simulación y la frontera: lo
// mismo exigiendo cuotas mínimas más altas, para ver hasta qué cuota se sostiene el objetivo.
const FRONTIER = [1.15, 1.2, 1.25, 1.3, 1.4, 1.5];
const EVEN_ODDS = 1.4; // desde aquí la casa ya no da la apuesta por casi hecha
const NORMAL_ODDS = 1.5; // "cuota normal": la lista de las más probables de cada día
const NORMAL_TOPS = [5, 10, 20];
export function hitWalk(bets, { target = TARGET, minOdds = MIN_ODDS } = {}) {
  const done = bets.filter((b) => b.src === 'h' && (b.win === 0 || b.win === 1) && usable(b));
  const dates = [...new Set(done.map((b) => b.date))].sort();
  const test = dates.slice(HIT_START);
  // Cada apuesta de los días de prueba, predicha con los días anteriores.
  const all = [];
  for (const d of test) {
    const model = train(done.filter((b) => b.date < d));
    for (const bet of done) if (bet.date === d) all.push({ p: predict(model, bet), bet });
  }
  const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);
  const sum = (list) => {
    const st = hitStats(list);
    const n = list.length;
    return { n, w: st.w, hit: r3(st.hit), low: r3(st.low), odds: n ? r3(list.reduce((s, b) => s + b.odds, 0) / n) : null, need: n ? r3(list.reduce((s, b) => s + 1 / b.odds, 0) / n) : null, roi: n ? r3(list.reduce((s, b) => s + profitOfBet(b), 0) / n) : null };
  };
  // El umbral de cada día sale solo de los días de prueba anteriores.
  const simulate = (min) => {
    const pool = all.filter((x) => x.bet.odds >= min);
    const scored = [];
    const picked = [];
    const rows = [];
    for (const [i, d] of test.entries()) {
      const { threshold } = i >= HIT_DAYS ? pickThreshold(scored, target) : { threshold: START_THRESHOLD };
      const today = pool.filter((x) => x.bet.date === d);
      const chosen = today.filter((x) => x.p >= threshold).map((x) => x.bet);
      picked.push(...chosen);
      rows.push([d, threshold, chosen.length, chosen.reduce((s, b) => s + b.win, 0), Math.round(chosen.reduce((s, b) => s + profitOfBet(b), 0) * 100) / 100, today.length]);
      scored.push(...today);
    }
    const final = test.length >= HIT_DAYS ? pickThreshold(scored, target) : { threshold: START_THRESHOLD, ok: false };
    const withBets = rows.filter((x) => x[2] >= 3);
    return { final, rows, picked, pool, total: { ...sum(picked), daysOk: withBets.filter((x) => x[3] / x[2] >= target).length, daysWith: withBets.length, of: pool.length } };
  };
  const main = simulate(minOdds);
  // Lo estimado frente a lo que pasó, por tramos (días de prueba, todas las cuotas).
  const bands = [];
  for (let i = 0; i < HIT_BANDS.length - 1; i++) bands.push([HIT_BANDS[i], sum(all.filter((x) => x.p >= HIT_BANDS[i] && x.p < HIT_BANDS[i + 1]).map((x) => x.bet))]);
  const byMarket = new Map();
  for (const b of main.picked) {
    const k = `${b.sport}~${/^OU\.pl_/.test(b.base) ? 'OU.pl' : b.base}~${b.side}`;
    (byMarket.get(k) || byMarket.set(k, []).get(k)).push(b);
  }
  // Las de cuota EVEN_ODDS o más que el cruce ve más probables (el 5 % de mayor estimación).
  const evens = all.filter((x) => x.bet.odds >= EVEN_ODDS).sort((a, b) => b.p - a.p);
  return {
    target,
    minOdds,
    excluded: EXCLUDED,
    threshold: main.final.threshold,
    ok: main.final.ok,
    model: train(done),
    walk: { days: main.rows, total: main.total },
    bands,
    markets: [...byMarket].map(([k, list]) => [k, list.length, list.reduce((s, b) => s + b.win, 0), r3(list.reduce((s, b) => s + b.odds, 0) / list.length)]).sort((a, b) => b[1] - a[1]),
    frontier: FRONTIER.map((min) => {
      const x = simulate(min);
      return [min, { ok: x.final.ok, threshold: x.final.threshold, ...x.total }];
    }),
    // Las N de mayor acierto estimado de cada día a cuota normal, una por partido.
    normal: {
      odds: NORMAL_ODDS,
      tops: NORMAL_TOPS.map((k) => {
        const picked = [];
        const rows = [];
        for (const d of test) {
          const seen = new Set();
          const list = all
            .filter((x) => x.bet.date === d && x.bet.odds >= NORMAL_ODDS)
            .sort((a, b) => b.p - a.p)
            .filter((x) => !seen.has(x.bet.ev) && seen.add(x.bet.ev))
            .slice(0, k)
            .map((x) => x.bet);
          picked.push(...list);
          if (list.length) rows.push(list.reduce((n, b) => n + b.win, 0) / list.length);
        }
        return [k, { ...sum(picked), daysOk: rows.filter((x) => x >= target).length, daysWith: rows.length }];
      }),
    },
    evens: { odds: EVEN_ODDS, all: sum(evens.map((x) => x.bet)), top: sum(evens.slice(0, Math.ceil(evens.length * 0.05)).map((x) => x.bet)) },
  };
}

const bce = (p, y) => -(y * Math.log(Math.min(1 - 1e-6, Math.max(1e-6, p))) + (1 - y) * Math.log(Math.min(1 - 1e-6, Math.max(1e-6, 1 - p))));

// Modelo combinado de cada mercado, validado en el tiempo: cada día se predice con lo
// aprendido en los días anteriores. Pérdida logarítmica de la casa sola y del modelo, y
// las apuestas que el modelo veía con valor (probabilidad × cuota − 1 ≥ STACK_EV).
export function stackCheck(bets) {
  const lines = new Map();
  for (const b of bets) {
    if (b.src !== 'a' || b.p == null) continue;
    const k = `${b.ev}|${b.market}|${b.line ?? ''}`;
    const x = lines.get(k) || lines.set(k, { group: stackGroup(b.sport, b.market), date: b.date, sides: [] }).get(k);
    x.sides[b.side === sidesOf(b.market)[0] ? 0 : 1] = b;
  }
  const byGroup = new Map();
  for (const x of lines.values()) {
    const [s1, s2] = x.sides;
    if (!s1 || !s2) continue;
    const row = { date: x.date, x: stackFeatures(s1.q, s1.p), y: s1.win, q1: s1.q, sides: [s1, s2] };
    (byGroup.get(x.group) || byGroup.set(x.group, []).get(x.group)).push(row);
  }
  const out = {};
  for (const [group, rows] of [...byGroup].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (rows.length < STACK_MIN) continue;
    const dates = [...new Set(rows.map((r) => r.date))].sort();
    let n = 0;
    let house = 0;
    let model = 0;
    const ev = { n: 0, w: 0, profit: 0, days: new Map() };
    for (const d of dates.slice(STACK_START)) {
      const train = rows.filter((r) => r.date < d);
      if (train.length < 200) continue;
      const w = fitStack(train);
      for (const r of rows.filter((x) => x.date === d)) {
        const P = stackProb(w, r.q1, Math.min(1 - 1e-4, Math.max(1e-4, r.sides[0].p)));
        n++;
        house += bce(r.q1, r.y);
        model += bce(P, r.y);
        for (const [i, s] of r.sides.entries()) {
          const pi = i ? 1 - P : P;
          if (pi * s.odds - 1 < STACK_EV) continue;
          ev.n++;
          ev.w += s.win;
          ev.profit += profitOfBet(s);
          ev.days.set(d, (ev.days.get(d) || 0) + profitOfBet(s));
        }
      }
    }
    if (!n) continue;
    const r4 = (x) => Math.round(x * 1e4) / 1e4;
    const gain = (house - model) / n;
    const daysUp = [...ev.days.values()].filter((x) => x > 0).length;
    const approved = gain >= 0.002 && ev.n >= 100 && ev.profit > 0 && daysUp / Math.max(1, ev.days.size) >= RULES.minDayShare;
    out[group] = {
      n,
      house: r4(house / n),
      model: r4(model / n),
      gain: r4(gain),
      coef: fitStack(rows).map((x) => Math.round(x * 1000) / 1000),
      ev: { n: ev.n, w: ev.w, roi: ev.n ? Math.round((ev.profit / ev.n) * 1000) / 1000 : null, daysUp, days: ev.days.size },
      approved,
    };
  }
  return out;
}

const counts = (bets) => ({ bets: bets.length, events: new Set(bets.map((b) => b.ev)).size, days: new Set(bets.map((b) => b.date)).size, from: bets.reduce((m, b) => (!m || b.date < m ? b.date : m), null), to: bets.reduce((m, b) => (b.date > m ? b.date : m), '') });

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const t0 = Date.now();
  const old = readJson(OUT);
  const all = archiveMatches();
  const last = all.reduce((m, x) => (x.date > m ? x.date : m), '');
  const from = addDays(last || CORE_FROM, -RULES.windowDays);
  const matches = all.filter((x) => x.date >= from);
  const bets = [...archiveBets(matches), ...historyBets(from)];
  const ctxBets = matches.flatMap(({ m, sport, date }) => matchContextBets(m, sport, date));
  const today = bets.reduce((m, b) => (b.date > m ? b.date : m), '');
  const result = evaluate(bets, { old, today });
  const walk = process.argv.includes('--sin-simulacion') ? old?.walk || null : walkForward(bets);
  const model = stackCheck(bets);
  const hit = hitWalk(bets);
  const context = { bets: ctxBets.length, events: new Set(ctxBets.map((b) => b.ev)).size, days: new Set(ctxBets.map((b) => b.date)).size, ...contextWalk(ctxBets) };
  const sources = { a: counts(bets.filter((b) => b.src === 'a')), h: counts(bets.filter((b) => b.src === 'h')) };
  const json = { generated: new Date().toISOString(), rules: RULES, through: today, sources, hit, context, ...result, walk, model };
  const by = (s) => result.patterns.filter((p) => p.status === s).length;
  log(`Apuestas: archivo ${sources.a.bets} (${sources.a.days} días), historial ${sources.h.bets} (${sources.h.days} días)`);
  log(`Patrones probados: ${result.tested} · aprobados ${by('aprobado')} · en observación ${by('observacion')} · descartados ${result.discarded.length}`);
  const ht = hit.walk.total;
  log(`Selector ${hit.target * 100} %: umbral ${hit.threshold}${hit.ok ? '' : ' (sin umbral que cumpla todavía)'} · elegidas ${ht.w}/${ht.n} de ${ht.of} (${ht.hit}, límite inferior ${ht.low}) · cuota media ${ht.odds} · ROI ${ht.roi} · días con el objetivo ${ht.daysOk}/${ht.daysWith}`);
  log(`  cuota ${hit.evens.odds} o más: todas ${hit.evens.all.hit} · el 5 % que el cruce ve más probable ${hit.evens.top.hit} (${hit.evens.top.n})`);
  log(`Contexto: ${context.bets} apuestas de ${context.events} partidos · niveles en el puntaje: ${context.levels.filter((l) => l.on).map((l) => l.id).join(', ')}`);
  for (const [f, t] of context.walk.bands) log(`  mejor ${f * 100} %: ${t.w}/${t.n} · hace falta ${t.need} · ROI ${t.roi} ± ${t.se}`);
  log(`  todas: ${context.walk.all.w}/${context.walk.all.n} · ROI ${context.walk.all.roi} · la mejor de cada partido: ROI ${context.walk.match.roi}`);
  if (walk) log(`Simulación (${walk.days.length} días): marcadas ${walk.all.n}, ROI ${walk.all.roi} · aprobadas ${walk.approved.n}, ROI ${walk.approved.roi}`);
  for (const [g, m] of Object.entries(model)) log(`Modelo combinado ${g}: pérdida casa ${m.house} → ${m.model}${m.approved ? ' · se usa' : ''}`);
  const same = old && JSON.stringify({ ...old, generated: null }) === JSON.stringify({ ...json, generated: null });
  if (same) log('Selector sin cambios');
  else {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, `${JSON.stringify(json)}\n`);
    log(`Escrito ${path.relative(process.cwd(), OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} KB) en ${Math.round((Date.now() - t0) / 1000)} s`);
  }
}
