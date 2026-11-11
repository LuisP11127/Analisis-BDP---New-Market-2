// Prueba retrospectiva de los Más/Menos de jugador de la NBA con las líneas reales de
// Apuesta Total del archivo diario (data/historico/flashscore/basketball) y los box
// scores de ESPN (data/historico/nba, esta temporada y la anterior). Cada línea se
// predice solo con los partidos anteriores a ese día y se compara con el resultado y
// con la probabilidad de la casa (sin su margen, con la última cuota guardada).
// Variantes del modelo (cada una con su calibración en escala logit, ajustada con la
// primera mitad de los días; se mide en la segunda mitad, que no se usó para ajustar):
//   a) actual: players.playerProbability con sus últimos 10 partidos;
//   b) por minuto: lo que produce por minuto × los minutos esperados;
//   c) + compañeros fuera: más minutos y más uso si no juegan titulares de su equipo
//      (se toman los que no están en el box score: en la página, las bajas de ESPN);
//   d) + rival por posición: cuánto le permite el rival a su posición (por minuto, en
//      sus últimos 10 partidos) frente a lo que permite la liga;
//   e) + paliza: menos minutos para los titulares si el hándicap de la casa es grande.
// Uso: node scripts/historico/prueba-jugadores.mjs [--sin-posiciones]
import fs from 'node:fs';
import path from 'node:path';
import { leagueRosters, matchEspnTeam } from '../../extension/sources/espn.js';
import { matchPlayer, overProbability, playerProbability, positionOf, statValue, PLAYER_STATS } from '../../docs/js/analysis/players.js';
import { parseMarketId } from '../../docs/js/analysis/catalog.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const FIELDS = ['min', 'pts', 'reb', 'ast', 'tpm', 'stl', 'blk', 'tov', 'oreb', 'dreb', 'ftm', 'fgm', 'fga', 'tpa', 'fta'];
const log = (...a) => console.log(...a);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const logit = (p) => Math.log(clamp(p, 1e-6, 1 - 1e-6) / (1 - clamp(p, 1e-6, 1 - 1e-6)));
const sig = (z) => 1 / (1 + Math.exp(-z));

// ---- Box scores de ESPN: partidos y registro de cada jugador ----
const games = [];
for (const year of [2026, 2027]) {
  const file = path.join(ROOT, `data/historico/nba/${year}.json`);
  if (!fs.existsSync(file)) continue;
  for (const g of JSON.parse(fs.readFileSync(file, 'utf8')).games || []) if (g.p?.length === 2) games.push(g);
}
games.sort((a, b) => a.t - b.t);
const rowOf = (r) => Object.fromEntries(FIELDS.map((f, i) => [f, r[3 + i]]));
const logs = new Map(); // id de jugador → [{ t, gid, team, opp, starter, ...fila }] (del más viejo al más nuevo)
const teamGames = new Map(); // id de equipo → [{ t, g, side }]
for (const g of games) {
  for (const side of [0, 1]) {
    const team = (side ? g.a : g.h)[0];
    const opp = (side ? g.h : g.a)[0];
    if (!teamGames.has(team)) teamGames.set(team, []);
    teamGames.get(team).push({ t: g.t, g, side });
    for (const r of g.p[side]) {
      if (!logs.has(r[0])) logs.set(r[0], []);
      logs.get(r[0]).push({ t: g.t, gid: g.id, team, opp, starter: r[2] === 1, name: r[1], ...rowOf(r) });
    }
  }
}
const before = (list, t, n = Infinity) => {
  const out = [];
  for (let i = list.length - 1; i >= 0 && out.length < n; i--) if (list[i].t < t - 3600) out.push(list[i]);
  return out; // del más reciente al más viejo
};

// ---- Posiciones (planteles actuales de ESPN) ----
const posOf = new Map();
if (!process.argv.includes('--sin-posiciones')) {
  for (const r of await leagueRosters('nba').catch(() => [])) for (const p of r.players) posOf.set(p.name, positionOf(p.pos));
  log(`posiciones: ${posOf.size} jugadores`);
}
const positionOfName = (name) => posOf.get(name) || (matchPlayer(name, [...posOf.keys()]) ? posOf.get(matchPlayer(name, [...posOf.keys()])) : null);

