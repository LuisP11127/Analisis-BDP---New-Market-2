// "Calibradas NBA" (sección del Selector). Dos usos:
//
//   node scripts/historico/calibradas.mjs                  → docs/data/modelo/calibradas.json
//     Cada día, en el flujo "Archivo diario": lo que se sabe de cada jugador y equipo de la
//     NBA, y los pesos de la calibración con las líneas de Betano resueltas en el historial.
//   node scripts/historico/calibradas.mjs --matriz <dir>   → variables para entrenar
//     (calibradas-entrenar.py), una vez por temporada.
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { CalHistory, CAL_STATS, FINE_STATS, MIN_VARS, STAT_VARS, bestOfDay, calState, calTeam, fitMix, gameContext, gameLines, minVars, missedOf, mixOver, statVars, teamToday } from '../../docs/js/analysis/calibradas.js';

const DIR = 'data/historico/nba';
const DAYS = 'docs/data/historial';
const TREES = 'docs/data/modelo/calibradas-arboles.json';
const OUT = 'docs/data/modelo/calibradas.json';
// Días del historial con los que se ajustan los pesos: los últimos 45.
const WINDOW = 45;
const arg = (k) => { const i = process.argv.indexOf(k); return i < 0 ? null : process.argv[i + 1]; };

export async function readGames(from = 0) {
  const files = (await fs.readdir(DIR)).filter((f) => /^\d{4}\.json$/.test(f) && Number(f.slice(0, 4)) >= from).sort();
  const games = [];
  for (const f of files) for (const g of JSON.parse(await fs.readFile(`${DIR}/${f}`, 'utf8')).games) if (g.ty !== 1 && g.p?.length === 2) games.push([g, Number(f.slice(0, 4))]);
  return games.sort((a, b) => a[0].t - b[0].t);
}

// ---- Variables para entrenar ----

// En las temporadas pasadas solo se sabe quién jugó. Antes del partido no se sabe quién se
// queda sin entrar por decisión del entrenador: con la frecuencia medida en 2026-27, según
// sus minutos, ese jugador cuenta como disponible (o quien volvió, como baja).
const interp = (x, X, Y) => { let i = 0; while (i < X.length - 2 && x > X[i + 1]) i++; const f = Math.max(0, Math.min(1, (x - X[i]) / (X[i + 1] - X[i]))); return Y[i] + f * (Y[i + 1] - Y[i]); };
const AT = [0, 12, 15, 18, 21, 25, 30];
const benched = (pm) => interp(pm, AT, [0.75, 0.75, 0.6, 0.4, 0.22, 0.14, 0.05]);
const surprise = (pm) => interp(pm, AT, [0.8, 0.8, 0.65, 0.45, 0.28, 0.16, 0.07]);
const chance = (id, t) => { const x = Math.sin(Number(id) * 12.9898 + (t % 1e6) * 0.78233) * 43758.5453; return x - Math.floor(x); };

