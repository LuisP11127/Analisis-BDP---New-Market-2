import assert from 'node:assert/strict';
import test from 'node:test';
import { analystCandidates, byMatch, memoryText, runAnalyst, verdictPrompt, withVerdict } from '../docs/js/analista.js';
import { parseJson, readResponse, resolveModel } from '../docs/js/gemini.js';
import { daySummary, mergeSelector, selectorStats, totals, SELECTOR_SECTIONS } from '../docs/js/history.js';

const START = 1_800_000_000_000;
const NOW = START - 3 * 3600 * 1000; // tres horas antes del partido

// Un análisis como lo devuelve engine.analyzeMany (lo mínimo para compactAnalysis).
const cand = (eventId, market, sel, line, price, p = 0.6, extra = {}) => ({
  key: `${market}|${sel}|${line ?? ''}`,
  eventId,
  sport: extra.sport || 'football',
  start: extra.start ?? START,
  market,
  sel,
  line,
  label: `${market} ${sel} ${line ?? ''}`.trim(),
  level: 'moderada',
  p,
  pBase: p,
  prices: { apuestatotal: price },
  best: { price, source: 'apuestatotal' },
  factors: ['Forma: A GGGPE · B PPEGG'],
  ...extra,
});
const result = (method, picks) => ({
  id: `${method}-1`,
  method,
  created: '2026-11-22T10:00:00Z',
  date: '2026-11-22',
  settings: {},
  network: null,
  sources: {},
  events: {
    e1: { id: 'e1', sport: 'football', league: 'Premier League', country: 'INGLATERRA', home: 'Arsenal', away: 'Chelsea', start: START },
    e2: { id: 'e2', sport: 'basketball', league: 'NBA', country: 'ESTADOS UNIDOS', home: 'Lakers', away: 'Celtics', start: START + 3600e3 },
    e3: { id: 'e3', sport: 'baseball', league: 'MLB', country: 'ESTADOS UNIDOS', home: 'X', away: 'Y', start: START },
  },
  picks,
  candidates: picks,
  combos: [],
  valuePicks: [],
  valueCombos: [],
});

test('Analista: filtro (deporte, cuota, mercados, partidos que no empezaron) y orden por % del modelo', () => {
  const est = result('estadistico', [
    cand('e1', 'OU', 'over', 2.5, 1.9, 0.62),
    cand('e1', 'OU.corners', 'over', 9.5, 1.75, 0.66),
    cand('e1', 'OU.cards', 'under', 4.5, 1.6, 0.7), // cuota menor a 1.7
    cand('e1', 'BTTS@h1', 'no', null, 1.8, 0.7), // mercado excluido
    cand('e2', 'ML', 'home', null, 2.1, 0.7, { sport: 'basketball', start: START + 3600e3 }), // Ganador: excluido
    cand('e2', 'OU', 'under', 221.5, 1.85, 0.58, { sport: 'basketball', start: START + 3600e3 }),
    cand('e3', 'OU', 'over', 8.5, 1.9, 0.75, { sport: 'baseball' }), // béisbol: fuera
  ]);
  const red = result('red_neuronal', [cand('e1', 'OU', 'over', 2.5, 1.9, 0.7)]);
  const list = analystCandidates([est, red], { now: NOW });
  assert.deepEqual(
    list.map((c) => [c.eventId, c.market, c.an.score]),
    [
      ['e1', 'OU', 0.66], // promedio de 0.62 y 0.70
      ['e1', 'OU.corners', 0.66],
      ['e2', 'OU', 0.58],
    ],
  );
  assert.deepEqual(list[0].from, ['estadistico', 'red_neuronal']);
  assert.deepEqual(list[0].ps, { estadistico: 0.62, red_neuronal: 0.7 });
  assert.equal(list[0].league, 'Premier League');
  assert.equal(list[0].inv, false);
  // Top del día: lo ya analizado no se repite y cuenta para el tope.
  const again = analystCandidates([est, red], { now: NOW, taken: new Set(['e1|OU|over|2.5']), already: 8, top: 10 });
  assert.deepEqual(
    again.map((c) => c.market),
    ['OU.corners', 'OU'],
  );
  // Un partido que empieza en menos de 10 minutos ya no se analiza.
  assert.equal(analystCandidates([est], { now: START - 5 * 60 * 1000 }).filter((c) => c.eventId === 'e1').length, 0);
});

