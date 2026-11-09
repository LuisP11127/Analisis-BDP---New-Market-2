// Puntaje de contexto del selector: casillas de cada apuesta, movimiento de la cuota,
// ajuste por niveles (cuánto varía de verdad cada contexto, medido entre partidos
// distintos), orden de las apuestas y la primera lectura de las cuotas en el archivo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { bandOfRank, bestSides, contextBet, dayContextBets, fitContext, levelGains, lineKey, moveOf, packContext, scoreContext, topShare, tracked, unpackContext } from '../docs/js/analysis/contexto.js';
import { mainLine } from '../docs/js/analysis/markets.js';
import { compactDay, expandDay } from '../docs/js/data-format.js';
import { rng } from '../docs/js/util.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bdp-contexto-'));
process.chdir(tmp);
const { archiveMatch, openingDiff, readOpening, saveOdds } = await import('../scripts/historico/archivo.mjs');
const { archiveMatches, contextWalk, matchContextBets } = await import('../scripts/historico/selector.mjs');

test('línea más pareja de las filas archivadas: .5 primero; entera solo si se permite', () => {
  const rows = [[1.5, 1.25, 3.4], [2.5, 1.8, 1.9], [3, 1.85, 1.86], [3.5, 2.6, 1.4]];
  assert.deepEqual(mainLine(rows), [2.5, 1.8, 1.9]);
  assert.equal(mainLine([[88, 1.8, 1.82]]), null);
  assert.deepEqual(mainLine([[88, 1.8, 1.82]], { whole: true }), [88, 1.8, 1.82]);
  assert.deepEqual(mainLine([[null, 1.7, 2.1]]), [null, 1.7, 2.1]);
  assert.equal(mainLine([[2.5, 1.1, 1.2]]), null, 'margen fuera de lo normal');
});

test('casillas: equipo con o en contra, jugador y tramo de la línea', () => {
  const b = contextBet({ date: 'd', ev: 'e', sport: 'basketball', country: 'ESTADOS UNIDOS', league: 'NBA - Temporada', market: 'HCP', side: 'away', line: -7.5, odds: 1.9, other: 1.9, home: 'Lakers', away: 'Suns' });
  assert.deepEqual(b.keys.ms, ['basketball~HCP~away']);
  assert.deepEqual(b.keys.tm, ['basketball~Lakers~HCP~contra', 'basketball~Suns~HCP~con']);
  assert.deepEqual(b.keys.lg, ['ESTADOS UNIDOS|NBA~HCP~away']);
  assert.deepEqual(b.keys.ln, ['basketball~HCP~away~-2']);
  assert.deepEqual(b.keys.pl, []);
  const p = contextBet({ date: 'd', ev: 'e', sport: 'basketball', market: 'OU.pl_pts#LeBron James', side: 'under', line: 24.5, odds: 1.8, other: 1.9, home: 'Lakers', away: 'Suns' });
  assert.deepEqual(p.keys.ms, ['basketball~OU.pl~under']);
  assert.deepEqual(p.keys.st, ['basketball~OU.pl_pts~under']);
  assert.deepEqual(p.keys.pl, ['LeBron James~OU.pl_pts~under']);
  assert.deepEqual(p.keys.tm, []);
  const t = contextBet({ date: 'd', ev: 'e', sport: 'football', market: 'OU.corners', side: 'over', line: 9.5, odds: 1.9, other: 1.9, home: 'A', away: 'B' });
  assert.deepEqual(t.keys.tm, ['football~A~OU.corners~over', 'football~B~OU.corners~over']);
  assert.equal(lineKey('football', 'OU', 2.5), 2.5);
  assert.equal(lineKey('basketball', 'OU', 224.5), 22);
});

