// Tablas de la simulación (out/*.jsonl). Uso: node scripts/historico/simulacion-original/reporte.mjs > reporte.md
import fs from 'node:fs';
const OUTDIR = process.env.OUT || new URL('../../../.cache/simulacion-original/', import.meta.url).pathname;
fs.mkdirSync(OUTDIR, { recursive: true });

const rows = [];
for (const s of ['football', 'basketball', 'baseball']) {
  const f = `${OUTDIR}/${s}.jsonl`;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) if (line) {
    const r = JSON.parse(line);
    r.st1 = r.st;
    // Jugadores sin ficha en el archivo: la de ESPN (la que usa el original), salvo que no encuentre al jugador.
    if (!r.st && (r.st0 === 'won' || r.st0 === 'lost')) r.st = r.st0;
    rows.push(r);
  }
}
const PERIODS = [
  ['P1 15/10–14/11', '2026-10-15', '2026-11-14'],
  ['P2 15/11–04/12', '2026-11-15', '2026-12-04'],
  ['P3 05/12–18/12', '2026-12-05', '2026-12-31'],
];
// Días con cuotas en el archivo (las cuotas empiezan el 19/10).
const days = new Map();
for (const s of ['football', 'basketball', 'baseball']) {
  const dir = `${new URL('../../../data/historico/flashscore/', import.meta.url).pathname}${s}/2026`;
  for (const f of fs.readdirSync(dir)) if (JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')).matches.some((m) => m.k)) days.set(`2026-${f.slice(0, 5)}`, true);
}
const periodOf = (date) => PERIODS.find(([, a, b]) => date >= a && date <= b)?.[0];
const nDays = Object.fromEntries(PERIODS.map(([name, a, b]) => [name, [...days.keys()].filter((d) => d >= a && d <= b).length]));
for (const r of rows) r.per = periodOf(r.date);

const PROFIT = (st, price) => ({ won: price - 1, lost: -1, half_won: (price - 1) / 2, half_lost: -0.5, void: 0 })[st];
function stats(list) {
  const done = list.filter((r) => r.st && r.st !== 'void');
  const n = done.length;
  if (!n) return null;
  const hit = done.filter((r) => r.st === 'won' || r.st === 'half_won').length;
  const profit = done.reduce((s, r) => s + PROFIT(r.st, r.price), 0);
  const stake = done.reduce((s, r) => s + (r.st.startsWith('half') ? 1 : 1), 0);
  const pmL = done.filter((r) => Number.isFinite(r.pm));
  return { pm: pmL.length ? pmL.reduce((a, r) => a + r.pm, 0) / pmL.length : null, n, hit: hit / n, odds: done.reduce((s, r) => s + r.price, 0) / n, roi: profit / stake, profit };
}
const pct = (x) => (x == null ? '–' : `${(x * 100).toFixed(1)} %`);
const sgn = (x) => (x == null ? '–' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} %`);
const LEVELS = [
  ['alta', 'Alta'],
  ['moderada_alta', 'Mod-alta'],
  ['moderada', 'Moderada'],
  ['baja', 'Baja'],
];
// Wilson: intervalo del 95 % del acierto.
const wilson = (p, n) => {
  if (!n) return null;
  const z = 1.96;
  const c = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [c - h, c + h];
};

const out = [];
const p = (s = '') => out.push(s);
const eligible = (r) => r.v !== 'cand' && r.v !== 'ana' && r.price >= 1.5 && r.level !== 'sin_nivel';

function levelTable(title, v, filter = () => true, levels = LEVELS.slice(0, 3)) {
  p(`### ${title}`);
  p();
  p('| Nivel | Periodo | Apuestas | Por día | Acierto | Casa (sin margen) | Cuota media | ROI |');
  p('|---|---|--:|--:|--:|--:|--:|--:|');
  for (const [id, name] of levels) {
    for (const [per] of [...PERIODS, ['Total']]) {
      const list = rows.filter((r) => r.v === v && eligible(r) && r.level === id && filter(r) && (per === 'Total' || r.per === per));
      const s = stats(list);
      const nd = per === 'Total' ? Object.values(nDays).reduce((a, b) => a + b, 0) : nDays[per];
      p(`| ${name} | ${per.split(' ')[0]} | ${s?.n ?? 0} | ${s ? (s.n / nd).toFixed(1) : '–'} | ${pct(s?.hit)} | ${pct(s?.pm)} | ${s ? s.odds.toFixed(2) : '–'} | ${sgn(s?.roi)} |`);
    }
  }
  p();
}

const VARIANTS = [
  ['orig_banda', '(a1) Original, cortes 80/70/60, rango 1.35–1.75 (en la práctica 1.50–1.75)'],
  ['orig_sinbanda', '(a2) Original, cortes 80/70/60, sin rango (cuota ≥ 1.50)'],
  ['origcortes_banda', '(b1) Original con los cortes de este repo 63/60/57.5, rango 1.35–1.75'],
  ['origcortes_sinbanda', '(b2) Original con los cortes de este repo 63/60/57.5, sin rango'],
  ['actual', '(c) Método actual: hitScore/levelOf con kp y la cuota sin margen de k'],
  ['crudo_sinbanda', '(d) Original con el modelo crudo (sin mezclar con el mercado), 80/70/60, sin rango — aproxima la versión que dio las Alta del historial'],
  ['crudo_banda', '(d2) Igual que (d), con rango 1.35–1.75'],
];
p(`Días con cuotas: ${Object.entries(nDays).map(([k, v]) => `${k}: ${v}`).join(' · ')}`);
p();
for (const [v, title] of VARIANTS) levelTable(title, v, () => true, v === 'actual' ? LEVELS : LEVELS.slice(0, 3));
const ana = new Set(rows.filter((r) => r.v === 'ana').map((r) => r.id));
levelTable("(c') Método actual, solo en los partidos que el original pudo analizar (4+ partidos previos de cada equipo)", 'actual', (r) => ana.has(r.id));
p(`Partidos con cuotas analizados por el original: ${ana.size}`);
p();

