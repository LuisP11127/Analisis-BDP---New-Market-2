// Ruta guardada (pestaña Ruta, diapositiva 9): las apuestas que la ruta dice seguir se
// guardan en el historial del día una vez cada una, se resumen aparte y tienen su sorteo.
import assert from 'node:assert/strict';
import test from 'node:test';

const REPO = 'LuisP11127/Analisis-BDP---New-Market-2';
const files = new Map(); // ruta -> { text, sha }
let seq = 0;
const kv = new Map([['bdp:github', JSON.stringify({ token: 't', repo: REPO, branch: 'main' })]]);
globalThis.localStorage = { getItem: (k) => kv.get(k) ?? null, setItem: (k, v) => kv.set(k, String(v)), removeItem: (k) => kv.delete(k) };
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
  if (u.pathname === `/repos/${REPO}`) return json(200, { permissions: { push: true } });
  const m = u.pathname.match(/\/contents\/(.+)$/);
  if (!m) return json(404, {});
  const path = decodeURIComponent(m[1]);
  if (opts.method === 'PUT') {
    const body = JSON.parse(opts.body);
    const current = files.get(path);
    if (current ? body.sha !== current.sha : body.sha) return json(409, { message: 'sha does not match' });
    files.set(path, { text: Buffer.from(body.content, 'base64').toString('utf8'), sha: `s${++seq}` });
    return json(200, {});
  }
  const f = files.get(path);
  return f ? json(200, { content: Buffer.from(f.text).toString('base64'), encoding: 'base64', sha: f.sha }) : json(404, {});
};

const store = await import('../docs/js/storage.js');
await store.init();
const history = await import('../docs/js/history.js');
const put = (path, value) => files.set(`docs/${path}`, { text: JSON.stringify(value), sha: `s${++seq}` });
const get = (path) => JSON.parse(files.get(`docs/${path}`).text);

const NOW = Date.UTC(2026, 9, 24, 12);
const LATER = NOW + 3 * 3600000;
const pick = (eventId, market, sel, line, extra = {}) => ({ key: `${market}|${sel}|${line}`, eventId, sport: 'basketball', start: LATER, match: `L${eventId} vs V${eventId}`, market, sel, line, label: `${market} ${sel} ${line}`, status: 'pending', odds: 1.9, source: 'apuestatotal', level: 'baja', p: 0.55, ...extra });
const DATE = '2026-10-24';
const day = { date: DATE, analyses: [{ id: 'e', method: 'estadistico', created: '2026-10-24T10:00:00Z', events: {}, combos: [], picks: [pick('a', 'OU', 'under', 215.5), pick('b', 'OU', 'under', 230.5), pick('c', 'HCP', 'away', 4.5)] }] };
// Lo que daría ruta.routeBets: las apuestas con por qué la ruta las recomienda.
const why = [{ name: 'Estadístico · Básquet · Total de puntos · Menos (nivel Baja)', verdict: { id: 'prometedor', z: 1.4 } }];
const routeOf = (keys) => (d) => d.analyses[0].picks.filter((p) => keys.includes(p.eventId)).map((p) => ({ ...p, from: ['estadistico'], why, warn: [] }));

test('ruta guardada: se guarda en el día con por qué, y al volver a guardar solo entra lo nuevo', async () => {
  put(history.dayPath(DATE), day);
  put(history.INDEX, { days: {}, updated: null });
  const first = await history.saveRoute(DATE, routeOf(['a', 'b']), { now: NOW, from: '2026-10-18' });
  assert.equal(first.save.bets.length, 2);
  const saved = get(history.dayPath(DATE)).ruta;
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].bets[0].why, [{ name: why[0].name, verdict: 'prometedor' }]);
  assert.equal(saved[0].from, '2026-10-18');
  assert.equal(saved[0].bets[0].level, undefined, 'solo lo necesario para liquidarla y verla');
  // Otra vez con a, b y c: solo c es nueva. Y sin nada nuevo, no se guarda.
  const second = await history.saveRoute(DATE, routeOf(['a', 'b', 'c']), { now: NOW + 60000 });
  assert.deepEqual(second.save.bets.map((b) => b.eventId), ['c']);
  const third = await history.saveRoute(DATE, routeOf(['a']), { now: NOW + 120000 });
  assert.deepEqual([third.save, third.found], [null, 1]);
  const stored = get(history.dayPath(DATE));
  assert.equal(stored.ruta.length, 2);
  assert.deepEqual([...history.savedRouteKeys(stored)].sort(), ['a|OU|under|215.5', 'b|OU|under|230.5', 'c|HCP|away|4.5']);
  // El índice ya tiene el resumen de la ruta del día.
  assert.deepEqual([get(history.INDEX).days[DATE].ruta.n, get(history.INDEX).days[DATE].ruta.pending], [3, 3]);
});

test('ruta guardada: resumen aparte, totales y su sorteo en la vista Ruta del Historial', () => {
  const stored = get(history.dayPath(DATE));
  stored.ruta[0].bets[0].status = 'won';
  stored.ruta[0].bets[1].status = 'lost';
  const s = history.daySummary(stored);
  assert.deepEqual([s.ruta.n, s.ruta.won, s.ruta.lost, s.ruta.pending, s.ruta.saves], [3, 1, 1, 1, 2]);
  assert.equal(s.ruta.bySport.basketball.n, 3);
  assert.ok(s.pendingAll >= 1);
  const t = history.totals({ days: { [DATE]: s, '2026-10-23': s } });
  assert.deepEqual([t.ruta.won, t.ruta.lost], [2, 2]);
  // Sorteo de la vista Ruta: entre las guardadas que siguen por jugar, con el veredicto elegido.
  const pool = history.randomPool(stored, NOW, { view: 'ruta', verdict: 'todos' });
  assert.deepEqual(pool.map((b) => b.eventId), ['c']);
  assert.deepEqual(pool[0].from, ['estadistico']);
  assert.deepEqual(history.randomPool(stored, NOW, { view: 'ruta', verdict: 'apostar' }), []);
  assert.equal(history.drawLabel({ view: 'ruta', verdict: 'prometedor', sport: 'basketball' }), 'Ruta · Solo Prometedor · Básquet');
  // El general no cambia: no sortea de la ruta guardada (son copias de los picks).
  assert.ok(history.randomPool(stored, NOW).every((b) => !b.why));
});
