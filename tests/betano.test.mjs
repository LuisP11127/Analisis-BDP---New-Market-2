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