test('Analista: una investigación por partido y un veredicto por apuesta; sin fuentes no se apuesta', async () => {
  const cands = analystCandidates([result('estadistico', [cand('e1', 'OU', 'over', 2.5, 1.9, 0.62), cand('e1', 'OU.corners', 'over', 9.5, 1.75, 0.66), cand('e2', 'OU', 'under', 221.5, 1.85, 0.58, { sport: 'basketball', start: START + 3600e3 })])], { now: NOW });
  assert.deepEqual(
    byMatch(cands).map((g) => g.length),
    [2, 1],
  );
  const calls = [];
  const ask = async (list, prompt, opts) => {
    calls.push(opts.search ? 'investigar' : 'veredicto');
    if (opts.search) return prompt.includes('Lakers') ? { text: 'Nada', sources: [], model: 'gemini-3.8-flash' } : { text: 'Saka lesionado', sources: [{ url: 'https://example.com/a', title: 'A' }], model: 'gemini-3.8-flash' };
    // Veredicto: la primera por id; la segunda por su número; básquet dice apostar (sin fuentes).
    const ids = [...prompt.matchAll(/id=(\S+)/g)].map((m) => m[1]);
    const out = ids.map((id, i) => ({ id: i === 1 ? '2' : id, veredicto: i === 0 && ids.length === 2 ? 'no_apostar' : 'apostar', prob: 0.61, a_favor: ['x'], en_contra: [], resumen: 'ok' }));
    return { text: '```json\n' + JSON.stringify({ apuestas: out }) + '\n```', sources: [], model: 'gemini-3.5-flash-lite' };
  };
  const { items, errors } = await runAnalyst(cands, { ask, research: [], verdict: [], memory: 'm' });
  assert.deepEqual(calls, ['investigar', 'veredicto', 'investigar', 'veredicto']);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    items.map((b) => [b.market, b.ia.veredicto, Boolean(b.ia.sinFuentes)]),
    [
      ['OU.corners', 'no_apostar', false], // va primero: 66% del modelo frente a 62%
      ['OU', 'apostar', false], // la IA la nombró por su número ("2")
      ['OU', 'no_apostar', true], // básquet: dijo apostar sin fuentes
    ],
  );
  assert.deepEqual(items[1].ia.fuentes, [{ url: 'https://example.com/a', title: 'A' }]);
  assert.deepEqual(items[1].ia.modelos, { investigacion: 'gemini-3.8-flash', veredicto: 'gemini-3.5-flash-lite' });
  assert.equal(items[0].ev, undefined, 'no se guardan los datos del partido de la consulta');
  assert.equal(items[0].factors, undefined);
});

test('Analista: un partido que falla queda sin analizar y sigue con el siguiente; una clave mala corta', async () => {
  const cands = analystCandidates([result('estadistico', [cand('e1', 'OU', 'over', 2.5, 1.9), cand('e2', 'OU', 'under', 221.5, 1.85, 0.58, { sport: 'basketball', start: START + 3600e3 })])], { now: NOW });
  let n = 0;
  const flaky = async (list, prompt, opts) => {
    n++;
    if (n === 1) throw Object.assign(new Error('servidor ocupado'), { status: 503 });
    return opts.search ? { text: 't', sources: [{ url: 'https://e.com', title: 'e' }], model: 'm' } : { text: JSON.stringify({ apuestas: [{ id: 'x', veredicto: 'apostar', prob: 0.6, a_favor: [], en_contra: [], resumen: '' }] }), sources: [], model: 'v' };
  };
  const out = await runAnalyst(cands, { ask: flaky, research: [], verdict: [] });
  assert.equal(out.errors.length, 1);
  assert.equal(out.items.length, 1);
  const bad = async () => {
    throw Object.assign(new Error('La clave de Gemini no funciona'), { status: 403 });
  };
  const stopped = await runAnalyst(cands, { ask: bad, research: [], verdict: [] });
  assert.equal(stopped.errors.length, 1, 'no sigue con el otro partido');
});

test('Analista: el veredicto se recorta y la probabilidad queda entre 0 y 1', () => {
  const c = { eventId: 'e1', market: 'OU', sel: 'over', line: 2.5, label: 'Más de 2.5', ev: {}, factors: [] };
  const b = withVerdict(c, { veredicto: 'apostar', prob: 1.4, a_favor: Array(9).fill('y'.repeat(400)), en_contra: null, resumen: 'r' }, { sources: [{ url: 'https://e.com', title: 'e' }] });
  assert.equal(b.ia.prob, 1);
  assert.equal(b.ia.a_favor.length, 5);
  assert.equal(b.ia.a_favor[0].length, 220);
  assert.deepEqual(b.ia.en_contra, []);
  assert.equal(withVerdict(c, { veredicto: 'quizás' }).ia.veredicto, 'no_apostar');
});

