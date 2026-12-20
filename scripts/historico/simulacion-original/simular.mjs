// Simulación del método del original (LuisP11127/Analisis-BDP) con los mercados y las
// cuotas reales de Apuesta Total del archivo diario de este repositorio, y del método
// actual (hitScore/levelOf con kp). Uso: node scripts/historico/simulacion-original/simular.mjs <deporte> [--limit N]
// Escribe out/<deporte>.jsonl con cada apuesta elegida por cada variante.
import fs from 'node:fs';
import path from 'node:path';
const OUTDIR = process.env.OUT || new URL('../../../.cache/simulacion-original/', import.meta.url).pathname;
fs.mkdirSync(OUTDIR, { recursive: true });

const REPO = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
// Copia del original (git clone https://github.com/LuisP11127/analisis-bdp): ORIG_JS=<clon>/docs/js/
const O = process.env.ORIG_JS || '/home/user/luisp11127/analisis-bdp/docs/js/';

const { baseCandidates, applyMethod } = await import(O + 'analysis/engine.js');
const OP = await import(O + 'analysis/picks.js');
const { evaluate } = await import(O + 'analysis/outcomes.js');
const { sportOf } = await import(O + 'sports.js');
const { teamStatsFrom } = await import(O + 'analysis/teamstats.js');
const { playerSlug } = await import(O + 'analysis/catalog.js');
const { findGame } = await import(O + 'analysis/players.js');
const CP = await import(REPO + '/docs/js/analysis/picks.js');
const { settle } = await import(REPO + '/docs/js/analysis/markets.js');
const { archiveResult } = await import(REPO + '/scripts/historico/calibracion.mjs');
const { limaDateOf } = await import(REPO + '/docs/js/util.js');

const sport = process.argv[2];
const LIMIT = process.argv.includes('--limit') ? Number(process.argv[process.argv.indexOf('--limit') + 1]) : Infinity;
const DATA = path.join(REPO, 'data/historico');
const HOUR = 3600e3;
const DAY = 86400e3;
const ARCH0 = Date.parse('2026-10-15T05:00:00Z'); // inicio del archivo (00:00 en Lima)
const MIN_HISTORY = 4; // partidos anteriores de cada equipo para analizar (como la repetición)
const EXCLUDED = new Set(['BTTS@h1']); // pedido: no se incluye ambos anotan del 1.er tiempo
const SIDES = { OU: ['over', 'under'], HCP: ['home', 'away'], BTTS: ['yes', 'no'], ML: ['home', 'away'] };
const PL_STAT = { pts: 'pts', reb: 'reb', ast: 'ast', '3pm': 'threes', pra: 'pra', pr: 'pr', pa: 'pa', ra: 'ra' };
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const typeOf = (market) => market.split('.')[0].split('@')[0].split('#')[0];

// ---- Archivo ----
function loadArchive(s) {
  const dir = path.join(DATA, 'flashscore', s, '2026');
  const out = [];
  for (const f of fs.readdirSync(dir).sort()) for (const m of readJson(path.join(dir, f)).matches) out.push({ ...m, ms: m.t * 1000, file: f });
  const seen = new Set();
  return out.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true))).sort((a, b) => a.ms - b.ms);
}
const matches = loadArchive(sport);

// ---- Historia de cada equipo ----
// Vista de un partido para un equipo: { start, home, gf, ga, r, stats }.
const res3 = (gf, ga) => (gf > ga ? 'W' : gf < ga ? 'L' : 'D');
function footballStats(s) {
  if (!s) return {};
  const st = {};
  const ok = (v) => Array.isArray(v) && v.every(Number.isFinite);
  for (const [k, name] of Object.entries({ c: 'corners', s: 'shots', t: 'shots_on', f: 'fouls', y: 'yellows', r: 'reds' })) if (ok(s[k])) st[name] = { ft: s[k] };
  const zero = (k) => st[k] && st[k].ft[0] + st[k].ft[1] === 0;
  if (zero('shots')) for (const k of ['shots', 'shots_on', 'corners', 'yellows', 'reds']) delete st[k];
  for (const k of ['shots_on', 'corners']) if (zero(k)) delete st[k];
  if (st.yellows && !st.reds && ok(s.y)) st.reds = { ft: [0, 0] };
  if (st.yellows && st.reds) st.cards = { ft: [st.yellows.ft[0] + st.reds.ft[0], st.yellows.ft[1] + st.reds.ft[1]] };
  return st;
}
const byTeam = new Map(); // id → [{ t, hId, aId, g, stats }]
const push = (id, x) => (byTeam.get(id) || byTeam.set(id, []).get(id)).push(x);
for (const m of matches) {
  const x = { t: m.ms, hId: m.h[0], aId: m.a[0], g: m.g, stats: sport === 'football' ? footballStats(m.s) : {} };
  push(m.h[0], x);
  push(m.a[0], x);
}