// Desglose por deporte y tipo de mercado (todas las fechas y por periodo), solo Alta y Mod-alta.
const typeKey = (r) => `${r.sport}:${/^OU\.pl_/.test(r.market) ? 'OU.player' : r.market}`;
function breakdown(v, levels) {
  p(`### Desglose por mercado: ${VARIANTS.find((x) => x[0] === v)[1]} — niveles ${levels.join(' + ')}`);
  p();
  p('| Mercado | Apuestas | Acierto | Cuota | ROI | P1 (n · ROI) | P2 (n · ROI) | P3 (n · ROI) |');
  p('|---|--:|--:|--:|--:|--:|--:|--:|');
  const base = rows.filter((r) => r.v === v && eligible(r) && levels.includes(r.level));
  const keys = [...new Set(base.map(typeKey))].sort();
  const lines = [];
  for (const k of keys) {
    const list = base.filter((r) => typeKey(r) === k);
    const s = stats(list);
    if (!s) continue;
    const per = PERIODS.map(([name]) => stats(list.filter((r) => r.per === name)));
    lines.push([s.n, `| ${k} | ${s.n} | ${pct(s.hit)} | ${s.odds.toFixed(2)} | ${sgn(s.roi)} | ${per.map((x) => (x ? `${x.n} · ${sgn(x.roi)}` : '–')).join(' | ')} |`]);
  }
  for (const [, l] of lines.sort((a, b) => b[0] - a[0])) p(l);
  p();
}
for (const v of ['origcortes_banda', 'actual', 'crudo_sinbanda']) breakdown(v, ['alta']);
for (const v of ['orig_sinbanda', 'origcortes_banda', 'actual', 'crudo_sinbanda']) breakdown(v, ['moderada_alta', 'moderada']);

// Hándicap de básquet a favor del visitante favorito (línea del local > 0 y se apuesta a la visita).
function awayFav(title, filter) {
  p(`### ${title}`);
  p();
  p('| Variante | Nivel | Periodo | Apuestas | Acierto | Cuota | ROI |');
  p('|---|---|---|--:|--:|--:|--:|');
  for (const [v] of VARIANTS) {
    for (const lv of [['alta'], ['moderada_alta'], ['moderada'], ['alta', 'moderada_alta', 'moderada']]) {
      for (const [per] of [...PERIODS, ['Total']]) {
        const list = rows.filter((r) => r.v === v && eligible(r) && lv.includes(r.level) && filter(r) && (per === 'Total' || r.per === per));
        const s = stats(list);
        if (!s) continue;
        p(`| ${v} | ${lv.length > 1 ? 'los 3' : lv[0]} | ${per.split(' ')[0]} | ${s.n} | ${pct(s.hit)} | ${s.odds.toFixed(2)} | ${sgn(s.roi)} |`);
      }
    }
  }
  p();
}
const isAwayFav = (r) => r.v !== 'cand' && r.sport === 'basketball' && r.market === 'HCP' && r.sel === 'away' && r.line > 0;
const isAwayDog = (r) => r.v !== 'cand' && r.sport === 'basketball' && r.market === 'HCP' && r.sel === 'away' && r.line < 0;
awayFav('Básquet, hándicap del partido a favor del visitante favorito (todas las ligas)', isAwayFav);
awayFav('Básquet, hándicap del partido a favor del visitante favorito, solo NCAA', (r) => isAwayFav(r) && /NCAA$/.test(r.league));
awayFav('Básquet, hándicap del partido al visitante que recibe puntos (no favorito), todas las ligas', isAwayDog);
awayFav('Básquet, hándicap del partido al visitante que recibe puntos, solo NCAA', (r) => isAwayDog(r) && /NCAA$/.test(r.league));

// Toda la población (sin elegir): el lado visitante favorito en todas las líneas de hándicap con cuota >= 1.5,
// como referencia (lo que da apostar siempre ese lado, sin modelo). Se calcula aparte (pop.mjs).

// Diferencias de liquidación entre la de este repositorio y la del original.
const diff = rows.filter((r) => r.st0 !== undefined && r.st1 !== r.st0);
p(`Liquidación: ${rows.filter((r) => r.st0 !== undefined).length} apuestas del original liquidadas con los dos códigos; difieren ${diff.length}.`);
const dd = {};
for (const r of diff) dd[`${typeKey(r)} ${r.st}→${r.st0}`] = (dd[`${typeKey(r)} ${r.st}→${r.st0}`] || 0) + 1;
p('```');
p(JSON.stringify(dd, null, 1));
p('```');
const unres = rows.filter((r) => !r.st);
p(`Sin liquidar (faltan datos): ${unres.length}; por mercado: ${JSON.stringify(Object.entries(unres.reduce((a, r) => ((a[typeKey(r)] = (a[typeKey(r)] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1]).slice(0, 12))}`);
console.log(out.join('\n'));
