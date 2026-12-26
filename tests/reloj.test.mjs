import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Otro reloj con el mismo formato se prueba con RELOJ (archivo) y RELOJ_REGLA.
const propio = !process.env.RELOJ;
const wrangler = fs.readFileSync(new URL('../reloj/wrangler.jsonc', import.meta.url), 'utf8');
const regla = process.env.RELOJ_REGLA || JSON.parse(wrangler.replace(/^\s*\/\/.*$/gm, '')).triggers.crons[0];
const archivo = process.env.RELOJ || '../reloj/reloj.js';
const nuevo = async () => (await import(`${archivo}?${Math.random()}`)).default;

const env = { GITHUB_TOKEN: 'clave' };
const [MIN, HORA] = regla.split(' ').map((x) => x.split(',').map(Number));
const lima = (ms) => new Date(ms - 5 * 36e5).toISOString().slice(11, 16);
const respuesta = (status, body = '') => new Response(status === 204 ? null : body, { status });

// GitHub simulado: anota cada pedido y contesta lo que diga `contesta`.
function github(contesta = () => respuesta(204)) {
  const pedidos = [];
  globalThis.fetch = async (url, o = {}) => {
    const [, repo, workflow] = url.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/actions\/workflows\/([^/]+)\/dispatches$/);
    const p = { repo, workflow, ref: JSON.parse(o.body).ref, clave: o.headers.Authorization };
    pedidos.push(p);
    return contesta(p, pedidos.length);
  };
  return pedidos;
}
const sinEsperas = async (f) => {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (g) => setImmediate(g);
  try { return await f(); } finally { globalThis.setTimeout = real; }
};
const estado = async (reloj, e = env) => (await reloj.fetch(new Request('https://reloj/'), e)).json();

test('reloj: en un día lanza cada workflow a sus horas, una vez, y la regla las cubre todas', async () => {
  const reloj = await nuevo();
  const { horario } = await estado(reloj, {});
  const lanzados = {};
  for (let m = 0; m < 1440; m++) {
    const t = Date.UTC(2026, 11, 27, 0, m);
    if (!MIN.includes(new Date(t).getUTCMinutes()) || !HORA.includes(new Date(t).getUTCHours())) continue;
    const pedidos = github();
    await reloj.scheduled({ scheduledTime: t }, env, {});
    for (const p of pedidos) {
      assert.equal(p.ref, 'main');
      assert.equal(p.clave, 'Bearer clave');
      (lanzados[`${p.repo.split('/')[1]} ${p.workflow}`] ||= []).push(lima(t));
    }
  }
  const esperado = Object.fromEntries(Object.entries(horario).map(([k, v]) => [k, v.split(', ').sort()]));
  for (const k in lanzados) lanzados[k].sort();
  assert.deepEqual(lanzados, esperado);
});

test('reloj: insiste si GitHub falla, y no si la clave no sirve', async () => {
  const reloj = await nuevo();
  const { horario } = await estado(reloj, {});
  const [h, m] = Object.values(horario)[0].split(', ')[0].split(':').map(Number);
  const evento = { scheduledTime: Date.UTC(2026, 11, 27, h + 5, m) };
  const juntos = Object.values(horario).filter((x) => x.split(', ').includes(lima(evento.scheduledTime))).length;
  await sinEsperas(async () => {
    let pedidos = github((p, n) => (n <= juntos ? respuesta(502, 'Bad gateway') : respuesta(204)));
    await reloj.scheduled(evento, env, {});
    assert.equal(pedidos.length, juntos * 2);
    pedidos = github(() => { throw new Error('red caída'); });
    await assert.rejects(reloj.scheduled(evento, env, {}), /sin respuesta de GitHub \(red caída\)/);
    assert.equal(pedidos.length, juntos * 3);
    pedidos = github(() => respuesta(403, 'Resource not accessible by personal access token'));
    await assert.rejects(reloj.scheduled(evento, env, {}), /403 Resource not accessible/);
    assert.equal(pedidos.length, juntos);
  });
  await assert.rejects(reloj.scheduled(evento, {}, {}), /Falta el secreto GITHUB_TOKEN/);
});

test('reloj: la página de estado no lanza nada y dice qué puede lanzar la clave', async () => {
  const reloj = await nuevo();
  let pedidos = github();
  assert.equal((await estado(reloj, {})).acceso, 'sin clave');
  assert.equal(pedidos.length, 0);
  assert.equal((await reloj.fetch(new Request('https://reloj/favicon.ico'), env)).status, 404);
  pedidos = github((p, n) => (n === 1 ? respuesta(403, 'Resource not accessible') : respuesta(422, `{"message":"No ref found for: ${p.ref}"}`)));
  const { acceso, horario } = await estado(reloj);
  assert.deepEqual(Object.keys(acceso), Object.keys(horario));
  const [primero, ...otros] = Object.values(acceso);
  assert.match(primero, /^no \(403\)/);
  assert.ok(otros.every((x) => x === 'sí'));
  assert.ok(pedidos.length && pedidos.every((p) => p.ref !== 'main' && !/^(refs|heads)/.test(p.ref)));
  // Abrirla otra vez enseguida no vuelve a preguntar.
  const antes = pedidos.length;
  await estado(reloj);
  assert.equal(pedidos.length, antes);
});

test('reloj: los workflows de este repositorio existen y se pueden lanzar a mano', { skip: !propio }, async () => {
  const pedidos = github();
  await estado(await nuevo());
  const suyos = pedidos.filter((p) => p.repo === 'LuisP11127/Analisis-BDP---New-Market-2').map((p) => p.workflow);
  assert.deepEqual([...new Set(suyos)].sort(), ['archivo.yml', 'pagina.yml']);
  for (const w of suyos) assert.match(fs.readFileSync(new URL(`../.github/workflows/${w}`, import.meta.url), 'utf8'), /^ {2}workflow_dispatch:/m);
});
