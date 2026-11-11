import assert from 'node:assert/strict';
import test from 'node:test';
import { betFilter, compareBets, dayBets, daySummary, needsRecord, playerOf, totals, withPlayers } from '../docs/js/history.js';
import { recordFromSofascore } from '../docs/js/analysis/records.js';
import { settle } from '../docs/js/analysis/markets.js';

// Mercados de la lista (picks.MARKETS): los que ya no se analizan no cuentan en los resúmenes.
const pick = (eventId, key, level, status, odds = 1.5, sport = 'football') => ({ eventId, key, sport, market: key.split('|')[0], level, status, odds });
const combo = (status, odds, legs) => ({ source: 'apuestatotal', status, odds, legs: legs.map(([eventId, key]) => ({ eventId, key, sport: 'football', market: key.split('|')[0] })) });

const day = {
  date: '2026-10-02',
  analyses: [
    {
      id: 'est-1',
      method: 'estadistico',
      created: '2026-10-02T10:00:00Z',
      picks: [pick(1, 'BTTS|yes|', 'alta', 'won', 1.6), pick(2, 'OU|over|2.5', 'moderada', 'lost', 1.9)],
      combos: [combo('lost', 5.2, [[1, 'BTTS|yes|'], [2, 'OU|over|2.5']])],
    },
    {
      id: 'rn-1',
      method: 'red_neuronal',
      created: '2026-10-02T10:00:00Z',
      picks: [pick(1, 'BTTS|yes|', 'alta', 'won', 1.6), pick(3, 'OU.corners|over|9.5', 'moderada_alta', 'pending', 1.55)],
      combos: [],
    },
    // El mismo partido analizado otra vez más tarde: cuenta una sola vez (el último).
    {
      id: 'est-2',
      method: 'estadistico',
      created: '2026-10-02T15:00:00Z',
      picks: [pick(2, 'OU|over|2.5', 'moderada_alta', 'lost', 1.9)],
      combos: [combo('lost', 5.2, [[2, 'OU|over|2.5'], [1, 'BTTS|yes|']])],
    },
  ],
};

test('resumen del día por método, sin repetir picks ni combinadas', () => {
  const s = daySummary(day);
  const est = s.methods.estadistico;
  const rn = s.methods.red_neuronal;
  assert.equal(est.n, 2);
  assert.equal(est.won, 1);
  assert.equal(est.lost, 1);
  assert.equal(est.byLevel.alta.won, 1);
  assert.equal(est.byLevel.moderada_alta.lost, 1, 'vale el nivel del análisis más reciente');
  assert.equal(est.byLevel.moderada, undefined);
  assert.equal(est.combos.n, 1);
  assert.ok(Math.abs(est.profit - (0.6 - 1)) < 1e-9);
  assert.equal(rn.n, 2);
  assert.equal(rn.pending, 1);
  assert.equal(rn.combos.n, 0);
  assert.equal(s.pendingAll, 1);
});

test('detalle del día: cada apuesta vigente una vez, con el nivel de cada método', () => {
  const bets = dayBets(day);
  const by = Object.fromEntries(bets.map((b) => [`${b.eventId}|${b.key}`, b.by]));
  // BTTS del partido 1: la mandaron los dos; el Más 2.5 del partido 2, el último análisis del estadístico.
  assert.deepEqual(Object.keys(by).sort(), ['1|BTTS|yes|', '2|OU|over|2.5', '3|OU.corners|over|9.5']);
  assert.deepEqual(Object.keys(by['1|BTTS|yes|']).sort(), ['estadistico', 'red_neuronal']);
  assert.equal(by['2|OU|over|2.5'].estadistico.level, 'moderada_alta', 'el del análisis de las 15:00');
  assert.deepEqual(Object.keys(by['3|OU.corners|over|9.5']), ['red_neuronal']);
  assert.deepEqual(dayBets(day, 'estadistico').map((b) => `${b.eventId}|${b.key}`).sort(), ['1|BTTS|yes|', '2|OU|over|2.5']);
});

test('detalle del día: filtros de nivel y de resultado', () => {
  const b = (levels, status) => ({ status, by: Object.fromEntries(levels.map((level, i) => [['estadistico', 'red_neuronal'][i], { level, p: 0.5 }])) });
  const sinBaja = betFilter();
  assert.equal(sinBaja(b(['baja'], 'won')), false);
  assert.equal(sinBaja(b(['baja', 'moderada'], 'won')), true, 'un método le dio más que Baja');
  assert.equal(betFilter({ level: 'baja' })(b(['baja', 'moderada'], 'won')), true);
  assert.equal(betFilter({ level: 'baja' })(b(['moderada'], 'won')), false);
  assert.equal(betFilter({ level: 'todos', status: 'won' })(b(['baja'], 'half_won')), true, 'medio ganada va con las ganadas');
  assert.equal(betFilter({ level: 'todos', status: 'pending' })(b(['alta'], 'won')), false);
  // Sin nivel (errores de cuota): solo cuenta el resultado.
  assert.equal(betFilter()({ status: 'lost' }), true);
  assert.equal(betFilter({ status: 'won' })({ status: 'lost' }), false);
});

