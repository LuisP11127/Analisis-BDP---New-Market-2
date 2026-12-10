import assert from 'node:assert/strict';
import test from 'node:test';
import { bestByName, matchEvent, matchRescheduled, similarity } from '../docs/js/analysis/matching.js';

test('reconoce el mismo equipo con nombres distintos', () => {
  assert.ok(similarity('CA Independiente', 'Independiente') >= 0.85);
  assert.ok(similarity('Instituto AC Cordoba', 'Instituto') >= 0.85);
  assert.ok(similarity('Bélgica', 'Belgium') === 1);
  assert.ok(similarity('Turquía', 'Türkiye') === 1);
  assert.ok(similarity('Países Bajos', 'Netherlands') === 1);
  assert.ok(similarity('Manchester Utd', 'Manchester United') >= 0.85);
  assert.ok(similarity('Club Universitario de Deportes', 'Universitario') >= 0.85);
  assert.ok(similarity('Carlos Alcaraz', 'C. Alcaraz') === 1);
  assert.ok(similarity('Carlos Alcaraz', 'Alcaraz C.') === 1);
});

test('reconoce los nombres de Flashscore.pe en español y sus siglas', () => {
  assert.equal(similarity('PSG', 'París Saint Germain'), 1);
  assert.equal(similarity('PSG Sub-19', 'Paris St-Germain U19'), 1);
  assert.equal(similarity('PSG F', 'Paris Saint-Germain [F]'), 1);
  assert.ok(similarity('Oporto', 'FC Porto') >= 0.85);
  assert.ok(similarity('Club Brujas', 'Club Brugge') >= 0.85);
  assert.ok(similarity('Nápoles', 'Napoli') >= 0.85);
  assert.equal(similarity('PSGC Ciamis', 'París Saint Germain'), 0, 'la sigla solo vale como palabra entera');
  const start = Date.parse('2026-10-20T19:00:00Z');
  const fs = { start, home: { name: 'PSG', short: 'PSG' }, away: { name: 'Barcelona', short: 'Barcelona' } };
  assert.equal(matchEvent(fs, [{ eventId: 'at', start, home: 'París Saint Germain', away: 'Barcelona' }])?.item.eventId, 'at');
});

test('no confunde equipos distintos ni categorías', () => {
  assert.ok(similarity('Manchester United', 'Manchester City') < 0.6);
  assert.equal(similarity('Belgium W', 'Belgium'), 0);
  assert.equal(similarity('Barcelona B', 'Barcelona'), 0);
  assert.equal(similarity('Peru U20', 'Peru'), 0);
  assert.ok(similarity('Real Madrid', 'Real Sociedad') < 0.6);
});

const sofa = { id: 9, start: Date.parse('2026-10-02T20:15:00Z'), home: { name: 'Independiente' }, away: { name: 'Instituto' } };

test('empareja por hora y nombres, y detecta equipos invertidos', () => {
  const list = [
    { eventId: 'a', start: Date.parse('2026-10-02T20:15:00Z'), home: 'River Plate', away: 'Boca Juniors' },
    { eventId: 'b', start: Date.parse('2026-10-02T20:15:00Z'), home: 'CA Independiente', away: 'Instituto AC Cordoba' },
    { eventId: 'c', start: Date.parse('2026-10-03T20:15:00Z'), home: 'CA Independiente', away: 'Instituto AC Cordoba' },
  ];
  assert.equal(matchEvent(sofa, list).item.eventId, 'b');
  const swapped = [{ eventId: 'd', start: sofa.start, home: 'Instituto AC Cordoba', away: 'CA Independiente' }];
  const m = matchEvent(sofa, swapped);
  assert.equal(m.item.eventId, 'd');
  assert.equal(m.swapped, true);
  assert.equal(matchEvent(sofa, [list[2]]), null, 'otro día no debe emparejar');
});

test('busca equipos de Understat por nombre', () => {
  const items = [{ team: 'Manchester United' }, { team: 'Manchester City' }, { team: 'Wolverhampton Wanderers' }];
  assert.equal(bestByName('Manchester United', items).team, 'Manchester United');
  assert.equal(bestByName('Wolverhampton', items).team, 'Wolverhampton Wanderers');
  assert.equal(bestByName('Liverpool', items), null);
});