test('movimiento de la cuota: a favor o en contra de cada lado', () => {
  // Misma línea: la cuota del Más baja (1.95 → 1.75): se movió hacia el Más.
  assert.equal(moveOf('OU', 'over', [2.5, 1.75, 2.05], [2.5, 1.95, 1.85]), 'up');
  assert.equal(moveOf('OU', 'under', [2.5, 1.75, 2.05], [2.5, 1.95, 1.85]), 'down');
  assert.equal(moveOf('OU', 'over', [2.5, 1.9, 1.9], [2.5, 1.91, 1.89]), 'flat');
  // Otra línea: el total sube → hacia el Más; el hándicap del local baja → hacia el local.
  assert.equal(moveOf('OU', 'over', [3.5, 1.9, 1.9], [2.5, 1.9, 1.9]), 'up');
  assert.equal(moveOf('HCP', 'home', [-6.5, 1.9, 1.9], [-4.5, 1.9, 1.9]), 'up');
  assert.equal(moveOf('HCP', 'away', [-6.5, 1.9, 1.9], [-4.5, 1.9, 1.9]), 'down');
  assert.equal(moveOf('OU', 'over', [2.5, 1.9, 1.9], null), null);
  assert.equal(tracked(1000, 1000 + 3 * 3600), true);
  assert.equal(tracked(1000, 1500), false, 'dos lecturas casi seguidas no dicen nada');
});

// Apuestas de goles en `events` partidos por liga; en la liga "buena" el Más acierta más.
function synth({ leagues = 6, events = 150, good = 0.65, base = 0.5, seed = 8 } = {}) {
  const out = [];
  const random = rng(seed);
  for (let l = 0; l < leagues; l++) {
    for (let e = 0; e < events; e++) {
      const hit = l === 0 ? good : base;
      const y = random() < hit ? 1 : 0;
      for (const side of ['over', 'under']) {
        const b = contextBet({ date: `2026-10-${String(1 + (e % 20)).padStart(2, '0')}`, ev: `L${l}e${e}`, sport: 'football', country: 'P', league: `Liga ${l}`, market: 'OU', side, line: 2.5, odds: 1.9, other: 1.9, home: `h${l}-${e}`, away: `a${l}-${e}` });
        b.win = side === 'over' ? y : 1 - y;
        out.push(b);
      }
    }
  }
  return out;
}

test('ajuste: una liga que rinde distinto de verdad se detecta y las casillas con pocas apuestas pesan poco', () => {
  const bets = synth();
  const on = new Set(['ms', 'lg']);
  const model = fitContext(bets, on);
  const lg = model.levels.find((l) => l.id === 'lg');
  assert.ok(lg.sd > 0.03, `diferencia real entre ligas: ${lg.sd}`);
  const over = bets.find((b) => b.ev === 'L0e0' && b.side === 'over');
  const under = bets.find((b) => b.ev === 'L0e0' && b.side === 'under');
  const other = bets.find((b) => b.ev === 'L3e0' && b.side === 'over');
  assert.ok(scoreContext(model, over, on).score > scoreContext(model, other, on).score);
  assert.ok(scoreContext(model, over, on).score > scoreContext(model, under, on).score);
  // El efecto de la liga: positivo y del orden de lo que rinde de más (0.65 × 1.9 − 1 frente a −0.05).
  const e = scoreContext(model, over, on).parts.find((p) => p.id === 'lg').e;
  assert.ok(e > 0.05 && e < 0.4, `efecto ${e}`);
  // Sin el nivel en el puntaje, no cuenta (pero se puede medir lo que aportaría).
  assert.equal(scoreContext(model, over, new Set(['ms'])).parts.some((p) => p.id === 'lg'), false);
  const fresh = synth({ events: 60, seed: 21 }).map((b) => ({ ...b, ev: `n${b.ev}` }));
  const g = levelGains(fitContext(bets, new Set(['ms'])), fresh, new Set(['ms'])).lg;
  assert.ok(g.lin / Math.sqrt(g.lin2) > 2, 'la liga acierta la dirección en apuestas nuevas');
});

test('ajuste: sin diferencias reales, el nivel queda en cero o casi', () => {
  const bets = synth({ good: 0.5 });
  const model = fitContext(bets, new Set(['ms', 'lg']));
  assert.ok(model.levels.find((l) => l.id === 'lg').sd < 0.02);
});

test('ajuste: lo que pasa dentro de un solo partido no cuenta como evidencia', () => {
  // 40 apuestas del mismo jugador que aciertan todas, pero en un único partido.
  const bets = synth({ good: 0.5 });
  for (let i = 0; i < 40; i++) {
    const b = contextBet({ date: '2026-10-05', ev: 'uno', sport: 'basketball', market: 'OU.pl_pts#X', side: 'under', line: 10.5 + i, odds: 1.9, other: 1.9 });
    b.win = 1;
    bets.push(b);
  }
  const model = fitContext(bets, new Set(['ms', 'pl']));
  assert.equal(model.levels.find((l) => l.id === 'pl').cells.size, 0);
});

