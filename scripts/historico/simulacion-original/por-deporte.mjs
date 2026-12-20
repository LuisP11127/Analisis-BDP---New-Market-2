import fs from 'node:fs';
const OUTDIR = process.env.OUT || new URL('../../../.cache/simulacion-original/', import.meta.url).pathname;
fs.mkdirSync(OUTDIR, { recursive: true });
const rows=[];for(const s of ['football','basketball','baseball'])for(const l of fs.readFileSync(`${OUTDIR}/${s}.jsonl`,'utf8').split('\n'))if(l){const r=JSON.parse(l);if(!r.st&&(r.st0==='won'||r.st0==='lost'))r.st=r.st0;rows.push(r)}
const per=(d)=>d<='2026-11-14'?'P1':d<='2026-12-04'?'P2':'P3';
const P=(st,p)=>({won:p-1,lost:-1,half_won:(p-1)/2,half_lost:-0.5,void:0})[st];
const f=(l)=>{const d=l.filter(r=>r.st&&r.st!=='void');if(!d.length)return '–';const h=d.filter(r=>r.st==='won'||r.st==='half_won').length/d.length;const roi=d.reduce((s,r)=>s+P(r.st,r.price),0)/d.length;return `${d.length} · ${(h*100).toFixed(1)} % · ${roi>=0?'+':''}${(roi*100).toFixed(1)} %`};
console.log('| Variante | Deporte | Nivel | P1 | P2 | P3 | Total |\n|---|---|---|---|---|---|---|');
for(const v of ['orig_banda','origcortes_banda','actual','crudo_sinbanda'])for(const sp of ['football','basketball','baseball'])for(const lv of ['alta','moderada_alta','moderada']){
 const l=rows.filter(r=>r.v===v&&r.sport===sp&&r.level===lv&&r.price>=1.5);if(!l.length)continue;
 console.log(`| ${v} | ${sp} | ${lv} | ${['P1','P2','P3'].map(p=>f(l.filter(r=>per(r.date)===p))).join(' | ')} | ${f(l)} |`)}
