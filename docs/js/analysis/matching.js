// Empareja el mismo partido entre fuentes (Sofascore, Apuesta Total, Betano,
// Understat). Los nombres cambian de una a otra ("CA Independiente" vs
// "Independiente", "Bélgica" vs "Belgium"), así que se comparan por palabras,
// se traducen los países y se exige que la hora de inicio coincida.
import { toMs } from '../util.js';

const STOP = new Set(
  'fc cf sc ac afc cd ca club de del la el los las the fk sk sv if bk ik sd ud rc rcd cs us as ss ssd sl ec se ad cr fbc bc vfb vfl tsg kv kvc krc y and'.split(
    ' ',
  ),
);
const ALIASES = {
  utd: 'united', st: 'saint', ste: 'sainte', intl: 'international',
  // Apodos cortos de la NBA y nombres en español ("Cavs", "Sixers", "Nueva York", "Filadelfia").
  cavs: 'cavaliers', sixers: '76ers', mavs: 'mavericks', wolves: 'timberwolves', nueva: 'new', nuevo: 'new', filadelfia: 'philadelphia',
  // Clubes que Flashscore.pe nombra en español y las casas a veces no ("Oporto" / "FC Porto").
  oporto: 'porto', brujas: 'brugge', napoles: 'napoli', geneve: 'geneva',
  // Traducciones frecuentes de Apuesta Total en universidades y regiones (NCAAB / ligas europeas).
  estado: 'state', este: 'east', eastern: 'east', oriental: 'east',
  oeste: 'west', western: 'west', occidental: 'west',
  norte: 'north', northern: 'north', sur: 'south', southern: 'south',
  costera: 'coastal', costero: 'coastal', condado: 'county',
  santa: 'saint', san: 'saint', santo: 'saint', maria: 'mary', marys: 'mary',
  americano: 'american', americana: 'american',
  universidad: 'university', ulikool: 'university', univ: 'university',
  palabra: 'word', encarnada: 'incarnate',
  tenn: 'tennessee', charltn: 'charleston',
  // Ciudades que Flashscore.pe escribe en español y las casas en el idioma local o en inglés
  // ("Copenhague" / "FC Copenhagen", "Marsella" / "Olympique de Marseille", "Sparta Praga" / "AC Sparta Praha").
  copenhague: 'copenhagen', kups: 'kuopio', nuremberg: 'nurnberg', lovaina: 'leuven', reyes: 'kings', kobenhavn: 'copenhagen', marsella: 'marseille', lyonnais: 'lyon',
  praga: 'praha', prague: 'praha', salzburgo: 'salzburg', atenas: 'athens', belgrado: 'belgrade', beograd: 'belgrade',
  varsovia: 'warsaw', warszawa: 'warsaw', viena: 'wien', vienna: 'wien', basilea: 'basel', moscu: 'moscow',
  munich: 'munchen', colonia: 'koln', cologne: 'koln', lieja: 'liege', amberes: 'antwerp', antwerpen: 'antwerp',
  gante: 'gent', ghent: 'gent', estambul: 'istanbul', bucarest: 'bucuresti', bucharest: 'bucuresti',
  kiev: 'kyiv', dynamo: 'dinamo', turin: 'torino', florencia: 'firenze', genova: 'genoa', lisboa: 'lisbon',
  estocolmo: 'stockholm', ginebra: 'geneva', pilsen: 'plzen', bratislavsky: 'bratislava',
};
// Nombres de varias palabras que cambian por completo entre fuentes (se reemplazan antes de partir en palabras).
const PHRASE_ALIASES = [
  [/\b(?:estrella roja|red star|crvena zvezda)(?: de)?(?: belgrade| beograd| belgrado)?\b/g, 'crvena zvezda'],
  [/\b(?:royale )?union (?:sg|saint gilloise|st gilloise|saint-gilloise)\b/g, 'union saint gilloise'],
  [/\bsporting (?:de )?lisboa\b|\bsporting cp\b|\bsporting lisbon\b/g, 'sporting lisbon'],
  // "Illinois St." (Flashscore) es Illinois State, no Saint: Apuesta Total lo traduce "Estado de Illinois".
  [/(\w) st$/, '$1 state'],
];
// Siglas que Flashscore o las casas usan como nombre completo ("PSG", "BYU", "UMass", "IPFW"...).
const CLUB_ALIASES = {
  psg: 'paris saint germain',
  qpr: 'queens park rangers',
  byu: 'brigham young',
  umass: 'massachusetts',
  umkc: 'kansas city',
  ipfw: 'purdue fort wayne',
  pfw: 'purdue fort wayne',
  uconn: 'connecticut',
  usc: 'southern california',
  ucf: 'central florida',
  unlv: 'nevada las vegas',
  utep: 'texas el paso',
  utsa: 'texas san antonio',
  unc: 'north carolina',
  lsu: 'louisiana state',
  vcu: 'virginia commonwealth',
  smu: 'southern methodist',
  tcu: 'texas christian',
  fiu: 'florida international',
  fau: 'florida atlantic',
  uab: 'alabama birmingham',
  uic: 'illinois chicago',
  ciu: 'kavkasia',
  merkezefendi: 'denizli basket',
  linzer: 'lask',
};
// Ciudad abreviada al comienzo del nombre ("GS Warriors", "OKC Thunder", "NY Knicks").
const CITY_ALIASES = { gs: 'golden state', gsw: 'golden state', okc: 'oklahoma city', ny: 'new york', nyk: 'new york', no: 'new orleans', nop: 'new orleans', sa: 'san antonio', sas: 'san antonio', bkn: 'brooklyn', phx: 'phoenix' };
const RESERVE = new Set(['b', 'ii', 'iii', 'reserves', 'reservas', 'res']);
const WOMEN = new Set(['w', 'women', 'womens', 'fem', 'femenino', 'femenina', 'f', 'ladies', 'damas', 'mujeres', 'mujer']);
// Etiqueta femenina entre corchetes (Apuesta Total usa [M] por "Mujeres", además de [F] y [W]).
const BRACKET_WOMEN_RE = /\[\s*(?:f|w|m|fem|mujeres?|women)\s*\]/gi;
// Desambiguador de estado de EE. UU. en mayúsculas ("St. Marys (CA)", "Queens (NC)").
const US_STATE_PAREN_RE = /\(\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\s*\)/g;