test('detalle del día: jugador de cada apuesta y orden por tipo de mercado', () => {
  assert.equal(playerOf('OU.pl_pts#LeBron James'), 'LeBron James');
  assert.equal(playerOf('OU'), '');
  const list = [
    { sport: 'basketball', market: 'HCP', label: 'Lakers -3.5' },
    { sport: 'basketball', market: 'OU', label: 'Más de 220.5 puntos' },
  ];
  assert.deepEqual(list.sort(compareBets).map((x) => x.market), ['OU', 'HCP'], 'en el orden de la lista de mercados');
});

test('totales de varios días por método', () => {
  const s = daySummary(day);
  const t = totals({ days: { '2026-10-02': s, '2026-10-03': s } });
  assert.equal(t.methods.estadistico.n, 4);
  assert.equal(t.methods.estadistico.byLevel.alta.won, 2);
  assert.equal(t.methods.estadistico.combos.lost, 2);
  assert.equal(t.methods.red_neuronal.pending, 2);
});

test('medias apuestas, combinadas con medias y apuestas sin datos', async () => {
  const { comboOdds, comboStatus, legStatus, needsRecord } = await import('../docs/js/history.js');
  const s = daySummary({
    analyses: [{ id: 'est-9', method: 'estadistico', created: 'x', picks: [pick(1, 'OU|over|2.25', 'alta', 'half_won', 2), pick(2, 'HCP|home|-0.25', 'alta', 'half_lost', 1.9, 'basketball')], combos: [] }],
  });
  const est = s.methods.estadistico;
  assert.equal(est.won, 1);
  assert.equal(est.lost, 1);
  assert.ok(Math.abs(est.profit - (0.5 - 0.5)) < 1e-9);
  const k = { legs: [{ status: 'won', price: 1.5 }, { status: 'half_won', price: 2 }, { status: 'void', price: 3 }] };
  assert.equal(comboStatus(k), 'won');
  assert.equal(comboOdds(k), 1.5 * 1.5);
  assert.equal(needsRecord('OU'), false);
  assert.equal(needsRecord('OU.corners'), true);
  assert.equal(needsRecord('1X2@h1'), true);
  assert.equal(needsRecord('AND'), true);
  // Partido terminado sin estadísticas de córners: pendiente y, pasados 4 días, nula.
  const leg = { market: 'OU.corners', sel: 'over', line: 8.5, sport: 'football', start: Date.parse('2026-10-01T20:00:00Z') };
  const res = { state: 'finalizado', score: { home: 2, away: 1 } };
  assert.equal(legStatus(leg, res, leg.start + 3 * 3600000), null);
  assert.deepEqual(legStatus(leg, res, leg.start + 5 * 86400000), { status: 'void', noData: true });
  // Con el registro completo se liquida.
  const withRecord = { ...res, record: { state: 'finalizado', final: [2, 1], stats: { corners: { ft: [6, 4] } } } };
  assert.deepEqual(legStatus(leg, withRecord, leg.start + 3 * 3600000), { status: 'won' });
});

test('nivel Baja: su propia fila, fuera de los totales, pero se sigue liquidando', () => {
  const s = daySummary({
    date: '2026-10-12',
    analyses: [
      {
        id: 'est-9',
        method: 'estadistico',
        created: '2026-10-12T10:00:00Z',
        picks: [pick(1, 'OU|over|2.5', 'alta', 'won', 1.9), pick(1, 'BTTS|no|', 'baja', 'lost', 1.9), pick(2, 'OU.corners|over|9.5', 'baja', 'pending', 1.88)],
        combos: [],
      },
    ],
  });
  const est = s.methods.estadistico;
  assert.equal(est.n, 1, 'el total no incluye Baja');
  assert.equal(est.won, 1);
  assert.equal(est.byLevel.baja.n, 2);
  assert.equal(est.byLevel.baja.lost, 1);
  assert.equal(est.byLevel.baja.pending, 1);
  assert.equal(s.pendingAll, 1, 'un día con solo Baja pendiente se vuelve a revisar');
});

test('el mismo mercado analizado otra vez con otro lado o línea cuenta una sola vez', () => {
  const s = daySummary({
    date: '2026-10-03',
    analyses: [
      { id: 'a', method: 'estadistico', created: '2026-10-03T10:00:00Z', picks: [pick(5, 'OU|over|2.5', 'moderada', 'lost', 1.8), pick(5, 'BTTS|yes|', 'alta', 'won', 1.5)], combos: [] },
      { id: 'b', method: 'estadistico', created: '2026-10-03T16:00:00Z', picks: [pick(5, 'OU|under|3.5', 'moderada_alta', 'won', 1.6)], combos: [] },
    ],
  });
  const est = s.methods.estadistico;
  assert.equal(est.n, 2, 'OU del partido 5 una vez (el último) y BTTS');
  assert.equal(est.won, 2);
  assert.equal(est.byLevel.moderada?.n || 0, 0);
  assert.equal(est.byLevel.moderada_alta.n, 1);
});