// ---- Líneas del archivo diario ----
const lines = [];
const base = path.join(ROOT, 'data/historico/flashscore/basketball');
const SIDES = ['over', 'under'];
for (const year of fs.readdirSync(base)) {
  for (const f of fs.readdirSync(path.join(base, year))) {
    for (const m of JSON.parse(fs.readFileSync(path.join(base, year, f), 'utf8')).matches || []) {
      if (m.l?.[1] !== 'NBA' || !m.k) continue;
      const near = games.filter((g) => Math.abs(g.t - m.t) < 8 * 3600);
      const g = near.find((x) => {
        const teams = [{ displayName: x.h[2], abbreviation: x.h[1] }, { displayName: x.a[2], abbreviation: x.a[1] }];
        return matchEspnTeam(m.h[1], teams) === teams[0] && matchEspnTeam(m.a[1], teams) === teams[1];
      });
      if (!g) continue;
      // Hándicap de la casa: la línea más pareja (la del local).
      const hcp = (m.k.HCP || []).reduce((best, x) => (!best || Math.abs(x[1] - x[2]) < Math.abs(best[1] - best[2]) ? x : best), null);
      for (const [market, list] of Object.entries(m.k)) {
        const spec = parseMarketId(market);
        if (spec?.t !== 'OU' || !/^pl_/.test(spec.stat) || !PLAYER_STATS[spec.stat]) continue;
        const name = String(spec.n);
        const box = [...g.p[0].map((r) => ({ r, side: 0 })), ...g.p[1].map((r) => ({ r, side: 1 }))];
        const hit = matchPlayer(name, box.map((x) => x.r[1]));
        if (!hit) continue; // no jugó: la casa anula
        const { r, side } = box.find((x) => x.r[1] === hit);
        const value = statValue(rowOf(r), spec.stat);
        for (const [line, over, under] of list) {
          if (!Number.isFinite(line) || value == null || value === line) continue;
          const io = 1 / over;
          const iu = 1 / under;
          lines.push({ day: f.slice(0, 5), t: g.t, g, side, id: r[0], name: hit, code: spec.stat, line, y: value > line ? 1 : 0, house: io / (io + iu), over, under, spread: hcp ? Math.abs(hcp[0]) : 0, starterNow: r[2] === 1 });
        }
      }
    }
  }
}
log(`líneas de jugador con resultado: ${lines.length} (${new Set(lines.map((x) => x.g.id)).size} partidos)`);

// ---- Datos de cada línea ----
const W = (k) => 0.9 ** k;
function ctx(L) {
  const hist = before(logs.get(L.id) || [], L.t, 10);
  if (hist.length < 5) return null;
  const team = (L.side ? L.g.a : L.g.h)[0];
  const opp = (L.side ? L.g.h : L.g.a)[0];
  // Compañeros habituales que no jugaron hoy: minutos que faltan.
  const recent = before(teamGames.get(team) || [], L.t, 10);
  const regulars = new Map();
  for (const tg of recent) for (const r of tg.g.p[tg.side]) {
    const x = regulars.get(r[0]) || { n: 0, min: 0, st: 0 };
    x.n++;
    x.min += r[3] || 0;
    x.st += r[2];
    regulars.set(r[0], x);
  }
  const today = new Set(L.g.p[L.side].map((r) => r[0]));
  let missing = 0;
  for (const [pid, x] of regulars) if (pid !== L.id && x.n >= Math.min(5, recent.length) && x.min / x.n >= 20 && !today.has(pid)) missing += x.min / x.n;
  // Rival por posición: por minuto, lo que hicieron los de esa posición contra él.
  const pos = positionOfName(L.name);
  let oppFactor = 1;
  if (pos) {
    const allowed = { v: 0, min: 0 };
    for (const tg of before(teamGames.get(opp) || [], L.t, 10)) for (const r of tg.g.p[1 - tg.side]) if (positionOfName(r[1]) === pos && r[3] > 0) {
      const v = statValue(rowOf(r), L.code);
      if (v != null) (allowed.v += v), (allowed.min += r[3]);
    }
    const lg = leagueRate(L.code, pos, L.t);
    if (allowed.min > 300 && lg > 0) oppFactor = allowed.v / allowed.min / lg;
  }
  const starts = hist.filter((h) => h.starter).length;
  return { hist, missing, oppFactor, starter: starts * 2 >= hist.length };
}
// Por minuto de la liga para una posición y estadística (partidos de los 30 días anteriores).
const leagueCache = new Map();
function leagueRate(code, pos, t) {
  const key = `${code}|${pos}|${Math.floor(t / 86400)}`;
  if (leagueCache.has(key)) return leagueCache.get(key);
  let v = 0;
  let min = 0;
  for (const g of games) {
    if (g.t >= t - 3600 || g.t < t - 30 * 86400) continue;
    for (const side of [0, 1]) for (const r of g.p[side]) if (r[3] > 0 && positionOfName(r[1]) === pos) {
      const x = statValue(rowOf(r), code);
      if (x != null) (v += x), (min += r[3]);
    }
  }
  const out = min ? v / min : 0;
  leagueCache.set(key, out);
  return out;
}