// Países con nombres que no salen bien de Intl.DisplayNames o no son regiones ISO.
const EXTRA_COUNTRIES = {
  turkey: 'tr', turkiye: 'tr', usa: 'us', eeuu: 'us', 'estados unidos': 'us', 'united states': 'us',
  'korea republic': 'kr', 'south korea': 'kr', 'corea del sur': 'kr', 'republica de corea': 'kr',
  'north korea': 'kp', 'corea del norte': 'kp', 'czech republic': 'cz', 'republica checa': 'cz', chequia: 'cz', czechia: 'cz',
  'ivory coast': 'ci', 'costa de marfil': 'ci', 'cote divoire': 'ci', england: 'eng', inglaterra: 'eng', scotland: 'sco', escocia: 'sco',
  wales: 'wal', gales: 'wal', 'northern ireland': 'nir', 'irlanda del norte': 'nir', 'republic of ireland': 'ie', ireland: 'ie', irlanda: 'ie',
  holland: 'nl', netherlands: 'nl', 'paises bajos': 'nl', holanda: 'nl', 'bosnia and herzegovina': 'ba', 'bosnia y herzegovina': 'ba',
  'bosnia herzegovina': 'ba', 'north macedonia': 'mk', 'macedonia del norte': 'mk', 'dr congo': 'cd', 'rd congo': 'cd',
  'cape verde': 'cv', 'cabo verde': 'cv', 'chinese taipei': 'tw', 'hong kong': 'hk', uae: 'ae', 'emiratos arabes unidos': 'ae',
  russia: 'ru', rusia: 'ru', iran: 'ir', syria: 'sy', siria: 'sy', vietnam: 'vn', moldova: 'md', moldavia: 'md',
  'saudi arabia': 'sa', 'arabia saudi': 'sa', 'arabia saudita': 'sa', kosovo: 'xk', 'faroe islands': 'fo', 'islas feroe': 'fo',
};

export function basicNorm(s = '') {
  return String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

let countries = null;
function countryCodes() {
  if (countries) return countries;
  countries = new Map();
  try {
    const names = ['es', 'en'].map((l) => new Intl.DisplayNames([l], { type: 'region', fallback: 'none' }));
    for (let a = 65; a <= 90; a++) {
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        for (const dn of names) {
          const name = dn.of(code);
          if (name && name !== code) countries.set(basicNorm(name), code.toLowerCase());
        }
      }
    }
  } catch {
    // Sin Intl.DisplayNames solo se usan los nombres de EXTRA_COUNTRIES.
  }
  for (const [k, v] of Object.entries(EXTRA_COUNTRIES)) countries.set(k, v);
  return countries;
}

// Código de país (dos letras, mayúsculas) a partir de su nombre en español o inglés.
export function countryCode(name) {
  const code = countryCodes().get(basicNorm(name));
  return code && code.length === 2 ? code.toUpperCase() : code === 'eng' ? 'EN' : null;
}

