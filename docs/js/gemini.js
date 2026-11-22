// Gemini (API de Google AI Studio, nivel gratuito) para el Analista del Selector.
//
// La clave se pega en ⚙ Ajustes y se guarda solo en este navegador (como el token de
// GitHub). Conviene restringirla en Google Cloud a la API de Gemini y al dominio de la
// página.
//
// Dos usos:
// - investigar un partido con búsqueda en Google (modelos Flash: 20 consultas por día
//   cada uno en el nivel gratuito, 5 por minuto);
// - dar el veredicto en JSON (modelos Flash-Lite: 500 por día, 15 por minuto).
// Cada modelo tiene su propio cupo: si uno se agota, se pasa al siguiente de la lista.
// Lo usado se cuenta por día del Pacífico (allí se reinician los límites de Google).

const API = 'https://generativelanguage.googleapis.com/v1beta';
const KEY = 'bdp:gemini-clave';
const USE = 'bdp:gemini-uso';
const SHAPE = 'bdp:gemini-forma';

// Modelos por orden de preferencia, con los límites del nivel gratuito (por día y por
// minuto). Se busca el nombre exacto y, si no está, una variante (p. ej. "-preview").
export const RESEARCH_MODELS = [
  { base: 'gemini-3.8-flash', rpd: 20, rpm: 5 },
  { base: 'gemini-4-hydrogen', rpd: 20, rpm: 5 },
  { base: 'gemini-3.6-flash', rpd: 20, rpm: 5 },
  { base: 'gemini-3-flash', rpd: 20, rpm: 5 },
  { base: 'gemini-2.5-flash', rpd: 20, rpm: 5 },
];
export const VERDICT_MODELS = [
  { base: 'gemini-3.5-flash-lite', rpd: 500, rpm: 15 },
  { base: 'gemini-3.1-flash-lite', rpd: 500, rpm: 15 },
  { base: 'gemini-2.5-flash-lite', rpd: 20, rpm: 10 },
];
// Margen antes del límite diario (reintentos, otra pestaña abierta).
const MARGIN = 1;

const ls = {
  get(k, fb) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? fb : JSON.parse(v);
    } catch {
      return fb;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      // sin almacenamiento local
    }
  },
  del(k) {
    try {
      localStorage.removeItem(k);
    } catch {
      // sin almacenamiento local
    }
  },
};

export const getKey = () => ls.get(KEY, '') || '';
export const hasKey = () => Boolean(getKey());
export const setKey = (key) => ls.set(KEY, String(key || '').trim());
export const forget = () => (ls.del(KEY), ls.del(SHAPE));

// ---- Uso del día por modelo ----

const pacificDay = (now = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(now));
function usage(now = Date.now()) {
  const u = ls.get(USE, {});
  return u.day === pacificDay(now) ? u : { day: pacificDay(now), n: {}, full: {} };
}
export const usedToday = (model, now) => usage(now).n[model] || 0;
function count(model) {
  const u = usage();
  u.n[model] = (u.n[model] || 0) + 1;
  ls.set(USE, u);
}
// Google dijo que no hay más cupo hoy (429): no se vuelve a probar hasta mañana.
function markFull(model) {
  const u = usage();
  u.full[model] = true;
  ls.set(USE, u);
}
const isFull = (model, rpd) => usage().full[model] || usedToday(model) >= rpd - MARGIN;

// Ritmo por minuto: se espera lo necesario para no pasar `rpm` llamadas en 60 s.
const recent = new Map();
async function pace(model, rpm) {
  const list = (recent.get(model) || []).filter((t) => Date.now() - t < 60000);
  if (list.length >= rpm) await new Promise((r) => setTimeout(r, 60000 - (Date.now() - list[0]) + 250));
  list.push(Date.now());
  recent.set(model, list.filter((t) => Date.now() - t < 60000));
}

// ---- Modelos disponibles para la clave ----

