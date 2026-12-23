// Prueba de punta a punta de la página: con la extensión simulada (PC) y sin
// extensión, con datos automáticos y token de GitHub simulados (celular).
// Uso: NODE_PATH=$(npm root -g) node tests/e2e/run.cjs [carpeta-capturas]
// Requiere Playwright (con Chromium) y Python 3 para servir docs/.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '../..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'tests/e2e/capturas'));
const PORT = Number(process.env.E2E_PUERTO) || 8123;
// E2E_PARTE: solo una parte (principal, celular, selector, navegacion o betano), para correrlas a la vez;
// cada una con su E2E_PUERTO y su carpeta. Sin ella, todas en orden.
const PART = process.env.E2E_PARTE || '';
const runs = (part) => !PART || PART === part;
const URL = `http://localhost:${PORT}/`;
const MOCK = fs.readFileSync(path.join(__dirname, 'mock-extension.js'), 'utf8');

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'OK ' : 'FALLA'} ${name}${detail ? ` — ${detail}` : ''}`);
}

// ---- Datos automáticos (data/fuente) y API de GitHub simulados ----

// La página corre con el reloj a las 08:00 (Lima) de hoy, antes de los partidos de
// prueba (11:00 a 18:00): así la prueba da lo mismo a cualquier hora del día.
// Si la versión actual del Historial empieza después de hoy, el día de prueba es ese.
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const VERSION_FROM = [...fs.readFileSync(path.join(ROOT, 'docs/js/history.js'), 'utf8').matchAll(/from: '(\d{4}-\d{2}-\d{2})'/g)].map((m) => m[1]).sort().pop();
const DAY = VERSION_FROM > TODAY ? VERSION_FROM : TODAY;
const NOW = Date.parse(`${DAY}T13:00:00Z`);

async function fixtures() {
  const { compactDay, compactResult, compactMatchData, compactMatchStats } = await import(pathToFileURL(path.join(ROOT, 'docs/js/data-format.js')).href);
  const next = new Date(`${DAY}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const TOMORROW = next.toISOString().slice(0, 10);
  const prev = new Date(`${DAY}T12:00:00Z`);
  prev.setUTCDate(prev.getUTCDate() - 1);
  const YESTERDAY = prev.toISOString().slice(0, 10);
  const at = (h) => Date.parse(`${DAY}T05:00:00Z`) + h * 3600000;
  const ev = (id, league, country, alpha2, priority, home, away, hour) => ({
    id: `fs:${id}`,
    sport: 'football',
    start: at(hour),
    tournament: { id: league.toLowerCase().replace(/\W+/g, '-'), name: league, priority },
    category: { name: country, alpha2 },
    home: { id: `${id}h`, name: home },
    away: { id: `${id}a`, name: away },
    state: 'pendiente',
    score: null,
  });
  const events = [
    ev('e1', 'Liga 1 - Clausura', 'PERÚ', 'PE', 990, 'Alianza Lima', 'Sporting Cristal', 13),
    ev('e2', 'Liga 1 - Clausura', 'PERÚ', 'PE', 990, 'Universitario', 'Melgar', 15),
    ev('e3', 'Liga 1 - Clausura', 'PERÚ', 'PE', 990, 'Cienciano', 'ADT', 18),
    ev('e4', 'Premier League', 'INGLATERRA', 'EN', 1000, 'Arsenal', 'Chelsea', 11),
  ];
  const last = (goals) => goals.map(([gf, ga], i) => ({ start: at(-24 * (i + 3)), home: i % 2 === 0, gf, ga, r: gf > ga ? 'W' : gf < ga ? 'L' : 'D' }));
  const strong = last([[3, 0], [2, 1], [2, 0], [1, 1], [3, 1], [2, 0], [1, 0], [2, 2], [4, 1], [2, 1]]);
  const weak = last([[0, 2], [1, 1], [0, 1], [1, 3], [0, 0], [1, 2], [0, 2], [2, 2], [0, 1], [1, 2]]);
  const o = (market, sel, line, price) => ({ source: 'apuestatotal', market, sel, line, price });
  // 1X2 y doble oportunidad no se analizan; de goles se usa la 2.5 (la más pareja).
  const book = (h, d, a) => [o('1X2', 'home', null, h), o('1X2', 'draw', null, d), o('1X2', 'away', null, a), o('DC', '1X', null, 1.08), o('OU', 'over', 2.5, 1.8), o('OU', 'under', 2.5, 1.95), o('OU', 'over', 1.5, 1.25), o('OU', 'under', 1.5, 3.6), o('BTTS', 'yes', null, 1.85), o('BTTS', 'no', null, 1.95)];
  const football = compactDay({
    date: DAY,
    sport: 'football',
    generated: new Date(NOW - 35 * 60000).toISOString(),
    events,
    // e1 también con córners y tarjetas lejos de sus datos (pestaña Errores de cuota):
    // promedio de córners cerca de 9.7 frente a 6.5 y de tarjetas cerca de 4 frente a 7.5.
    offers: {
      'fs:e1': [...book(1.35, 4.8, 8.5), o('OU.corners', 'over', 6.5, 1.85), o('OU.corners', 'under', 6.5, 1.9), o('OU.cards', 'over', 7.5, 1.9), o('OU.cards', 'under', 7.5, 1.88)],
      'fs:e2': book(1.5, 4.0, 6.5),
      'fs:e4': book(1.45, 4.5, 6.8),
    },
    details: Object.fromEntries(['e1', 'e2', 'e4'].map((id) => [`fs:${id}`, { lastHome: strong, lastAway: weak, h2h: { homeWins: 4, draws: 1, awayWins: 1 } }])),
    // Pestaña Datos: también los partidos sin cuotas (e3); e2 y e4 todavía sin su archivo.
    datos: ['fs:e1', 'fs:e3'],
  });
  const generated = football.generated;
  // Pestaña Datos: últimos 12 de cada equipo (córners y tarjetas en cada uno), 6
  // enfrentamientos y, en el básquet, un jugador con su línea de P+R+A.
  const lastOf = (seed) =>
    Array.from({ length: 12 }, (_, i) => ({
      start: at(-24 * (3 + 4 * i)),
      home: i % 2 === 0,
      opp: ['Melgar', 'Cienciano', 'ADT', 'Sport Huancayo', 'Cusco FC', 'Los Chankas'][(i + seed) % 6],
      gf: (i * seed) % 4,
      ga: (i + seed) % 3,
      // Dos de otra competición (botón "Esta competencia").
      league: i === 4 || i === 7 ? 'Copa Libertadores' : 'Liga 1',
      stats: compactMatchStats({ corners: { ft: [3 + ((i * 7 + seed) % 6), 2 + ((i + seed) % 5)], h1: [2, 1] }, yellows: { ft: [1 + (i % 3), 2] } }, i % 2 === 1),
    }));
  const datos = {
    id: 'fs:e1',
    sport: 'football',
    generated,
    home: { name: 'Alianza Lima', last: lastOf(1) },
    away: { name: 'Sporting Cristal', last: lastOf(2) },
    h2h: Array.from({ length: 6 }, (_, i) => ({ start: at(-24 * (40 + 60 * i)), home: i % 2 === 0, gf: i % 3, ga: (i + 1) % 2, league: i === 2 ? 'Copa Libertadores' : 'Liga 1', stats: compactMatchStats({ corners: { ft: [5 + i, 4] } }, i % 2 === 1) })),
    // Remates de los jugadores (Flashscore): el que más remata del local y uno de la visita.
    players: [
      { side: 'home', name: 'Hernán Barcos', games: Array.from({ length: 6 }, (_, i) => ({ start: at(-24 * (3 + 4 * i)), opp: i === 2 ? 'Sporting Cristal' : 'Melgar', home: i % 2 === 0, min: 90, sh: 3 + (i % 3), sot: 1 + (i % 2), gl: i % 2, xg: 0.4 })) },
      { side: 'away', name: 'Martín Cauteruccio', games: [{ start: at(-72), opp: 'Cusco FC', home: true, min: 80, sh: 2, sot: 1, gl: 0, xg: 0.2 }] },
    ],
    abbr: ['Alianza Lima', 'Sporting Cristal'],
  };
  const nba = { ...ev('b2', 'NBA', 'EE. UU.', 'US', 1000, 'New York Knicks', 'Cleveland Cavaliers', 21), sport: 'basketball' };
  // Como el registro de ESPN: tiros anotados e intentados, sin rebotes ofensivos ni defensivos.
  const game = (i, opp, pts, reb, ast) => ({ start: at(-24 * (2 + 3 * i)), opp, home: i % 2 === 0, min: 28, pts, reb, ast, tpm: 0, stl: 1, blk: 1, tov: 1, fgm: Math.floor(pts / 2), fga: pts, tpa: 2, ftm: pts % 2, fta: 2 });
  const robinson = [game(0, 'BOS', 8, 10, 1), game(1, 'CLE', 12, 9, 2), game(2, 'MIA', 6, 7, 0), game(3, 'PHI', 10, 11, 2), game(4, 'CLE', 15, 13, 1), game(5, 'ATL', 4, 6, 1), game(30, 'CLE', 9, 6, 0)];
  const pra = [o('OU.pl_pra#Mitchell Robinson', 'over', 11.5, 1.87), o('OU.pl_pra#Mitchell Robinson', 'under', 11.5, 1.93), o('OU', 'over', 220.5, 1.9), o('OU', 'under', 220.5, 1.9)];
  const nbaLast = (k) => Array.from({ length: 10 }, (_, i) => ({ start: at(-24 * (2 + i)), home: i % 2 === 0, gf: 105 + ((i * k) % 15), ga: 100 + ((i + k) % 12), r: 'W' }));
  const files = {
    'indice.json': { generated, today: DAY, days: { [DAY]: { football: { events: 4, withOdds: 3, datos: 2 }, basketball: { events: 2, withOdds: 1 } }, [TOMORROW]: {} }, past: { [YESTERDAY]: { basketball: { events: 1, withOdds: 1, datos: 1 } } } },
    // Ayer (solo la pestaña Datos): un partido terminado con sus datos y cuotas de antes de jugarse.
    [`${YESTERDAY}/basketball.json`]: compactDay({
      date: YESTERDAY,
      sport: 'basketball',
      generated,
      events: [{ ...ev('b0', 'NBA', 'EE. UU.', 'US', 1000, 'Denver Nuggets', 'Phoenix Suns', -4), sport: 'basketball', state: 'finalizado', score: { home: 118, away: 109 } }],
      offers: { 'fs:b0': [o('OU.pl_pts#Nikola Jokic', 'over', 27.5, 1.85), o('OU.pl_pts#Nikola Jokic', 'under', 27.5, 1.95)] },
      datos: ['fs:b0'],
    }),
    'datos/b0.json': compactMatchData({
      id: 'fs:b0',
      sport: 'basketball',
      generated: new Date(at(-6)).toISOString(),
      pregame: true,
      offers: [o('OU.pl_pts#Nikola Jokic', 'over', 27.5, 1.85), o('OU.pl_pts#Nikola Jokic', 'under', 27.5, 1.95)],
      home: { name: 'Denver Nuggets', last: nbaLast(2).map((m) => ({ ...m, opp: 'Utah Jazz', league: 'NBA' })) },
      away: { name: 'Phoenix Suns', last: nbaLast(4).map((m) => ({ ...m, opp: 'Utah Jazz', league: 'NBA' })) },
      h2h: [],
      abbr: ['DEN', 'PHX'],
      players: [{ side: 'home', name: 'Nikola Jokic', games: robinson.map((g) => ({ ...g, opp: 'UTA', pts: g.pts + 18 })) }],
    }),
    [`${DAY}/football.json`]: football,
    [`${DAY}/basketball.json`]: compactDay({
      date: DAY,
      sport: 'basketball',
      generated,
      events: [{ ...ev('b1', 'NBA', 'EE. UU.', 'US', 1000, 'Lakers', 'Celtics', 20), sport: 'basketball' }, nba],
      offers: { 'fs:b2': pra },
      details: { 'fs:b2': { lastHome: nbaLast(3), lastAway: nbaLast(5), h2h: null } },
    }),
    'datos/e1.json': compactMatchData(datos),
    'datos/e3.json': compactMatchData({ id: 'fs:e3', sport: 'football', generated, home: { name: 'Cienciano', last: lastOf(3) }, away: { name: 'ADT', last: lastOf(4) }, h2h: [] }),
    'datos/b2.json': compactMatchData({
      id: 'fs:b2',
      sport: 'basketball',
      generated,
      // Con los puntos del 1.er tiempo (p1: [a favor, en contra]) de cada partido.
      home: { name: 'New York Knicks', last: nbaLast(3).map((m, i) => ({ ...m, opp: 'Boston Celtics', league: 'NBA', stats: { p1: [55, 50 + i] } })) },
      away: { name: 'Cleveland Cavaliers', last: nbaLast(5).map((m, i) => ({ ...m, opp: 'Miami Heat', league: 'NBA', stats: { p1: [52, 54] } })) },
      h2h: [],
      abbr: ['NY', 'CLE'],
      // De más a menos minutos; solo Robinson tiene línea en la casa.
      players: [
        { side: 'home', name: 'Jalen Brunson', games: robinson.map((g) => ({ ...g, min: 35, pts: g.pts + 15 })) },
        // Con el 1.er cuarto (jugada a jugada de ESPN) en sus 4 partidos más recientes.
        { side: 'home', name: 'Mitchell Robinson', games: robinson.map((g, i) => (i < 4 ? { ...g, q1: { pts: i + 1, reb: 2, ast: 0, tpm: 0, stl: 0, blk: 0, tov: 0, oreb: 1, dreb: 1, ftm: 0, fgm: 1, fga: 2, tpa: 0, fta: 0 } } : g)) },
        { side: 'away', name: 'Donovan Mitchell', games: robinson.map((g) => ({ ...g, opp: 'NY', pts: g.pts + 20 })) },
      ],
    }),
    [`resultados/${DAY}.json`]: {
      // Con córners (11) y tarjetas (3): liquidan los errores de cuota de ese partido.
      'fs:e1': compactResult({ state: 'finalizado', score: { home: 2, away: 0 } }, { record: { final: [2, 0], stats: { corners: { ft: [7, 4] }, cards: { ft: [1, 2] } } } }),
      'fs:e2': compactResult({ state: 'finalizado', score: { home: 0, away: 1 } }),
      'fs:e4': compactResult({ state: 'finalizado', score: { home: 3, away: 1 } }),
    },
  };
  return { DAY, files };
}

// API de contenidos de GitHub en memoria.
const BIG_FILE = 3000; // en la prueba, los archivos de más de 3 KB se tratan como los de más de 1 MB
function githubMock(context) {
  const files = new Map();
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS' };
  let sha = 0;
  context.route('https://api.github.com/**', async (route) => {
    const req = route.request();
    const url = new globalThis.URL(req.url());
    const json = (status, body) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.headers().authorization !== 'Bearer github_pat_prueba') return json(401, { message: 'Bad credentials' });
    if (url.pathname === '/repos/LuisP11127/Analisis-BDP---New-Market-2') return json(200, { permissions: { push: true } });
    const blob = url.pathname.match(/^\/repos\/LuisP11127\/Analisis-BDP---New-Market-2\/git\/blobs\/(.+)$/);
    if (blob) {
      const f = [...files.values()].find((x) => x.sha === blob[1]);
      if (!f) return json(404, { message: 'Not Found' });
      // Como GitHub: el archivo tal cual si se pide así (Accept: raw); si no, en base64.
      if (/\.raw/.test(req.headers().accept || '')) return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8' }, body: f.text });
      return json(200, { content: Buffer.from(f.text).toString('base64'), encoding: 'base64', sha: f.sha });
    }
    const m = url.pathname.match(/^\/repos\/LuisP11127\/Analisis-BDP---New-Market-2\/contents\/(.+)$/);
    if (!m) return json(404, {});
    const file = decodeURIComponent(m[1]);
    if (req.method() === 'PUT') {
      const body = JSON.parse(req.postData());
      // Como GitHub: solo con el sha de la versión actual (si no, otro guardó en el medio).
      const current = files.get(file);
      if (current ? body.sha !== current.sha : body.sha) return json(current && body.sha ? 409 : 422, { message: 'sha does not match' });
      files.set(file, { text: Buffer.from(body.content, 'base64').toString('utf8'), sha: `s${++sha}` });
      return json(200, { content: { sha: files.get(file).sha } });
    }
    const f = files.get(file);
    if (!f) return json(404, { message: 'Not Found' });
    // Como GitHub con los archivos de más de 1 MB: sin contenido; se lee el blob.
    if (f.text.length > BIG_FILE) return json(200, { content: '', encoding: 'none', sha: f.sha, size: f.text.length });
    return json(200, { content: Buffer.from(f.text).toString('base64'), encoding: 'base64', sha: f.sha });
  });
  return files;
}

