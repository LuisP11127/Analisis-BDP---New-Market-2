import assert from 'node:assert/strict';
import test from 'node:test';
import { expandBetanoMarkets, extractBetanoLeagues, fetchEventInPage, MARKET_TAB, NOT_MARKET_TAB, PATHS, selectBetanoLeagues, toBetanoOdds } from '../extension/sources/betano.js';
import { stateOf } from '../extension/sources/flashscore.js';

const isMarketTab = (t) => MARKET_TAB.test(t) && !NOT_MARKET_TAB.test(t);

test('Betano Perú: ruta de básquet usa basquetbol (no baloncesto)', () => {
  assert.equal(PATHS.basketball, 'basquetbol');
  assert.equal(PATHS.football, 'futbol');
});

test('Betano: reconoce las pestañas de mercados de fútbol y básquet por su nombre', () => {
  for (const t of [
    'Todo', 'Primer Tiempo', 'Goles', 'Córners', 'Córners 8', 'Corners (12)', 'Tarjetas', 'Tiros', 'Tiros al arco',
    'Jugadores', '1ª Mitad', 'Hándicap Asiático', 'Todos',
    'Medio Tiempo', 'Cuartos', '1er Cuarto', 'Puntos', 'Rebotes', 'Asistencias', 'Triples', 'Combos de Jugador',
  ]) {
    assert.ok(isMarketTab(t), t);
  }
});

test('Betano: no pulsa las pestañas sin cuotas que vio la extensión en la página real', () => {
  for (const t of ['Abiertas Resueltas', 'Abiertas', 'Resueltas', 'Resumen', 'Frente a frente', 'Clasificación', 'Estadísticas de Jugadores']) {
    assert.ok(!isMarketTab(t), t);
  }
  for (const t of ['Más populares', 'Crear Apuesta', 'Promociones']) assert.ok(!isMarketTab(t), t);
});