test('NBA: ciudades abreviadas, apodos cortos y nombres en español', () => {
  const same = [
    ['Golden State Warriors', 'GS Warriors'],
    ['Oklahoma City Thunder', 'OKC Thunder'],
    ['New York Knicks', 'NY Knicks'],
    ['New Orleans Pelicans', 'NO Pelicans'],
    ['San Antonio Spurs', 'SA Spurs'],
    ['Brooklyn Nets', 'BKN Nets'],
    ['Cleveland Cavaliers', 'Cleveland Cavs'],
    ['Philadelphia 76ers', 'Philadelphia Sixers'],
    ['New York Knicks', 'Nueva York Knicks'],
    ['Philadelphia 76ers', 'Filadelfia 76ers'],
  ];
  for (const [a, b] of same) assert.equal(similarity(a, b), 1, `${a} = ${b}`);
  // Los dos equipos abreviados a la vez también se emparejan (antes ~0.45 cada uno).
  const ev = { start: Date.parse('2026-10-21T00:00:00Z'), home: { name: 'Oklahoma City Thunder' }, away: { name: 'New Orleans Pelicans' } };
  assert.ok(matchEvent(ev, [{ start: ev.start, home: 'OKC Thunder', away: 'NO Pelicans' }]));
  assert.equal(similarity('Los Angeles Lakers', 'LA Clippers'), 0);
});

test('clubes con nombre de país (Andorra, Granada) y traducciones/siglas de NCAA y Europa', () => {
  assert.equal(similarity('Andorra', 'FC Andorra'), 1);
  assert.equal(similarity('Granada', 'Granada CF'), 1);
  assert.ok(similarity('Georgia', 'Georgia Bulldogs') >= 0.85);
  const pairs = [
    ['Brigham Young', 'BYU'],
    ['UMass', 'Massachusetts'],
    ['UMKC', 'Kansas City'],
    ['IPFW', 'Purdue Fort Wayne'],
    ['East Carolina', 'Carolina del Este'],
    ['Coastal Carolina', 'Carolina Costera'],
    ['Georgia State', 'Estado de Georgia'],
    ['Kennesaw State', 'Estado de Kennesaw'],
    ['St. Marys (CA)', 'Santa María'],
    ['New Mexico State', 'Estado de Nuevo México'],
    ['Incarnate Word', 'Palabra Encarnada'],
    ['CIU', 'Kavkasia'],
    ['Denizli Basket', 'Merkezefendi Belediyesi'],
    ['Geneva Lions', 'Lions de Geneve'],
    ['LASK', 'Linzer ASK'],
    ['LASK', 'LASK Linz'],
  ];
  for (const [a, b] of pairs) assert.ok(similarity(a, b) >= 0.85, `${a} <-> ${b}: ${similarity(a, b)}`);
  // Apuesta Total usa [M] ("Mujeres") para equipos femeninos: no debe cruzar con masculino.
  assert.equal(similarity('Arizona', 'Arizona [M]'), 0);
  assert.equal(similarity('St. Marys (CA)', "Saint Mary's [F]"), 0);
  assert.equal(similarity('Jannik Sinner', 'J. Sinner'), 1);
});

test('matchRescheduled: recupera partidos reprogramados sin pisar eventos ya usados', () => {
  const ev = { start: Date.parse('2026-12-09T19:00:00Z'), home: { name: 'Rayo Vallecano' }, away: { name: 'Athletic Club' } };
  const list = [
    { eventId: 'used1', start: Date.parse('2026-12-09T19:00:00Z'), home: 'Rayo Vallecano', away: 'Athletic Bilbao' },
    { eventId: 'moved1', start: Date.parse('2026-12-10T20:00:00Z'), home: 'Rayo Vallecano', away: 'Athletic Club' },
  ];
  assert.equal(matchRescheduled(ev, list, { maxHours: 48, exclude: new Set(['used1']) })?.item.eventId, 'moved1');
  assert.equal(matchRescheduled(ev, [list[1]], { maxHours: 12 }), null);
});