// Media y varianza por minuto (b, c, d, e), con la dispersión de la actual.
function perMinute(L, c, { alpha = 0, beta = 0, gamma = 0, delta = 0 } = {}) {
  const base = playerProbability(c.hist, L.code, 'over', L.line, { temp: 1 });
  if (!base) return null;
  const h = c.hist.filter((x) => x.min > 0);
  let sv = 0;
  let sm = 0;
  let sw = 0;
  let smin = 0;
  h.forEach((x, k) => {
    const v = statValue(x, L.code);
    if (v == null) return;
    sv += W(k) * v;
    sm += W(k) * x.min;
    sw += W(k);
    smin += W(k) * x.min;
  });
  if (!sm) return null;
  let rate = sv / sm;
  let mins = smin / sw;
  mins *= 1 + (alpha * c.missing) / 240;
  rate *= 1 + (beta * c.missing) / 240;
  rate *= c.oppFactor ** gamma;
  if (c.starter && L.spread > 6) mins *= 1 - (delta * (L.spread - 6)) / 10;
  const m = Math.max(0.05, rate * mins);
  const variance = (base.sd ** 2 * m) / Math.max(0.05, base.mean);
  return overProbability(m, variance, L.line);
}

// ---- Calibración en logit con la primera mitad, medida en la segunda ----
const days = [...new Set(lines.map((x) => x.day))].sort();
const cut = days[Math.floor(days.length / 2)];
const loss = (list, p) => -list.reduce((a, x, i) => a + (x.y ? Math.log(clamp(p[i], 1e-6, 1)) : Math.log(clamp(1 - p[i], 1e-6, 1))), 0) / list.length;
function fitCal(z, y) {
  // Regresión logística de una variable (a·z + b) con Newton.
  let a = 1;
  let b = 0;
  for (let it = 0; it < 50; it++) {
    let g1 = 0, g2 = 0, h11 = 0, h12 = 0, h22 = 0;
    for (let i = 0; i < z.length; i++) {
      const p = sig(a * z[i] + b);
      const e = p - y[i];
      const w = p * (1 - p);
      g1 += e * z[i];
      g2 += e;
      h11 += w * z[i] * z[i];
      h12 += w * z[i];
      h22 += w;
    }
    const det = h11 * h22 - h12 * h12 + 1e-9;
    a -= (h22 * g1 - h12 * g2) / det;
    b -= (h11 * g2 - h12 * g1) / det;
  }
  return { a, b };
}

