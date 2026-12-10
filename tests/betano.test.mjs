import assert from 'node:assert/strict';
import test from 'node:test';
import { extractBetanoLeagues, MARKET_TAB, NOT_MARKET_TAB, PATHS, selectBetanoLeagues } from '../extension/sources/betano.js';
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

// Estructura real del catálogo de Betano Perú (10/12/2026, leída desde Perú):
// data.topLeagues[] trae regionName y, en las copas UEFA, la ruta de la región;
// data.regionGroups[].regions[].leagues[] trae la ruta de cada liga. Las copas
// internacionales son su propia región ("UEFA Europa League", "Euroliga"...).
test('Betano Perú: elige la liga correcta con el catálogo real (copas UEFA, Arabia Saudita, básquet)', () => {
  const region = (name, id, slug, leagues, sport = 'futbol') => ({
    id, name, url: `/sport/${sport}/campeonatos/${slug}/${id}/`, leagues: leagues.map(([lname, url]) => ({ name: lname, url })),
  });
  const foot = [
    {
      data: {
        topLeagues: [
          { name: 'Europa League', regionName: 'UEFA Europa League', url: '/sport/futbol/campeonatos/uefa-europa-league/188567/' },
          { name: 'Conference League', regionName: 'UEFA Conference League', url: '/sport/futbol/campeonatos/uefa-conference-league/189602/' },
          { name: 'Premier League', regionName: 'Inglaterra', url: '/sport/futbol/inglaterra/premier-league/1/' },
        ],
        regionGroups: [
          {
            name: 'COMPETENCIAS PRINCIPALES',
            regions: [
              region('Champions League', 188566, 'champions-league', [['Champions League', '/sport/futbol/champions-league/champions-league/432g/']]),
              region('UEFA Europa League', 188567, 'uefa-europa-league', [['Europa League', '/sport/futbol/uefa-europa-league/europa-league/433g/']]),
              region('UEFA Conference League', 189602, 'uefa-conference-league', [['Conference League', '/sport/futbol/uefa-conference-league/conference-league/434g/']]),
              region('Inglaterra', 1, 'inglaterra', [
                ['Premier League', '/sport/futbol/inglaterra/premier-league/1/'],
                ['Championship', '/sport/futbol/inglaterra/championship/2/'],
              ]),
            ],
          },
          {
            name: 'EUROPA',
            regions: [
              region('Portugal', 50, 'portugal', [['Primeira Liga', '/sport/futbol/portugal/primeira-liga/17083/']]),
              region('Bélgica', 51, 'belgica', [['1A Pro League', '/sport/futbol/belgica/1a-pro-league/16849/']]),
              region('Ucrania', 52, 'ucrania', [['Premier Liga', '/sport/futbol/ucrania/premier-liga/17100/']]),
            ],
          },
          {
            name: 'RESTO DEL MUNDO',
            regions: [
              region('Arabia Saudita', 53, 'arabia-saudita', [['Professional League', '/sport/futbol/arabia-saudita/professional-league/17766/']]),
              region('México', 54, 'mexico', [['Liga MX', '/sport/futbol/mexico/liga-mx/17264/']]),
            ],
          },
          {
            name: 'INTERNACIONAL',
            regions: [
              region('UEFA', 60, 'uefa', [['Liga de Naciones', '/sport/futbol/uefa/liga-de-naciones/999/']]),
              region('UEFA Europa League (SRL)', 61, 'uefa-europa-league-srl', [['UEFA Europa League (SRL)', '/sport/futbol/uefa-europa-league-srl/uefa-europa-league-srl/998/']]),
            ],
          },
        ],
      },
    },
  ];
  const fc = extractBetanoLeagues(foot, [], 'futbol');
  const pick = (catalog) => (country, league) => selectBetanoLeagues(catalog, [{ country, league }]).map((x) => x.path);
  const pf = pick(fc);
  // Antes: la Europa League y la Conference quedaban fuera (región "UEFA ..." no era internacional) y se abría "UEFA" (Liga de Naciones).
  assert.deepEqual(pf('EUROPA', 'Europa League - Fase de liga'), ['/sport/futbol/uefa-europa-league/europa-league/433g/']);
  assert.deepEqual(pf('EUROPA', 'Conference League - Fase de liga'), ['/sport/futbol/uefa-conference-league/conference-league/434g/']);
  assert.deepEqual(pf('EUROPA', 'Champions League - Fase de liga'), ['/sport/futbol/champions-league/champions-league/432g/']);
  // Antes: "ARABIA SAUDÍ" (Flashscore) no coincidía con "Arabia Saudita" (Betano).
  assert.deepEqual(pf('ARABIA SAUDÍ', 'Saudi Professional League'), ['/sport/futbol/arabia-saudita/professional-league/17766/']);
  assert.deepEqual(pf('MÉXICO', 'Liga MX - Apertura - Playoffs'), ['/sport/futbol/mexico/liga-mx/17264/']);
  assert.deepEqual(pf('INGLATERRA', 'Championship'), ['/sport/futbol/inglaterra/championship/2/']);
  assert.deepEqual(pf('PORTUGAL', 'Liga Portugal'), ['/sport/futbol/portugal/primeira-liga/17083/']);
  assert.deepEqual(pf('BÉLGICA', 'Jupiler Pro League'), ['/sport/futbol/belgica/1a-pro-league/16849/']);
  assert.deepEqual(pf('UCRANIA', 'Premier League'), ['/sport/futbol/ucrania/premier-liga/17100/']);
  // Todas las ligas de un día de muchas ligas entran (antes, máximo 15).
  const many = Array.from({ length: 30 }, (_, i) => ({ country: 'EUROPA', league: i % 2 ? 'Europa League' : 'Conference League' }));
  assert.equal(selectBetanoLeagues(fc, many).length, 2);

  const bask = [
    {
      data: {
        regionGroups: [
          {
            name: 'COMPETENCIAS PRINCIPALES',
            regions: [
              region('EE. UU.', 11326, 'ee-uu', [
                ['NBA', '/sport/basquetbol/ee-uu/nba/441g/'],
                ['NCAA', '/sport/basquetbol/ee-uu/ncaa/443g/'],
                ['NBA Cup', '/sport/basquetbol/ee-uu/nba-cup/584g/'],
              ], 'basquetbol'),
              region('Euroliga', 10666, 'euroliga', [['Euroliga', '/sport/basquetbol/euroliga/euroliga/439g/']], 'basquetbol'),
            ],
          },
          {
            name: 'EUROPA',
            regions: [
              region('Eurocopa', 11458, 'eurocopa', [['Eurocopa', '/sport/basquetbol/eurocopa/eurocopa/455g/']], 'basquetbol'),
              region('Champions League', 12000, 'champions-league', [['Champions League', '/sport/basquetbol/champions-league/champions-league/456g/']], 'basquetbol'),
              region('Europe Cup', 12001, 'europe-cup', [['Europe Cup', '/sport/basquetbol/europe-cup/europe-cup/184867/']], 'basquetbol'),
              region('Liga Adriática', 12002, 'liga-adriatica', [['Liga Adriática', '/sport/basquetbol/liga-adriatica/liga-adriatica/1039g/']], 'basquetbol'),
            ],
          },
        ],
      },
    },
  ];
  const pb = pick(extractBetanoLeagues(bask, [], 'basquetbol'));
  // La ruta de región /campeonatos/ee-uu/ solo trae la NBA: la NCAA necesita su propia ruta.
  assert.deepEqual(pb('ESTADOS UNIDOS', 'NCAA'), ['/sport/basquetbol/ee-uu/ncaa/443g/']);
  assert.deepEqual(pb('ESTADOS UNIDOS', 'NBA'), ['/sport/basquetbol/ee-uu/nba/441g/']);
  assert.deepEqual(pb('ESTADOS UNIDOS', 'NBA Cup - Playoffs'), ['/sport/basquetbol/ee-uu/nba-cup/584g/']);
  assert.deepEqual(pb('EUROPA', 'Euroliga'), ['/sport/basquetbol/euroliga/euroliga/439g/']);
  assert.deepEqual(pb('EUROPA', 'Eurocup'), ['/sport/basquetbol/eurocopa/eurocopa/455g/']);
  assert.deepEqual(pb('EUROPA', 'Champions League'), ['/sport/basquetbol/champions-league/champions-league/456g/']);
  assert.deepEqual(pb('EUROPA', 'FIBA Europe Cup'), ['/sport/basquetbol/europe-cup/europe-cup/184867/']);
  assert.deepEqual(pb('EUROPA', 'AdmiralBet ABA League'), ['/sport/basquetbol/liga-adriatica/liga-adriatica/1039g/']);
});