test('Ciudades y clubes en español contra el nombre de Betano (Conference y Europa League del 10/12)', () => {
  const at = (h) => Date.parse('2026-12-10T20:00:00Z') + h * 3600000;
  const list = [
    { home: 'FC Copenhagen', away: 'FC Lugano', start: at(0) },
    { home: 'FC Iberia 1999', away: 'FK Crvena Zvezda', start: at(0) },
    { home: 'Olympique de Marseille', away: 'RC Celta de Vigo', start: at(0) },
    { home: 'Olympique Lyonnais', away: 'Royale Union Saint-Gilloise', start: at(0) },
    { home: 'FC Red Bull Salzburg', away: 'AC Sparta Praha', start: at(0) },
  ];
  const pick = (home, away) => matchEvent({ home: { name: home }, away: { name: away }, start: at(0) }, list)?.item;
  assert.equal(pick('Copenhague', 'Lugano')?.home, 'FC Copenhagen');
  assert.equal(pick('Iberia 1999', 'Estrella Roja')?.away, 'FK Crvena Zvezda');
  assert.equal(pick('Marsella', 'Celta de Vigo')?.home, 'Olympique de Marseille');
  assert.equal(pick('Lyon', 'Royale Union SG')?.away, 'Royale Union Saint-Gilloise');
  assert.equal(pick('Salzburgo', 'Sparta Praga')?.away, 'AC Sparta Praha');
  // Sin falsos positivos entre equipos distintos de la misma lista.
  assert.equal(similarity('Marsella', 'Lyon'), 0);
  assert.equal(similarity('Copenhague', 'Midtjylland'), 0);
});

test('Nombres exactos de Betano Perú del 10/12 (leídos desde Perú) contra los de Flashscore', () => {
  const at = (h) => Date.parse('2026-12-10T17:45:00Z') + h * 3600000;
  const list = [
    { home: 'FC Copenhagen', away: 'FC Lugano', start: at(0) },
    { home: 'FC Iberia 1999 Tbilisi', away: 'Red Star de Belgrado', start: at(0) },
    { home: 'Kuopio PS', away: 'PFC CSKA Sofia', start: at(0) },
    { home: 'Olympique Marseille', away: 'RC Celta de Vigo', start: at(0) },
    { home: 'Olympique Lyonnais', away: 'Union Saint-Gilloise', start: at(2.25) },
    { home: 'Iowa Hawkeyes', away: 'Iowa State Cyclones', start: at(6.25) },
    { home: 'Delaware Fightin Blue Hens', away: 'William & Mary Tribe', start: at(6.25) },
  ];
  const pick = (home, away, h = 0) => matchEvent({ home: { name: home }, away: { name: away }, start: at(h) }, list)?.item;
  assert.equal(pick('Copenhague', 'Lugano')?.home, 'FC Copenhagen');
  assert.equal(pick('Iberia 1999', 'Estrella Roja')?.away, 'Red Star de Belgrado');
  assert.equal(pick('KuPS', 'CSKA Sofia')?.home, 'Kuopio PS');
  assert.equal(pick('Marsella', 'Celta de Vigo')?.home, 'Olympique Marseille');
  assert.equal(pick('Lyon', 'Royale Union SG', 2.25)?.away, 'Union Saint-Gilloise');
  assert.equal(pick('Iowa', 'Iowa St.', 6.25)?.away, 'Iowa State Cyclones');
  assert.equal(pick('Delaware', 'William & Mary', 6.25)?.away, 'William & Mary Tribe');
});

test('Nombres traducidos de Apuesta Total (10/12) contra Flashscore', () => {
  assert.equal(similarity('QPR', 'Queens Park Rangers'), 1);
  assert.equal(similarity('Núremberg', 'Nurnberg'), 1);
  assert.equal(similarity('Illinois St.', 'Estado de Illinois'), 1);
  assert.equal(similarity('Long Beach St.', 'Estado de Long Beach'), 1);
  assert.equal(similarity('Sydney Kings', 'Reyes de Sydney'), 1);
  // "St." al inicio sigue siendo Saint.
  assert.equal(similarity('St. Louis City', 'St. Louis City SC'), 1);
});