test('Betano Perú: descubre y selecciona las rutas exactas de cada liga elegida', () => {
  const footSources = [
    {
      data: {
        structureComponents: {
          topLeagues: [
            { name: 'Champions League', url: '/sport/futbol/campeonatos/champions-league/188566/' },
            { name: 'UEFA Europa League', url: '/sport/futbol/campeonatos/uefa-europa-league/188567/' },
            { name: 'Perú', url: '/sport/futbol/campeonatos/peru/11380/' },
          ],
        },
        regions: [
          {
            name: 'España',
            leagues: [
              { name: 'LaLiga', url: '/sport/futbol/espana/laliga/5/' },
              { name: 'LaLiga 2', url: '/sport/futbol/espana/laliga-2/18/' },
              { name: 'LaLiga Femenina', url: '/sport/futbol/espana/laliga-femenina/99/' },
            ],
          },
          {
            name: 'Inglaterra',
            leagues: [
              { name: 'Premier League', url: '/sport/futbol/inglaterra/premier-league/1/' },
              { name: 'Championship', url: '/sport/futbol/inglaterra/championship/101/' },
            ],
          },
          {
            name: 'Escocia',
            leagues: [{ name: 'Championship', url: '/sport/futbol/escocia/championship/202/' }],
          },
          { name: 'Colombia', url: '/sport/futbol/colombia/' },
        ],
      },
    },
  ];
  const footCatalog = extractBetanoLeagues(footSources, [], 'futbol');
  const pickFoot = (country, league) => selectBetanoLeagues(footCatalog, [{ country, league }]).map((x) => x.path);

  assert.deepEqual(pickFoot('ESPAÑA', 'LaLiga EA Sports'), ['/sport/futbol/espana/laliga/5/']);
  assert.deepEqual(pickFoot('ESPAÑA', 'LaLiga Hypermotion'), ['/sport/futbol/espana/laliga-2/18/']);
  assert.deepEqual(pickFoot('INGLATERRA', 'Championship'), ['/sport/futbol/inglaterra/championship/101/']);
  assert.deepEqual(pickFoot('EUROPA', 'Champions League - Fase de liga'), ['/sport/futbol/campeonatos/champions-league/188566/']);
  assert.deepEqual(pickFoot('PERÚ', 'Liga 1'), ['/sport/futbol/campeonatos/peru/11380/']);
  // Si solo vino el enlace del país (Colombia sin sub-ligas desplegadas), abre el país como respaldo.
  assert.deepEqual(pickFoot('COLOMBIA', 'Primera A - Clausura - Cuadrangular'), ['/sport/futbol/colombia/']);

  const baskSources = [
    {
      data: {
        structureComponents: {
          topLeagues: [
            { name: 'Euroliga', url: 'https://www.betano.pe/sport/basquetbol/campeonatos/euroliga/10666/' },
            { name: 'Eurocopa', url: 'https://www.betano.pe/sport/basquetbol/campeonatos/eurocopa/11458/' },
          ],
        },
        regions: [
          {
            name: 'EE. UU.',
            leagues: [
              { name: 'NBA', url: '/sport/basquetbol/ee-uu/nba/441g/' },
              { name: 'NCAA', url: '/sport/basquetbol/ee-uu/ncaa/443g/' },
              { name: 'NCAA Femenino', url: '/sport/basquetbol/ee-uu/ncaa-femenino/444g/' },
            ],
          },
          {
            name: 'Internacional',
            leagues: [
              { name: 'Champions League', url: '/sport/basquetbol/internacional/champions-league/12000/' },
              { name: 'Copa de Europa FIBA', url: '/sport/basquetbol/internacional/copa-de-europa-fiba/12001/' },
            ],
          },
          {
            name: 'Brasil',
            leagues: [{ name: 'NBB', url: '/sport/basquetbol/brasil/nbb/404/' }],
          },
        ],
      },
    },
  ];
  const baskCatalog = extractBetanoLeagues(baskSources, [], 'basquetbol');
  const pickBask = (country, league) => selectBetanoLeagues(baskCatalog, [{ country, league }]).map((x) => x.path);

  assert.deepEqual(pickBask('ESTADOS UNIDOS', 'NCAA'), ['/sport/basquetbol/ee-uu/ncaa/443g/']);
  assert.deepEqual(pickBask('EUROPA', 'Eurocup'), ['/sport/basquetbol/campeonatos/eurocopa/11458/']);
  assert.deepEqual(pickBask('EUROPA', 'Champions League'), ['/sport/basquetbol/internacional/champions-league/12000/']);
  assert.deepEqual(pickBask('EUROPA', 'FIBA Europe Cup'), ['/sport/basquetbol/internacional/copa-de-europa-fiba/12001/']);
  assert.deepEqual(pickBask('BRASIL', 'NBB'), ['/sport/basquetbol/brasil/nbb/404/']);
});

test('Flashscore: detecta partidos interrumpidos en reanudación (AC=45)', () => {
  assert.equal(stateOf({ AB: '1', AC: '45', AM: 'Inicialmente suspendido tras 24 minutos de juego.' }), 'interrumpido');
  assert.equal(stateOf({ AB: '1', AC: '1' }), 'pendiente');
  // Reanudado y terminado (o en juego): manda el estado general, para que se liquide.
  assert.equal(stateOf({ AB: '3', AC: '3', AM: 'Inicialmente suspendido tras 24 minutos de juego.' }), 'finalizado');
  assert.equal(stateOf({ AB: '2', AC: '45' }), 'en_vivo');
});

