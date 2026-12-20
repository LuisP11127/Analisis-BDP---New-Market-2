// Revisión a mano: casos de liquidación con los datos crudos del archivo.
import fs from 'node:fs';
const OUTDIR = process.env.OUT || new URL('../../../.cache/simulacion-original/', import.meta.url).pathname;
const REPO = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const rows = [];
for (const s of ['football', 'basketball', 'baseball']) for (const l of fs.readFileSync(`${OUTDIR}/${s}.jsonl`, 'utf8').split('\n')) if (l) rows.push(JSON.parse(l));
const files = new Map();
const arch = (r) => {
  const dir = `${REPO}/data/historico/flashscore/${r.sport}/2026`;
  if (!files.has(r.sport)) {
    const all = new Map();
    for (const f of fs.readdirSync(dir)) for (const m of JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')).matches) all.set(m.id, m);
    files.set(r.sport, all);
  }
  return files.get(r.sport).get(r.id);
};
const pick = (name, f, k = 1) => rows.filter((r) => r.v !== 'cand' && r.st && f(r)).slice(0, k).map((r) => [name, r]);
const frac = (l) => Math.abs(l % 1);
const cases = [
  ...pick('fútbol, línea asiática .25/.75 (goles)', (r) => r.sport === 'football' && r.market === 'OU' && [0.25, 0.75].includes(frac(r.line)) && r.st.startsWith('half'), 1),
  ...pick('fútbol, línea asiática .25/.75 (goles) ganada/perdida entera', (r) => r.sport === 'football' && r.market === 'OU' && [0.25, 0.75].includes(frac(r.line)) && !r.st.startsWith('half'), 1),
  ...pick('fútbol, hándicap asiático', (r) => r.sport === 'football' && r.market === 'HCP' && [0.25, 0.75].includes(frac(r.line)), 1),
  ...pick('fútbol, línea entera con devolución', (r) => r.sport === 'football' && r.line != null && frac(r.line) === 0 && r.st === 'void', 1),
  ...pick('fútbol, córners', (r) => r.sport === 'football' && r.market === 'OU.corners', 1),
  ...pick('fútbol, córners 1.er tiempo', (r) => r.sport === 'football' && r.market === 'OU.corners@h1', 1),
  ...pick('básquet, prórroga (total)', (r) => r.sport === 'basketball' && r.market === 'OU' && arch(r)?.q?.[0]?.length > 4, 1),
  ...pick('básquet, prórroga (hándicap)', (r) => r.sport === 'basketball' && r.market === 'HCP' && arch(r)?.q?.[0]?.length > 4, 1),
  ...pick('básquet, prórroga (ganador)', (r) => r.sport === 'basketball' && r.market === 'ML' && arch(r)?.q?.[0]?.length > 4, 1),
  ...pick('básquet, 1.er tiempo línea entera devuelta', (r) => r.sport === 'basketball' && /@h1/.test(r.market) && r.st === 'void', 1),
  ...pick('básquet, 1.er tiempo hándicap', (r) => r.sport === 'basketball' && r.market === 'HCP@h1' && r.st !== 'void', 1),
  ...pick('básquet, jugador NBA', (r) => r.sport === 'basketball' && /pl_/.test(r.market), 1),
  ...pick('béisbol, run line', (r) => r.sport === 'baseball' && r.market === 'HCP', 1),
];
for (const [name, r] of cases) {
  const m = arch(r);
  const k = m.k?.[r.market]?.find((x) => (x[0] ?? null) === (r.line ?? null));
  const pl = /#(.+)$/.exec(r.market)?.[1];
  const box = pl && m.p ? m.p.flat().find((x) => x[1] === pl) : null;
  console.log(`\n## ${name}\n${m.l.join(' / ')} · ${m.h[1]} vs ${m.a[1]} · ${new Date(m.t * 1000).toISOString().slice(0, 16)} · v=${r.v}`);
  console.log(`apuesta: ${r.market} ${r.sel} ${r.line} @ ${r.price} → repo: ${r.st} · original: ${r.st0 ?? '(no aplica)'}`);
  console.log(`marcador g=${JSON.stringify(m.g)} ls=${JSON.stringify(m.ls ?? null)} q=${JSON.stringify(m.q ?? null)} c=${JSON.stringify(m.s?.c ?? null)} c1=${JSON.stringify(m.c1 ?? null)} k=${JSON.stringify(k)}${box ? ` jugador min ${box[3]} pts ${box[4]} reb ${box[5]} ast ${box[6]} 3pm ${box[7]}` : ''}`);
}