test('NBA: con las estadísticas de ESPN se siguen liquidando el 1.er tiempo y los cuartos', () => {
  // Resultado publicado por GitHub Actions: marcador y cuartos del feed del día, sin registro completo.
  const published = { state: 'finalizado', score: { home: 110, away: 104, homeNT: null, awayNT: null }, per: [[30, 25], [28, 27], [26, 30], [26, 22]] };
  const players = { 'Cade Cunningham': { min: 36, pts: 27, reb: 6, ast: 9, tpm: 2 } };
  const res = withPlayers(published, players, 'basketball');
  const c = (market, sel, line) => ({ market, sel, line });
  // 1.er tiempo: 58 – 52 (110 puntos).
  assert.equal(settle(c('OU@h1', 'over', 109.5), res, 'basketball'), 'won');
  assert.equal(settle(c('HCP@h1', 'home', -5.5), res, 'basketball'), 'won');
  assert.equal(settle(c('HCP@h1', 'away', -5.5), res, 'basketball'), 'lost'); // la línea es la del local
  assert.equal(settle(c('OU', 'under', 215.5), res, 'basketball'), 'won');
  assert.equal(settle(c('OU.pl_pts#Cade Cunningham', 'over', 24.5), res, 'basketball'), 'won');
  // Sin marcador publicado: solo se liquidan las de jugador (el resto espera el resultado).
  const early = withPlayers({}, players, 'basketball');
  assert.equal(settle(c('OU.pl_pts#Cade Cunningham', 'under', 24.5), early, 'basketball'), 'lost');
  assert.equal(settle(c('OU@h1', 'over', 109.5), early, 'basketball'), null);
});

test('NBA: resultado de Sofascore con cuartos y prórroga liquida el 1.er tiempo', () => {
  // Las apuestas del 1.er tiempo piden el registro completo del partido.
  assert.equal(needsRecord('OU@h1'), true);
  assert.equal(needsRecord('HCP@h1'), true);
  assert.equal(needsRecord('OU'), false);
  const side = (q, ot) => ({ current: q.reduce((a, b) => a + b, 0) + ot, period1: q[0], period2: q[1], period3: q[2], period4: q[3], overtime: ot });
  const event = { status: { type: 'finished' }, homeScore: side([28, 30, 25, 27], 12), awayScore: side([31, 26, 27, 26], 8), winnerCode: 1 };
  const rec = recordFromSofascore({ sport: 'basketball', event });
  const res = { state: 'finalizado', record: rec };
  const c = (market, sel, line) => ({ market, sel, line });
  // 1.er tiempo 58 - 57 (115): la prórroga no cuenta.
  assert.equal(settle(c('OU@h1', 'under', 115.5), res, 'basketball'), 'won');
  assert.equal(settle(c('HCP@h1', 'home', -1.5), res, 'basketball'), 'lost');
  assert.equal(settle(c('HCP@h1', 'away', -1.5), res, 'basketball'), 'won');
  // Partido: 122 - 118 con la prórroga (incl. prórroga, como las casas).
  assert.equal(settle(c('OU', 'over', 239.5), res, 'basketball'), 'won');
});

test('cuota menor a 1.5: se muestra sin nivel y no cuenta en ninguna estadística', async () => {
  const { coreEntry, countsInStats, shownLevel } = await import('../docs/js/history.js');
  const low = pick(1, 'BTTS@h1|no|', 'alta', 'won', 1.2);
  const ok = pick(2, 'BTTS@h1|yes|', 'moderada', 'won', 2.1);
  assert.equal(countsInStats(low), false);
  assert.equal(countsInStats(ok), true, 'el mismo mercado con cuota alta sí cuenta');
  assert.equal(shownLevel(low), 'sin_nivel', 'también las guardadas antes con nivel');
  assert.equal(shownLevel(ok), 'moderada');
  const d = {
    date: '2026-11-12',
    analyses: [{ id: 'e', method: 'estadistico', created: 'x', events: {}, picks: [low, ok, pick(3, 'OU|over|2.5', 'baja', 'lost', 1.45)], combos: [] }],
    errores: [{ ...pick(4, 'OU|under|2.5', null, 'won', 1.3), source: 'apuestatotal' }],
  };
  const s = daySummary(d);
  assert.equal(s.methods.estadistico.n, 1, 'solo la de 2.10 (la Baja de 1.45 tampoco)');
  assert.equal(s.methods.estadistico.byLevel.alta, undefined);
  assert.equal(s.methods.estadistico.byLevel.baja, undefined);
  assert.equal(s.errores?.n || 0, 0, 'errores de cuota tampoco');
  assert.deepEqual(coreEntry(d).rows.map((r) => r[3]), ['BTTS@h1'], 'Core solo con la que cuenta');
  // En el detalle del día se siguen viendo, sin nivel.
  const shown = dayBets(d);
  assert.equal(shown.length, 3);
  assert.equal(shown.find((b) => b.eventId === 1).by.estadistico.level, 'sin_nivel');
});