// Umbrales más bajos que los de fábrica: con el análisis calibrado (probabilidades
// cerca del 50 % frente a líneas parejas) los datos de prueba no llegan a 80 % ni a
// 70 % por selección, y así se prueba igual que la página muestre cada nivel y las
// combinadas (y que los ajustes guardados se respeten).
const LOW_THRESHOLDS = () => {
  if (localStorage.getItem('bdp:ajustes') == null) localStorage.setItem('bdp:ajustes', JSON.stringify({ alta: 0.6, moderadaAlta: 0.57, moderada: 0.54, comboMinProb: 0.55 }));
};

// Los bloques plegables arman su contenido al abrirse (views/plegable.js). Estas pruebas
// revisan también lo de los cerrados, así que aquí se arman apenas aparecen (sin abrirlos);
// que de verdad esperen a abrirse lo revisa navigationScenario.
const BUILD_FOLDS = () => new MutationObserver(() => document.querySelectorAll('details.fold').forEach((d) => d.build?.())).observe(document, { childList: true, subtree: true });

async function withoutExtension(browser, errors) {
  const { DAY, files } = await fixtures();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'es-PE', timezoneId: 'America/Lima', isMobile: true, hasTouch: true });
  await context.clock.install({ time: NOW });
  await context.addInitScript(LOW_THRESHOLDS);
  await context.addInitScript(BUILD_FOLDS);
  await context.route('**/data/fuente/**', (route) => {
    const rel = new globalThis.URL(route.request().url()).pathname.split('/data/fuente/')[1];
    return files[rel] ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(files[rel]) }) : route.fulfill({ status: 404, body: '' });
  });
  const repo = githubMock(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`(sin extensión) ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && !m.text().includes('401') && errors.push(`(sin extensión) ${m.text()}`));

  await page.goto(URL);
  await page.waitForSelector('.league');
  check('sin extensión usa los datos automáticos', (await page.textContent('.segmented button.active')) === 'Automático');
  check('sin extensión la fuente Sofascore está desactivada', await page.$eval('.segmented button:has-text("Sofascore")', (b) => b.disabled));
  check('muestra cuándo se actualizaron los datos', (await page.textContent('.source-bar')).includes('hace 35 min'), await page.textContent('.source-bar'));
  const leagues = await page.$$eval('.league .name', (els) => els.map((e) => e.textContent));
  check('ligas automáticas ordenadas por país', leagues.join(',') === 'Premier League,Liga 1 - Clausura', leagues.join(', '));
  await page.click('.league:has-text("Liga 1") .league-title');
  const shown = await page.$$eval('.league:has-text("Liga 1") .match', (els) => els.length);
  check('"Solo con cuotas" oculta los partidos sin cuotas', shown === 2 && (await page.$$('.odds-badge')).length === 2, `${shown} partidos`);
  const chips = await page.$$eval('.sport', (els) => els.map((e) => e.textContent));
  check('solo muestra los deportes publicados', chips.length === 2 && chips[0].includes('Fútbol'), chips.join(' | '));
  await page.screenshot({ path: path.join(OUT, '6-celular-automatico.png'), fullPage: false });

  // Token de GitHub en Ajustes
  await page.click('#open-settings');
  await page.fill('input[name="ghToken"]', 'github_pat_prueba');
  await page.click('#gh-save');
  await page.waitForFunction(() => document.querySelector('#gh-status').textContent.includes('Conectado'), null, { timeout: 10000 });
  check('el token de GitHub se guarda y se prueba', true);
  await page.click('#settings button[value="cancel"]');
  check('indica que guarda en GitHub', (await page.textContent('#ext-status')).includes('GitHub'));

  // Análisis sin extensión
  await page.click('.league:has-text("Premier League") .league-head input');
  await page.click('.league:has-text("Liga 1") .league-head input');
  check('sin extensión se puede analizar', !(await page.$eval('#run-both', (b) => b.disabled)));
  check('en el celular los botones usan nombres cortos', (await page.innerText('#run-both')).trim() === 'Doble' && !(await page.$('#run-ru')));
  await page.click('#run-both');
  await page.waitForSelector('#tab-analisis .summary h2', { timeout: 30000 });
  await page.waitForSelector('.chip:has-text("Guardado en el historial")', { timeout: 30000 });
  const summary = await page.textContent('#tab-analisis .summary');
  check('analiza con estadísticas y cuotas publicadas', summary.includes('3 partidos analizados') && /Flashscore · 3 partidos/.test(summary) && /Apuesta Total · 3 partidos \(publicadas\)/.test(summary), summary.slice(0, 200));
  const cards = await page.$$('#tab-analisis .mrow');
  check('hay picks con datos automáticos', cards.length > 0, `${cards.length} mercados`);
  // Sin la extensión Betano no se consulta: los mercados sin línea lo dicen (no que Betano no la tenga).
  const sinLinea = (await page.$$eval('#tab-analisis .mrow.missing .meta', (els) => els.map((e) => e.textContent))).filter((t) => !t.includes('datos suficientes'));
  check('sin extensión, los mercados sin línea dicen que Betano no se consultó', sinLinea.length > 0 && sinLinea.every((t) => t.includes('Betano no se consultó')), [...new Set(sinLinea)].slice(0, 2).join(' | '));
  check('guarda el análisis en GitHub', repo.has(`docs/data/historial/${DAY}.json`) && repo.has('docs/data/historial/index.json'), [...repo.keys()].join(', '));
  const saved = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).analyses.map((a) => a.method);
  check('"Doble Análisis" guarda los dos análisis por separado (sin RN All)', saved.sort().join() === 'estadistico,red_neuronal', saved.join(', '));
  const compareText = await page.textContent('#tab-analisis .compare');
  check('"Doble Análisis" compara los dos con los mismos partidos', compareText.includes('Coinciden') && !compareText.includes('RN All') && /en los dos/.test(compareText), compareText.replace(/\s+/g, ' ').slice(0, 200));
  await page.click('#tab-analisis .segmented button:has-text("Red neuronal")');
  check('muestra el análisis con red neuronal', (await page.textContent('#tab-analisis .summary h2')) === 'Análisis con red neuronal');
  await page.screenshot({ path: path.join(OUT, '7-celular-analisis.png'), fullPage: false });
  // "Con valor": la opción con más valor de cada mercado (aparte de los picks), con su valor y lo que cree la casa.
  const savedRn = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).analyses.find((a) => a.method === 'red_neuronal');
  const valueValues = await page.$$eval('#tab-analisis .mrow .value', (els) => els.map((e) => e.textContent));
  await page.click('#tab-analisis .segmented.levels button:has-text("Con valor")');
  const valueRows = await page.$$eval('#tab-analisis .mrow', (rows) => rows.map((r) => r.querySelector('.value')?.textContent || ''));
  const valueBanner = await page.textContent('#tab-analisis .banner:has-text("Con valor")');
  check(
    'Análisis: cada pick con su valor y la lista "Con valor" aparte (guardada con el análisis)',
    valueValues.length > 0 &&
      valueValues.every((t) => /^[+−]\d+% de valor$/.test(t)) &&
      Array.isArray(savedRn.valuePicks) &&
      savedRn.valuePicks.length > 0 &&
      valueRows.length === savedRn.valuePicks.length &&
      valueRows.every((t) => /^\+\d+% de valor$/.test(t)) &&
      savedRn.valuePicks.every((p) => p.value >= 0.03 && p.status === 'pending') &&
      /la casa/.test(valueBanner),
    `${valueRows.length} con valor (guardadas ${savedRn.valuePicks?.length}) · ${valueValues.slice(0, 4).join(', ')}`,
  );
  await page.screenshot({ path: path.join(OUT, '7b-celular-con-valor.png'), fullPage: false });
  await page.click('#tab-analisis .segmented.levels button:has-text("Todos")');

  // Pestaña Datos: todos los partidos con datos (también sin cuotas), por liga.
  await page.click('.tabs button[data-tab="datos"]');
  await page.click('#tab-datos .sport:has-text("Fútbol")');
  await page.waitForSelector('.datos-match');
  const datosRows = () => page.$$eval('.datos-match', (rows) => rows.map((r) => `${r.querySelector('.teams').textContent}${r.querySelector('.odds-badge') ? ' (cuotas)' : ''}`));
  const allRows = await datosRows();
  const waiting = await page.textContent('.datos-waiting');
  await page.check('#tab-datos .toolbar input[type="checkbox"]');
  const oddsRows = await datosRows();
  await page.uncheck('#tab-datos .toolbar input[type="checkbox"]');
  check('Datos: todos los partidos con datos (también sin cuotas) y "Solo con cuotas"', JSON.stringify(allRows) === '["Alianza LimaSporting Cristal (cuotas)","CiencianoADT"]' && /^2 partidos por jugar/.test(waiting) && JSON.stringify(oddsRows) === '["Alianza LimaSporting Cristal (cuotas)"]', `${JSON.stringify(allRows)} · ${waiting} · ${JSON.stringify(oddsRows)}`);
  await page.click('#tab-datos .league-title:has-text("Liga 1")');
  const closed = await page.$$eval('.datos-match', (rows) => rows.length);
  await page.click('#tab-datos .league-title:has-text("Liga 1")');
  check('Datos: cada liga se cierra y se abre al tocarla', closed === 0 && (await page.$$eval('.datos-match', (rows) => rows.length)) === 2, `${closed}`);
  await page.click('.datos-match:has-text("Alianza Lima")');
  await page.waitForSelector('.chart-card .bars .col');
  const barsOf = () => page.$$eval('.chart-grid .chart-card', (cards) => cards.map((c) => c.querySelectorAll('.bars .col').length));
  const lineText = () => page.textContent('.datos-filters .line-ctl');
  check('Datos: los últimos 10 de cada equipo en barras, con la línea de Apuesta Total', JSON.stringify(await barsOf()) === '[10,10]' && /2\.5/.test(await lineText()) && /Apuesta Total/.test(await lineText()), `${JSON.stringify(await barsOf())} · ${await lineText()}`);
  await page.click('.stat-chips .chip-btn:text-is("Córners")');
  const before = await lineText();
  await page.click('.datos-filters .line-ctl button[aria-label="Subir la línea"]');
  const after = await lineText();
  const leanChip = await page.textContent('.chart-grid .chart-card .chip.lean');
  check('Datos: córners con una línea que se sube con +', /de Apuesta Total/.test(before) && /elegida \(la de Apuesta Total es 6\.5\)/.test(after) && Number(after.match(/(\d+(\.\d)?)/)[1]) === Number(before.match(/(\d+(\.\d)?)/)[1]) + 1 && leanChip.includes('de 10'), `${before} → ${after} · ${leanChip}`);
  await page.click('.datos-filters .segmented button:has-text("Últimos 15")');
  await page.click('.datos-filters .segmented button:has-text("Local / Visita")');
  check('Datos: últimos 15 y solo de local o de visita', JSON.stringify(await barsOf()) === '[6,6]', JSON.stringify(await barsOf()));
  // Esta competencia (la de hoy, Liga 1): se combina con Local / Visita; también los enfrentamientos.
  await page.click('.datos-filters .segmented button:text-is("Esta competencia")');
  const inLeague = await barsOf();
  const leagueHead = await page.textContent('#tab-datos .chart-card:has(h3:text("Enfrentamientos")) h3');
  const cardHead = await page.textContent('.chart-grid .chart-card h3');
  await page.click('.datos-filters .segmented button:text-is("Esta competencia")');
  check(
    'Datos: "Esta competencia" deja solo los partidos de la competición de hoy',
    JSON.stringify(inLeague) === '[5,5]' && /últimos 5 en Liga 1/.test(leagueHead) && /de local en Liga 1/.test(cardHead) && JSON.stringify(await barsOf()) === '[6,6]',
    `${JSON.stringify(inLeague)} · ${leagueHead} · ${cardHead}`,
  );
  await page.click('.chart-grid .chart-card .bars .col');
  const caption = await page.textContent('.chart-grid .chart-card .bars-caption');
  const h2h = await page.textContent('#tab-datos .chart-card:has(h3:text("Enfrentamientos"))');
  check('Datos: cada barra muestra su partido y están los enfrentamientos', /local vs|visita en/.test(caption) && /Ganó Alianza Lima/.test(h2h), `${caption} · ${h2h.slice(0, 80)}`);
  // Jugadores de fútbol: tiros al arco por defecto y remates; contra el rival de hoy.
  const footGroups = await page.$$eval('.players .stat-group', (els) => els.map((e) => `${e.querySelector('.note').textContent}: ${[...e.querySelectorAll('.chip-btn')].map((b) => b.textContent).join(', ')}`));
  const sotVals = await page.$$eval('.players .bars .col', (cols) => cols.map((c) => c.querySelector('.val').textContent));
  await page.click('.players .stat-group .chip-btn:text-is("Remates totales")');
  const shVals = await page.$$eval('.players .bars .col', (cols) => cols.map((c) => c.querySelector('.val').textContent));
  await page.click('.players .segmented button:has-text("vs Sporting Cristal")');
  const vsVals = await page.$$eval('.players .bars .col', (cols) => cols.map((c) => c.querySelector('.val').textContent));
  check(
    'Datos: jugadores de fútbol con tiros al arco y remates',
    JSON.stringify(footGroups) === '["Remates: Tiros al arco, Remates totales","Otras: Goles, xG, Minutos"]' && JSON.stringify(sotVals) === '["2","1","2","1","2","1"]' && JSON.stringify(shVals) === '["5","4","3","5","4","3"]' && JSON.stringify(vsVals) === '["5"]',
    `${JSON.stringify(footGroups)} · ${JSON.stringify(sotVals)} · ${JSON.stringify(shVals)} · ${JSON.stringify(vsVals)}`,
  );
  await page.screenshot({ path: path.join(OUT, '9-celular-datos.png'), fullPage: true });
  check('Datos: sin desplazamiento horizontal en el celular', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  // Diferencia (a favor menos en contra): barras hacia abajo desde el cero cuando perdió.
  await page.click('.datos-filters .segmented button:has-text("Diferencia")');
  const diffDown = await page.$$eval('.chart-grid .chart-card .bars .col.down', (cols) => cols.length);
  const diffZero = await page.$$eval('.chart-grid .chart-card .bars .zero', (z) => z.length);
  check('Datos: la diferencia muestra barras negativas desde el cero', diffDown > 0 && diffZero === 2 && !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), `${diffDown} barras abajo · ${diffZero} ceros`);
  await page.click('.datos-filters .segmented button:has-text("Del partido")');
  // Básquet: el jugador ofrecido con su línea de P+R+A y sus partidos contra el rival de hoy.
  await page.click('#tab-datos .sport:has-text("Básquet")');
  await page.click('.datos-match:has-text("Knicks")');
  await page.waitForSelector('.players .bars .col');
  const teams = await page.$$eval('.players .player-team', (els) => els.map((e) => `${e.querySelector('.note').textContent}: ${[...e.querySelectorAll('.chip-btn')].map((b) => b.textContent).join(', ')}`));
  check('Datos: jugadores de los dos equipos; por defecto, el que tiene línea', JSON.stringify(teams) === '["New York Knicks: Jalen Brunson, Mitchell Robinson •","Cleveland Cavaliers: Donovan Mitchell"]' && (await page.textContent('.players .player-team .chip-btn.active')) === 'Mitchell Robinson •', JSON.stringify(teams));
  const playerLine = await page.textContent('.players .line-ctl');
  const offered = await page.textContent('.players .chip-btn.active.offered');
  await page.click('.players .segmented button:has-text("vs Cleveland")');
  const vs = await page.$$eval('.players .bars .col', (cols) => cols.map((c) => c.querySelector('.val').textContent));
  check('Datos: jugadores con la línea de la casa y sus partidos contra el rival', /11\.5/.test(playerLine) && offered === 'P+R+A 11.5' && JSON.stringify(vs) === '["15","29","23"]', `${playerLine} · ${offered} · ${JSON.stringify(vs)}`);
  // Local / Visita: Robinson (Knicks, hoy de local) solo con sus partidos de local de los últimos 20.
  await page.click('.players .segmented button:has-text("Local / Visita")');
  const atHome = await page.$$eval('.players .bars .col', (cols) => cols.map((c) => c.querySelector('.val').textContent));
  const tabs = await page.$$eval('.players .segmented button', (els) => els.map((e) => e.textContent));
  check('Datos: jugador de local o de visita (como hoy)', JSON.stringify(atHome) === '["15","29","13","19"]' && tabs.join() === 'Últimos 5,Últimos 10,Últimos 15,Últimos 20,Local / Visita,vs Cleveland Cavaliers,Primer cuarto' && /de local \(como hoy\)/.test(await page.textContent('.players')), `${JSON.stringify(atHome)} · ${tabs.join()}`);
  await page.click('.players .segmented button:has-text("vs Cleveland")');
  // Equipos: puntos y hándicap del 1.er tiempo, con los gráficos de los dos equipos
  // (sigue elegido Local / Visita: los Knicks de local y los Cavaliers de visita).
  const teamChips = await page.$$eval('.datos-filters .stat-chips .chip-btn', (els) => els.map((e) => e.textContent));
  await page.click('.datos-filters .chip-btn:text-is("Puntos 1.er tiempo")');
  const h1Totals = await page.$$eval('#tab-datos .chart-grid .chart-card', (cards) => cards.map((c) => [...c.querySelectorAll('.bars .col .val')].map((v) => v.textContent).join(' ')));
  await page.click('.datos-filters .chip-btn:text-is("Hándicap 1.er tiempo")');
  const whoActive = await page.textContent('.datos-filters .segmented button.active:has-text("Diferencia")').catch(() => '');
  const h1Diff = await page.$$eval('#tab-datos .chart-grid .chart-card', (cards) => cards.map((c) => [...c.querySelectorAll('.bars .col .val')].map((v) => v.textContent).join(' ')));
  check(
    'Datos: puntos y hándicap del 1.er tiempo de los dos equipos',
    teamChips.join() === 'Puntos,Puntos 1.er tiempo,Hándicap 1.er tiempo' && h1Totals.length === 2 && h1Totals[0] === '113 111 109 107 105' && h1Totals[1] === Array(5).fill('106').join(' ') && whoActive === 'Diferencia' && h1Diff[0] === '-3 -1 1 3 5' && h1Diff[1] === Array(5).fill('-2').join(' '),
    `${teamChips.join()} · ${JSON.stringify(h1Totals)} · ${whoActive} · ${JSON.stringify(h1Diff)}`,
  );
  await page.click('.datos-filters .segmented button:has-text("Del partido")');
  await page.click('.datos-filters .chip-btn:text-is("Puntos")');
  // Primer cuarto: se prende y se apaga; con sus partidos que tienen la jugada a jugada.
  await page.click('.players .segmented button:has-text("Últimos 10")');
  await page.click('.players .segmented button:text-is("Primer cuarto")');
  const q1Bars = await page.$$eval('.players .bars .col', (cols) => cols.map((c) => c.querySelector('.val').textContent));
  const q1Note = await page.textContent('.players');
  const q1Line = await page.textContent('.players .line-ctl');
  await page.click('.players .segmented button:text-is("Primer cuarto")');
  const fullBars = await page.$$eval('.players .bars .col', (cols) => cols.length);
  await page.click('.players .segmented button:has-text("vs Cleveland")');
  check(
    'Datos: jugador en el 1.er cuarto (se prende y se apaga)',
    JSON.stringify(q1Bars) === '["6","5","4","3"]' && /en el 1\.er cuarto/.test(q1Note) && /4 de 7 partidos/.test(q1Note) && /cerca del promedio/.test(q1Line) && fullBars === 7 && !(await page.$('.players .segmented button.active:text-is("Primer cuarto")')),
    `${JSON.stringify(q1Bars)} · ${q1Line} · ${fullBars} barras al apagarlo`,
  );
  // Tiros: de campo intentados contra el rival (rebotes, sin separar en ofensivos y defensivos).
  const groups = await page.$$eval('.players .stat-group', (els) => els.map((e) => `${e.querySelector('.note').textContent}: ${e.querySelectorAll('.chip-btn').length}`));
  await page.click('.players .stat-group .chip-btn:text-is("De campo intentados")');
  const fga = await page.$$eval('.players .bars .col', (cols) => cols.map((c) => c.querySelector('.val').textContent));
  check('Datos: tiros de campo, triples y libres (anotados e intentados) y minutos', JSON.stringify(groups) === '["Principales: 7","Tiros: 8","Otras: 5"]' && JSON.stringify(fga) === '["9","15","12"]' && !(await page.$('.players .chip-btn:text-is("Rebotes ofensivos")')), `${JSON.stringify(groups)} · ${JSON.stringify(fga)}`);
  // Uno sin línea: P+R+A con una línea cerca del promedio.
  await page.click('.players .chip-btn:has-text("Donovan Mitchell")');
  const noLine = await page.textContent('.players .line-ctl');
  check('Datos: un jugador sin línea de la casa usa una cerca del promedio', /cerca del promedio/.test(noLine) && (await page.textContent('.players .stat-group .chip-btn.active')) === 'P+R+A', noLine);
  // Ayer: los partidos ya jugados, como estaban antes (con sus jugadores y las cuotas que tenían).
  await page.click('#tab-datos .back');
  await page.click('#tab-datos .datos-days button:text-is("Ayer")');
  await page.waitForSelector('.datos-match:has-text("Denver Nuggets")');
  const yRow = await page.textContent('.datos-match:has-text("Denver Nuggets")');
  await page.click('.datos-match:has-text("Denver Nuggets")');
  await page.waitForSelector('.players .chip-btn');
  const yBanner = await page.textContent('#tab-datos .banner.pregame');
  const yPlayer = await page.textContent('.players .chip-btn.active');
  const yLine = await page.textContent('.players .line-ctl');
  check(
    'Datos: partidos de ayer como estaban antes de jugarse (jugadores y cuotas de la casa)',
    /Final/.test(yRow) && /Final: Denver Nuggets 118 – 109 Phoenix Suns/.test(yBanner) && /antes del partido/.test(yBanner) && /Nikola Jokic/.test(yPlayer) && /27\.5/.test(yLine),
    `${yRow} · ${yBanner} · ${yPlayer} · ${yLine}`,
  );
  // Ayer no se ve en Partidos (sigue con hoy y mañana).
  await page.click('.tabs button[data-tab="partidos"]');
  const yPartidos = await page.textContent('#tab-partidos');
  check('Partidos: ayer no aparece (solo la pestaña Datos lo tiene)', !/Denver Nuggets/.test(yPartidos), yPartidos.replace(/\s+/g, ' ').slice(0, 120));
  await page.click('.tabs button[data-tab="datos"]');
  await page.click('#tab-datos .back');
  await page.click('#tab-datos .datos-days button:text-is("Hoy")');
  await page.waitForSelector('#tab-datos .datos-days button.active:text-is("Hoy")');
  await page.click('#tab-datos .sport:has-text("Fútbol")');

  // Errores de cuota: las líneas del análisis frente a los datos del partido.
  check('Errores de cuota: la pestaña cuenta los errores', (await page.textContent('.tabs button[data-tab="errores"] .n')) === '2', await page.textContent('.tabs button[data-tab="errores"]'));
  await page.click('.tabs button[data-tab="errores"]');
  await page.waitForSelector('.error-card');
  const errorCards = await page.$$eval('.error-card', (cards) => cards.map((c) => `${c.querySelector('h3').textContent} | ${c.querySelector('.err-label').textContent} | ${c.querySelector('.err-odds').textContent}`));
  const errorNote = await page.textContent('.errores-head');
  check(
    'Errores de cuota: córners por encima y tarjetas por debajo de su línea (los goles, no)',
    errorCards.length === 2 && errorCards.every((c) => c.startsWith('Alianza Lima vs Sporting Cristal')) && errorCards.some((c) => /Más de 6\.5 córners.*@1\.85 Apuesta Total/.test(c)) && errorCards.some((c) => /Menos de 7\.5 tarjetas.*@1\.88 Apuesta Total/.test(c)) && /en 1 de 3 partidos con datos/.test(errorNote),
    `${errorCards.join(' / ')} · ${errorNote.slice(-120)}`,
  );
  const evidence = await page.$$eval('.error-card .err-evidence', (lists) => lists.map((l) => l.textContent).join(' / '));
  check(
    'Errores de cuota: con lo que dicen los enfrentamientos',
    /En los enfrentamientos: promedio 11\.5 · pasó la línea en 6 de 6/.test(evidence) && /Menos de 3 enfrentamientos con tarjetas en los datos/.test(evidence),
    evidence,
  );
  await page.screenshot({ path: path.join(OUT, '10-celular-errores.png'), fullPage: true });
  const savedErrors = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).errores || [];
  check('Errores de cuota: se guardan en el historial con su cuota', savedErrors.length === 2 && savedErrors.every((e) => e.status === 'pending' && e.odds > 1 && e.settings.level === 'media'), JSON.stringify(savedErrors.map((e) => [e.label, e.odds, e.status])));
  check('Errores de cuota: sin desplazamiento horizontal en el celular', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  // "Ver en Datos": el partido en Datos con los córners y la línea de la casa.
  await page.click('.error-card:has-text("córners") button:has-text("Ver en Datos")');
  await page.waitForSelector('#tab-datos .chart-card .bars .col');
  const datosLine = await page.textContent('#tab-datos .datos-filters .line-ctl');
  check('Errores de cuota: "Ver en Datos" abre el partido con la estadística y la línea', (await page.textContent('#tab-datos .datos-head h2')) === 'Alianza Lima vs Sporting Cristal' && (await page.textContent('#tab-datos .stat-chips .chip-btn.active')) === 'Córners' && /6\.5.*de Apuesta Total/.test(datosLine), datosLine);
  await page.click('#tab-datos .datos-head .back');

  // Liquidación con los resultados publicados
  await page.click('.tabs button[data-tab="historial"]');
  await page.waitForSelector('.day');
  check('el historial muestra que guarda en GitHub', (await page.textContent('#tab-historial .banner')).includes('Guardando en GitHub'));
  // Random Bets: sortea 3 entre todas las apuestas por jugar del día (los dos métodos y los errores de cuota).
  await page.click('.hist-section > summary:has-text("Random Bets")');
  await page.waitForFunction(() => /por jugar/.test(document.querySelector('.random-panel .random-pool')?.textContent || ''), null, { timeout: 15000 });
  const poolText = await page.textContent('.random-panel .random-pool');
  await page.fill('.random-panel .random-n', '3');
  await page.click('.random-panel button:has-text("Random Bets")');
  await page.waitForFunction(() => /Random Bets:|No se pudo|No quedan/.test(document.querySelector('#toast').textContent), null, { timeout: 15000 });
  const randomToast = await page.textContent('#toast');
  await page.waitForSelector('.random-last li');
  const draws = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).random || [];
  const drawn = draws[0]?.bets || [];
  const lastItems = await page.$$eval('.random-last li', (els) => els.map((e) => e.textContent));
  check(
    'Random Bets: sortea las pedidas entre los picks de los dos métodos y los errores de cuota y las guarda',
    /\(\d+ del estadístico · \d+ de la red neuronal · 2 errores de cuota\)/.test(poolText) &&
      /Random Bets: 3 apuestas sorteadas de \d+, guardadas en el historial/.test(randomToast) &&
      draws.length === 1 &&
      drawn.length === 3 &&
      drawn.every((b) => b.status === 'pending' && b.odds > 1 && b.from.length > 0) &&
      new Set(drawn.map((b) => `${b.eventId}|${b.market}`)).size === 3 &&
      lastItems.length === 3,
    `${poolText} · ${randomToast} · ${JSON.stringify(drawn.map((b) => [b.label, b.from]))}`,
  );
  check('Random Bets: sin desplazamiento horizontal en el celular', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  await page.locator('.random-panel').screenshot({ path: path.join(OUT, '11-celular-random-bets.png') });
  // Sorteo de una vista del detalle: en "Errores de cuota", entre los de la combinación elegida
  // (de entrada: últimos 10, exigencia Media, todos los partidos), guardado con lo elegido.
  await page.click('#tab-historial .day-views button:has-text("Errores de cuota")');
  await page.click('#tab-historial .draw-block > summary');
  await page.waitForFunction(() => /por jugar/.test(document.querySelector('#tab-historial .draw-block .random-pool')?.textContent || ''), null, { timeout: 15000 });
  const viewPool = await page.textContent('#tab-historial .draw-block .random-pool');
  const inCombo = (JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).erroresGrid || []).filter((e) => e.combos?.['all|10|media'] && e.status === 'pending');
  const comboKeys = new Set(inCombo.map((e) => `${e.eventId}|${e.market}|${e.sel}|${e.line}`));
  await page.fill('#tab-historial .draw-block .random-n', '2');
  await page.click('#tab-historial .draw-block button:has-text("Sortear")');
  await page.waitForFunction(() => /Errores de cuota ·|No se pudo|No quedan/.test(document.querySelector('#toast').textContent), null, { timeout: 15000 });
  const viewToast = await page.textContent('#toast');
  await page.waitForSelector('#tab-historial .draw-block .random-last li');
  const viewDraw = (JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).random || [])[1];
  check(
    'Sorteo de una vista: en Errores de cuota, entre los de la combinación elegida, guardado con lo elegido',
    inCombo.length > 0 &&
      new RegExp(`^${inCombo.length} apuestas? por jugar`).test(viewPool) &&
      viewDraw?.scope?.view === 'errores' &&
      viewDraw.scope.combo === 'all|10|media' &&
      viewDraw.label === 'Errores de cuota · Últimos 10 · Exigencia Media · Lugar: Todos' &&
      viewDraw.bets.length === Math.min(2, new Set(inCombo.map((e) => `${e.eventId}|${e.market}`)).size) &&
      viewDraw.bets.every((b) => comboKeys.has(`${b.eventId}|${b.market}|${b.sel}|${b.line}`) && b.from.join() === 'errores') &&
      (await page.$$('#tab-historial .draw-block .random-last li')).length === viewDraw.bets.length,
    `${viewPool} · ${viewToast} · ${JSON.stringify(viewDraw?.bets?.map((b) => b.label))}`,
  );
  await page.locator('#tab-historial .draw-block').screenshot({ path: path.join(OUT, '11b-celular-sorteo-de-una-vista.png') });
  await page.click('#tab-historial .day-views button:has-text("Todos")');
  await page.evaluate(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + 36 * 3600000;
  });
  await page.click('text=Actualizar resultados');
  await page.waitForFunction(() => /Resultados:|No hay partidos|No se pudieron/.test(document.querySelector('#toast').textContent), null, { timeout: 30000 });
  const toast = await page.textContent('#toast');
  check('liquida con los resultados publicados', /Resultados: [1-9]\d* apuestas liquidadas/.test(toast), toast);
  await page.waitForTimeout(500);
  await page.click('.day-head');
  await page.waitForSelector('.day-body .status-pill', { state: 'attached' }); // dentro de los bloques plegados
  const pills = await page.$$eval('.day-body .status-pill', (els) => els.map((e) => e.textContent));
  check('sin apuestas pendientes tras liquidar', pills.length > 0 && !pills.includes('Pendiente'), pills.join(', '));
  const bigFiles = [...repo.entries()].filter(([, f]) => f.text.length > BIG_FILE).map(([p]) => p);
  const trainRows = JSON.parse(repo.get(`docs/data/entrenamiento/${DAY.slice(0, 7)}.json`).text).rows;
  check('los archivos grandes se leen completos (sin perder filas)', bigFiles.length > 0 && trainRows.length > 0 && trainRows.some((r) => r.y != null), `${bigFiles.join(', ')} · ${trainRows.length} filas`);
  check('los resultados quedan en GitHub', JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).analyses.every((a) => a.picks.every((p) => p.status !== 'pending')));
  // Cansancio (NBA): se quitó (2 apuestas en 25 días).
  check('Historial: sin panel de cansancio de la NBA', !(await page.$('#tab-historial .grid2 .panel:has(h3:text("Cansancio (NBA)"))')));
  // Errores de cuota: liquidados con los córners y las tarjetas del partido, aparte de los métodos.
  const settledErrors = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).errores.map((e) => `${e.label}: ${e.status}`);
  const errorsPanel = await page.textContent('#tab-historial .panel:has(h3:text("Errores de cuota"))');
  const errorsLine = await page.textContent('.day-line:has(b:text("Errores de cuota"))');
  check(
    'Errores de cuota: se liquidan y tienen su seguimiento',
    JSON.stringify(settledErrors.sort()) === '["Menos de 7.5 tarjetas: won","Más de 6.5 córners: won"]' && /Todos2100%/.test(errorsPanel.replace(/\s+/g, '')) && /2\/2 · 100%/.test(errorsLine) && (await page.$$('.day-body .method-tag.errores')).length === 1,
    `${settledErrors.join(', ')} · ${errorsPanel.replace(/\s+/g, ' ').slice(-90)} · ${errorsLine}`,
  );
  // "Con valor": se liquidan y se siguen aparte en cada método.
  const settledValue = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).analyses.flatMap((a) => a.valuePicks || []);
  const estPanel = (await page.textContent('#tab-historial .grid2 .panel:has(h3:text("Análisis estadístico"))')).replace(/\s+/g, ' ');
  const valueLis = (await page.$$('.day-body .value-block > .leg-list > li')).length;
  // En el día va cada una una vez (si los dos métodos la mandaron, con las dos etiquetas).
  const histMod = await import(pathToFileURL(path.join(ROOT, 'docs/js/history.js')).href);
  const valueOnce = histMod.dayBets(JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text), 'ambos', 'valuePicks').length;
  check(
    'Con valor: se liquidan y tienen su fila en cada método y su lista en cada día',
    settledValue.length > 0 && settledValue.every((p) => p.status !== 'pending') && /Con valor \(aparte\) ?\d/.test(estPanel) && /Combinadas con valor/.test(estPanel) && valueOnce > 0 && valueLis === valueOnce,
    `${settledValue.map((p) => `${p.label}: ${p.status}`).join(', ')} · ${valueLis} en el día (esperadas ${valueOnce}) · ${estPanel.slice(-160)}`,
  );
  // Core: la lista corta del día queda guardada con los resultados y la pestaña suma todo.
  const coreFile = repo.get(`docs/data/historial/core/${DAY.slice(0, 7)}.json`);
  const coreRows = coreFile ? JSON.parse(coreFile.text).days?.[DAY]?.rows || [] : [];
  await page.click('.tabs button[data-tab="core"]');
  await page.waitForSelector('#tab-core .core-body', { timeout: 30000 });
  const coreTotal = (await page.textContent('#tab-core .core-table tr.total')).replace(/\s+/g, ' ');
  const coreSections = await page.$$eval('#tab-core .core-sections button', (els) => els.map((e) => e.textContent));
  const globalDivs = await page.$$eval('#tab-core .core-divisions button', (els) => els.map((e) => e.textContent));
  await page.click('#tab-core .core-divisions button:has-text("Por lado")');
  await page.click('#tab-core details.core-fold summary');
  const sideHeadText = await page.$$eval('#tab-core details.core-fold[open] .core-table th', (els) => els.map((e) => e.textContent).join('|'));
  await page.click('#tab-core .core-sections button:has-text("Errores de cuota")');
  const coreDivs = await page.$$eval('#tab-core .core-divisions button', (els) => els.map((e) => e.textContent));
  // Por liga: una fila por liga; al tocarla, sus tipos de mercado debajo.
  await page.click('#tab-core .core-sections button:has-text("Por liga")');
  const coreLeagueHead = await page.$$eval('#tab-core .core-table th', (els) => els.map((e) => e.textContent).join('|'));
  const coreLeagueRow = await page.textContent('#tab-core .core-table tr.liga');
  await page.click('#tab-core .core-table tr.liga');
  const coreLeagueMarkets = await page.$$eval('#tab-core .core-table tr.linea', (els) => els.length);
  // Debajo de cada tipo de mercado, sus dos lados uno al costado del otro (sin líneas).
  const coreLeagueSides = await page.$$eval('#tab-core .core-table tr.lado', (els) => els.map((e) => [e.querySelector('td').textContent, ...[...e.querySelectorAll('.side-cell .side-name')].map((x) => x.textContent)].join(':')));
  await page.locator('#tab-core .core-body').screenshot({ path: path.join(OUT, '13b-core-por-liga-lados.png') });
  // % de la apuesta: el % del modelo frente al real, en tabla y en gráfico.
  await page.click('#tab-core .core-sections button:has-text("% de la apuesta")');
  const pctHead = await page.$$eval('#tab-core .core-table th', (els) => els.map((e) => e.textContent).join('|'));
  await page.click('#tab-core .core-divisions button:has-text("Gráfico")');
  const pctDots = await page.$$eval('#tab-core .calib-chart .dot', (els) => els.length);
  // Jugadores: cada jugador con sus mercados, líneas y apuestas (Más y Menos en columnas).
  await page.click('#tab-core .core-sections button:has-text("Jugadores")');
  const playerDivs = await page.$$eval('#tab-core .core-divisions button', (els) => els.map((e) => e.textContent));
  const playerOrigins = await page.$$eval('#tab-core .core-body .pl-tools .segmented button', (els) => els.map((e) => e.textContent));
  const playerSearch = await page.$('#core-pl-q');
  const playerHead = await page.$$eval('#tab-core .pl-table thead tr:last-child th', (els) => els.map((e) => e.textContent).join('|')).catch(() => '');
  check(
    'Core: sección Jugadores por mercado, por línea y por línea y fecha, con Más y Menos en columnas',
    playerDivs.join() === 'Por mercado,Por línea,Por línea y fecha' &&
      playerOrigins.join() === 'Picks,Con valor,Errores de cuota,Todos' &&
      Boolean(playerSearch) &&
      (!playerHead || /^Mercado\|Apuestas\|Aciertos\|%\|Apuestas\|Aciertos\|%\|Apuestas\|Aciertos\|%\|Pendientes$/.test(playerHead)),
    `${playerDivs.join()} · ${playerOrigins.join()} · ${playerHead}`,
  );
  check(
    'Core: guarda la lista del día y suma picks, con valor y errores de cuota',
    coreRows.length > 0 && coreRows.every((r) => r[6] !== 'p') && /^Total ?\d+/.test(coreTotal.trim()) && coreSections.join() === 'Aciertos por tipo de mercado,Errores de cuota,Con valor,Por liga,% de la apuesta,Jugadores' && /^% del modelo\|Resueltas\|Acertadas\|Falladas\|% del modelo\|% real\|Diferencia\|Pendientes$/.test(pctHead) && pctDots > 0 && /^Liga\|Apuestas\|Acertadas\|Falladas\|%\|Cuota media\|Ganancia\|ROI\|Pendientes$/.test(coreLeagueHead) && /Liga 1/.test(coreLeagueRow) && coreLeagueMarkets > 0 && coreLeagueSides.length > 0 && coreLeagueSides.every((x) => /^(Más \/ Menos:Más:Menos|Sí \/ No:Sí:No|Local \/ Visita:Local:Visita)$/.test(x)) && coreDivs.join() === 'Por mercado y liga,Por lado (Más/Menos, Sí/No…),Repetidos en últimos 5, 10 y 15,Repetidos en Alta, Media y Baja' && globalDivs.join() === 'Por tipo de mercado,Por mercado y liga,Por lado (Más/Menos, Sí/No…)' && /^Liga \/ línea\|(Más\|%\|Menos|Sí\|%\|No|Local\|%\|Visita)\|%\|Total/.test(sideHeadText),
    `${coreRows.length} filas · ${coreTotal} · ${coreSections.join()} · ${coreLeagueHead} · ${coreLeagueRow} · ${coreLeagueMarkets} mercados · ${coreLeagueSides.join(', ')} · ${pctHead} · ${pctDots} puntos · ${globalDivs.join()} · ${sideHeadText} · ${coreDivs.join()}`,
  );
  await page.click('.tabs button[data-tab="historial"]');
  const errorLegs = await page.textContent('.day-body .errores-block');
  check('Errores de cuota: el día muestra los enfrentamientos de cada uno', /prom\. 9\.7 · 18 de 20 · enfrent\. 11\.5 \(6 de 6\)/.test(errorLegs.replace(/\s+/g, ' ')), errorLegs.replace(/\s+/g, ' ').slice(0, 300));
  // Random Bets: en su pestaña del detalle de cada día (en "Ambos" ya no salen).
  const randomInAmbos = (await page.$$('.day-line:has(b:text("Random Bets"))')).length + (await page.$$('.day-body .method-tag.random')).length;
  await page.click('#tab-historial .day-views button:has-text("Random Bets")');
  const settledRandom = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).random[0].bets;
  const randomPanelText = (await page.textContent('#tab-historial .grid2 .panel:has(h3:text("Random Bets"))')).replace(/\s+/g, '');
  const randomLine = await page.textContent('.day-line:has(b:text("Random Bets"))');
  // Los dos sorteos (el general y el de Errores de cuota), cada uno con su tipo.
  const allRandom = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).random.flatMap((r) => r.bets);
  const resolvedRandom = allRandom.filter((b) => ['won', 'lost', 'half_won', 'half_lost'].includes(b.status)).length;
  check(
    'Random Bets: se liquidan y tienen su pestaña en el detalle de cada día',
    randomInAmbos === 0 &&
      allRandom.every((b) => b.status !== 'pending') &&
      new RegExp(`Todas${resolvedRandom}`).test(randomPanelText) &&
      /🎲General/.test(randomPanelText) &&
      /🎲Sorteo:Erroresdecuota/.test(randomPanelText) &&
      /2 sorteos/.test(randomLine) &&
      /\d\/\d/.test(randomLine) &&
      (await page.$$('.day-line:has(b:text("Errores de cuota"))')).length === 0 &&
      (await page.$$('.day-body .method-tag.random')).length === 2 &&
      (await page.$$('.day-body .method-tag.random:text("Sorteo · Errores de cuota")')).length === 1 &&
      (await page.$$('.day-body .analysis-block:has(.method-tag.random) li')).length === allRandom.length &&
      (await page.$$('.day-body .method-tag.estadistico, .day-body .method-tag.errores')).length === 0,
    `${settledRandom.map((b) => `${b.label}: ${b.status}`).join(', ')} · ${randomPanelText.slice(0, 120)} · ${randomLine} · en Ambos: ${randomInAmbos}`,
  );
  // Errores de cuota por combinación: las 18 de lugar, partidos y exigencia; tabla de 3 × 3 del lugar elegido y,
  // en cada día, un bloque por combinación elegida con las listas desplegables.
  await page.click('#tab-historial .day-views button:has-text("Errores de cuota")');
  const E = await import(pathToFileURL(path.join(ROOT, 'docs/js/errores.js')).href);
  const savedGrid = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).erroresGrid || [];
  const gridCells = await page.$$eval('#tab-historial .grid-panel .grid-table td', (els) => els.map((e) => e.textContent));
  const dayCells = await page.$$eval('.day-body .grid-day .grid-table td', (els) => els.map((e) => e.textContent));
  const gridBlocks = () => page.$$eval('.day-body .grid-block', (els) => els.map((e) => `${e.querySelector('summary .fold-name').textContent}|${e.querySelectorAll('li').length}|${e.open}`));
  const blocksOf = (venue, n = null, level = null) =>
    E.GRID.filter((g) => g.venue === venue && (n == null || g.n === n) && (level == null || g.level === level) && savedGrid.some((e) => e.combos[g.id])).map(
      (g, _, list) => `Últimos ${g.n} · ${E.LEVELS[g.level].name} · ${E.VENUE_NAMES[g.venue]}|${savedGrid.filter((e) => e.combos[g.id]).length}|${list.length === 1}`,
    );
  const allBlocks = await gridBlocks();
  const gridHead = await page.textContent('#tab-historial .grid-panel .grid-table thead');
  await page.selectOption('#tab-historial .grid-select:has-text("Lugar") select', 'split');
  const splitHead = await page.textContent('#tab-historial .grid-panel .grid-table thead');
  const splitBlocks = await gridBlocks();
  await page.selectOption('#tab-historial .grid-select:has-text("Lugar") select', 'all');
  await page.selectOption('#tab-historial .grid-select:has-text("Partidos") select', '10');
  await page.selectOption('#tab-historial .grid-select:has-text("Exigencia") select', 'media');
  const oneBlock = await gridBlocks();
  const selCells = await page.$$eval('#tab-historial .grid-panel .grid-table td.sel', (els) => els.length);
  await page.screenshot({ path: path.join(OUT, '12e-celular-errores-una-combinacion.png'), fullPage: false });
  await page.selectOption('#tab-historial .grid-select:has-text("Partidos") select', 'todos');
  await page.selectOption('#tab-historial .grid-select:has-text("Exigencia") select', 'todas');
  check(
    'Errores de cuota por combinación: 18 combinaciones, tabla de 3 × 3 por lugar (de todos los días y de cada día) y listas desplegables para elegir cuáles ver',
    E.GRID.length === 18 &&
      savedGrid.length > 0 &&
      savedGrid.some((e) => e.status !== 'pending') &&
      gridCells.length === 9 &&
      gridCells.some((t) => /%/.test(t)) &&
      dayCells.length === 9 &&
      dayCells.some((t) => /%/.test(t)) &&
      /Todos/.test(gridHead) &&
      /Local \/ Visita/.test(splitHead) &&
      JSON.stringify(allBlocks) === JSON.stringify(blocksOf('all')) &&
      JSON.stringify(splitBlocks) === JSON.stringify(blocksOf('split')) &&
      JSON.stringify(oneBlock) === JSON.stringify(blocksOf('all', 10, 'media')) &&
      oneBlock.length === 1 &&
      selCells === 1 &&
      (await page.$$('.day-line:has(b:text("Por combinación")) .chip')).length === blocksOf('all').length,
    `${savedGrid.length} guardados · Todos: ${allBlocks.join(', ')} · Local / Visita: ${splitBlocks.join(', ')} · una: ${oneBlock.join(', ')} · esperado ${blocksOf('all', 10, 'media').join(', ')}`,
  );
  await page.locator('#tab-historial .grid-panel').screenshot({ path: path.join(OUT, '12d-celular-errores-por-combinacion.png') });
  await page.locator('#tab-historial .day').first().screenshot({ path: path.join(OUT, '12f-celular-errores-por-combinacion-dia.png') });
  // Por tipo de mercado: las apuestas del día (los dos métodos y los errores de cuota, una vez cada una) agrupadas.
  await page.click('#tab-historial .day-views button:has-text("Por tipo de mercado")');
  const hist = await import(pathToFileURL(path.join(ROOT, 'docs/js/history.js')).href);
  const savedDay = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text);
  const expectedGroups = hist.byMarketType(hist.marketBets(savedDay)).map((g) => `${g.name}|${g.bets.length}`);
  const shownGroups = await page.$$eval('.day-body .market-group', (els) => els.map((e) => `${e.querySelector('h4').firstChild.textContent.replace(/^\S+\s/, '')}|${e.querySelectorAll('li').length}`));
  const origins = await page.$$eval('.day-body .market-group .origin-tag', (els) => [...new Set(els.map((e) => e.textContent))].sort());
  const marketPanel = (await page.textContent('#tab-historial .market-panel')).replace(/\s+/g, ' ');
  check(
    'Por tipo de mercado: las apuestas del día agrupadas, una vez cada una, con sus resultados',
    expectedGroups.length > 1 &&
      JSON.stringify(shownGroups) === JSON.stringify(expectedGroups) &&
      JSON.stringify(origins) === '["Error de cuota","Estadístico","Red neuronal"]' &&
      (await page.$$('.day-body .market-group .market-stats .chip')).length >= expectedGroups.length &&
      expectedGroups.every((g) => marketPanel.includes(g.split('|')[0])) &&
      (await page.$$('.day-body .method-tag')).length === 0,
    `${shownGroups.join(', ')} · esperado ${expectedGroups.join(', ')} · ${origins.join(', ')}`,
  );
  // Botón "Errores de cuota" (al costado de Perdidas): solo los errores de cuota, por tipo de mercado.
  await page.click('#tab-historial .bet-filters button:text-is("Errores de cuota")');
  const expectedErr = hist.byMarketType(hist.marketBets(savedDay).filter((b) => b.from.includes('errores'))).map((g) => `${g.name}|${g.bets.length}`);
  const shownErr = await page.$$eval('.day-body .market-group', (els) => els.map((e) => `${e.querySelector('h4').firstChild.textContent.replace(/^\S+\s/, '')}|${e.querySelectorAll('li').length}`));
  const errOrigins = await page.$$eval('.day-body .market-group li', (els) => els.every((li) => li.textContent.includes('Error de cuota')));
  const errPanel = await page.textContent('#tab-historial .market-panel h3');
  check(
    'Por tipo de mercado: el botón Errores de cuota deja solo los errores de cuota',
    expectedErr.length > 0 && JSON.stringify(shownErr) === JSON.stringify(expectedErr) && errOrigins && errPanel === 'Por tipo de mercado · Errores de cuota' && (await page.$$('.day-line b:text-is("Errores de cuota por mercado")')).length > 0,
    `${shownErr.join(', ')} · esperado ${expectedErr.join(', ')} · ${errPanel}`,
  );
  await page.locator('#tab-historial .toolbar.bet-filters').screenshot({ path: path.join(OUT, '12d-celular-por-mercado-errores.png') });
  // Botones de cada método al costado: solo los picks de ese método (tocarlo otra vez, todas).
  await page.click('#tab-historial .bet-filters button:text-is("Estadístico")');
  const expectedEst = hist.byMarketType(hist.marketBets(savedDay).filter((b) => b.from.includes('estadistico'))).map((g) => `${g.name}|${g.bets.length}`);
  const shownEst = await page.$$eval('.day-body .market-group', (els) => els.map((e) => `${e.querySelector('h4').firstChild.textContent.replace(/^\S+\s/, '')}|${e.querySelectorAll('li').length}`));
  const estMarketPanel = await page.textContent('#tab-historial .market-panel h3');
  const originButtons = await page.$$eval('#tab-historial .bet-filters .market-origins button', (els) => els.map((e) => e.textContent).join('|'));
  check(
    'Por tipo de mercado: los botones Estadístico y Red neuronal dejan solo los picks de ese método',
    originButtons === 'Errores de cuota|Estadístico|Red neuronal' && expectedEst.length > 0 && JSON.stringify(shownEst) === JSON.stringify(expectedEst) && estMarketPanel === 'Por tipo de mercado · Estadístico',
    `${originButtons} · ${shownEst.join(', ')} · esperado ${expectedEst.join(', ')} · ${estMarketPanel}`,
  );
  await page.click('#tab-historial .bet-filters button:text-is("Estadístico")');
  await page.locator('#tab-historial .market-panel').screenshot({ path: path.join(OUT, '12-celular-por-mercado.png') });
  await page.locator('#tab-historial .day').first().screenshot({ path: path.join(OUT, '12b-celular-por-mercado-dia.png') });
  await page.locator('#tab-historial .toolbar:has(.day-views)').screenshot({ path: path.join(OUT, '12c-celular-detalle-de-cada-dia.png') });
  // Nivel de confianza: los picks del método elegido (lista desplegable) por nivel, de todos los deportes;
  // en cada día, un bloque por nivel con sus apuestas.
  await page.click('#tab-historial .day-views button:has-text("Nivel de confianza")');
  const levelBlocks = () => page.$$eval('.day-body > .level-block', (els) => els.map((e) => `${e.querySelector('summary .fold-name').textContent}|${e.querySelectorAll('li').length}|${e.open}`));
  const levelsOf = (method) => {
    const bets = hist.dayBets(savedDay, method);
    return hist.LEVELS.map((l) => [l.name, bets.filter((b) => b.by[method].level === l.id).length]).filter(([, n]) => n).map(([name, n]) => `${name}|${n}|false`);
  };
  const levelPanelText = (await page.textContent('#tab-historial .level-panel')).replace(/\s+/g, ' ');
  const estLevels = await levelBlocks();
  const noSportSwitch = (await page.$$('#tab-historial .segmented.sports')).length === 0;
  await page.selectOption('#tab-historial .level-panel select', 'red_neuronal');
  const rnLevels = await levelBlocks();
  const rnHead = await page.textContent('#tab-historial .day-head');
  check(
    'Nivel de confianza: resultados por nivel del método elegido y un bloque por nivel en cada día',
    /Moderada-alta/.test(levelPanelText) &&
      /Total con Baja/.test(levelPanelText) &&
      !/Combinadas/.test(levelPanelText) &&
      noSportSwitch &&
      estLevels.length > 0 &&
      JSON.stringify(estLevels) === JSON.stringify(levelsOf('estadistico')) &&
      JSON.stringify(rnLevels) === JSON.stringify(levelsOf('red_neuronal')) &&
      /Red neuronal/.test(rnHead) &&
      !/Est\./.test(rnHead),
    `Est.: ${estLevels.join(', ')} (esperado ${levelsOf('estadistico').join(', ')}) · Red: ${rnLevels.join(', ')} (esperado ${levelsOf('red_neuronal').join(', ')})`,
  );
  await page.locator('#tab-historial .level-panel').screenshot({ path: path.join(OUT, '12g-celular-nivel-de-confianza.png') });
  // "vs" ya no está entre las vistas de cada día, y el resumen no guarda los lados.
  const dayViews = await page.$$eval('#tab-historial .day-views button', (els) => els.map((e) => e.textContent.trim()));
  const savedIndex = JSON.parse(repo.get('docs/data/historial/index.json').text).days[DAY];
  check('Historial sin la vista vs', !dayViews.includes('vs') && dayViews.includes('Nivel de confianza') && savedIndex.methods.red_neuronal.vs === undefined, dayViews.join(', '));
  await page.click('#tab-historial .day-views button:text-is("Todos")');
  await page.click('#tab-historial .bet-filters button:text-is("Todos")');
  const index = JSON.parse(repo.get('docs/data/historial/index.json').text).days[DAY];
  // Muchos picks de la prueba quedan en Baja: el resumen los guarda en byLevel.baja.
  const settled = (m) => m.won + m.lost + (m.byLevel?.baja?.won || 0) + (m.byLevel?.baja?.lost || 0);
  check('el resumen guarda los resultados de cada método (también los de Baja)', settled(index.methods.estadistico) > 0 && settled(index.methods.red_neuronal) > 0, JSON.stringify(index.methods).slice(0, 160));
  await page.click('#tab-historial .day-views button:has-text("Red neuronal")');
  // Solo los de la red, cada uno con su etiqueta (también los de nivel Baja).
  const redLines = await page.$$eval('.day-body .leg-list li:has(.status-pill)', (els) => els.filter((e) => !e.closest('.errores-block, .value-block, .combo-item')).map((e) => [...e.querySelectorAll('.method-tag')].map((t) => t.className).join(' ')));
  check('el detalle del día se filtra por método (con la etiqueta de la red en cada apuesta)', (await page.$$('.day-body .method-tag.estadistico')).length === 0 && redLines.length > 0 && redLines.every((c) => /red_neuronal/.test(c)), `est: ${(await page.$$('.day-body .method-tag.estadistico')).length} · sin red: ${JSON.stringify(redLines.filter((c) => !/red_neuronal/.test(c)).slice(0, 3))} · ${redLines.length}`);
  // Aciertos del día por nivel de confianza: en la cabecera y en la tabla del día abierto.
  const levelChips = await page.$$eval('.day-line .chip.lvl', (els) => els.map((e) => e.textContent.trim()));
  // "Mod-alta 2/3 · 67%": acertadas de las resueltas y su porcentaje (sin resueltas, sin porcentaje).
  const chipOk = (t) => {
    const m = t.match(/^(Alta|Mod-alta|Moderada|Baja|Combinadas|Con valor) (\d+)\/(\d+)(?: · (\d+)%)?/);
    return Boolean(m) && (Number(m[3]) ? Number(m[4]) === Math.round((100 * Number(m[2])) / Number(m[3])) : m[4] == null);
  };
  check('cada día cuenta los aciertos por nivel, con su porcentaje', levelChips.length > 0 && levelChips.every(chipOk) && levelChips.some((t) => /%/.test(t)), levelChips.join(' | '));
  const dayTable = await page.textContent('.day-body .day-table');
  check('el día abierto muestra la tabla por nivel', /Red neuronal: aciertos del día por nivel/.test(dayTable) && /Total sin Baja/.test(dayTable) && /Total con Baja/.test(dayTable), dayTable.replace(/\s+/g, ' ').slice(0, 160));
  // Desplegar y plegar todos los bloques del día con un botón.
  const dayBody = page.locator('#tab-historial .day-body').first();
  await dayBody.locator('.fold-all button:text-is("▾ Desplegar todo")').click();
  const openAll = await dayBody.evaluate((el) => [...el.querySelectorAll('details.fold')].map((d) => d.open));
  await dayBody.locator('.fold-all button:text-is("▸ Plegar todo")').click();
  const closedAll = await dayBody.evaluate((el) => [...el.querySelectorAll('details.fold')].filter((d) => d.open).length);
  check('Desplegar todo abre todos los bloques del día y Plegar todo los cierra', openAll.length > 2 && openAll.every(Boolean) && closedAll === 0, `${openAll.filter(Boolean).length} de ${openAll.length} abiertos · ${closedAll} tras plegar`);
  // Resultados de la versión actual del análisis (por defecto) o de todo el historial.
  const versionBar = await page.textContent('#tab-historial .version-bar');
  check('el Historial cuenta solo desde la versión actual', /Versión actual \(desde el/.test(versionBar) && !/Todo el historial/.test(versionBar) && (await page.$$('#tab-historial .version-bar button')).length === 0, versionBar.replace(/\s+/g, ' '));
  await page.screenshot({ path: path.join(OUT, '8-celular-historial.png'), fullPage: false });
  await page.click('.tabs button[data-tab="partidos"]');
  // El reloj de la página va 36 horas adelante (para liquidar): los datos publicados quedan viejos.
  const stale = await page.textContent('.source-bar');
  check('avisa cuando los datos automáticos son viejos', /⚠ Los datos son de hace 36 h: las cuotas pueden haber cambiado/.test(stale), stale);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('sin desplazamiento horizontal (automático, celular)', !overflow);
  await context.close();
}

// Página de un partido de Betano simulada, con las pestañas que la extensión vio en
// la real (Mis apuestas, Resumen, Frente a frente...) y pestañas de mercados que
// piden sus cuotas al pulsarlas, como la web de Betano.
const BETANO_EVENT = `<!doctype html><meta charset="utf-8"><title>Bayern - PSG</title>
<aside><div role="tab">Abiertas</div><div role="tab">Resueltas</div></aside>
<header><a href="/promociones/">Especiales</a></header>
<section><button>Resumen</button><button>Frente a frente</button><button>Clasificación</button><button>Estadísticas de Jugadores</button></section>
<ul id="grupos">
  <li><a href="?bt=0"><span>Más populares</span></a></li>
  <li><a href="?bt=3"><span>Córners</span><span>8</span></a></li>
  <li><button><span>Tiros</span></button></li>
</ul>
<script>
  window.initial_state = { event: { id: 55, participants: [{ name: 'Bayern' }, { name: 'PSG' }], markets: [{ name: 'Resultado Final', selections: [{ name: '1', price: 2.1 }, { name: 'X', price: 3.6 }, { name: '2', price: 3.2 }] }] } };
  document.getElementById('grupos').addEventListener('click', (e) => {
    e.preventDefault();
    const tab = e.target.closest('li').textContent.trim().replace(/\\d+$/, '');
    fetch('/api/grupo?tab=' + encodeURIComponent(tab));
  });
</script>`;
const BETANO_TAB = {
  Córners: { name: 'Hándicap de córners', selections: [{ name: 'Bayern -1.5', price: 1.9 }, { name: 'PSG +1.5', price: 1.85 }] },
  Tiros: { name: 'Tiros al arco Más/Menos', selections: [{ name: 'Más de 8.5', price: 1.8 }, { name: 'Menos de 8.5', price: 1.95 }] },
};

// Selector: con un día anterior en el historial (10 resultados por lado en la Liga 1:
// ambos anotan al 80%; goles, córners y tarjetas al 20%), el análisis individual elige
// sus picks de esos mercados (los de 20% como "elegir inversa"), los guarda en el
// día y la pestaña Selector los sigue hasta liquidarlos.
async function selectorScenario(browser, errors) {
  const { DAY, files } = await fixtures();
  const hist = await import(pathToFileURL(path.join(ROOT, 'docs/js/history.js')).href);
  const past = new Date(`${DAY}T12:00:00Z`);
  past.setUTCDate(past.getUTCDate() - 3);
  const PAST = past.toISOString().slice(0, 10);
  const events = {};
  const picks = [];
  const plan = [['OU', 2.5, 2], ['BTTS', null, 8], ['OU.corners', 6.5, 2], ['OU.cards', 7.5, 2]];
  const sidesOf = (m) => (m === 'BTTS' ? ['yes', 'no'] : ['over', 'under']);
  for (let i = 0; i < 10; i++) {
    const id = `fs:p${i}`;
    const start = Date.parse(`${PAST}T20:00:00Z`);
    events[id] = { id, sport: 'football', start, league: 'Liga 1 - Clausura', country: 'PERÚ', home: `Local ${i}`, away: `Visita ${i}`, url: null };
    for (const [market, line, won] of plan)
      for (const sel of sidesOf(market))
        picks.push({ key: `${market}|${sel}|${line ?? ''}`, eventId: id, sport: 'football', start, match: `Local ${i} vs Visita ${i}`, url: null, market, sel, line, label: `${market} ${sel} ${line ?? ''}`, status: i < won ? 'won' : 'lost', level: 'moderada', p: 0.6, pBase: 0.6, odds: 1.9, source: 'apuestatotal', reference: false, prices: { apuestatotal: 1.9 }, factors: [], score: null });
  }
  const pastDay = { date: PAST, analyses: [{ id: 'est-pasado', method: 'estadistico', created: `${PAST}T10:00:00Z`, run: `${PAST}T10:00:00Z`, date: PAST, settings: {}, version: 4, network: null, sources: {}, events, picks, combos: [] }] };
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'es-PE', timezoneId: 'America/Lima', isMobile: true, hasTouch: true });
  await context.clock.install({ time: NOW });
  await context.addInitScript(LOW_THRESHOLDS);
  await context.addInitScript(BUILD_FOLDS);
  await context.route('**/data/fuente/**', (route) => {
    const rel = new globalThis.URL(route.request().url()).pathname.split('/data/fuente/')[1];
    return files[rel] ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(files[rel]) }) : route.fulfill({ status: 404, body: '' });
  });
  const repo = githubMock(context);
  // Gemini simulado: la lista de modelos, la investigación (con fuentes) y el veredicto
  // (Apostar la primera apuesta de cada partido, No apostar las demás).
  const geminiCalls = [];
  await context.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const req = route.request();
    const u = new globalThis.URL(req.url());
    if (req.method() === 'GET' && u.pathname.endsWith('/models')) {
      const names = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash-tts'];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: names.map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) }) });
    }
    const body = JSON.parse(req.postData() || '{}');
    const prompt = body.contents?.[0]?.parts?.[0]?.text || '';
    const model = u.pathname.split('/models/')[1].split(':')[0];
    geminiCalls.push([model, body.tools ? 'investigar' : 'veredicto']);
    if (body.tools) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Sin bajas importantes.' }] }, groundingMetadata: { webSearchQueries: ['bajas'], groundingChunks: [{ web: { uri: 'https://noticias.test/partido', title: 'Noticias del partido' } }] } }] }) });
    }
    const ids = [...prompt.matchAll(/id=(\S+)/g)].map((m) => m[1]);
    const apuestas = ids.map((id, i) => ({ id, veredicto: i === 0 ? 'apostar' : 'no_apostar', prob: i === 0 ? 0.62 : 0.5, a_favor: ['Llega en buena forma'], en_contra: i === 0 ? [] : ['Pocas señales'], resumen: i === 0 ? 'Vale la pena' : 'No convence' }));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ apuestas }) }] } }] }) });
  });
  repo.set(`docs/data/historial/${PAST}.json`, { text: JSON.stringify(pastDay), sha: 'p1' });
  repo.set('docs/data/historial/index.json', { text: JSON.stringify({ days: { [PAST]: hist.daySummary(pastDay) }, updated: `${PAST}T23:00:00Z` }), sha: 'p2' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`(selector) ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && !m.text().includes('401') && errors.push(`(selector) ${m.text()}`));
  await page.goto(URL);
  await page.waitForSelector('.league');
  if (!(await page.textContent('#ext-status')).includes('GitHub')) {
    await page.click('#open-settings');
    await page.fill('input[name="ghToken"]', 'github_pat_prueba');
    await page.click('#gh-save');
    await page.waitForFunction(() => document.querySelector('#gh-status').textContent.includes('Conectado'), null, { timeout: 10000 });
    await page.click('#settings button[value="cancel"]');
  }
  // Clave de Gemini para el Analista (probarla solo lee la lista de modelos).
  await page.click('#open-settings');
  await page.fill('input[name="geminiKey"]', 'AIza-prueba');
  await page.click('#gemini-save');
  await page.waitForFunction(() => document.querySelector('#gemini-status').textContent.includes('Clave guardada'), null, { timeout: 10000 });
  const geminiStatus = await page.textContent('#gemini-status');
  await page.click('#settings button[value="cancel"]');
  await page.click('.league:has-text("Liga 1") .league-head input');
  await page.click('#run-stats');
  await page.waitForSelector('.chip:has-text("Guardado en el historial")', { timeout: 30000 });
  await page.waitForSelector('#tab-analisis .selector-block', { timeout: 30000 });
  const day = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text);
  const types = { OU: true, BTTS: false, 'OU.corners': true, 'OU.cards': true };
  const expected = day.analyses[0].picks.filter((p) => p.market in types && p.odds >= 1.5);
  const lineOf = { OU: 2.5, 'OU.corners': 6.5, 'OU.cards': 7.5 };
  const general = day.selector?.general || [];
  const linea = day.selector?.linea || [];
  const blockText = (await page.textContent('#tab-analisis .selector-block')).replace(/\s+/g, ' ');
  const blockItems = await page.$$eval('#tab-analisis .selector-block .sel-section:not(.ai-section) li', (els) => els.length);
  check(
    'Selector: el análisis individual elige los picks de las reglas (las inversas con la cuota del otro lado) y los guarda',
    expected.length > 0 &&
      general.length === expected.length &&
      general.every((b) => b.inv === types[b.market] && b.league === 'Liga 1' && b.country === 'PERÚ' && b.from.join() === 'estadistico' && (!b.inv || b.invOdds === (b.sel === 'over' ? 1.95 : 1.8))) &&
      general.some((b) => b.inv) &&
      linea.length === expected.filter((p) => p.line === lineOf[p.market]).length &&
      blockItems === general.length + linea.length &&
      /8 reglas de ligas y 0 reglas de jugadores con todo Core/.test(blockText) &&
      /Elegir inversa/.test(blockText),
    `${general.length} de ${expected.length} · línea ${linea.length} · ${JSON.stringify(general.map((b) => [b.market, b.sel, b.line, b.inv, b.invOdds]))} · ${blockText.slice(0, 160)}`,
  );
  // Analista: corre solo después del análisis, guarda los veredictos en el día y los muestra.
  await page.waitForFunction(() => /apuestas? analizadas?|El Analista falló|Ninguna apuesta/.test(document.querySelector('#tab-analisis .ai-section')?.textContent || ''), null, { timeout: 60000 });
  await page.waitForFunction(() => /Analista:/.test(document.querySelector('#toast').textContent), null, { timeout: 30000 });
  // La captura, con el bloque ya quieto (el Analista lo vuelve a dibujar al terminar).
  await page.locator('#tab-analisis .selector-block').screenshot({ path: path.join(OUT, '14-celular-selector-analisis.png') });
  const { analystCandidates } = await import(pathToFileURL(path.join(ROOT, 'docs/js/analista.js')).href);
  const analyzed = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text);
  const an = analyzed.selector?.analista || [];
  const anWant = day.analyses[0].picks.filter((p) => p.odds >= 1.7 && !['ML', 'BTTS@h1'].includes(p.market) && p.start > NOW + 10 * 60000);
  const anMatches = new Set(an.map((b) => b.eventId));
  const shownTags = await page.$$eval('#tab-analisis .ai-section .sel-tag', (els) => els.map((e) => e.textContent));
  const anSummary = JSON.parse(repo.get('docs/data/historial/index.json').text).days[DAY].selector?.analista;
  check(
    'Analista: después del análisis la IA investiga cada partido, dice Apostar o No apostar y se guarda en el día',
    /gemini-3\.8-flash/.test(geminiStatus) &&
      an.length === Math.min(10, anWant.length) &&
      an.length > 0 &&
      an.every((b) => ['apostar', 'no_apostar'].includes(b.ia?.veredicto) && b.ia.fuentes.length === 1 && b.inv === false) &&
      an.filter((b) => b.ia.veredicto === 'apostar').length === anMatches.size &&
      geminiCalls.filter(([m, k]) => k === 'investigar' && m === 'gemini-3.8-flash').length === anMatches.size &&
      geminiCalls.filter(([m, k]) => k === 'veredicto' && m === 'gemini-3.5-flash-lite').length === anMatches.size &&
      shownTags.length === an.length &&
      anSummary?.apostar?.n === anMatches.size &&
      typeof analystCandidates === 'function',
    `${an.length} de ${Math.min(10, anWant.length)} · ${anMatches.size} partidos · ${JSON.stringify(geminiCalls)} · ${shownTags.join(', ')} · ${JSON.stringify(anSummary)} · ${geminiStatus}`,
  );
  await page.locator('#tab-analisis .ai-section').screenshot({ path: path.join(OUT, '14b-celular-analista.png') });
  // Pestaña Selector: el día con sus apuestas, las reglas de hoy y sin desplazamiento horizontal.
  const tabs = await page.$$eval('.tabs button', (els) => els.map((e) => e.dataset.tab));
  await page.click('.tabs button[data-tab="selector"]');
  await page.waitForSelector('#tab-selector .day-head');
  await page.click('#tab-selector .day-head');
  await page.waitForSelector('#tab-selector .day-body li');
  const dayItems = await page.$$eval('#tab-selector .day-body li', (els) => els.length);
  await page.click('#tab-selector .sel-rules summary');
  await page.waitForSelector('#tab-selector .sel-rules-table tbody tr');
  const ruleRows = await page.$$eval('#tab-selector .sel-rules-table tbody tr', (els) => els.length);
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check('Selector: la pestaña va entre Análisis e Historial, con el día y las reglas de hoy', tabs.indexOf('selector') === tabs.indexOf('analisis') + 1 && tabs.indexOf('historial') === tabs.indexOf('selector') + 1 && dayItems === general.length && ruleRows === 8 && fits, `${tabs.join(',')} · ${dayItems} apuestas · ${ruleRows} reglas · cabe: ${fits}`);
  await page.screenshot({ path: path.join(OUT, '15-celular-selector.png'), fullPage: true });
  await page.click('#tab-selector .sel-sections button:has-text("Por línea")');
  const lineaDay = await page.$$eval('#tab-selector .day-body li', (els) => els.length);
  check('Selector: Por línea por separado', lineaDay === linea.length, `${lineaDay} de ${linea.length}`);
  // Jugadores: una apuesta de jugador guardada en el día (inversa de un Menos 2.5) con
  // sus últimos 5 partidos; la sección la muestra con los 5 valores y lo que suman.
  const { recentScore } = await import(pathToFileURL(path.join(ROOT, 'docs/js/selector.js')).href);
  const plBet = { key: 'OU.pl_shots#Hernán Barcos|under|2.5', eventId: 'fs:e1', sport: 'football', start: day.analyses[0].picks[0].start, match: 'Alianza Lima vs Sporting Cristal', url: null, market: 'OU.pl_shots#Hernán Barcos', sel: 'under', line: 2.5, label: 'Hernán Barcos: Menos de 2.5 remates', status: 'pending', odds: 1.9, source: 'apuestatotal', from: ['estadistico'], country: 'PERÚ', league: 'Liga 1', inv: true, invOdds: 1.85, rule: { why: 'total', s: [2, 12], ref: 2.5 }, last5: [3, 1, 4, 2, 3], recent: recentScore([3, 1, 4, 2, 3], 'over', 2.5) };
  const withPlayer = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text);
  // Otra de básquet, destacada (triples): va primero, con color y sus aciertos aparte.
  const starBet = { ...plBet, key: 'OU.pl_3pm#Jugador NBA|under|2.5', eventId: 'fs:nba-e2e', sport: 'basketball', match: 'Lakers vs Celtics', market: 'OU.pl_3pm#Jugador NBA', label: 'Jugador NBA: Menos de 2.5 triples anotados', status: 'won', country: 'ESTADOS UNIDOS', league: 'NBA', inv: false, rule: { why: 'total', s: [9, 12], ref: 2.5 } };
  const plainBet = { ...starBet, key: 'OU.pl_reb#Jugador NBA|under|5.5', market: 'OU.pl_reb#Jugador NBA', line: 5.5, label: 'Jugador NBA: Menos de 5.5 rebotes', status: 'lost', start: starBet.start - 3600000 };
  withPlayer.selector.jugadores = [plBet, plainBet, starBet];
  withPlayer.selector.jugadores5 = [plBet];
  repo.set(`docs/data/historial/${DAY}.json`, { text: JSON.stringify(withPlayer), sha: 'pl1' });
  // Resultados: las inversas aciertan cuando la original pierde.
  await page.click('.tabs button[data-tab="historial"]');
  await page.evaluate(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + 36 * 3600000;
  });
  await page.click('text=Actualizar resultados');
  await page.waitForFunction(() => /Resultados:|No hay partidos|No se pudieron/.test(document.querySelector('#toast').textContent), null, { timeout: 30000 });
  await page.waitForTimeout(500);
  await page.click('.tabs button[data-tab="selector"]');
  await page.click('#tab-selector .sel-sections button:has-text("General")');
  const settled = JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).selector.general;
  const original = new Map(JSON.parse(repo.get(`docs/data/historial/${DAY}.json`).text).analyses[0].picks.map((p) => [`${p.eventId}|${p.market}|${p.sel}|${p.line}`, p.status]));
  const summary = JSON.parse(repo.get('docs/data/historial/index.json').text).days[DAY].selector.general;
  const want = hist.selectorStats(settled);
  const pills = await page.$$eval('#tab-selector .day-body .status-pill', (els) => els.map((e) => e.textContent));
  const shownInv = await page.$$eval('#tab-selector .day-body li', (els) => els.filter((e) => e.querySelector('.sel-tag.inv')).map((e) => e.querySelector('.status-pill').textContent));
  check(
    'Selector: se liquidan como los picks; la inversa acierta si la original pierde',
    settled.every((b) => b.status !== 'pending' && b.status === original.get(`${b.eventId}|${b.market}|${b.sel}|${b.line}`)) &&
      settled.filter((b) => b.inv).every((b) => hist.selectorStatus(b) === ({ won: 'lost', lost: 'won' }[b.status] || b.status)) &&
      summary.inversa.won === want.inversa.won &&
      summary.elegir.won === want.elegir.won &&
      pills.length === settled.length &&
      !pills.includes('Pendiente') &&
      shownInv.length === settled.filter((b) => b.inv).length,
    `${JSON.stringify(settled.map((b) => [b.market, b.sel, b.status, b.inv]))} · ${JSON.stringify(summary)} · ${pills.join(', ')}`,
  );
  await page.screenshot({ path: path.join(OUT, '16-celular-selector-liquidado.png'), fullPage: true });
  await page.click('#tab-selector .sel-sections button:text-is("Jugadores (últimos 5)")');
  await page.waitForSelector('#tab-selector .day-body .sel-recent');
  const games = await page.$$eval('#tab-selector .day-body .sel-game', (els) => els.map((e) => `${e.textContent}${e.classList.contains('ok') ? '✓' : '✗'}`));
  const recentText = await page.textContent('#tab-selector .day-body .sel-recent');
  const plSummary = JSON.parse(repo.get('docs/data/historial/index.json').text).days[DAY].selector.jugadores5;
  const plFits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check(
    'Selector: Jugadores (últimos 5) con los 5 partidos, del más reciente, y lo que suman',
    games.join() === '3✓,1✗,4✓,2✗,3✓' && /9\/15/.test(recentText) && plSummary?.inversa?.n === 1 && (await page.textContent('#tab-selector .day-body')).includes('Menos 17% (2/12) (todas las líneas) · línea igual o más baja que 2,5') && plFits,
    `${games.join()} · ${recentText} · ${JSON.stringify(plSummary)} · cabe: ${plFits}`,
  );
  await page.screenshot({ path: path.join(OUT, '17-celular-selector-jugadores.png'), fullPage: true });
  await page.click('#tab-selector .sel-sections button:text-is("Jugadores")');
  await page.waitForSelector('#tab-selector .day-body .sel-bet.star');
  const star = await page.evaluate(() => {
    const q = (s) => [...document.querySelectorAll(`#tab-selector ${s}`)].map((e) => e.textContent);
    return { bets: q('.day-body .sel-bet.star b'), heads: q('.day-body .sel-part-head'), rows: q('tbody tr td:first-child'), note: q('.sel-star-note')[0], all: q('.day-body .sel-bet').length, border: getComputedStyle(document.querySelector('#tab-selector .sel-bet.star')).borderLeftWidth, fits: document.documentElement.scrollWidth <= window.innerWidth + 1 };
  });
  check(
    'Selector: en Jugadores, las destacadas con color, primero y con sus aciertos aparte',
    star.bets.join() === 'Jugador NBA: Menos de 2.5 triples anotados' && star.heads.length === 2 && /★ Destacadas1\/1/.test(star.heads[0]) && /Las demás0\/1/.test(star.heads[1]) && star.rows.slice(0, 5).join() === 'Elegir,Elegir inversa,Total,★ Destacadas,Las demás' && /desde el 23\/12/.test(star.note) && star.all === 3 && star.border === '4px' && star.fits,
    JSON.stringify(star),
  );
  await page.screenshot({ path: path.join(OUT, '17c-celular-selector-destacadas.png'), fullPage: true });
  // Pestaña Selector, sección Analista (entre Por línea y Jugadores): el día con los veredictos.
  const sections = await page.$$eval('#tab-selector .sel-sections button', (els) => els.map((e) => e.textContent));
  await page.click('#tab-selector .sel-sections button:text-is("Analista")');
  await page.waitForSelector('#tab-selector .day-body .sel-bet');
  const anItems = await page.$$eval('#tab-selector .day-body .sel-bet', (els) => els.map((e) => e.querySelector('.sel-tag').textContent));
  await page.click('#tab-selector .day-body .ai-detail summary');
  const source = await page.getAttribute('#tab-selector .day-body .ai-sources a', 'href');
  const anFits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check(
    'Analista: sección del Selector entre Por línea y Jugadores, con el veredicto, los motivos y las fuentes',
    sections.join() === 'General,Por línea,Analista,Jugadores,Jugadores (últimos 5)' && anItems.length === an.length && anItems.includes('Apostar') && source === 'https://noticias.test/partido' && anFits,
    `${sections.join()} · ${anItems.join(', ')} · ${source} · cabe: ${anFits}`,
  );
  await page.screenshot({ path: path.join(OUT, '17b-celular-selector-analista.png'), fullPage: true });
  await context.close();
}

