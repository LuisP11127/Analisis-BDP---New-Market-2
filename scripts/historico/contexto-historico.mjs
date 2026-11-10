// Contexto con los históricos (data/historico: fútbol de ESPN y Sofascore, NBA, Euroliga,
// ACB y MLB con sus cuotas reales de cierre): la misma prueba del puntaje de contexto del
// selector (docs/js/analysis/contexto.js) con años de partidos en vez de semanas, validada
// mes a mes. Sirve para saber si un contexto (liga, equipo, línea...) rinde distinto de
// forma estable, y a qué cuotas aparece cada nivel de acierto. Solo lee; no cambia nada.
// Uso: node --max-old-space-size=7000 scripts/historico/contexto-historico.mjs football|basketball|baseball
import fs from 'node:fs';
import { contextBet, fitContext, LEVELS, levelName } from '../../docs/js/analysis/contexto.js';
import { wholeLinesOk } from '../../docs/js/analysis/engine.js';
import { mainLine, settle } from '../../docs/js/analysis/markets.js';
import { marketInfo } from '../../docs/js/analysis/picks.js';
import { sidesOf } from '../../docs/js/analysis/selector.js';
import { ROOT as D } from './comun.mjs';
import { finished } from './repeticion/comun.mjs';
import { contextWalk } from './selector.mjs';