test('Analista: memoria con los veredictos resueltos y en la consulta del veredicto', () => {
  const bet = (veredicto, status, market = 'OU.corners') => ({ sport: 'football', market, status, ia: { veredicto } });
  const text = memoryText([bet('apostar', 'won'), bet('apostar', 'lost'), bet('apostar', 'won'), bet('no_apostar', 'won', 'OU'), bet('apostar', 'pending')]);
  assert.match(text, /"apostar" 2\/3 \(67%\)/);
  assert.match(text, /"no_apostar" 1\/1/);
  assert.match(text, /Apostar en .*córners.*: 2\/3/i);
  assert.equal(memoryText([]), 'Todavía no hay veredictos tuyos resueltos.');
  const cands = analystCandidates([result('estadistico', [cand('e1', 'OU', 'over', 2.5, 1.9)])], { now: NOW });
  const prompt = verdictPrompt(cands, 'Saka lesionado', text);
  assert.match(prompt, /id=e1\|OU\|over\|2\.5/);
  assert.match(prompt, /Saka lesionado/);
  assert.match(prompt, /Tus veredictos anteriores/);
});

test('Analista en el Selector: Apostar y No apostar por separado en el día y en los totales', () => {
  assert.deepEqual(
    SELECTOR_SECTIONS.map(([id]) => id),
    ['general', 'linea', 'analista', 'jugadores', 'jugadores5'],
  );
  const a = (eventId, veredicto, status) => ({ eventId, market: 'OU', sel: 'over', line: 2.5, odds: 2, status, inv: false, ia: { veredicto } });
  const list = [a(1, 'apostar', 'won'), a(2, 'apostar', 'lost'), a(3, 'no_apostar', 'won'), a(4, 'no_apostar', 'pending')];
  const s = selectorStats(list, 'analista');
  assert.deepEqual(Object.keys(s), ['apostar', 'no_apostar']);
  assert.deepEqual([s.apostar.won, s.apostar.lost, s.apostar.profit], [1, 1, 0]);
  assert.deepEqual([s.no_apostar.won, s.no_apostar.pending], [1, 1]);
  // Otras secciones siguen con Elegir e inversa.
  assert.deepEqual(Object.keys(selectorStats([], 'general')), ['elegir', 'inversa']);
  const day = { date: '2026-11-22', analyses: [], selector: mergeSelector({}, { analista: list }) };
  const sum = daySummary(day);
  assert.equal(sum.selector.analista.apostar.n, 2);
  assert.equal(totals({ days: { '2026-11-22': sum } }).selector.analista.no_apostar.n, 2);
  assert.equal(totals({ days: {} }).selector.general.elegir.n, 0);
});

test('Gemini: modelo real de la lista, texto sin pensamientos, fuentes y JSON', () => {
  const names = ['gemini-3.8-flash-preview', 'gemini-3.8-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash-tts', 'gemini-2.5-flash'];
  assert.equal(resolveModel('gemini-3.8-flash', names), 'gemini-3.8-flash-preview');
  assert.equal(resolveModel('gemini-2.5-flash', names), 'gemini-2.5-flash');
  assert.equal(resolveModel('gemini-3.5-flash-lite', names), 'gemini-3.5-flash-lite');
  assert.equal(resolveModel('gemini-3.6-flash', names), null);
  const r = readResponse({
    candidates: [
      {
        content: { parts: [{ text: 'pienso', thought: true }, { text: 'Hola ' }, { text: 'mundo' }] },
        groundingMetadata: { webSearchQueries: ['q'], groundingChunks: [{ web: { uri: 'https://a.com', title: 'A' } }, { web: { uri: 'https://a.com', title: 'A' } }, { web: { uri: 'https://b.com' } }] },
        finishReason: 'STOP',
      },
    ],
  });
  assert.equal(r.text, 'Hola mundo');
  assert.deepEqual(r.sources, [
    { url: 'https://a.com', title: 'A' },
    { url: 'https://b.com', title: 'https://b.com' },
  ]);
  assert.deepEqual(r.queries, ['q']);
  assert.deepEqual(parseJson('Aquí va:\n```json\n{"a": 1}\n```'), { a: 1 });
  assert.deepEqual(parseJson('texto {"a": [1]} más'), { a: [1] });
  assert.equal(parseJson('nada'), null);
});
