// Selector de apuestas (flujo "Archivo diario", después de la calibración): evalúa cada
// día los patrones del catálogo (docs/js/analysis/selector.js) con las apuestas ya
// resueltas y escribe docs/data/modelo/selector.json, que la pestaña Selector aplica a
// las apuestas del análisis.
//  - Archivo diario (data/historico/flashscore): cada línea de Apuesta Total con la
//    probabilidad del estadístico (kp), los dos lados, liquidada como en la página.
//  - Historial (docs/data/historial, desde el 18/10): picks de los dos métodos, "Con
//    valor" y errores de cuota (lugar Todos), una vez cada apuesta.
// Además:
//  - simulación del selector día a día (últimos 30 días): cada día con lo que se sabía
//    antes de ese día, cómo les fue a las apuestas que habría marcado;
//  - modelo combinado (casa + estadístico) por mercado, validado en el tiempo: si el
//    estadístico agrega algo a la probabilidad de la casa, se ve aquí.
// Uso: node scripts/historico/selector.mjs [--sin-simulacion]
import fs from 'node:fs';
import path from 'node:path';
import { settle } from '../../docs/js/analysis/markets.js';
import { marketInfo } from '../../docs/js/analysis/picks.js';
import { CORE_FROM } from '../../docs/js/history.js';
import { addDays } from '../../docs/js/util.js';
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

// Apuestas del archivo diario (desde `from`).
export function archiveBets(from = '0000-00-00', root = ROOT) {
  const bets = [];
  for (const sport of SPORTS) {
    const dir = path.join(root, 'flashscore', sport);
    if (!fs.existsSync(dir)) continue;
    for (const year of fs.readdirSync(dir).sort()) {
      for (const f of fs.readdirSync(path.join(dir, year)).sort()) {
        const day = JSON.parse(fs.readFileSync(path.join(dir, year, f), 'utf8'));
        if (day.date < from) continue;
        for (const m of day.matches) bets.push(...matchBets(m, sport, day.date));
      }
    }
  }
  return bets;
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
  const arch = archiveBets();
  const last = arch.reduce((m, b) => (b.date > m ? b.date : m), '');
  const from = addDays(last || CORE_FROM, -RULES.windowDays);
  const bets = [...arch.filter((b) => b.date >= from), ...historyBets(from)];
  const today = bets.reduce((m, b) => (b.date > m ? b.date : m), '');
  const result = evaluate(bets, { old, today });
  const walk = process.argv.includes('--sin-simulacion') ? old?.walk || null : walkForward(bets);
  const model = stackCheck(bets);
  const sources = { a: counts(bets.filter((b) => b.src === 'a')), h: counts(bets.filter((b) => b.src === 'h')) };
  const json = { generated: new Date().toISOString(), rules: RULES, through: today, sources, ...result, walk, model };
  const by = (s) => result.patterns.filter((p) => p.status === s).length;
  log(`Apuestas: archivo ${sources.a.bets} (${sources.a.days} días), historial ${sources.h.bets} (${sources.h.days} días)`);
  log(`Patrones probados: ${result.tested} · aprobados ${by('aprobado')} · en observación ${by('observacion')} · descartados ${result.discarded.length}`);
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