// Un día guardado con los dos métodos: la pestaña va en la dirección (recargar y botón
// atrás), el análisis vuelve del historial, los bloques se arman al abrirse, cada día se
// descarga una vez, y el panel del día con sus tres listas.
async function navigationScenario(browser, errors) {
  const hist = await import(pathToFileURL(path.join(ROOT, 'docs/js/history.js')).href);
  const hour = 3600e3;
  const ev = (id, start, home, away) => ({ id, sport: 'football', start, league: 'Liga 1 - Clausura', country: 'PERÚ', home, away, url: null });
  const events = { a: ev('a', NOW - 5 * hour, 'Alianza', 'Cristal'), b: ev('b', NOW - hour, 'Melgar', 'Cienciano'), c: ev('c', NOW + 3 * hour, 'Grau', 'Cusco') };
  const pick = (eventId, market, sel, line, level, status, extra = {}) => ({ key: `${market}|${sel}|${line ?? ''}`, eventId, sport: 'football', start: events[eventId].start, match: `${events[eventId].home} vs ${events[eventId].away}`, url: null, market, sel, line, label: `${market} ${sel} ${line ?? ''}`, status, level, p: 0.62, pBase: 0.62, odds: 1.8, source: 'apuestatotal', reference: false, prices: { apuestatotal: 1.8 }, factors: [], score: status === 'pending' ? null : { home: 2, away: 1 }, ...extra });
  const shared = [pick('a', 'OU', 'under', 2.5, 'alta', 'lost'), pick('a', 'OU.corners', 'over', 9.5, 'moderada', 'lost', { real: 7 }), pick('b', 'OU', 'over', 2.5, 'moderada_alta', 'pending'), pick('c', 'BTTS', 'yes', null, 'moderada', 'pending')];
  const run = (id, method, last) => ({ id, method, created: new Date(NOW - 6 * hour).toISOString(), run: 'x', date: DAY, settings: {}, version: 5, network: null, sources: {}, events, picks: [...shared, last], combos: [] });
  const day = { date: DAY, analyses: [run('e1', 'estadistico', pick('a', 'OU.cards', 'over', 4.5, 'baja', 'won')), run('r1', 'red_neuronal', pick('a', 'OU.cards', 'under', 4.5, 'baja', 'lost'))] };
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'es-PE', timezoneId: 'America/Lima', isMobile: true, hasTouch: true });
  await context.clock.install({ time: NOW });
  await context.addInitScript(() => localStorage.setItem('bdp:github', JSON.stringify({ token: 'github_pat_prueba' })));
  // Con una letra ancha (DejaVu Sans), como la de algunos sistemas: las pestañas igual tienen que entrar.
  await context.route('**/css/app.css*', async (route) => {
    const res = await route.fetch();
    return route.fulfill({ response: res, body: `${await res.text()}\nbody { font-family: 'DejaVu Sans', Verdana, sans-serif; }` });
  });
  await context.route('**/data/fuente/**', (route) => route.fulfill({ status: 404, body: '' }));
  const repo = githubMock(context);
  repo.set(`docs/data/historial/${DAY}.json`, { text: JSON.stringify(day), sha: 'n1' });
  repo.set('docs/data/historial/index.json', { text: JSON.stringify({ days: { [DAY]: hist.daySummary(day) }, updated: 'x' }), sha: 'n2' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`(navegación) ${e.message}`));
  let dayReads = 0;
  page.on('request', (r) => (dayReads += r.method() === 'GET' && r.url().includes(`/contents/docs/data/historial/${DAY}.json`) ? 1 : 0));

  await page.goto(`${URL}#historial`);
  await page.waitForSelector('.today-panel');
  const active = await page.textContent('.tabs button.active');
  const title = await page.textContent('.today-head h3');
  const totals = (await page.textContent('.today-panel .day-table')).replace(/\s+/g, ' ');
  check('la dirección #historial abre el Historial, con el panel de hoy sin descargar el día', active === 'Historial' && /^Hoy, /.test(title) && /Total0220%/.test(totals) && dayReads === 0, `${active} · ${title} · ${totals} · ${dayReads} lecturas`);
  await page.click('.today-views button:has-text("Perdidas con nivel")');
  await page.waitForSelector('.panel-detail li');
  const lost = await page.$$eval('.panel-detail li', (els) => els.map((e) => e.textContent));
  check('Perdidas con nivel: las perdidas, de Alta a Moderada, y por cuánto fallaron', lost.length === 2 && /salió 3 · falló por 0\.5 · marcador 2-1/.test(lost[0]) && /salió 7 · falló por 2\.5/.test(lost[1]), lost.join(' | '));
  await page.click('.today-views button:has-text("En juego")');
  const openText = await page.textContent('.panel-detail');
  check('En juego y próximas: separa lo que se juega de lo que falta', /En juego: 1 apuesta/.test(openText) && /Por empezar: 1 apuesta/.test(openText) && /Melgar vs Cienciano/.test(openText), openText);
  await page.click('.today-views button:has-text("Estadístico vs Red")');
  const cmp = (await page.textContent('.compare-table')).replace(/\s+/g, ' ');
  check('Estadístico vs Red: el mercado donde eligieron distinto y quién acertó', /Eligieron distinto \(1\)1\/1 · 100%\+0\.80 u0\/1 · 0%-1\.00 u/.test(cmp), cmp);
  await page.locator('.today-panel').screenshot({ path: path.join(OUT, '13-celular-panel-del-dia.png') });
  await page.locator('.week-panel').screenshot({ path: path.join(OUT, '13b-celular-7-dias.png') });
  const bars = await page.$$eval('.week-chart', (els) => els.map((e) => e.querySelectorAll('.week-bar').length));
  check('Últimos 7 días: una barra por día con resultados en cada nivel', bars.join() === '1,0,1', bars.join());

  await page.click('#tab-historial .day-head');
  await page.waitForSelector('.day-body .hist-sport');
  const before = await page.$$eval('.day-body .hist-sport li', (els) => els.length);
  await page.click('.day-body .fold-all button:has-text("Desplegar todo")');
  const after = await page.$$eval('.day-body .hist-sport li', (els) => els.length);
  const closed = await page.$$eval('.day-body details.fold', (els) => els.filter((e) => !e.open).length);
  check('los bloques del día se arman recién al abrirlos', before === 0 && after === 4 && closed === 0, `${before} → ${after} · ${closed} cerrados`);
  await page.evaluate(() => window.scrollTo(0, 600));
  await page.waitForTimeout(100);
  const scrolled = await page.evaluate(() => ({ y: window.scrollY, top: document.querySelector('.tabs').getBoundingClientRect().top, fit: document.querySelector('.tabs').scrollWidth <= document.querySelector('.tabs').clientWidth + 1 }));
  check('en el celular las pestañas quedan fijas arriba y entran las siete', scrolled.y > 100 && Math.abs(scrolled.top) < 1 && scrolled.fit, JSON.stringify(scrolled));

  await page.click('.tabs button[data-tab="analisis"]');
  await page.waitForSelector('#tab-analisis .chip:has-text("Traído del historial")');
  const y1 = await page.evaluate(() => window.scrollY);
  await page.goBack();
  const back = await page.evaluate(() => ({ hash: location.hash, y: window.scrollY, hidden: document.querySelector('#tab-historial').hidden }));
  check('el botón atrás vuelve a la pestaña anterior, donde estaba', y1 === 0 && back.hash === '#historial' && !back.hidden && Math.abs(back.y - scrolled.y) < 3, JSON.stringify({ y1, ...back }));
  check('el día se descarga una sola vez', dayReads === 1, `${dayReads} lecturas`);
  await page.goForward();
  await page.reload();
  await page.waitForSelector('#tab-analisis .chip:has-text("Traído del historial")');
  const analysis = await page.textContent('#tab-analisis');
  check('al recargar, Análisis muestra lo guardado de ese día', /3 partidos analizados/.test(analysis) && /Alianza/.test(analysis), analysis.slice(0, 200));
  await page.screenshot({ path: path.join(OUT, '14-celular-analisis-guardado.png') });
  check('navegación: sin desplazamiento horizontal', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  await context.close();
}

