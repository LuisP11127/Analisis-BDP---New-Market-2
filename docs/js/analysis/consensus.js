// Consenso de casas: la probabilidad sin margen de cada lado según las casas de la
// comparación de cuotas de Flashscore (Betsson, Caliente, bet365, 1xBet, Stake,
// DoradoBet...), sin Betano ni Apuesta Total (las casas donde se apuesta). Se guarda
// en cada apuesta para medir si sirve antes de usarlo en la nota de acierto.
//
// Formato: { mercado: [[línea, prob. del lado 1, casas], ...] } con el lado 1 de cada
// mercado (Más, local, Sí) y la línea del hándicap desde el local, como las cuotas de
// Apuesta Total en el archivo diario.

// Casas que no entran en el consenso: aquí se apuesta (Betano.pe).
export const EXCLUDED_BOOKS = new Set([660]);
export const MIN_BOOKS = 3;
const MARKET_OF = {
  'OVER_UNDER|FULL_TIME': 'OU',
  'OVER_UNDER|FIRST_HALF': 'OU@h1',
  'ASIAN_HANDICAP|FULL_TIME': 'HCP',
  'ASIAN_HANDICAP|FIRST_HALF': 'HCP@h1',
  'BOTH_TEAMS_TO_SCORE|FULL_TIME': 'BTTS',
  'HOME_AWAY|FULL_TIME': 'ML',
};
const SIDE_ONE = { OU: 'over', 'OU@h1': 'over', HCP: 'home', 'HCP@h1': 'home', BTTS: 'yes', ML: 'home' };
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const num = (x) => {
  const n = Number(x);
  return Number.isFinite(n) && n > 1 ? n : null;
};

// Participantes del partido en el orden en que aparecen (los dos primeros: los equipos).
export function participantsOf(odds = []) {
  const out = [];
  for (const o of odds) for (const x of o.odds || []) if (x.eventParticipantId && !out.includes(x.eventParticipantId)) out.push(x.eventParticipantId);
  return out.slice(0, 2);
}

// Cuotas de cada casa por mercado y línea: Map(mercado|línea → Map(casa → [lado 1, lado 2])).
function pricesBy(odds, home) {
  const out = new Map();
  const put = (market, line, side, bookId, price) => {
    const k = `${market}|${line ?? ''}`;
    if (!out.has(k)) out.set(k, { market, line, books: new Map() });
    const b = out.get(k).books;
    if (!b.has(bookId)) b.set(bookId, [null, null]);
    b.get(bookId)[side] = price;
  };
  for (const o of odds) {
    const market = MARKET_OF[`${o.bettingType}|${o.bettingScope}`];
    if (!market || EXCLUDED_BOOKS.has(o.bookmakerId)) continue;
    const needsHome = market.startsWith('HCP') || market === 'ML';
    if (needsHome && !home) continue;
    for (const x of o.odds || []) {
      if (x.active === false) continue;
      const price = num(x.value);
      if (!price) continue;
      const h = x.handicap ? Number(x.handicap.value) : null;
      if (market.startsWith('OU')) {
        if (!Number.isFinite(h) || (x.selection !== 'OVER' && x.selection !== 'UNDER')) continue;
        put(market, h, x.selection === 'OVER' ? 0 : 1, o.bookmakerId, price);
      } else if (market === 'BTTS') {
        if (typeof x.bothTeamsToScore !== 'boolean') continue;
        put(market, null, x.bothTeamsToScore ? 0 : 1, o.bookmakerId, price);
      } else if (market === 'ML') {
        put(market, null, x.eventParticipantId === home ? 0 : 1, o.bookmakerId, price);
      } else {
        if (!Number.isFinite(h)) continue;
        const isHome = x.eventParticipantId === home;
        // Línea desde el local: la del local tal cual; la de la visita, con el signo cambiado.
        put(market, isHome ? h : -h, isHome ? 0 : 1, o.bookmakerId, price);
      }
    }
  }
  return out;
}

