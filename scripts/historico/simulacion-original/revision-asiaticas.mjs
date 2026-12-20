import fs from 'node:fs';
const REPO=new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const { settle } = await import(REPO+'/docs/js/analysis/markets.js');
const { archiveResult } = await import(REPO+'/scripts/historico/calibracion.mjs');
const { evaluate } = await import((process.env.ORIG_JS || '/home/user/luisp11127/analisis-bdp/docs/js/') + 'analysis/outcomes.js');
const dir=REPO+'/data/historico/flashscore/football/2026';
const ms=fs.readdirSync(dir).flatMap(f=>JSON.parse(fs.readFileSync(dir+'/'+f)).matches);
const want=[['OU',2.25],['OU',2.75],['OU',2],['HCP',-0.25],['HCP',0],['HCP',-0.75],['HCP',-1]];
let shown=0, total=0, diff=0;
for (const m of ms) {
  const res=archiveResult(m,'football'); if(!res) continue;
  for (const [mk, lines] of Object.entries(m.k||{})) for (const [line] of lines) {
    if (!['OU','HCP','OU.corners','HCP.corners'].includes(mk)) continue;
    const sel = mk.startsWith('OU')?'over':'home';
    const a=settle({market:mk,sel,line},res,'football'); const b=evaluate(mk,sel,line,{sport:'football',...res.record});
    total++; if(a!==b) diff++;
  }
}
console.log('líneas de fútbol (todas, incl. asiáticas y enteras) liquidadas con los dos códigos:', total, 'difieren', diff);
for (const [mk,l] of want) {
  const m = ms.find(m => m.k?.[mk]?.some(x=>x[0]===l) && archiveResult(m,'football') && (mk==='OU' ? [0,0.25,-0.25,0.5,-0.5].includes(m.g[0]+m.g[1]-l) : [0,0.25,-0.25,0.5,-0.5].includes(m.g[0]-m.g[1]+l)));
  if (!m) continue;
  const res=archiveResult(m,'football');
  const out = ['home','away','over','under'].filter(s => mk==='OU' ? s==='over'||s==='under' : s==='home'||s==='away').map(sel=>`${sel}: ${settle({market:mk,sel,line:l},res,'football')}`);
  console.log(`${mk} ${l} · ${m.h[1]} ${m.g[0]}-${m.g[1]} ${m.a[1]} (1T ${JSON.stringify(m.ls[0])}) → ${out.join(', ')}`);
}
// córners del 1.er tiempo en cero
const withC1=ms.filter(m=>m.c1&&m.s?.c); const z=withC1.filter(m=>m.c1[2]===0);
const zBig=z.filter(m=>m.s.c[0]+m.s.c[1]>=8);
console.log('partidos con c1:',withC1.length,'c1 total 0:',z.length, `(${(100*z.length/withC1.length).toFixed(1)} %)`,'de ellos con 8+ córners en el partido:',zBig.length);
// P(0 córners en 1T) esperada aprox con media 4.6 por tiempo: e^-4.6
console.log('esperado con Poisson(4.6):', (100*Math.exp(-4.6)).toFixed(1),'%');
const byLeague={};for(const m of z){const k=m.l.join('/');byLeague[k]=(byLeague[k]||0)+1};console.log(Object.entries(byLeague).sort((a,b)=>b[1]-a[1]).slice(0,8));