// Palabras clave de un nombre de equipo: sin artículos ni siglas genéricas,
// con marcas de categoría (femenino, sub-21, reserva) separadas.
export function nameTokens(name) {
  const markers = [];
  const raw0 = String(name || '');
  const withoutWomen = raw0.replace(BRACKET_WOMEN_RE, ' ');
  if (withoutWomen !== raw0) markers.push('fem');
  const raw = withoutWomen.replace(US_STATE_PAREN_RE, ' ');
  const s = PHRASE_ALIASES.reduce((acc, [re, to]) => acc.replace(re, to), basicNorm(raw)).replace(/\b(?:u|sub)\s?(\d{2})\b/g, 'u$1');
  let words = s.split(' ').filter(Boolean);
  if (words.length >= 2 && CITY_ALIASES[words[0]]) words = [...CITY_ALIASES[words[0]].split(' '), ...words.slice(1)];
  words = words.flatMap((w) => (CLUB_ALIASES[w] ? CLUB_ALIASES[w].split(' ') : [w]));
  const rest = [];
  for (const w of words) {
    if (WOMEN.has(w)) markers.push('fem');
    else if (/^u\d\d$/.test(w)) markers.push(w);
    else if (RESERVE.has(w)) markers.push('res');
    else rest.push(w);
  }
  const rawCountry = countryCodes().get(rest.join(' '));
  const cleaned = rest.map((w) => ALIASES[w] || w).filter((w) => !STOP.has(w));
  const core = cleaned.length ? cleaned : rest;
  const country = rawCountry || countryCodes().get(core.join(' ')) || null;
  return { core, country, markers: [...new Set(markers)].sort().join(',') };
}

function levenshtein(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

function sameWord(x, y) {
  if (x === y) return true;
  if (x.startsWith('#') || y.startsWith('#')) return false;
  if (x.length === 1 || y.length === 1) return x[0] === y[0]; // inicial, p. ej. "C. Alcaraz"
  if (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x))) return true;
  return Math.min(x.length, y.length) >= 6 && levenshtein(x, y) <= 1;
}

// 0 = nada que ver, 1 = mismo nombre.
export function similarity(a, b) {
  const A = nameTokens(a);
  const B = nameTokens(b);
  if (A.markers !== B.markers || !A.core.length || !B.core.length) return 0;
  if (A.country && B.country) return A.country === B.country ? 1 : 0;
  const used = new Set();
  let common = 0;
  for (const x of A.core) {
    const j = B.core.findIndex((y, i) => !used.has(i) && sameWord(x, y));
    if (j >= 0) {
      used.add(j);
      common++;
    }
  }
  const dice = (2 * common) / (A.core.length + B.core.length);
  const subset = common / Math.min(A.core.length, B.core.length);
  return Math.max(dice, 0.9 * subset);
}

const teamSimilarity = (team, name) => Math.max(similarity(team.name, name), team.short ? similarity(team.short, name) : 0);

// Busca en `list` (eventos de otra fuente con { start, home, away }) el mismo
// partido que `ev` (evento de Sofascore). Devuelve { item, score, swapped } o null.
export function matchEvent(ev, list, { toleranceMin = 20, minScore = 0.55 } = {}) {
  let best = null;
  for (const item of list) {
    const dt = Math.abs(toMs(item.start) - ev.start) / 60000;
    if (!(dt <= toleranceMin)) continue;
    const hh = teamSimilarity(ev.home, item.home);
    const aa = teamSimilarity(ev.away, item.away);
    const ha = teamSimilarity(ev.home, item.away);
    const ah = teamSimilarity(ev.away, item.home);
    const swapped = Math.min(ha, ah) > Math.min(hh, aa);
    const [s1, s2] = swapped ? [ha, ah] : [hh, aa];
    if (Math.min(s1, s2) < 0.4) continue;
    const score = (s1 + s2) / 2 - dt / 600;
    if (score >= minScore && (!best || score > best.score)) best = { item, score, swapped };
  }
  return best;
}

// Segundo pase para partidos cuyo horario o día se movió en una de las fuentes:
// exige que ambos equipos coincidan con alta similitud y que el evento de la
// casa no esté ya emparejado con otro partido.
export function matchRescheduled(ev, list, { maxHours = 36, minTeamScore = 0.85, exclude = new Set() } = {}) {
  let best = null;
  for (const item of list) {
    if (item.eventId && exclude.has(item.eventId)) continue;
    const dtHours = Math.abs(toMs(item.start) - ev.start) / 3600000;
    if (!(dtHours <= maxHours)) continue;
    const hh = teamSimilarity(ev.home, item.home);
    const aa = teamSimilarity(ev.away, item.away);
    const ha = teamSimilarity(ev.home, item.away);
    const ah = teamSimilarity(ev.away, item.home);
    const swapped = Math.min(ha, ah) > Math.min(hh, aa);
    const [s1, s2] = swapped ? [ha, ah] : [hh, aa];
    if (Math.min(s1, s2) < minTeamScore) continue;
    const score = (s1 + s2) / 2 - dtHours / 200;
    if (!best || score > best.score) best = { item, score, swapped, rescheduled: true };
  }
  return best;
}

// Equipo con el nombre más parecido (para cruzar con Understat).
export function bestByName(name, items, key = 'team', min = 0.6) {
  let best = null;
  for (const item of items) {
    const s = similarity(name, item[key]);
    if (s >= min && (!best || s > best.s)) best = { item, s };
  }
  return best?.item || null;
}