// Respuesta real de Betano Perú (14/12) para un partido NBA: el hándicap y el total
// llegan con selections:[] y sus líneas en una tabla; las "Líneas de juego" van en sixPackLayout.
test('Betano NBA: lee las líneas de juego, las tablas de hándicap/total y los mercados de jugador', async () => {
  const fs = await import('node:fs');
  const raw = JSON.parse(fs.readFileSync(new URL('./fixtures/betano-nba-2026-12-14.json', import.meta.url)));
  const ev = raw.data.event;
  const byName = Object.fromEntries(expandBetanoMarkets(ev).map((m) => [m.name, m]));
  // Ganador: la cuota que se ve en pantalla (1.22 / 4.75), no la de la lista (1.20 / 4.20).
  assert.deepEqual(byName.Ganador.selections.map((s) => s.price), [1.22, 4.75]);
  // Hándicap y Total: todas las líneas de la tabla, con la principal (-10.5 y 212.5).
  assert.ok(byName['Hándicap'].selections.some((s) => s.handicap === -10.5 && s.price === 1.88));
  assert.ok(byName['Hándicap'].selections.some((s) => s.handicap === -31.5));
  assert.ok(byName['Total de Puntos'].selections.some((s) => s.handicap === 212.5 && s.price === 1.9));
  // Jugadores: una fila por jugador, con su nombre (aunque el mercado nombre a otro).
  assert.ok(byName['Total de Puntos Jayson Tatum']);
  assert.equal(byName['Total de Puntos Jordan Walsh'].selections[0].handicap, 6.5);

  const markets = toBetanoOdds(ev, 'https://www.betano.pe/').markets;
  const names = markets.map((m) => m.name);
  assert.ok(names.includes('Hándicap') && names.includes('Total de Puntos') && names.includes('Total de Puntos Boston Celtics'));
  const total = markets.find((m) => m.name === 'Total de Puntos');
  assert.ok(total.selections.some((s) => s.name === 'Más de 212.5' && s.line === 212.5 && s.price === 1.9));
  // Los de jugador quedan como Más/Menos del jugador, no del total del partido.
  const { offersFromBetano } = await import('../docs/js/analysis/markets.js');
  const offers = offersFromBetano(markets, { home: 'Boston Celtics', away: 'Washington Wizards' }, { sport: 'basketball', home: { name: 'Boston Celtics' }, away: { name: 'Washington Wizards' } });
  assert.ok(offers.some((o) => o.market === 'HCP' && o.line === -10.5 && o.price === 1.88));
  assert.ok(offers.some((o) => o.market === 'OU' && o.sel === 'over' && o.line === 212.5));
  assert.equal(offers.some((o) => o.market === 'OU' && o.line === 27.5), false);
  assert.ok(offers.some((o) => /^OU\.pl_/.test(o.market) && o.line === 27.5));
  // Suspendidos horas antes del partido (1er periodo, jugadores): se leen igual.
  assert.ok(names.includes('1er Periodo - Total de Puntos Jayson Tatum'));
});

test('Betano: pide el partido y su pestaña "Todo" por la API, con pausa y reintento ante errorCode 302', async () => {
  const fs = await import('node:fs');
  const raw = JSON.parse(fs.readFileSync(new URL('./fixtures/betano-nba-2026-12-14.json', import.meta.url)));
  const asked = [];
  let first = true;
  const prev = { fetch: globalThis.fetch, window: globalThis.window };
  globalThis.window = {};
  globalThis.fetch = async (url) => {
    asked.push(url);
    let body = raw;
    if (first) {
      first = false;
      body = { errors: [], errorCode: 302 };
    } else if (url.includes('bt=6')) {
      body = { data: { event: { id: '96504936', markets: [{ id: '9', name: 'Total de Puntos - Impar/Par', type: 'OEOT', selections: [{ name: 'Impar', price: 1.87 }, { name: 'Par', price: 1.93 }] }] } } };
    }
    return { status: 200, ok: true, text: async () => JSON.stringify(body) };
  };
  try {
    const r = await fetchEventInPage('/cuotas-de-partido/boston-celtics-washington-wizards/96504936/', { pauseMs: 1, jitterMs: 1 });
    assert.equal(r.ok, true);
    assert.deepEqual(r.read, ['Todo']);
    // 302 → reintento; luego solo la pestaña "Todo" (no las 7).
    assert.deepEqual(asked, [
      '/api/cuotas-de-partido/boston-celtics-washington-wizards/96504936/?req=la,s,stnf,c,mb',
      '/api/cuotas-de-partido/boston-celtics-washington-wizards/96504936/?req=la,s,stnf,c,mb',
      '/api/cuotas-de-partido/boston-celtics-washington-wizards/96504936/?bt=6&req=s,stnf,c,mb',
    ]);
    assert.equal(r.sources.length, 2);
  } finally {
    globalThis.fetch = prev.fetch;
    globalThis.window = prev.window;
  }
});

