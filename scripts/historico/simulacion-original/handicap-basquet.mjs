// Hándicap de básquet en todas las líneas de Apuesta Total del archivo (sin modelo):
// lado y periodo, cuota >= 1.5. Liquidación con el código de este repositorio.
import fs from 'node:fs';
const REPO = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const { settle } = await import(REPO + '/docs/js/analysis/markets.js');
const { archiveResult } = await import(REPO + '/scripts/historico/calibracion.mjs');
const { limaDateOf } = await import(REPO + '/docs/js/util.js');
const dir = `${REPO}/data/historico/flashscore/basketball/2026`;
const per = (d) => (d <= '2026-11-14' ? 'P1' : d <= '2026-12-04' ? 'P2' : 'P3');
const acc = {};
const add = (k, st, price) => {
  const a = (acc[k] ||= { n: 0, w: 0, pr: 0 });
  if (!st || st === 'void') return;
  a.n++;
  if (st === 'won' || st === 'half_won') a.w++;
  a.pr += { won: price - 1, lost: -1, half_won: (price - 1) / 2, half_lost: -0.5 }[st];
};
for (const f of fs.readdirSync(dir).sort()) {
  for (const m of JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')).matches) {
    const lines = m.k?.HCP;
    if (!lines) continue;
    const res = archiveResult(m, 'basketball');
    const P = per(limaDateOf(m.t * 1000));
    const ncaa = m.l[1] === 'NCAA' ? 'NCAA' : 'resto';
    // Solo la línea más pareja de cada partido (la que la casa pone como principal) y todas.
    const main = lines.reduce((a, b) => (Math.abs(1 / b[1] - 1 / b[2]) < Math.abs(1 / a[1] - 1 / a[2]) ? b : a));
    for (const [line, ph, pa] of lines) {
      if (Math.abs(line % 1) !== 0.5) continue; // solo líneas .5 (las enteras pueden devolver)
      for (const [sel, price] of [['home', ph], ['away', pa]]) {
        if (!(price >= 1.5)) continue;
        // Visitante favorito: la línea del local es > 0 (el local recibe puntos).
        const role = sel === 'away' ? (line > 0 ? 'visita favorita (da puntos)' : 'visita no favorita (recibe puntos)') : line < 0 ? 'local favorito (da puntos)' : 'local no favorito (recibe puntos)';
        const st = settle({ market: 'HCP', sel, line }, res, 'basketball');
        for (const lg of [ncaa, 'todas']) {
          add(`${lg} | ${role} | ${P}`, st, price);
          if (line === main[0]) add(`${lg} | ${role} | ${P} | línea principal`, st, price);
        }
      }
    }
  }
}
for (const [k, a] of Object.entries(acc).sort()) if (a.n) console.log(`${k} | n ${a.n} | acierto ${((100 * a.w) / a.n).toFixed(1)} % | ROI ${((100 * a.pr) / a.n).toFixed(1)} %`);