async function betanoTabs(browser) {
  const { collectEventInPage, MARKET_TAB, NOT_MARKET_TAB } = await import(pathToFileURL(path.join(ROOT, 'extension/sources/betano.js')).href);
  const context = await browser.newContext();
  await context.addInitScript({ path: path.join(ROOT, 'extension/page-hook.js') });
  const asked = [];
  await context.route('https://betano.test/**', (route) => {
    const u = new globalThis.URL(route.request().url());
    if (u.pathname !== '/api/grupo') return route.fulfill({ contentType: 'text/html', body: BETANO_EVENT });
    const tab = u.searchParams.get('tab');
    asked.push(tab);
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { event: { id: 55, markets: [BETANO_TAB[tab]].filter(Boolean) } } }) });
  });
  const page = await context.newPage();
  try {
    await page.goto('https://betano.test/cuotas-de-juego/bayern-psg/55/');
    const pace = { settle: 50, tabWait: 1500, budgetMs: 10000 };
    const found = await page.evaluate(`(${collectEventInPage})(3000, 12, ${JSON.stringify(MARKET_TAB.source)}, ${JSON.stringify(NOT_MARKET_TAB.source)}, ${JSON.stringify(pace)})`);
    check('Betano: pulsa solo las pestañas de mercados (no Mis apuestas, Resumen ni el menú del sitio)', JSON.stringify(found.tabs) === JSON.stringify(['Córners', 'Tiros']), JSON.stringify(found.tabs));
    const names = found.sources.flatMap((src) => JSON.stringify(src.data).match(/"name":"[^"]+"/g) || []);
    check('Betano: guarda los mercados que la web pide al abrir cada pestaña', asked.join(',') === 'Córners,Tiros' && names.includes('"name":"Hándicap de córners"') && names.includes('"name":"Tiros al arco Más/Menos"'), `${asked.join(',')} · ${found.answers} respuestas`);
  } finally {
    await context.close();
  }
}