test('verificación por pestañas: qué mercados principales faltan y cómo se suman', async () => {
  const { missingBetanoMarkets, mergeBetanoMarkets } = await import('../docs/js/analysis/engine.js');
  // Cada mercado con sus dos lados en la misma línea (línea principal).
  const two = { ML: ['home', 'away'], '1X2': ['home', 'away'], BTTS: ['yes', 'no'] };
  const of = (...ids) => ids.flatMap((market) => (two[market.split('#')[0]] || ['over', 'under']).map((sel) => ({ market, sel, line: two[market] ? null : 10.5 })));
  const players = ['pts', 'reb', 'ast', '3pm', 'pra', 'pr', 'pa', 'ra'].map((st) => `OU.pl_${st}#Jayson Tatum`);
  const nba = { sport: 'basketball', tournament: { name: 'NBA' } };
  const ncaa = { sport: 'basketball', tournament: { name: 'NCAA' } };
  // NBA con solo el ganador (lo que pasaba con el Celtics–Wizards): faltan hándicap, total y los 8 de jugador.
  assert.deepEqual(missingBetanoMarkets(nba, of('ML')), ['HCP', 'OU', 'HCP@h1', 'OU@h1', ...['pts', 'reb', 'ast', '3pm', 'pra', 'pr', 'pa', 'ra'].map((st) => `jugadores ${st}`)]);
  assert.deepEqual(missingBetanoMarkets(nba, of('ML', 'HCP', 'OU', 'HCP@h1', 'OU@h1', 'OU:home', ...players)), []);
  // Sin el primer tiempo (en cualquier liga de básquet) también se verifica.
  assert.deepEqual(missingBetanoMarkets(nba, of('ML', 'HCP', 'OU', ...players)), ['HCP@h1', 'OU@h1']);
  // Un solo mercado de jugador ya no basta: faltan los otros 7.
  assert.equal(missingBetanoMarkets(nba, of('ML', 'HCP', 'OU', 'HCP@h1', 'OU@h1', players[0])).length, 7);
  // Una escalera de un solo lado ("25+ puntos") no es la línea principal.
  const ladder = [...of('ML', 'HCP', 'OU', 'HCP@h1', 'OU@h1', ...players.slice(1)), { market: players[0], sel: 'over', line: 24.5 }, { market: players[0], sel: 'over', line: 29.5 }];
  assert.deepEqual(missingBetanoMarkets(nba, ladder), ['jugadores pts']);
  // Los dos lados en líneas distintas tampoco cuentan.
  assert.deepEqual(missingBetanoMarkets(ncaa, [...of('ML', 'HCP', 'HCP@h1', 'OU@h1'), { market: 'OU', sel: 'over', line: 160.5 }, { market: 'OU', sel: 'under', line: 166.5 }]), ['OU']);
  // Fuera de la NBA/WNBA no se exigen los de jugador; el total por equipo no cuenta como total.
  assert.deepEqual(missingBetanoMarkets(ncaa, of('ML', 'HCP', 'OU', 'HCP@h1', 'OU@h1')), []);
  assert.deepEqual(missingBetanoMarkets(ncaa, of('ML', 'HCP', 'OU:home', 'HCP@h1', 'OU@h1')), ['OU']);
  assert.deepEqual(missingBetanoMarkets(ncaa, of('ML', 'HCP', 'OU', 'HCP@h1')), ['OU@h1']);
  assert.deepEqual(missingBetanoMarkets({ sport: 'football' }, of('1X2', 'OU')), ['BTTS']);
  assert.deepEqual(missingBetanoMarkets({ sport: 'tennis' }, of()), []);
  // Se suman solo los mercados que la API no tenía (por nombre, sin duplicar líneas).
  const api = [{ name: 'Ganador', selections: [{ name: 'A' }, { name: 'B' }] }, { name: 'Hándicap', selections: [{ name: 'A -1.5' }] }];
  const clicks = [{ name: 'Hándicap', selections: [{ name: 'A -2.5' }] }, { name: 'Total de Puntos', selections: [{ name: 'Más de 212.5' }] }];
  assert.deepEqual(mergeBetanoMarkets(api, clicks).map((m) => m.name), ['Ganador', 'Hándicap', 'Total de Puntos']);
  assert.equal(mergeBetanoMarkets(api, clicks)[1].selections[0].name, 'A -1.5');
});