test('orden: el mejor lado de cada línea, partes por posición y guardado', () => {
  const bets = synth();
  const on = new Set(['ms', 'lg']);
  const model = fitContext(bets, on);
  const ranked = bestSides(model, bets, on);
  assert.equal(ranked.length, bets.length / 2);
  assert.equal(ranked[0].bet.keys.lg[0], 'P|Liga 0~OU~over');
  assert.equal(topShare(ranked, 0.02).length, Math.ceil(ranked.length * 0.02));
  assert.equal(bandOfRank(0, 1000), 0.02);
  assert.equal(bandOfRank(60, 1000), 0.1);
  assert.equal(bandOfRank(400, 1000), null);
  const { model: back, on: backOn } = unpackContext(JSON.parse(JSON.stringify(packContext(model, on))));
  assert.deepEqual([...backOn].sort(), ['lg', 'ms']);
  assert.ok(Math.abs(scoreContext(back, ranked[0].bet, backOn).score - ranked[0].score) < 1e-3);
});

test('simulación: un nivel entra en el puntaje solo después de mejorar la predicción en días de prueba', () => {
  const walk = contextWalk(synth({ events: 300 }));
  const lg = walk.levels.find((l) => l.id === 'lg');
  assert.equal(lg.on, true);
  assert.ok(lg.days >= 5 && lg.t >= 2);
  assert.ok(walk.cells.lg['P|Liga 0~OU~over'] > 0);
  assert.equal(walk.levels.find((l) => l.id === 'tm').on, false, 'equipos con un solo partido: sin evidencia');
  assert.equal(walk.walk.bands.length, 4);
  assert.ok(walk.walk.bands[0][1].roi > walk.walk.all.roi, 'las de mayor puntaje rinden más que todas');
  const none = contextWalk(synth({ good: 0.5, events: 300 }));
  assert.equal(none.levels.find((l) => l.id === 'lg').on, false);
});

const o = (market, sel, line, price) => ({ source: 'apuestatotal', market, sel, line, price, group: `apuestatotal|${market}|${line ?? ''}` });

test('archivo: la primera lectura de cada mercado se guarda una vez y el partido lleva lo que cambió', async () => {
  const first = [o('OU', 'over', 2.5, 1.95), o('OU', 'under', 2.5, 1.85), o('BTTS', 'yes', null, 1.7), o('BTTS', 'no', null, 2.1)];
  const t0 = Date.UTC(2026, 10, 1, 12);
  await saveOdds('2026-11-01', [['fs:m', first, 'football']], t0);
  const later = [o('OU', 'over', 2.5, 1.75), o('OU', 'under', 2.5, 2.05), o('BTTS', 'yes', null, 1.7), o('BTTS', 'no', null, 2.1), o('OU.corners', 'over', 9.5, 1.9), o('OU.corners', 'under', 9.5, 1.9)];
  await saveOdds('2026-11-01', [['fs:m', later, 'football']], t0 + 6 * 3600e3);
  const opening = (await readOpening('2026-11-01'))['fs:m'];
  assert.equal(opening[0], t0 / 1000);
  assert.deepEqual(opening[1], { OU: [2.5, 1.95, 1.85], BTTS: [null, 1.7, 2.1], 'OU.corners': [9.5, 1.9, 1.9] }, 'los córners, desde que se leyeron');
  const k = { OU: [[2.5, 1.75, 2.05]], BTTS: [[null, 1.7, 2.1]], 'OU.corners': [[9.5, 1.9, 1.9]] };
  assert.deepEqual(openingDiff(opening, k, 'football'), { OU: [2.5, 1.95, 1.85] });
  const ev = { id: 'fs:m', sport: 'football', start: t0 + 8 * 3600e3, state: 'finalizado', category: { name: 'ESPAÑA' }, tournament: { name: 'LaLiga' }, home: { id: 'h', name: 'A' }, away: { id: 'a', name: 'B' }, score: { home: 2, away: 1 } };
  const m = archiveMatch(ev, { per: [[1, 0], [1, 1]], odds: [(t0 + 6 * 3600e3) / 1000, k], opening });
  assert.equal(m.k0a, t0 / 1000);
  assert.deepEqual(m.k0, { OU: [2.5, 1.95, 1.85] });
  // En el selector: el Más se movió a favor; ambos anotan, igual.
  const bets = matchContextBets(m, 'football', '2026-11-01');
  const by = Object.fromEntries(bets.map((b) => [`${b.market}|${b.side}`, b]));
  assert.deepEqual(by['OU|over'].keys.mv, ['football~OU~up']);
  assert.deepEqual(by['OU|under'].keys.mv, ['football~OU~down']);
  assert.deepEqual(by['BTTS|yes'].keys.mv, ['football~BTTS~flat']);
  assert.equal(by['OU|over'].win, 1);
  // Sin la primera lectura (partidos de antes), sin movimiento.
  assert.deepEqual(matchContextBets({ ...m, k0a: undefined, k0: undefined }, 'football', '2026-11-01')[0].keys.mv, []);
});

