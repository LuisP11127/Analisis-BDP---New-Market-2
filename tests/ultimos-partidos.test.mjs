import assert from 'node:assert/strict';
import test from 'node:test';
import { fillAutoDetails, noteMissingLast } from '../docs/js/analysis/engine.js';

const ev = (id, home, away) => ({ id, sport: 'basketball', home: { id: `h${id}`, name: home }, away: { id: `a${id}`, name: away } });
const game = { fsId: 'x1', start: 1, home: true, gf: 100, ga: 90 };
const offers = (ids) => new Map(ids.map((id) => [id, [{ market: 'ML', sel: 'home', odds: 1.8 }]]));

test('si el pedido completo falla, reintenta solo con los últimos partidos', async () => {
  const e = ev('fs:A', 'Orlando Magic', 'Cleveland Cavaliers');
  const calls = [];
  const call = async (src, fn, args) => {
    calls.push(args);
    if (args.n !== 0) throw new Error('No se pudo abrir flashscore.pe');
    return { lastHome: [game], lastAway: [game], h2h: null, st: {} };
  };
  const details = {};
  const sources = { flashscore: { ok: true, matched: 0 } };
  const failed = await fillAutoDetails([e], details, offers([e.id]), sources, () => {}, call);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].n, 0);
  assert.equal(details[e.id].lastHome.length, 1);
  assert.equal(failed.size, 0);
  assert.equal(sources.flashscore.matched, 1);
});

test('si los dos intentos fallan, guarda el motivo y lo anota en Flashscore', async () => {
  const e = ev('fs:B', 'Toronto Raptors', 'San Antonio Spurs');
  const ok = ev('fs:C', 'Boston Celtics', 'Washington Wizards');
  const call = async () => {
    throw new Error('Tiempo agotado');
  };
  const details = { [ok.id]: { lastHome: [game], lastAway: [game] } };
  const sources = { flashscore: { ok: true, matched: 1 } };
  const failed = await fillAutoDetails([e, ok], details, offers([e.id, ok.id]), sources, () => {}, call);
  assert.equal(failed.get(e.id), 'Tiempo agotado');
  noteMissingLast([e, ok], details, offers([e.id, ok.id]), sources, failed);
  assert.deepEqual(sources.flashscore.missing, ['Toronto Raptors – San Antonio Spurs: Tiempo agotado']);
  assert.equal(sources.flashscore.matched, 1);
});

test('un solo equipo con últimos partidos sigue contando como faltante', async () => {
  const e = ev('fs:D', 'Georgetown', 'Sacred Heart');
  const call = async () => ({ lastHome: [game], lastAway: [], st: {} });
  const details = {};
  const sources = {};
  const failed = await fillAutoDetails([e], details, offers([e.id]), sources, () => {}, call);
  assert.match(failed.get(e.id), /solo devolvió los últimos partidos de Georgetown/);
  noteMissingLast([e], details, offers([e.id]), sources, failed);
  assert.equal(sources.flashscore.missing.length, 1);
});

test('sin cuotas no se avisa; sin la extensión se explica el motivo', () => {
  const sinCuotas = ev('fs:E', 'A', 'B');
  const conCuotas = ev('fs:F', 'C', 'D');
  const sources = {};
  noteMissingLast([sinCuotas, conCuotas], {}, offers([conCuotas.id]), sources, new Map(), false);
  assert.deepEqual(sources.flashscore.missing, ['C – D: no estaban publicados y sin la extensión no se pueden pedir']);
});

test('con todos los últimos partidos no se anota nada', () => {
  const e = ev('fs:G', 'A', 'B');
  const sources = { flashscore: { ok: true, matched: 1 } };
  noteMissingLast([e], { [e.id]: { lastHome: [game], lastAway: [game] } }, offers([e.id]), sources);
  assert.equal(sources.flashscore.missing, undefined);
});