const which = process.argv[2] || 'football';
const month = (t) => new Date(t * 1000).toISOString().slice(0, 7);
const bets = [];
function add(sport, league, country, m, res, home, away, t) {
  for (const [market, lines] of Object.entries(m.k)) {
    const sides = sidesOf(market);
    if (!sides || !marketInfo(sport, market)) continue;
    const row = mainLine(lines, { whole: wholeLinesOk(sport, market) });
    if (!row) continue;
    const st = settle({ market, sel: sides[0], line: row[0] }, res, sport);
    if (st !== 'won' && st !== 'lost') continue;
    const y = st === 'won' ? 1 : 0;
    for (const [i, side] of sides.entries()) {
      const b = contextBet({ date: month(t), ev: `${league}:${m.id ?? m.pk}`, sport, country, league, market, side, line: row[0], odds: row[1 + i], other: row[2 - i], home, away });
      b.win = i ? 1 - y : y;
      bets.push(b);
    }
  }
}
if (which === 'football') {
  const STATS = { c: 'corners', s: 'shots', t: 'shots_on', y: 'yellows', r: 'reds' };
  for (const src of ['espn', 'sofascore']) for (const code of fs.readdirSync(`${D}/futbol/${src}`)) {
    const dir = `${D}/futbol/${src}/${code}`;
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      const d = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8'));
      for (const m of d.matches || []) {
        if (!m.k || /AET|PEN/i.test(m.st || '') || !Array.isArray(m.g) || !m.g.every(Number.isFinite)) continue;
        const ls = Array.isArray(m.ls) && m.ls.length === 2 && m.ls[0][0] + m.ls[1][0] === m.g[0] && m.ls[0][1] + m.ls[1][1] === m.g[1] ? m.ls : null;
        const stats = {};
        for (const [k, c] of Object.entries(STATS)) if (Array.isArray(m.s?.[k]) && m.s[k].every(Number.isFinite)) stats[c] = { ft: m.s[k] };
        if (stats.shots && stats.shots.ft[0] + stats.shots.ft[1] === 0) for (const k of Object.keys(stats)) delete stats[k];
        if (stats.corners && stats.corners.ft[0] + stats.corners.ft[1] === 0) delete stats.corners;
        if (stats.yellows && stats.reds) stats.cards = { ft: [stats.yellows.ft[0] + stats.reds.ft[0], stats.yellows.ft[1] + stats.reds.ft[1]] };
        add('football', code, src, m, finished(m.g, { per: ls || undefined, nReg: 2, final: m.g, stats }), `${src}:${m.h[0]}`, `${src}:${m.a[0]}`, m.t);
      }
    }
  }
} else if (which === 'basketball') {
  for (const [dir, lg] of [['nba', 'nba'], ['basquet/euroliga', 'euroliga'], ['basquet/acb', 'acb']]) for (const f of fs.readdirSync(`${D}/${dir}`)) {
    const d = JSON.parse(fs.readFileSync(`${D}/${dir}/${f}`, 'utf8'));
    for (const m of d.games || []) {
      if (!m.k || !Array.isArray(m.g)) continue;
      const per = m.q && m.q[0].length >= 4 && m.q[0].length === m.q[1].length ? m.q[0].map((v, i) => [v, m.q[1][i]]) : null;
      add('basketball', lg, lg, m, per ? { ...finished(m.g), per } : finished(m.g), `${lg}:${m.h[0]}`, `${lg}:${m.a[0]}`, m.t);
    }
  }
} else {
  for (const f of fs.readdirSync(`${D}/mlb/partidos`)) {
    const d = JSON.parse(fs.readFileSync(`${D}/mlb/partidos/${f}`, 'utf8'));
    for (const m of d.games || d.matches || d.partidos || (Array.isArray(d) ? d : [])) {
      if (!m.k || !Array.isArray(m.g) || !m.g.every(Number.isFinite)) continue;
      add('baseball', 'mlb', 'mlb', m, finished(m.g), `mlb:${m.h[0]}`, `mlb:${m.a[0]}`, m.t);
    }
  }
}
const evs = new Set(bets.map((b) => b.ev)).size;
const months = [...new Set(bets.map((b) => b.date))].sort();
console.log(which, 'apuestas', bets.length, 'partidos', evs, 'meses', months.length, months[0], months[months.length - 1]);
// Base por mercado y lado
const base = new Map();
for (const b of bets) { const k = `${b.g} ${b.side}`; const x = base.get(k) || base.set(k, [0, 0, 0, 0]).get(k); x[0]++; x[1] += b.win; x[2] += b.win ? b.odds - 1 : -1; x[3] += 1 / b.odds; }
for (const [k, x] of [...base].sort()) console.log('  ', k.padEnd(22), String(x[0]).padStart(7), 'acierto', (x[1] / x[0]).toFixed(3), 'hace falta', (x[3] / x[0]).toFixed(3), 'ROI', (x[2] / x[0] * 100).toFixed(1) + '%');
// Acierto por cuota (todas las apuestas): ¿dónde hay 70 %?
const cuts = [1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.85, 2.1];
const byOdds = cuts.map(() => [0, 0]);
for (const b of bets) { const i = cuts.findIndex((c) => b.odds < c); if (i >= 0) { byOdds[i][0]++; byOdds[i][1] += b.win; } }
console.log('  acierto por cuota:', cuts.map((c, i) => `<${c}: ${byOdds[i][0] ? (byOdds[i][1] / byOdds[i][0]).toFixed(3) : '-'} (${byOdds[i][0]})`).join(' · '));
const t0 = Date.now();
const all = fitContext(bets, new Set(LEVELS.map((l) => l.id)));
console.log('  Diferencia real entre casillas (todos los datos):');
for (const l of all.levels) if (l.count) console.log('    ', levelName(l.id).padEnd(34), 'casillas', String(l.count).padStart(6), 'sd', (l.sd * 100).toFixed(2), 'puntos', 'K', Number.isFinite(l.K) ? Math.round(l.K) : '-');
const w = contextWalk(bets, { days: 24 });
console.log('  Validación mes a mes (' + w.walk.days.length + ' meses):');
for (const l of w.levels) if (l.cells) console.log('    ', levelName(l.id).padEnd(34), l.on ? 'ENTRA' : 'no   ', 'evidencia', l.t);
for (const [f, t] of w.walk.bands) console.log(`     mejor ${f * 100} %: n=${t.n} acierto=${(t.w / t.n).toFixed(3)} hace falta=${t.need} ROI=${t.roi} ±${t.se} meses+ ${t.daysUp}/${t.daysWith}`);
console.log(`     todas: n=${w.walk.all.n} acierto=${(w.walk.all.w / w.walk.all.n).toFixed(3)} ROI=${w.walk.all.roi}   (${Math.round((Date.now() - t0) / 1000)} s)`);