const usable = lines.map((L) => ({ L, c: ctx(L) })).filter((x) => x.c);
log(`con al menos 5 partidos antes: ${usable.length} · días ${days[0]} a ${days[days.length - 1]} · prueba desde el ${cut}`);
const train = usable.filter((x) => x.L.day < cut);
const test = usable.filter((x) => x.L.day >= cut);
const variants = {
  'a) actual': (L, c) => playerProbability(c.hist, L.code, 'over', L.line)?.p ?? null,
  'b) por minuto': (L, c) => perMinute(L, c),
};
// Ajuste de cada parámetro en la primera mitad (rejilla), uno sobre el anterior.
function evalTrain(fn) {
  const rows = train.map((x) => ({ y: x.L.y, p: fn(x.L, x.c) })).filter((r) => r.p != null);
  const cal = fitCal(rows.map((r) => logit(r.p)), rows.map((r) => r.y));
  return loss(rows, rows.map((r) => sig(cal.a * logit(r.p) + cal.b)));
}
const best = (grid, make) => grid.map((v) => [v, evalTrain(make(v))]).sort((x, y) => x[1] - y[1])[0][0];
const alpha = best([0, 0.5, 1, 1.5, 2, 3], (v) => (L, c) => perMinute(L, c, { alpha: v }));
const beta = best([0, 0.25, 0.5, 1, 1.5], (v) => (L, c) => perMinute(L, c, { alpha, beta: v }));
variants[`c) + compañeros fuera (minutos ×${alpha}, uso ×${beta})`] = (L, c) => perMinute(L, c, { alpha, beta });
const gamma = best([0, 0.25, 0.5, 0.75, 1], (v) => (L, c) => perMinute(L, c, { alpha, beta, gamma: v }));
variants[`d) + rival por posición (γ ${gamma})`] = (L, c) => perMinute(L, c, { alpha, beta, gamma });
const delta = best([0, 0.05, 0.1, 0.2, 0.3], (v) => (L, c) => perMinute(L, c, { alpha, beta, gamma, delta: v }));
variants[`e) + paliza (δ ${delta})`] = (L, c) => perMinute(L, c, { alpha, beta, gamma, delta });

log(`\nPérdida logarítmica en la segunda mitad (menos es mejor; 0.6931 = 50 %):`);
const houseLoss = loss(test.map((x) => x.L), test.map((x) => x.L.house));
log(`  casa (sin margen)                                  ${houseLoss.toFixed(4)}  n=${test.length}`);
const results = {};
for (const [name, fn] of Object.entries(variants)) {
  const tr = train.map((x) => ({ y: x.L.y, p: fn(x.L, x.c) })).filter((r) => r.p != null);
  const cal = fitCal(tr.map((r) => logit(r.p)), tr.map((r) => r.y));
  const te = test.map((x) => ({ ...x.L, p: fn(x.L, x.c) })).filter((r) => r.p != null);
  const pc = te.map((r) => sig(cal.a * logit(r.p) + cal.b));
  // Mezcla con la casa (solo para comparar: cuánto le agrega el modelo a la cuota).
  const mix = fitCal(tr.map((r, i) => logit(sig(cal.a * logit(r.p) + cal.b)) - logit(train[i]?.L.house ?? 0.5)), tr.map((r) => r.y));
  results[name] = { loss: loss(te, pc), n: te.length, cal };
  // Apuestas: el lado que el modelo calibrado ve 3 puntos por encima de la casa.
  let bets = 0;
  let profit = 0;
  te.forEach((r, i) => {
    const pOver = pc[i];
    if (pOver - r.house > 0.03) (bets++, (profit += r.y ? r.over - 1 : -1));
    else if (r.house - pOver > 0.03) (bets++, (profit += r.y ? -1 : r.under - 1));
  });
  log(`  ${name.padEnd(50)} ${results[name].loss.toFixed(4)}  n=${te.length}  calibración ${cal.a.toFixed(2)}·logit${cal.b >= 0 ? '+' : ''}${cal.b.toFixed(2)}  · apuestas con 3 puntos sobre la casa: ${bets}, ROI ${bets ? ((profit / bets) * 100).toFixed(1) : '-'}%`);
  void mix;
}
log(`\nParámetros elegidos en la primera mitad: compañeros fuera minutos ${alpha}, uso ${beta}; rival por posición ${gamma}; paliza ${delta}`);
// Por estadística, la actual frente a la mejor.
const names = Object.keys(results);
const bestName = names.reduce((a, b) => (results[b].loss < results[a].loss ? b : a));
log(`\nPor estadística (segunda mitad): actual / ${bestName.split(' ')[0]} / casa`);
for (const code of Object.keys(PLAYER_STATS)) {
  const te = test.filter((x) => x.L.code === code);
  if (te.length < 30) continue;
  const row = [variants[names[0]], variants[bestName]].map((fn, j) => {
    const cal = results[[names[0], bestName][j]].cal;
    const rs = te.map((x) => ({ ...x.L, p: fn(x.L, x.c) })).filter((r) => r.p != null);
    return loss(rs, rs.map((r) => sig(cal.a * logit(r.p) + cal.b))).toFixed(4);
  });
  log(`  ${code.padEnd(8)} n=${String(te.length).padStart(4)}  ${row.join(' / ')} / ${loss(te.map((x) => x.L), te.map((x) => x.L.house)).toFixed(4)}`);
}