test('archivo: un partido guardado en dos días cuenta una vez, con la fecha de su inicio en Lima', () => {
  const root = path.join(tmp, 'historico');
  const dir = path.join(root, 'flashscore/football/2026');
  fs.mkdirSync(dir, { recursive: true });
  const t = Date.UTC(2026, 10, 2, 3) / 1000; // 22:00 del 1/11 en Lima
  const m = { id: 'fs:x', t, l: ['P', 'L'], h: ['h', 'A'], a: ['a', 'B'], g: [1, 0], st: 'FT', ls: [[0, 0], [1, 0]], k: { OU: [[2.5, 1.9, 1.9]] } };
  fs.writeFileSync(path.join(dir, '11-01.json'), JSON.stringify({ date: '2026-11-01', matches: [m] }));
  fs.writeFileSync(path.join(dir, '11-02.json'), JSON.stringify({ date: '2026-11-02', matches: [{ ...m, kp: { OU: [[2.5, 0.5]] } }] }));
  const list = archiveMatches('2026-01-01', root);
  assert.equal(list.length, 1);
  assert.equal(list[0].date, '2026-11-01');
  assert.ok(list[0].m.kp, 'la copia más completa');
});

test('página: las líneas por jugar del día con su contexto y el movimiento publicado', () => {
  const now = Date.UTC(2026, 10, 8, 12);
  const ev = (id, start, state = 'pendiente') => ({ id, sport: 'football', start, state, category: { name: 'ESPAÑA' }, tournament: { name: 'LaLiga' }, home: { name: 'A' }, away: { name: 'B' } });
  const offers = [o('OU', 'over', 2.5, 1.75), o('OU', 'under', 2.5, 2.05), o('OU', 'over', 3.5, 2.9), o('OU', 'under', 3.5, 1.38)];
  const raw = compactDay({ date: '2026-11-08', sport: 'football', generated: new Date(now).toISOString(), events: [], offers: {}, open: { 'fs:1': [now / 1000 - 6 * 3600, { OU: [2.5, 1.95, 1.85] }] } });
  assert.deepEqual(expandDay(raw).open.get('fs:1'), { t: now / 1000 - 6 * 3600, k: { OU: [2.5, 1.95, 1.85] } });
  const day = { date: '2026-11-08', sport: 'football', generated: new Date(now).toISOString(), events: [ev('fs:1', now + 3600e3), ev('fs:2', now - 3600e3), ev('fs:3', now + 3600e3, 'finalizado')], offers: new Map([['fs:1', offers], ['fs:2', offers], ['fs:3', offers]]), open: expandDay(raw).open };
  const bets = dayContextBets(day, { now });
  assert.equal(bets.length, 2, 'solo el partido por jugar, la línea más pareja');
  const over = bets.find((b) => b.side === 'over');
  assert.equal(over.line, 2.5);
  assert.deepEqual(over.keys.mv, ['football~OU~up']);
  assert.match(over.label, /2\.5/);
  assert.deepEqual(over.keys.tm, ['football~A~OU~over', 'football~B~OU~over']);
});