// Fútbol: antes del 15/10 el archivo no tiene partidos. Se suman los de ESPN y Sofascore
// (data/historico/futbol) de cada equipo, unido por día, marcador y nombres parecidos.
const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(fc|cf|sc|ac|afc|cd|ud|sd|rc|ss|as|ssc|us|vfb|vfl|tsg|sv|fsv|1\.|de|la|le|club|calcio|real|olympique|stade|sporting)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const similar = (a, b) => {
  const A = new Set(norm(a).split(' ').filter((w) => w.length > 2));
  const B = new Set(norm(b).split(' ').filter((w) => w.length > 2));
  if (!A.size || !B.size) return norm(a).slice(0, 4) === norm(b).slice(0, 4) ? 0.5 : 0;
  let k = 0;
  for (const w of A) if ([...B].some((x) => x.startsWith(w.slice(0, 4)) || w.startsWith(x.slice(0, 4)))) k++;
  return k / Math.min(A.size, B.size);
};
let linked = 0;
if (sport === 'football') {
  const hist = [];
  for (const src of ['espn', 'sofascore']) {
    const base = path.join(DATA, 'futbol', src);
    for (const code of fs.readdirSync(base)) {
      if (code.endsWith('.json')) continue;
      for (const f of fs.readdirSync(path.join(base, code))) {
        if (Number(f.slice(0, 4)) < 2025) continue;
        for (const m of readJson(path.join(base, code, f)).matches) {
          const t = m.t * 1000;
          if (t < ARCH0 - 400 * DAY || t > ARCH0 + 30 * DAY) continue;
          const extra = /AET|PEN/i.test(m.st || '');
          let g = m.g;
          if (extra) {
            if (!(Array.isArray(m.ls) && m.ls.length >= 2)) continue;
            g = [m.ls[0][0] + m.ls[1][0], m.ls[0][1] + m.ls[1][1]];
          }
          if (!Array.isArray(g) || !g.every(Number.isFinite)) continue;
          hist.push({ t, hId: `${src}:${m.h[0]}`, aId: `${src}:${m.a[0]}`, hName: m.h[1], aName: m.a[1], g, stats: extra ? {} : footballStats(m.s) });
        }
      }
    }
  }
  const byDay = new Map();
  for (const h of hist) if (h.t >= ARCH0 - 2 * DAY) {
    const d = Math.floor(h.t / DAY);
    (byDay.get(d) || byDay.set(d, []).get(d)).push(h);
  }
  const votes = new Map(); // fs id → Map(hist id → votos)
  const vote = (fsId, hId) => {
    const v = votes.get(fsId) || votes.set(fsId, new Map()).get(fsId);
    v.set(hId, (v.get(hId) || 0) + 1);
  };
  for (const m of matches) {
    if (m.ms > ARCH0 + 28 * DAY) break;
    const d = Math.floor(m.ms / DAY);
    let best = null;
    for (const k of [-1, 0, 1]) for (const h of byDay.get(d + k) || []) {
      if (Math.abs(h.t - m.ms) > 30 * HOUR || h.g[0] !== m.g[0] || h.g[1] !== m.g[1]) continue;
      const s = similar(m.h[1], h.hName) + similar(m.a[1], h.aName);
      if (s >= 1.5 && (!best || s > best.s)) best = { h, s };
    }
    if (best) {
      vote(m.h[0], best.h.hId);
      vote(m.a[0], best.h.aId);
    }
  }
  const histByTeam = new Map();
  for (const h of hist) if (h.t < ARCH0) for (const id of [h.hId, h.aId]) (histByTeam.get(id) || histByTeam.set(id, []).get(id)).push(h);
  for (const [fsId, v] of votes) {
    const [hId] = [...v].sort((a, b) => b[1] - a[1])[0];
    const pre = histByTeam.get(hId) || [];
    if (!pre.length) continue;
    linked++;
    // En la vista del equipo, el id del archivo (fsId) reemplaza al de la otra fuente.
    for (const h of pre) push(fsId, { t: h.t, hId: h.hId === hId ? fsId : h.hId, aId: h.aId === hId ? fsId : h.aId, g: h.g, stats: h.stats });
  }
  for (const list of byTeam.values()) list.sort((a, b) => a.t - b.t);
}