// ---- Calibración por estadística, mezcla con la casa y apuestas por ventaja ----
{
  const fn = variants[names[0]];
  const tr = train.map((x) => ({ ...x.L, p: fn(x.L, x.c) })).filter((r) => r.p != null);
  const te = test.map((x) => ({ ...x.L, p: fn(x.L, x.c) })).filter((r) => r.p != null);
  const global = fitCal(tr.map((r) => logit(r.p)), tr.map((r) => r.y));
  const byCode = {};
  for (const code of new Set(tr.map((r) => r.code))) {
    const list = tr.filter((r) => r.code === code);
    byCode[code] = list.length >= 150 ? fitCal(list.map((r) => logit(r.p)), list.map((r) => r.y)) : global;
  }
  const pg = te.map((r) => sig(global.a * logit(r.p) + global.b));
  const ps = te.map((r) => sig(byCode[r.code]?.a * logit(r.p) + byCode[r.code]?.b));
  log(`\nCalibración (actual): una para todas ${loss(te, pg).toFixed(4)} · una por estadística ${loss(te, ps).toFixed(4)}`);
  // Mezcla: a·logit(modelo calibrado) + b·logit(casa) + c, ajustada en la primera mitad.
  const zt = tr.map((r) => [logit(sig(global.a * logit(r.p) + global.b)), logit(r.house)]);
  let w = [0.5, 0.5, 0];
  for (let it = 0; it < 300; it++) {
    const g = [0, 0, 0];
    zt.forEach((z, i) => {
      const e = sig(w[0] * z[0] + w[1] * z[1] + w[2]) - tr[i].y;
      g[0] += e * z[0];
      g[1] += e * z[1];
      g[2] += e;
    });
    w = w.map((x, k) => x - (0.5 * g[k]) / zt.length);
  }
  const pm = te.map((r, i) => sig(w[0] * logit(pg[i]) + w[1] * logit(r.house) + w[2]));
  log(`Mezcla con la casa: ${loss(te, pm).toFixed(4)} (peso modelo ${w[0].toFixed(2)}, casa ${w[1].toFixed(2)}) · casa sola ${loss(te, te.map((r) => r.house)).toFixed(4)}`);
  log(`\nApuestas en la segunda mitad según la ventaja del modelo calibrado sobre la casa (sin margen):`);
  for (const th of [0, 0.02, 0.03, 0.05, 0.07]) {
    for (const [label, sel] of [['Más', 'over'], ['Menos', 'under'], ['las dos', 'both']]) {
      let n = 0;
      let won = 0;
      let profit = 0;
      te.forEach((r, i) => {
        const e = pg[i] - r.house;
        if ((sel !== 'under' && e > th) || (sel === 'both' && false)) (n++, r.y ? ((won += 1), (profit += r.over - 1)) : (profit -= 1));
        if ((sel !== 'over' && -e > th)) (n++, r.y ? (profit -= 1) : ((won += 1), (profit += r.under - 1)));
      });
      log(`  ventaja > ${(th * 100).toFixed(0)} pts · ${label.padEnd(7)} n=${String(n).padStart(5)}  acierto ${n ? ((won / n) * 100).toFixed(1) : '-'}%  ROI ${n ? ((profit / n) * 100).toFixed(1) : '-'}%`);
    }
  }
  // Lo que hace hoy la página: el lado más probable para el modelo calibrado.
  let n = 0, won = 0, profit = 0;
  te.forEach((r, i) => {
    n++;
    if (pg[i] >= 0.5) r.y ? ((won += 1), (profit += r.over - 1)) : (profit -= 1);
    else r.y ? (profit -= 1) : ((won += 1), (profit += r.under - 1));
  });
  log(`  como la página hoy (el lado más probable) n=${n} acierto ${((won / n) * 100).toFixed(1)}% ROI ${((profit / n) * 100).toFixed(1)}%`);
}
