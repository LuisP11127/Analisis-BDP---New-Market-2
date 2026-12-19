import test from 'node:test';
import assert from 'node:assert/strict';
import { consensusFrom, consensusOf, onlyOffered, refFromOffers, MIN_BOOKS } from '../docs/js/analysis/consensus.js';
import { compactDetails, expandDetails } from '../docs/js/data-format.js';

// Respuesta mínima de la comparación de cuotas: participantes A (local) y B (visita).
const book = (bookmakerId, bettingType, odds, bettingScope = 'FULL_TIME') => ({ bookmakerId, bettingType, bettingScope, odds });
const ou = (line, over, under) => [
  { selection: 'OVER', handicap: { value: String(line) }, value: String(over), active: true },
  { selection: 'UNDER', handicap: { value: String(line) }, value: String(under), active: true },
];
// Hándicap: el local A en -3.5 y la visita B en +3.5 (cada lado con su propia línea).
const hcp = (home, away) => [
  { eventParticipantId: 'A', handicap: { value: '-3.5' }, value: String(home), active: true },
  { eventParticipantId: 'B', handicap: { value: '3.5' }, value: String(away), active: true },
];
const response = (odds) => ({ data: { findOddsByEventId: { odds } } });

test('consenso de Más/Menos: promedio sin margen de cada casa, sin Betano', () => {
  const r = response([book(43, 'OVER_UNDER', ou(160.5, 1.8, 2.0)), book(16, 'OVER_UNDER', ou(160.5, 1.8, 2.0)), book(417, 'OVER_UNDER', ou(160.5, 1.8, 2.0)), book(660, 'OVER_UNDER', ou(160.5, 1.2, 4.0))]);
  const cs = consensusFrom(r);
  assert.equal(cs.OU.length, 1);
  const [line, q, n] = cs.OU[0];
  assert.equal(line, 160.5);
  assert.equal(n, 3); // Betano.pe (660) no cuenta
  assert.equal(q, Math.round((1 / 1.8 / (1 / 1.8 + 1 / 2)) * 1e4) / 1e4);
  assert.deepEqual(consensusOf(cs, 'OU', 'under', 160.5), { p: Math.round((1 - q) * 1e4) / 1e4, n: 3 });
  assert.equal(consensusOf(cs, 'OU', 'over', 161.5), null);
});

test(`menos de ${MIN_BOOKS} casas: sin consenso`, () => {
  const r = response([book(43, 'OVER_UNDER', ou(2.5, 1.9, 1.9)), book(16, 'OVER_UNDER', ou(2.5, 1.9, 1.9))]);
  assert.deepEqual(consensusFrom(r), {});
});

test('hándicap: el local se elige por la cuota de Apuesta Total y la línea queda desde el local', () => {
  const books = [43, 16, 417].map((id) => book(id, 'ASIAN_HANDICAP', hcp(1.6, 2.4)));
  // Apuesta Total: local -3.5 a 1.65 y visita a 2.3 (el local es el favorito, como A).
  const ref = refFromOffers([
    { source: 'apuestatotal', market: 'HCP', sel: 'home', line: -3.5, price: 1.65 },
    { source: 'apuestatotal', market: 'HCP', sel: 'away', line: -3.5, price: 2.3 },
  ]);
  const cs = consensusFrom(response(books), ref);
  assert.equal(cs.HCP[0][0], -3.5);
  assert.ok(cs.HCP[0][1] > 0.55);
  // Si en Apuesta Total el favorito es el otro equipo, B pasa a ser el local (línea +3.5 desde B).
  const ref2 = refFromOffers([
    { source: 'apuestatotal', market: 'HCP', sel: 'home', line: 3.5, price: 2.3 },
    { source: 'apuestatotal', market: 'HCP', sel: 'away', line: 3.5, price: 1.65 },
  ]);
  const cs2 = consensusFrom(response(books), ref2);
  assert.equal(cs2.HCP[0][0], 3.5);
  assert.ok(cs2.HCP[0][1] < 0.45);
  // Sin referencia, el hándicap no va (no se sabe quién es el local).
  assert.equal(consensusFrom(response(books)).HCP, undefined);
});

test('solo las líneas con cuota en la casa', () => {
  const cs = { OU: [[2.25, 0.6, 3], [2.5, 0.55, 5]], 'OU@h1': [[0.75, 0.7, 4]], BTTS: [[null, 0.52, 4]] };
  const offers = [
    { market: 'OU', sel: 'over', line: 2.5, price: 1.8 },
    { market: 'BTTS', sel: 'yes', line: null, price: 1.9 },
  ];
  assert.deepEqual(onlyOffered(cs, offers), { OU: [[2.5, 0.55, 5]], BTTS: [[null, 0.52, 4]] });
});

test('el consenso viaja en el archivo del día', () => {
  const cs = { OU: [[160.5, 0.52, 4]] };
  const back = expandDetails(JSON.parse(JSON.stringify(compactDetails({ lastHome: [], lastAway: [], h2h: null, consensus: cs }))));
  assert.deepEqual(back.consensus, cs);
  assert.equal(expandDetails(compactDetails({ lastHome: [], lastAway: [], h2h: null })).consensus, undefined);
});