let modelCache = null;
export async function listModels(key = getKey()) {
  const names = [];
  let token = '';
  do {
    const r = await fetch(`${API}/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}&key=${encodeURIComponent(key)}`);
    if (!r.ok) throw await apiError(r);
    const data = await r.json();
    for (const m of data.models || []) if ((m.supportedGenerationMethods || []).includes('generateContent')) names.push(String(m.name).replace(/^models\//, ''));
    token = data.nextPageToken || '';
  } while (token);
  return names;
}
async function models() {
  if (!modelCache) modelCache = await listModels();
  return modelCache;
}
export const resetModels = () => (modelCache = null);

// Nombre real de un modelo de la lista: el exacto o una variante ("-preview", "-001"),
// nunca otra familia (Lite, TTS, imagen, audio, en vivo).
const OTHER = /lite|tts|image|live|audio|transcribe|robotics|embedding|native/;
export function resolveModel(base, names) {
  if (names.includes(base)) return base;
  const otherFamily = (n) => OTHER.test(n.slice(base.length)) || (!/lite/.test(base) && /lite/.test(n));
  return names.filter((n) => n.startsWith(`${base}-`) && !otherFamily(n)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0] || null;
}

// ---- Llamadas ----

class GeminiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
async function apiError(r) {
  let msg = `HTTP ${r.status}`;
  let code = '';
  try {
    const e = (await r.json()).error || {};
    msg = e.message || msg;
    code = e.status || '';
  } catch {
    // sin cuerpo JSON
  }
  return new GeminiError(msg, r.status, code);
}

// Formas de pedir la búsqueda en Google y el JSON con esquema: la documentación cambió
// de nombres; se prueba en orden y se recuerda la que funcionó con esta clave.
const SEARCH_TOOLS = [[{ google_search: {} }], [{ googleSearch: {} }]];
const JSON_CONFIGS = [(schema) => ({ responseMimeType: 'application/json', responseJsonSchema: schema }), () => ({ responseMimeType: 'application/json' })];
const badRequest = (e) => e.status === 400;

async function post(model, body) {
  const r = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(getKey())}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw await apiError(r);
  return r.json();
}

// Texto de la respuesta (sin los pensamientos) y fuentes de la búsqueda.
export function readResponse(data) {
  const cand = data?.candidates?.[0] || {};
  const text = (cand.content?.parts || [])
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
  const meta = cand.groundingMetadata || {};
  const seen = new Set();
  const sources = [];
  for (const c of meta.groundingChunks || []) {
    const url = c.web?.uri;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    sources.push({ url, title: c.web.title || url });
  }
  return { text, sources, queries: meta.webSearchQueries || [], finish: cand.finishReason || null };
}

// Una consulta con el primer modelo de la lista que tenga cupo. search: con búsqueda en
// Google; schema: respuesta en JSON con ese esquema (JSON Schema). → { text, sources, model }.
export async function ask(list, prompt, { search = false, schema = null } = {}) {
  const names = await models();
  const shape = ls.get(SHAPE, {});
  let last = null;
  for (const m of list) {
    const model = resolveModel(m.base, names);
    if (!model || isFull(model, m.rpd)) continue;
    const tools = search ? SEARCH_TOOLS.slice(shape.search || 0) : [null];
    const configs = schema ? JSON_CONFIGS.slice(shape.json || 0) : [null];
    for (const [ti, tool] of tools.entries()) {
      for (const [ci, conf] of configs.entries()) {
        const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }] };
        if (tool) body.tools = tool;
        if (conf) body.generationConfig = conf(schema);
        await pace(model, m.rpm);
        try {
          const data = await post(model, body);
          count(model);
          if (search) shape.search = (shape.search || 0) + ti;
          if (schema) shape.json = (shape.json || 0) + ci;
          ls.set(SHAPE, shape);
          return { ...readResponse(data), model };
        } catch (e) {
          last = e;
          if (e.status === 401 || e.status === 403) throw new GeminiError(`La clave de Gemini no funciona: ${e.message}`, e.status, e.code);
          if (e.status === 429) {
            markFull(model);
            break;
          }
          if (!badRequest(e)) break; // otro error: siguiente modelo
          // 400: se prueba la otra forma de pedir la búsqueda o el JSON.
        }
      }
      if (last?.status === 429 || (last && !badRequest(last))) break;
    }
  }
  throw last || new GeminiError('No queda cupo gratuito hoy en los modelos de Gemini de la lista', 429, 'RESOURCE_EXHAUSTED');
}

// JSON de la respuesta (con o sin ```json alrededor). null si no se puede leer.
export function parseJson(text) {
  const t = String(text || '').trim();
  const body = t.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1);
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

// Prueba la clave: lee los modelos (no gasta cupo) y dice cuáles de las listas tiene.
export async function testKey(key) {
  const names = await listModels(key);
  modelCache = names;
  const found = (list) => list.map((m) => resolveModel(m.base, names)).filter(Boolean);
  return { research: found(RESEARCH_MODELS), verdict: found(VERDICT_MODELS) };
}

// Cupo que queda hoy (consultas) en cada lista, con lo que se contó en este navegador.
export function remaining(list, names = modelCache || []) {
  return list.reduce((n, m) => {
    const model = resolveModel(m.base, names);
    return model && !usage().full[model] ? n + Math.max(0, m.rpd - MARGIN - usedToday(model)) : n;
  }, 0);
}