// Consenso con un participante dado como local.
function consensusWith(odds, home) {
  const out = {};
  for (const { market, line, books } of pricesBy(odds, home).values()) {
    const qs = [];
    for (const [a, b] of books.values()) if (a && b) qs.push(1 / a / (1 / a + 1 / b));
    if (qs.length < MIN_BOOKS) continue;
    (out[market] ||= []).push([line, r4(qs.reduce((s, q) => s + q, 0) / qs.length), qs.length]);
  }
  for (const list of Object.values(out)) list.sort((x, y) => (x[0] ?? 0) - (y[0] ?? 0));
  return out;
}

// Diferencia media entre el consenso y las cuotas de referencia (Apuesta Total) en las
// líneas de hándicap y ganador: con el local equivocado los lados quedan al revés.
function distance(cs, ref) {
  let sum = 0;
  let n = 0;
  for (const market of ['HCP', 'HCP@h1', 'ML']) {
    for (const [line, q] of cs[market] || []) {
      const r = (ref[market] || []).find((x) => (x[0] ?? null) === (line ?? null));
      if (!r) continue;
      sum += Math.abs(q - r[1]);
      n++;
    }
  }
  return n ? sum / n : null;
}

// Respuesta de la comparación de cuotas de Flashscore → consenso. ref: probabilidad sin
// margen del lado 1 en Apuesta Total ({ mercado: [[línea, prob.]] }) para saber cuál de los
// dos participantes es el local: se elige el que deja el consenso más cerca de la casa
// (Flashscore no dice cuál es el local). Sin referencia de hándicap o ganador, esos
// mercados quedan fuera (Más/Menos y ambos anotan no lo necesitan).
export function consensusFrom(response, ref = {}) {
  const odds = response?.data?.findOddsByEventId?.odds || response?.odds || [];
  if (!odds.length) return {};
  const base = consensusWith(odds, null);
  const parts = participantsOf(odds);
  let best = null;
  for (const home of parts) {
    const cs = consensusWith(odds, home);
    const d = distance(cs, ref);
    if (d == null) continue;
    if (!best || d < best.d) best = { d, cs };
  }
  return best ? best.cs : base;
}

// Probabilidad sin margen del lado 1 de cada línea de Apuesta Total (ofertas de la página).
export function refFromOffers(offers = []) {
  const groups = new Map();
  for (const o of offers) {
    if (o.source && o.source !== 'apuestatotal') continue;
    const one = SIDE_ONE[o.market];
    if (!one || !(o.price > 1)) continue;
    const k = `${o.market}|${o.line ?? ''}`;
    if (!groups.has(k)) groups.set(k, { market: o.market, line: o.line ?? null, one: null, two: null });
    groups.get(k)[o.sel === one ? 'one' : 'two'] = o.price;
  }
  const out = {};
  for (const g of groups.values()) if (g.one && g.two) (out[g.market] ||= []).push([g.line, 1 / g.one / (1 / g.one + 1 / g.two)]);
  return out;
}

// Solo las líneas que tienen cuota en la casa (ofertas de la página): las demás no se
// pueden elegir y solo agrandan el archivo.
export function onlyOffered(cs = {}, offers = []) {
  const have = new Set(offers.map((o) => `${o.market}|${o.line ?? ''}`));
  const out = {};
  for (const [market, rows] of Object.entries(cs)) {
    const keep = rows.filter(([line]) => have.has(`${market}|${line ?? ''}`));
    if (keep.length) out[market] = keep;
  }
  return out;
}

// Consenso de una selección (mercado, lado y línea de la página): { p, n } o null.
export function consensusOf(cs, market, sel, line) {
  const one = SIDE_ONE[market];
  const row = one && (cs?.[market] || []).find((x) => (x[0] ?? null) === (line ?? null));
  if (!row) return null;
  return { p: sel === one ? row[1] : r4(1 - row[1]), n: row[2] };
}