// Últimos n partidos del equipo antes de t0 (más recientes primero).
function before(id, t0, n, filter = () => true) {
  const list = byTeam.get(id) || [];
  const out = [];
  for (let i = list.length - 1; i >= 0 && out.length < n; i--) if (list[i].t < t0 - 3 * HOUR && filter(list[i])) out.push(list[i]);
  return out;
}
const view = (x, id) => {
  const home = x.hId === id;
  const gf = home ? x.g[0] : x.g[1];
  const ga = home ? x.g[1] : x.g[0];
  return { start: x.t, home, gf, ga, r: res3(gf, ga) };
};

// ---- Jugadores de la NBA (ESPN: últimos 12 partidos, como el original) ----
let nbaGames = [];
if (sport === 'basketball') {
  const j = readJson(path.join(DATA, 'nba/2027.json'));
  const F = j.fields;
  const BOXF = ['min', 'pts', 'reb', 'ast', 'tpm', 'tpa', 'fgm', 'fga', 'ftm', 'fta'];
  nbaGames = j.games
    .map((g) => ({
      id: g.id,
      start: g.t * 1000,
      home: { id: g.h[0], name: g.h[2] },
      away: { id: g.a[0], name: g.a[2] },
      players: g.p ? g.p.flatMap((list, side) => list.map(([, name, , ...v]) => [name, side, ...BOXF.map((f) => Number(v[F.indexOf(f)]) || 0)])) : [],
    }))
    .sort((a, b) => b.start - a.start);
}
function nbaInfo(ev) {
  const found = findGame(ev, nbaGames.filter((g) => Math.abs(g.start - ev.start) < 4 * HOUR));
  if (!found) return null;
  const g = found.game;
  const team = (id) => {
    const out = { games: [], players: {} };
    for (const x of nbaGames) {
      if (x.start >= ev.start - 3 * HOUR) continue;
      const side = x.home.id === id ? 0 : x.away.id === id ? 1 : null;
      if (side == null) continue;
      const t = side === 0 ? x.home : x.away;
      out.name ||= t.name;
      const day = Math.round(x.start / DAY);
      out.games.push(day);
      for (const [name, s, ...box] of x.players) {
        if (s !== side || !(box[0] > 0)) continue;
        const p = (out.players[playerSlug(name)] ||= { n: name, g: [] });
        p.g.push([day, ...box]);
      }
    }
    return out;
  };
  const home = team(found.swapped ? g.away.id : g.home.id);
  const away = team(found.swapped ? g.home.id : g.away.id);
  // Ficha del partido (para liquidar como el original).
  const box = {};
  for (const [name, , ...b] of g.players) box[playerSlug(name)] = b;
  return { info: { game: g.id, home, away, injuries: {} }, box };
}