export async function matrix(dir, { noise = true, from = 2013, to = 9999 } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const H = new CalHistory();
  const names = Object.keys(CAL_STATS);
  const out = { meta: createWriteStream(`${dir}/meta.f64`), x: createWriteStream(`${dir}/x.f32`) };
  let rows = 0;
  let width = 0;
  const flush = async (s, buf) => { if (!s.write(Buffer.from(buf.buffer))) await new Promise((r) => s.once('drain', r)); };
  let gi = 0;
  for (const [g, y] of await readGames()) {
    gi++;
    const ids = [String(g.h[0]), String(g.a[0])];
    const played = g.p.map((side) => new Map(side.filter((p) => p[3] > 0).map((p) => [String(p[0]), p])));
    const T = ids.map((id) => H.teamProfile(id));
    if (y >= from && y <= to && ids.every((id) => Number(id) <= 30) && T.every((x) => x && x.n >= 4) && played.every((m) => m.size >= 5)) {
      const today = ids.map((id, s) => {
        const known = new Map(H.roster(id).map((p) => [p.id, p]));
        for (const j of played[s].keys()) { const p = H.profile(j); if (p) known.set(j, p); }
        return teamToday(T[s], [...known.values()].map((p) => {
          const missed = missedOf(p, T[s]) >= 1;
          const luck = noise ? chance(p.id, g.t) : 1;
          return { p, out: played[s].has(p.id) ? missed && luck < surprise(p.pm) : !(!missed && luck < benched(p.pm)) };
        }));
      });
      const meta = [];
      const x = [];
      for (const s of [0, 1]) for (const [j, row] of played[s]) {
        const p = H.profile(j);
        if (!p || p.n < 10 || p.pm < 6) continue;
        const c = gameContext(p, today[s], today[1 - s], { t: g.t, home: s === 0, y });
        const own = names.map((k) => statVars(p, c, k, 1));
        const v = [...minVars(p, c), ...own[0].slice(15), ...own.flatMap((o) => o.slice(2, 15)), ...row.slice(3, 18).map((z) => Number(z) || 0)];
        width = v.length;
        x.push(...v);
        meta.push(y, g.t, Number(j), gi, Number(ids[s]));
        rows++;
      }
      if (rows) { await flush(out.meta, Float64Array.from(meta)); await flush(out.x, Float32Array.from(x)); }
    }
    H.add(g, y);
  }
  for (const s of Object.values(out)) await new Promise((r) => s.end(r));
  await fs.writeFile(`${dir}/columnas.json`, JSON.stringify({ rows, width, meta: ['y', 't', 'id', 'gi', 'eq'], min: MIN_VARS, comunes: STAT_VARS.slice(15), propias: STAT_VARS.slice(2, 15), mercados: names, columnas: ['min', 'pts', 'reb', 'ast', 'tpm', 'stl', 'blk', 'tov', 'oreb', 'dreb', 'ftm', 'fgm', 'fga', 'tpa', 'fta'] }));
  console.log(`Calibradas: ${rows} filas de ${width} columnas en ${dir}`);
}

// ---- Líneas de Betano ya resueltas ----

const PAIR = /(Apuesta Total|Betano) Más ([\d.]+) \/ Menos ([\d.]+)/g;

