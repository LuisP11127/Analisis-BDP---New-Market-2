// "RN All": una sola red neuronal para todos los mercados y deportes (el tercer método,
// aparte del estadístico y de las redes de cada mercado de networks.js). Recibe las
// mismas variables que las otras redes (features.FEATURES, con las de la cuota) más el
// mercado de la lista (picks.MARKETS; los Más/Menos de jugador, uno solo) y el deporte,
// así aprende de todos a la vez pero sabe de cuál es cada fila. Como las otras: corrige
// la probabilidad estadística solo si aprueba el examen (mejora con cuotas reales en
// partidos que no usó para entrenar; neural.Corrector); si no, da la del estadístico.
import { FEATURE_VERSION, FEATURES } from './features.js';
import { Corrector, isResult } from './neural.js';
import { MARKETS, marketKey } from './picks.js';

export const UNIQUE_ID = 'RN_All_Model';
export const UNIQUE_NAME = 'RN All';
const KEYS = MARKETS.map((m) => m.id);
const SPORTS = ['football', 'basketball', 'baseball'];
export const UNIQUE_INPUTS = FEATURES.length + KEYS.length + SPORTS.length;
const VERSION = 1;
// Filas para entrenar: de cada mercado las más recientes (así los de muchas filas, como
// los de jugador, no tapan a los demás) y en total como mucho CAP.
export const PER_MARKET = 3000;
export const CAP = 80000;
const HIDDEN = 16;

// Variables de una selección o fila ({ sport, market, x }): las de la red de su mercado,
// el mercado y el deporte (uno en 1, los demás en 0). null si el mercado no es de la lista.
export function uniqueX(c) {
  const k = KEYS.indexOf(marketKey(c.sport, c.market));
  const s = SPORTS.indexOf(c.sport);
  if (k < 0 || s < 0 || !Array.isArray(c.x) || c.x.length !== FEATURES.length) return null;
  const out = [...c.x, ...new Array(KEYS.length + SPORTS.length).fill(0)];
  out[FEATURES.length + k] = 1;
  out[FEATURES.length + KEYS.length + s] = 1;
  return out;
}

export class UniqueNet {
  constructor(net = null, info = null) {
    this.net = net;
    this.info = info;
  }

  get trained() {
    return Boolean(this.net?.trained);
  }

  // Probabilidad con la corrección (sin red aprobada, la del estadístico con su calibración).
  predict(c) {
    if (!this.trained) return c.pBase;
    const x = uniqueX(c);
    return x ? this.net.predict(x, c.pRaw ?? c.pBase) : c.pBase;
  }

  // ¿Corrige esta selección? (para marcarla y para el otro lado de la línea).
  corrects(c) {
    return this.trained && uniqueX(c) != null;
  }

  status() {
    return { id: UNIQUE_ID, name: UNIQUE_NAME, trained: this.trained, samples: this.net?.meta?.samples || 0, meta: this.net?.meta || {} };
  }

  summary() {
    const s = this.status();
    return { trained: s.trained ? 1 : 0, total: 1, samples: s.samples, nets: { [UNIQUE_ID]: { trained: s.trained, samples: s.samples } } };
  }

  toJSON() {
    return { version: VERSION, featureVersion: FEATURE_VERSION, inputs: UNIQUE_INPUTS, ...(this.info ? { info: this.info } : {}), net: this.net ? this.net.toJSON() : null };
  }

  // Guardada con otras variables u otra lista de mercados: no se usa (queda sin entrenar).
  static fromJSON(o) {
    if (!o?.net || o.featureVersion !== FEATURE_VERSION || o.inputs !== UNIQUE_INPUTS) return new UniqueNet(null, o?.info || null);
    return new UniqueNet(Corrector.fromJSON(o.net), o.info || null);
  }

  // rows: [{ sport, market, x, pBase, y, start, realOdds }] de todos los mercados.
  static train(rows, { perMarket = PER_MARKET, cap = CAP, ...opts } = {}) {
    const byKey = new Map();
    for (const r of rows) {
      if (!isResult(r.y)) continue;
      const x = uniqueX(r);
      if (!x) continue;
      const k = marketKey(r.sport, r.market);
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push({ x, pBase: r.pBase, y: r.y, start: r.start, real: r.realOdds !== 0, sport: r.sport, market: r.market });
    }
    const data = [...byKey.values()].flatMap((list) => list.sort((a, b) => (a.start || 0) - (b.start || 0)).slice(-perMarket));
    const net = new Corrector({ inputs: UNIQUE_INPUTS, hidden: HIDDEN });
    // Mínimo de mejora: el 1 % relativo de siempre (MIN_GAIN); la t, más exigente (1.96).
    net.train(data, { cap, onlyReal: true, stratifyBy: (r) => marketKey(r.sport, r.market), minT: 1.96, ...opts });
    return new UniqueNet(net);
  }
}