// ---- Ofertas de Apuesta Total (k) con los mercados de este repositorio ----
// Devuelve las ofertas en el formato del original y, por clave del original, la del repo.
function offersOf(m) {
  const offers = [];
  const back = new Map(); // clave original (market|sel|line) → { market (repo), sel, line }
  for (const [market, lines] of Object.entries(m.k || {})) {
    if (EXCLUDED.has(market) || !CP.marketInfo(sport, market)) continue;
    const sides = SIDES[typeOf(market)];
    if (!sides) continue;
    let om = market;
    const pl = market.match(/^OU\.pl_([a-z0-9]+)#(.+)$/);
    if (pl) {
      if (!PL_STAT[pl[1]]) continue;
      om = `PL.${PL_STAT[pl[1]]}#${playerSlug(pl[2])}`;
    }
    for (const [line, a, b] of lines) {
      if (!CP.acceptsOffer(sport, market, line)) continue;
      [a, b].forEach((price, i) => {
        offers.push({ source: 'apuestatotal', market: om, sel: sides[i], line, price, ...(pl ? { player: pl[2] } : {}) });
        back.set(`${om}|${sides[i]}|${line ?? ''}`, { market, sel: sides[i], line });
      });
    }
  }
  return { offers, back };
}

// ---- Liquidación: la de este repositorio (settle con archiveResult) y la del original (evaluate) ----
function origRecord(m, box) {
  if (sport === 'football') {
    const r = archiveResult(m, sport);
    return r ? { sport, ...r.record } : null;
  }
  const rec = { sport, state: 'finalizado', final: m.g };
  if (m.q && m.q[0].length >= 4) {
    rec.per = m.q[0].map((v, i) => [v, m.q[1][i]]);
    rec.nReg = sport === 'basketball' ? 4 : 9;
  }
  if (sport === 'baseball') rec.nReg = 9;
  if (box) rec.players = box;
  return rec;
}
const PROFIT = (st, price) => ({ won: price - 1, lost: -1, half_won: (price - 1) / 2, half_lost: -0.5, void: 0 })[st];

// ---- Variantes del original ----
const VARIANTS = {
  orig_banda: { ...OP.DEFAULT_SETTINGS },
  orig_sinbanda: { ...OP.DEFAULT_SETTINGS, useOddsBand: false },
  origcortes_banda: { ...OP.DEFAULT_SETTINGS, alta: 0.63, moderadaAlta: 0.6, moderada: 0.575 },
  origcortes_sinbanda: { ...OP.DEFAULT_SETTINGS, alta: 0.63, moderadaAlta: 0.6, moderada: 0.575, useOddsBand: false },
};

const out = fs.createWriteStream(`${OUTDIR}/${sport}.jsonl`);
const cfg = sportOf(sport);
let n = 0;
let analyzed = 0;
let skipped = 0;
const t0 = Date.now();
const settleDiff = [];
for (const m of matches) {
  if (!m.k || m.ms < ARCH0) continue;
  if (n++ >= LIMIT) break;
  const date = limaDateOf(m.ms);
  const resRepo = archiveResult(m, sport);
  const nba = sport === 'basketball' && m.l[1] === 'NBA' ? nbaInfo({ start: m.ms, home: { name: m.h[1] }, away: { name: m.a[1] } }) : null;
  const rec = origRecord(m, nba?.box);
  const base = { id: m.id, date, sport, league: m.l.join(' / '), home: m.h[1], away: m.a[1] };
  const settleBoth = (repoMarket, sel, line, origMarket) => {
    const a = resRepo ? settle({ market: repoMarket, sel, line }, resRepo, sport) : null;
    const b = rec && origMarket ? evaluate(origMarket, sel, line, rec) : null;
    return { st: a, st0: b };
  };

  // (c) Método actual: kp + cuota sin margen de k, hitScore y levelOf.
  for (const [market, lines] of Object.entries(m.kp || {})) {
    if (EXCLUDED.has(market) || !CP.marketInfo(sport, market)) continue;
    const sides = SIDES[typeOf(market)];
    if (!sides) continue;
    const cands = [];
    for (const [line, p1] of lines) {
      if (!CP.acceptsOffer(sport, market, line)) continue;
      const k = (m.k?.[market] || []).find((x) => (x[0] ?? null) === (line ?? null));
      if (!k) continue;
      const q1 = 1 / k[1] / (1 / k[1] + 1 / k[2]);
      cands.push({ sel: sides[0], line, p: p1, price: k[1], pMarket: q1 }, { sel: sides[1], line, p: 1 - p1, price: k[2], pMarket: 1 - q1 });
    }
    if (!cands.length) continue;
    const best = cands.reduce((a, b) => (b.p > a.p || (b.p === a.p && b.price > a.price) ? b : a));
    const c = { sport, market, sel: best.sel, line: best.line, p: best.p, pMarket: best.pMarket, best: { price: best.price } };
    const hit = CP.hitScore(c);
    const level = best.price < CP.MIN_LEVEL_ODDS ? 'sin_nivel' : CP.levelOf(hit);
    const { st, st0 } = settleBoth(market, best.sel, best.line, null);
    out.write(JSON.stringify({ ...base, v: 'actual', market, sel: best.sel, line: best.line, price: best.price, p: best.p, pm: best.pMarket, hit, level, st }) + '\n');
  }

  // (a) y (b) Método del original.
  const H = before(m.h[0], m.ms, 30);
  const A = before(m.a[0], m.ms, 30);
  if (H.length < MIN_HISTORY || A.length < MIN_HISTORY) {
    skipped++;
    continue;
  }
  const d = { lastHome: H.map((x) => view(x, m.h[0])), lastAway: A.map((x) => view(x, m.a[0])), missing: null, votes: null, odds: null };
  const meet = before(m.h[0], m.ms, 10, (x) => x.hId === m.a[0] || x.aId === m.a[0]);
  if (meet.length) d.h2h = { homeWins: meet.filter((x) => view(x, m.h[0]).r === 'W').length, draws: meet.filter((x) => view(x, m.h[0]).r === 'D').length, awayWins: meet.filter((x) => view(x, m.h[0]).r === 'L').length };
  if (sport === 'football') {
    const withStats = (x) => Object.keys(x.stats).length > 0;
    const tsH = teamStatsFrom(before(m.h[0], m.ms, 8, withStats).map((x) => ({ home: x.hId === m.h[0], stats: x.stats })));
    const tsA = teamStatsFrom(before(m.a[0], m.ms, 8, withStats).map((x) => ({ home: x.hId === m.a[0], stats: x.stats })));
    if (Object.keys(tsH).length && Object.keys(tsA).length) d.teamStats = { home: tsH, away: tsA };
  }
  if (nba) d.players = nba.info;
  const { offers, back } = offersOf(m);
  if (!offers.length) continue;
  const ev = { id: m.id, sport, start: m.ms, state: 'pendiente', tournament: { id: m.l[1], name: m.l[1] }, category: { name: m.l[0] }, home: { id: m.h[0], name: m.h[1] }, away: { id: m.a[0], name: m.a[1] }, url: null };
  let cands;
  try {
    cands = applyMethod(baseCandidates(ev, d, offers).candidates, 'estadistico');
  } catch (e) {
    console.error('error', m.id, e.message);
    continue;
  }
  analyzed++;
  out.write(JSON.stringify({ ...base, v: 'ana' }) + '\n');
  if (sport === 'basketball') for (const c of cands) {
    if (c.market !== 'HCP' || !(c.best.price >= 1.5)) continue;
    const r = back.get(c.key);
    if (!r) continue;
    const { st } = settleBoth(r.market, r.sel, r.line, null);
    out.write(JSON.stringify({ ...base, v: 'cand', market: r.market, sel: r.sel, line: r.line, price: c.best.price, p: c.p, pm: c.pMarket, pModel: c.pModel, level: 'x', st }) + '\n');
  }
  // Modelo crudo (sin la mezcla con el mercado ni su tope): p = pModel.
  const raw = cands.filter((c) => c.pModel != null).map((c) => ({ ...c, p: c.pModel, ev: c.pModel * c.best.price - 1 }));
  for (const [v, s, list] of [...Object.entries(VARIANTS).map(([v, s]) => [v, s, cands]), ['crudo_banda', VARIANTS.orig_banda, raw], ['crudo_sinbanda', VARIANTS.orig_sinbanda, raw]]) {
    for (const pk of OP.selectPicks(list, s)) {
      const r = back.get(pk.key);
      if (!r) continue;
      const { st, st0 } = settleBoth(r.market, r.sel, r.line, pk.market);
      if (st !== st0 && settleDiff.length < 2000) settleDiff.push({ id: m.id, market: r.market, sel: r.sel, line: r.line, st, st0 });
      out.write(JSON.stringify({ ...base, v, market: r.market, sel: r.sel, line: r.line, price: pk.best.price, p: pk.p, pRaw: pk.pRaw, pm: pk.pMarket, pModel: pk.pModel, via: pk.via, level: pk.level, st, st0 }) + '\n');
    }
  }
  if (n % 500 === 0) console.error(sport, n, 'partidos', Math.round((Date.now() - t0) / 1000), 's');
}
out.end();
fs.writeFileSync(`${OUTDIR}/${sport}.meta.json`, JSON.stringify({ sport, withOdds: n, analyzed, skipped, linked, settleDiff }, null, 1));
console.error(sport, 'listo', { n, analyzed, skipped, linked, settleDiff: settleDiff.length, s: Math.round((Date.now() - t0) / 1000) });