// Las líneas de jugador de un día del historial, por partido, con las dos cuotas de cada
// casa como las leyó el último análisis: [{ ev, home, away, start, lines }].
export function historyLines(doc) {
  const games = new Map();
  for (const a of [...(doc.analyses || [])].sort((x, y) => String(x.created).localeCompare(String(y.created)))) {
    for (const p of a.picks || []) {
      const m = /^OU\.pl_([^#]+)#(.+)$/.exec(p.market);
      const ev = a.events?.[p.eventId];
      if (!m || !(CAL_STATS[m[1]] || FINE_STATS[m[1]]) || p.line == null || !/^NBA\b/.test(ev?.league || '')) continue;
      const l = { ev: p.eventId, stat: m[1], player: m[2], side: p.pl?.side, line: p.line, at: [], be: [] };
      for (const [, house, over, under] of String((p.factors || []).find((f) => f.startsWith('Línea más pareja')) || '').matchAll(PAIR)) l[house === 'Betano' ? 'be' : 'at'] = [Number(over), Number(under)];
      if (!l.at.length && !l.be.length) continue;
      if (!games.has(p.eventId)) games.set(p.eventId, { ev: p.eventId, home: ev.home?.name ?? ev.home, away: ev.away?.name ?? ev.away, start: Number(p.start) / 1000, lines: new Map() });
      games.get(p.eventId).lines.set(`${p.market}|${p.line}`, l);
    }
  }
  return [...games.values()].map((g) => ({ ...g, lines: [...g.lines.values()] }));
}

// Recorre todos los partidos; en los que tienen cuotas en el historial calcula antes cada
// línea y la guarda con su resultado: [{ day, id, stat, line, own, q, house, be, won }].
export async function solved(model, H, { from = null } = {}) {
  const files = (await fs.readdir(DAYS)).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(from ? 0 : -WINDOW);
  const pending = [];
  for (const f of files) {
    if (from && f < from) continue;
    const doc = JSON.parse(await fs.readFile(`${DAYS}/${f}`, 'utf8'));
    for (const g of historyLines(doc)) if (g.lines.some((l) => CAL_STATS[l.stat] && l.be.length)) pending.push({ ...g, day: f.slice(0, 10) });
  }
  const rows = [];
  for (const [g, y] of await readGames()) {
    const [h, a] = [g.h, g.a].map((t) => calTeam(t[2]));
    const mine = pending.filter((x) => Math.abs(x.start - g.t) < 6 * 3600 && calTeam(x.home) === h && calTeam(x.away) === a);
    if (mine.length) {
      const players = [...H.players.keys()].map((id) => H.profile(id));
      const [home, away] = [g.h, g.a].map((t) => H.teamProfile(t[0]));
      const real = new Map(g.p.flat().filter((p) => p[3] > 0).map((p) => [String(p[0]), p]));
      for (const x of mine) for (const l of gameLines({ home, away, players, start: x.start }, x.lines, model, null)) {
        const row = real.get(l.id);
        if (!row) continue; // no jugó: la casa anula
        const value = CAL_STATS[l.stat].reduce((n, i) => n + (Number(row[3 + i]) || 0), 0);
        rows.push({ day: x.day, ev: x.ev, id: l.id, player: l.player, stat: l.stat, line: l.line, own: l.own, q: l.q, house: l.house, be: l.be, won: value > l.line });
      }
    }
    H.add(g, y);
  }
  return rows;
}

const forFit = (rows) => rows.map((r) => ({ stat: r.stat, q: r.q, p: r.own, s: r.house, won: r.won }));

// Prueba sin ver el día: los pesos se ajustan con los demás días y se eligen las del día.
export function leaveOneOut(rows, rule = {}) {
  const days = [...new Set(rows.map((r) => r.day))].sort();
  const bets = [];
  const all = [];
  for (const d of days) {
    const w = fitMix(forFit(rows.filter((r) => r.day !== d)));
    const today = rows.filter((r) => r.day === d).map((r) => ({ ...r, over: mixOver(w, r.stat, r.q, r.own, r.house) }));
    all.push(...today);
    for (const b of bestOfDay(today, rule)) bets.push({ ...b, hit: b.sel === 'over' ? b.won : !b.won });
  }
  const hits = bets.filter((b) => b.hit);
  return { bets, all, test: { dias: days.length, desde: days[0], hasta: days.at(-1), n: bets.length, ganadas: hits.length, p: bets.reduce((n, b) => n + b.p, 0) / Math.max(1, bets.length), unidades: hits.reduce((n, b) => n + b.odds, 0) - bets.length } };
}

// ---- Estado diario ----

async function daily() {
  const model = JSON.parse(await fs.readFile(TREES, 'utf8'));
  const H = new CalHistory();
  const rows = await solved(model, H);
  const { test } = leaveOneOut(rows);
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const state = { ...calState(H), pesos: fitMix(forFit(rows)), prueba: { ...test, p: r4(test.p), unidades: r4(test.unidades) } };
  await fs.writeFile(OUT, JSON.stringify(state));
  console.log(`Calibradas: ${state.jugadores.length} jugadores y ${state.equipos.length} equipos, hasta ${new Date(state.hasta * 1000).toISOString()}; pesos con ${rows.length} líneas de ${test.dias} días; sin ver el día: ${test.ganadas} de ${test.n} (esperaba ${(100 * test.p).toFixed(1)}%)`);
}

if (process.argv[1]?.endsWith('calibradas.mjs')) {
  if (arg('--matriz')) await matrix(arg('--matriz'), { noise: !process.argv.includes('--sin-ruido') });
  else await daily();
}