// La página con la extensión simulada (PC), y al final en el celular.
async function mainScenario(browser, errors) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'es-PE', timezoneId: 'America/Lima' });
  await context.clock.install({ time: NOW });
  await context.addInitScript(LOW_THRESHOLDS);
  await context.addInitScript(BUILD_FOLDS);
  await context.addInitScript(MOCK);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: URL });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && errors.push(m.text())); // 404: datos publicados que no existen en la prueba

  // 1) Partidos
  await page.goto(URL);
  await page.waitForSelector('.league');
  check('detecta la extensión', (await page.getAttribute('#ext-status .chip:has-text("Extensión")', 'title')).includes('9.9.9'));
  check('con la extensión empieza con Sofascore', (await page.textContent('.segmented button.active')) === 'Sofascore');
  const leagues = await page.$$eval('.league .name', (els) => els.map((e) => e.textContent));
  check('muestra las ligas de fútbol ordenadas por país (no por importancia)', leagues.join(',') === 'Premier League,Serie A,Liga 1', leagues.join(', '));
  // Pin: Liga 1 fijada arriba, también al volver a abrir la página; al quitarla vuelve a su lugar.
  await page.click('.league:has-text("Liga 1") .pin-btn');
  const pinnedOrder = await page.$$eval('.league .name', (els) => els.map((e) => e.textContent).join(','));
  await page.reload();
  await page.waitForSelector('.league');
  const afterReload = await page.$$eval('.league .name', (els) => els.map((e) => e.textContent).join(','));
  const pressed = await page.getAttribute('.league:has-text("Liga 1") .pin-btn', 'aria-pressed');
  await page.click('.league:has-text("Liga 1") .pin-btn');
  const unpinned = await page.$$eval('.league .name', (els) => els.map((e) => e.textContent).join(','));
  check('el pin fija una liga arriba y se recuerda', pinnedOrder === 'Liga 1,Premier League,Serie A' && afterReload === pinnedOrder && pressed === 'true' && unpinned === 'Premier League,Serie A,Liga 1', `${pinnedOrder} · ${afterReload} · ${unpinned}`);
  const times = await page.$$eval('.league:has-text("Liga 1") .match .time', (els) => els.map((e) => e.textContent));
  check('partidos de cada liga ordenados por hora', times.join() === [...times].sort().join(), times.join(' '));
  await page.click('.league:has-text("Premier League") .league-head input');
  await page.click('.league:has-text("Liga 1") .league-head input');
  await page.click('.sport:has-text("Básquet")');
  await page.waitForSelector('.league:has-text("NBA")');
  await page.click('.league:has-text("NBA") .league-head input');
  const sportChips = await page.$$eval('.sport', (els) => els.map((e) => e.textContent));
  check('solo fútbol, básquet y béisbol', sportChips.length === 3 && ['Fútbol', 'Básquet', 'Béisbol'].every((n, i) => sportChips[i].includes(n)), sportChips.join(' | '));
  await page.click('.sport:has-text("Béisbol")');
  await page.waitForSelector('.league:has-text("MLB")');
  await page.click('.league:has-text("MLB") .league-head input');
  await page.click('.sport:has-text("Fútbol")');
  await page.waitForSelector('.match');
  const count = await page.textContent('#sel-count');
  check('marca ligas completas de varios deportes', count.startsWith('11 '), count);
  check('no deja marcar partidos ya empezados', await page.$eval('.league:has-text("Serie A") .league-head input', (el) => el.disabled));
  await page.screenshot({ path: path.join(OUT, '1-partidos.png'), fullPage: true });

  // 2) Análisis estadístico
  await page.click('#run-stats');
  await page.waitForSelector('#tab-analisis .summary h2', { timeout: 60000 });
  await page.waitForSelector('.chip:has-text("Guardado en el historial")', { timeout: 30000 });
  const summary = await page.textContent('#tab-analisis .summary');
  check('analiza los 11 partidos', summary.includes('11 partidos analizados'), summary.slice(0, 120));
  check('Apuesta Total emparejada', /Apuesta Total · \d+ partidos/.test(summary), summary.match(/Apuesta Total[^A-Z]*/)?.[0]);
  check('Betano emparejada aunque falle en otros deportes', /Betano · \d+ partidos/.test(summary), summary.match(/Betano[^A-Z]*/)?.[0]);
  const log = await page.evaluate(() => window.__BDP_MOCK_LOG__);
  check('abre la página de cada partido de Betano (todos los mercados)', log.includes('betano.getEventMarkets'));
  // Algunos partidos del simulador no traen todos los mercados principales: se verifican por pestañas.
  check('verifica por pestañas los partidos de Betano a los que les falta un mercado principal', log.includes('betano.getEventMarkets:clicks'));
  check('suma las estadísticas de equipo de Flashscore a los partidos de Sofascore', log.includes('flashscore.getTeamFeeds') && /Flashscore · \d+ partidos/.test(summary), summary.match(/Flashscore[^A-Z]*/)?.[0]);
  // Filas de entrenamiento guardadas en el navegador: solo los mercados de la lista.
  const rowMarkets = await page.evaluate(async () => {
    const st = await import(new URL('js/storage.js', location.href).href);
    const out = new Set();
    for (const p of await st.localPaths()) if (p.includes('entrenamiento')) for (const r of (await st.read(p))?.rows || []) out.add(r.market);
    return [...out];
  });
  const LIST = ['OU', 'BTTS', 'BTTS@h1', 'OU.corners', 'HCP.corners', 'OU.cards', 'OU.shots_on', 'OU.shots', 'OU.corners@h1', 'HCP', 'HCP@h1', 'OU@h1', 'ML'];
  check(
    'solo analiza los mercados de la lista (goles, córners, hándicap de córners, tarjetas, tiros, hándicap, ganador, jugador)',
    ['OU', 'OU.corners', 'HCP.corners', 'OU.cards', 'OU.shots_on', 'HCP', 'ML'].every((m) => rowMarkets.includes(m)) && rowMarkets.every((m) => LIST.includes(m) || /^OU\.pl_/.test(m)),
    rowMarkets.join(' '),
  );
  check('analiza los Más/Menos de jugador de Betano con los datos de ESPN', rowMarkets.some((m) => m.startsWith('OU.pl_pts#LeBron James')) && rowMarkets.some((m) => m.startsWith('OU.pl_pra#')), rowMarkets.filter((m) => m.startsWith('OU.pl_')).join(' '));
  check('analiza los jugadores de Apuesta Total (asistencias y triples)', rowMarkets.some((m) => m.startsWith('OU.pl_ast#')) && rowMarkets.some((m) => m.startsWith('OU.pl_3pm#') && !m.endsWith('#por')), rowMarkets.filter((m) => /^OU\.pl_(ast|3pm)#/.test(m)).join(' '));
  check('básquet: 1.er tiempo con las líneas extra .5 de Apuesta Total (la principal es entera)', rowMarkets.includes('OU@h1') && rowMarkets.includes('HCP@h1'), rowMarkets.filter((m) => m.includes('@h1')).join(' '));
  check('"Double-double" no se analiza como Más/Menos', !rowMarkets.some((m) => /double/i.test(m)));
  // Béisbol: el análisis gira en torno a los abridores (y el contexto) de la MLB.
  const baseballFactors = await page.evaluate(async () => {
    const st = await import(new URL('js/storage.js', location.href).href);
    const out = [];
    for (const p of await st.localPaths()) if (p.includes('historial/2')) for (const a of (await st.read(p))?.analyses || []) for (const k of a.picks || []) if (k.sport === 'baseball') out.push(...(k.factors || []));
    return out;
  });
  check(
    'béisbol: abridores, bullpen, estadio y clima en los datos de cada pick',
    ['Abridores: ', 'Bullpen en los 3 días anteriores', 'Estadio', 'Clima: '].every((t) => baseballFactors.some((f) => f.startsWith(t))) && baseballFactors.some((f) => f.includes('Gerrit Cole')),
    [...new Set(baseballFactors.filter((f) => /Abridores|Bullpen|Estadio|Clima/.test(f)))].slice(0, 4).join(' | '),
  );
  check('fuente MLB en el análisis', /MLB · \d+ partidos/.test(summary), summary.match(/MLB[^A-Z]*/)?.[0]);
  const levels = await page.$$eval('#tab-analisis .mrow', (rows) => rows.map((c) => c.className));
  const combos = await page.$$('#tab-analisis .card.combo');
  const matchCards = await page.$$('#tab-analisis .match-card');
  const noComboNote = (await page.textContent('#tab-analisis')).includes('No se pudo armar una combinada');
  // Cada mercado con su nivel (también Baja), y las combinadas o el aviso de por qué no hay.
  check(
    'cada partido con todos sus mercados y su nivel (también Baja), y combinadas o el aviso de que no hay',
    levels.some((c) => c.includes('baja')) && matchCards.length > 0 && (combos.length > 0) !== noComboNote,
    `${matchCards.length} partidos · ${levels.length} mercados · ${combos.length} combinadas · aviso: ${noComboNote}`,
  );
  // Por deporte y, dentro, por liga (en orden alfabético).
  const sportHeads = await page.$$eval('#tab-analisis .grp-sport', (els) => els.map((e) => e.firstChild.textContent.trim()));
  const leagueHeads = await page.$$eval('#tab-analisis .sport-group', (gs) => gs.map((g) => [...g.querySelectorAll('.grp-league')].map((e) => e.firstChild.textContent.trim())));
  const sortedOk = leagueHeads.every((ls) => ls.join('|') === [...ls].sort((a, b) => a.localeCompare(b, 'es')).join('|'));
  check('partidos por deporte y, dentro, por liga en orden', sportHeads[0] === '⚽ Fútbol' && sportHeads.length >= 2 && sortedOk && leagueHeads[0].length >= 2, `${sportHeads.join(', ')} · ${leagueHeads.map((l) => l.join(' / ')).join(' || ')}`);
  // Cada partido de fútbol con los 10 mercados de la lista (con su apuesta o el motivo por el que no hay).
  const footballRows = await page.$$eval('#tab-analisis .sport-group:first-child .match-card', (cards) => cards.map((c) => [...c.children].filter((e) => e.classList.contains('mrow')).length));
  const missing = await page.$$eval('#tab-analisis .mrow.missing .meta', (els) => els.map((e) => e.textContent));
  check('cada partido de fútbol muestra los 10 mercados de la lista', footballRows.length > 0 && footballRows.every((n) => n === 10), footballRows.join(', '));
  check('los mercados sin apuesta dicen por qué', missing.length > 0 && missing.every((t) => /línea \.5|sin \.5|datos suficientes/.test(t)), [...new Set(missing)].join(' | '));
  await page.click('#tab-analisis .segmented.sports button:has-text("Básquet")');
  const onlyBasket = await page.$$eval('#tab-analisis .grp-sport', (els) => els.map((e) => e.firstChild.textContent.trim()));
  check('el filtro por deporte muestra solo ese deporte', onlyBasket.join() === '🏀 Básquet', onlyBasket.join(', '));
  await page.screenshot({ path: path.join(OUT, '2b-analisis-basquet.png'), fullPage: false });
  await page.click('#tab-analisis .segmented.sports button:has-text("Todos")');
  const playerRows = await page.$$eval('.match-card h4', (els) => els.map((e) => e.textContent));
  check('los mercados de jugador van aparte en su partido', playerRows.some((t) => /^Jugadores \(\d+\)$/.test(t)), playerRows.join(' | '));
  // Mercados sin calibrar (jugadores, hándicap de córners...): marcados y nunca Alta.
  const uncal = await page.$$eval('#tab-analisis .mrow:has(.uncal)', (rows) => rows.map((r) => r.querySelector('.lvl-badge').textContent));
  check('los mercados sin calibrar se marcan y no llegan a Alta', uncal.length > 0 && !uncal.includes('Alta'), `${uncal.length} sin calibrar: ${[...new Set(uncal)].join(', ')}`);
  await page.click('#tab-analisis .segmented.levels:not(.sports) button:has-text("Baja")');
  const onlyLow = await page.$$eval('#tab-analisis .mrow', (rows) => rows.map((c) => c.className));
  check('el filtro por nivel muestra solo ese nivel', onlyLow.length > 0 && onlyLow.every((c) => c.includes('baja')), `${onlyLow.length} filas`);
  await page.click('#tab-analisis .segmented.levels:not(.sports) button:has-text("Todos")');
  const comboText = await page.$$eval('.card.combo .odds', (els) => els.map((e) => Number(e.textContent)));
  check('las combinadas alcanzan la cuota objetivo', comboText.every((o) => o >= 5), comboText.join(', ') || 'sin combinadas');
  await page.screenshot({ path: path.join(OUT, '2-analisis.png'), fullPage: true });
  await page.click('text=Copiar picks');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check('copia los picks como texto, por deporte y liga', / vs /.test(copied) && copied.includes('@') && /\((Alta|Moderada-alta|Moderada|Baja)\)/.test(copied) && copied.includes('⚽ Fútbol') && /\n— /.test(copied), copied.split('\n').slice(0, 5).join(' | '));

  // 3) Historial
  await page.click('.tabs button[data-tab="historial"]');
  await page.waitForSelector('.day');
  check('el historial guarda el día con picks pendientes', (await page.textContent('.day')).includes('pendientes'));
  check('avisa que se guarda solo en el navegador', (await page.textContent('#tab-historial .banner')).includes('solo en este navegador'));
  // Dos guardados a la vez del mismo archivo (p. ej. desde dos pestañas) no se pisan.
  const both = await page.evaluate(async () => {
    const st = await import(new URL('js/storage.js', location.href).href);
    const add = (k) => st.update('prueba/a-la-vez.json', async (v) => (await new Promise((r) => setTimeout(r, 20)), { ...(v || {}), [k]: true }), 'prueba');
    await Promise.all([add('a'), add('b')]);
    return st.read('prueba/a-la-vez.json');
  });
  check('en el navegador, dos guardados a la vez no se pisan', Boolean(both?.a && both?.b), JSON.stringify(both));

  // 4) Actualizar resultados (se adelanta el reloj para que los partidos hayan terminado)
  await page.evaluate(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + 36 * 3600000;
  });
  await page.click('text=Actualizar resultados');
  await page.waitForFunction(() => /Resultados:|No hay partidos|No se pudieron/.test(document.querySelector('#toast').textContent), null, { timeout: 60000 });
  const toast = await page.textContent('#toast');
  check('liquida las apuestas con los resultados', /Resultados: \d+ apuestas liquidadas/.test(toast), toast);
  await page.waitForTimeout(500);
  await page.click('.day-head');
  await page.click('#tab-historial .bet-filters button:text-is("Todos")'); // con las de nivel Baja
  await page.waitForSelector('.day-body .status-pill.won, .day-body .status-pill.lost', { state: 'attached' });
  const pills = await page.$$eval('.day-body .status-pill', (els) => els.map((e) => e.textContent));
  check('marca ganadas y perdidas', pills.includes('Ganada') && pills.includes('Perdida') && !pills.includes('Pendiente'), `${pills.length} apuestas`);
  // Detalle del día por deporte y liga, en bloques plegables con su resumen, con filtro por deporte.
  const [histSports, histLeagues] = await page.$$eval('.day-body > .hist-sport', (els) => [
    els.map((e) => e.querySelector(':scope > summary .grp-sport').textContent.trim()),
    [...els[0].querySelectorAll(':scope > .hist-league > summary .grp-league')].map((e) => e.textContent.trim()),
  ]);
  check('el detalle del día va por deporte y liga', histSports[0] === '⚽ Fútbol' && histSports.length >= 2 && histLeagues.length >= 2 && histLeagues.join('|') === [...histLeagues].sort((a, b) => a.localeCompare(b, 'es')).join('|'), `${histSports.join(', ')} · ${histLeagues.join(' / ')}`);
  const folds = await page.$$eval('.day-body > .hist-sport', (els) => els.map((e) => ({ open: e.open, stats: e.querySelector(':scope > summary .fold-stats').textContent, leagues: [...e.querySelectorAll('.hist-league')].map((l) => l.open) })));
  check(
    'el detalle del día va en bloques plegables, cerrados, con el resumen de cada uno',
    folds.length >= 2 && folds.every((f) => !f.open && /\d+ apuestas?/.test(f.stats) && /\d+\/\d+/.test(f.stats) && f.leagues.every((o) => !o)),
    JSON.stringify(folds).slice(0, 200),
  );
  // Básquet: dentro de cada partido, las de equipo y un bloque por jugador (sin repetir su nombre en cada apuesta).
  const players = await page.$$eval('.day-body > .hist-sport .hist-match .hist-player', (els) => els.map((e) => ({ name: e.querySelector('summary .fold-name').textContent, lines: [...e.querySelectorAll('li b')].map((b) => b.textContent) })));
  check('NBA: los jugadores agrupados dentro de su partido', players.length > 0 && players.every((p) => p.lines.length > 0 && p.lines.every((l) => !l.startsWith(`${p.name}:`))), JSON.stringify(players.slice(0, 2)));
  // Filtros de nivel y de resultado: con todos los niveles se ven más; "Ganadas", solo ganadas.
  const shownPicks = () => page.$$eval('.day-body > .hist-sport li', (els) => els.length);
  const allLevels = await shownPicks();
  await page.click('#tab-historial .bet-filters button:text-is("Sin Baja")');
  const noBaja = await shownPicks();
  await page.click('#tab-historial .bet-filters button:text-is("Ganadas")');
  const wonPills = await page.$$eval('.day-body > .hist-sport .status-pill', (els) => [...new Set(els.map((e) => e.textContent))]);
  await page.click('#tab-historial .bet-filters button:text-is("Todas")');
  check('el detalle del día se filtra por nivel (de entrada sin Baja) y por resultado', allLevels > noBaja && noBaja === (await shownPicks()) && wonPills.join() === 'Ganada', `todos ${allLevels} · sin Baja ${noBaja} · ganadas: ${wonPills.join(', ')}`);
  await page.click('#tab-historial .bet-filters button:text-is("Todos")');
  await page.click('#tab-historial .segmented.sports button:has-text("Béisbol")');
  const histBaseball = await page.$$eval('.day-body .grp-sport', (els) => [...new Set(els.map((e) => e.textContent.trim()))]);
  check('el detalle del día se filtra por deporte', histBaseball.join() === '⚾ Béisbol', histBaseball.join(', '));
  await page.screenshot({ path: path.join(OUT, '3e-historial-beisbol.png'), fullPage: false });
  await page.click('#tab-historial .segmented.sports button:has-text("Todos")');
  const table = await page.textContent('.panel table');
  check('calcula aciertos y ganancia por nivel', /%/.test(table), table.replace(/\s+/g, ' ').slice(0, 160));
  const netPanel = await page.textContent('.panel:has(h3:text-is("Redes especializadas"))');
  const netIds = ['Football_Goals_Model', 'Football_Corners_Model', 'Football_CornersH1_Model', 'Football_ShotsOnTarget_Model', 'Basketball_TotalsH1_Model', 'Basketball_PlayerPoints_Model', 'Basketball_PlayerPtsRebAst_Model', 'Baseball_Totals_Model'];
  check(
    'las redes especializadas: una por mercado, entrenadas en GitHub Actions (la página no reentrena)',
    netIds.every((id) => netPanel.includes(id)) && !netPanel.includes('Basketball_PlayerProps_Model') && !netPanel.includes('Basketball_PlayerSteals_Model') && /GitHub Actions/.test(netPanel) && !(await page.$('text=Reentrenar ahora')),
    netPanel.replace(/\s+/g, ' ').slice(0, 260),
  );
  const netRows = await page.$$eval('.nets-table tbody tr:not(.net-group)', (els) => els.length);
  const netGroups = await page.$$eval('.nets-table tr.net-group th', (els) => els.map((e) => e.firstChild.textContent.trim()));
  check('26 redes (18 de mercado y 8 de jugador), agrupadas', netRows === 26 && netGroups.join() === 'Fútbol,Básquet,Béisbol,Básquet: jugadores', `${netRows} redes · ${netGroups.join(', ')}`);
  await page.screenshot({ path: path.join(OUT, '3-historial.png'), fullPage: true });
  await page.click('.hist-section > summary:has-text("Redes neuronales")');
  await (await page.$('.nets-panel')).screenshot({ path: path.join(OUT, '3d-redes.png') });

  // 5) Análisis con red neuronal. Después del estadístico los partidos quedaron
  // desmarcados: se vuelven a marcar los mismos 11.
  const afterRun = await page.textContent('#sel-count');
  check('después de analizar, los partidos quedan desmarcados', afterRun.startsWith('0 '), afterRun);
  await page.click('.tabs button[data-tab="partidos"]');
  await page.click('.sport:has-text("Fútbol")');
  await page.waitForSelector('.league:has-text("Premier League")');
  await page.click('.league:has-text("Premier League") .league-head input');
  await page.click('.league:has-text("Liga 1") .league-head input');
  await page.click('.sport:has-text("Básquet")');
  await page.waitForSelector('.league:has-text("NBA")');
  await page.click('.league:has-text("NBA") .league-head input');
  await page.click('.sport:has-text("Béisbol")');
  await page.waitForSelector('.league:has-text("MLB")');
  await page.click('.league:has-text("MLB") .league-head input');
  await page.click('.sport:has-text("Fútbol")');
  check('se vuelven a marcar los 11', (await page.textContent('#sel-count')).startsWith('11 '), await page.textContent('#sel-count'));
  await page.click('#run-nn');
  await page.waitForSelector('#tab-analisis .summary h2:has-text("red neuronal")', { timeout: 60000 });
  const nnBanner = await page.textContent('#tab-analisis .summary .banner');
  check('el análisis con red neuronal explica el estado de las redes especializadas', /Redes especializadas que corrigen: \d+ de 26/.test(nnBanner), nnBanner.slice(0, 160));
  const nnSummary = await page.textContent('#tab-analisis .summary');
  check('el análisis ya no usa noticias', !/Noticias/.test(nnSummary), nnSummary.match(/Noticias[^A-Z]*/)?.[0] || '');
  const compare = await page.textContent('#tab-analisis .compare');
  check('compara el análisis estadístico con el de red neuronal', compare.includes('Estadístico') && compare.includes('Red neuronal') && /por separado/.test(compare), compare.replace(/\s+/g, ' ').slice(0, 200));
  await page.click('#tab-analisis .segmented button:has-text("Estadístico")');
  check('se puede volver a ver el análisis estadístico', (await page.textContent('#tab-analisis .summary h2')) === 'Análisis estadístico');
  await page.screenshot({ path: path.join(OUT, '3b-comparacion.png'), fullPage: false });
  await page.click('.tabs button[data-tab="historial"]');
  await page.waitForSelector('.day-line');
  const lines = await page.$$eval('.day-line b', (els) => els.map((e) => e.textContent));
  check('el historial sigue cada método por separado', lines.join(',') === 'Estadístico,Red neuronal', lines.join(', '));
  await page.waitForSelector('.day-body .method-tag'); // el día quedó abierto desde el paso 4
  await page.screenshot({ path: path.join(OUT, '3c-historial-metodos.png'), fullPage: true });
  const panels = await page.$$eval('#tab-historial .panel h3', (els) => els.map((e) => e.textContent));
  check('resultados por nivel de cada método', panels.includes('Análisis estadístico') && panels.includes('Análisis con red neuronal'), panels.join(', '));
  const tableOverflow = await page.evaluate(() => [...document.querySelectorAll('.panel')].some((p) => p.scrollWidth > p.clientWidth + 1));
  check('las tablas del historial caben en su panel', !tableOverflow);

  // 6) Celular
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('.tabs button[data-tab="analisis"]');
  await page.waitForSelector('#tab-analisis .segmented.levels');
  await page.screenshot({ path: path.join(OUT, '4-celular-analisis.png'), fullPage: false });
  const levelsFit = await page.evaluate(() => {
    const el = document.querySelector('#tab-analisis .segmented.levels');
    const r = el.getBoundingClientRect();
    return r.right <= window.innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
  });
  check('el filtro por nivel cabe en el celular', levelsFit);
  await (await page.$('#tab-analisis .segmented.levels')).screenshot({ path: path.join(OUT, '4b-celular-niveles.png') });
  const sportsFit = await page.$eval('#tab-analisis .segmented.sports', (el) => el.getBoundingClientRect().right <= window.innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1);
  check('el filtro por deporte cabe en el celular', sportsFit);
  await (await page.$('#tab-analisis .segmented.sports')).screenshot({ path: path.join(OUT, '4d-celular-deportes.png') });
  await page.$eval('#tab-analisis .league-group', (el) => el.scrollIntoView());
  await page.screenshot({ path: path.join(OUT, '4e-celular-partido.png'), fullPage: false });
  const analysisOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  // Lo que se sale, si algo se sale (para saber qué arreglar).
  const wide = await page.evaluate(() => [...document.querySelectorAll('#tab-analisis *, .topbar *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${e.className}`).join(', '));
  check('sin desplazamiento horizontal en el análisis (celular)', !analysisOverflow, wide);
  const switchFit = await page.$eval('#tab-analisis .segmented.wide', (el) => el.getBoundingClientRect().right <= window.innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1);
  check('los métodos caben en el celular', switchFit);
  await page.click('.tabs button[data-tab="historial"]');
  await page.waitForSelector('.nets-table');
  await (await page.$('.nets-panel')).screenshot({ path: path.join(OUT, '4c-celular-redes.png') });
  const netsFit = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth <= window.innerWidth + 1,
    tables: [...document.querySelectorAll('.nets-panel .table-wrap')].every((w) => w.scrollWidth <= w.clientWidth + 1),
    // Si algo se sale, cuál (el más externo de cada rama).
    out: [...document.querySelectorAll('#tab-historial *')]
      .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && !el.closest('.table-wrap'))
      .filter((el, _, all) => !all.includes(el.parentElement))
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}: ${el.textContent.trim().slice(0, 60)}`),
  }));
  check('las redes caben en el celular (sin desplazamiento horizontal)', netsFit.page && netsFit.tables, JSON.stringify(netsFit));
  await page.click('.tabs button[data-tab="partidos"]');
  await page.screenshot({ path: path.join(OUT, '5-celular-partidos.png'), fullPage: false });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('sin desplazamiento horizontal en celular', !overflow);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', path.join(ROOT, 'docs')], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errors = [];
  try {
    if (runs('principal')) await mainScenario(browser, errors);

    // 7) Sin extensión (celular): datos automáticos y token de GitHub en el navegador
    if (runs('celular')) await withoutExtension(browser, errors);

    // 7b) Selector: reglas de Core, elección en el análisis, pestaña y resultados
    if (runs('selector')) await selectorScenario(browser, errors);

    // 7c) Navegación, bloques al abrirse y panel del día
    if (runs('navegacion')) await navigationScenario(browser, errors);

    // 8) Extensión: pestañas de la página de un partido de Betano
    if (runs('betano')) await betanoTabs(browser);
  } finally {
    check('sin errores de JavaScript', errors.length === 0, errors.slice(0, 3).join(' | '));
    await browser.close();
    server.kill();
  }
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} comprobaciones correctas. Capturas en ${OUT}`);
  process.exitCode = failed.length ? 1 : 0;
})();
