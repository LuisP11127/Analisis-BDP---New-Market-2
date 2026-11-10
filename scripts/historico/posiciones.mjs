// Completa el jugador de las apuestas de jugador ya guardadas en el historial
// (docs/data/historial/<fecha>.json): si era del local o de la visita, su equipo, su
// posición y si solía ser titular (pl: { side, team, pos, starter, starts }). Las
// apuestas nuevas lo traen del análisis; las de antes no lo tenían:
//  - el lado y el equipo salen de los factores del pick ("Jugador (Equipo): ...") o de
//    otra apuesta del mismo jugador ese día (history.dayPlayers); si no, del plantel;
//  - la posición (G, F o C), del plantel actual de su equipo en ESPN (NBA y WNBA; las
//    demás ligas quedan sin posición). Un traspasado sale con la de su equipo actual;
//  - titular o suplente, de los box scores de ESPN de los últimos 10 partidos de su
//    equipo antes de ese partido (titular si lo fue en al menos la mitad de los que
//    jugó), como lo calcula el análisis (espn.getPlayerLogs).
// Después rehace las listas de Core de esos días (docs/data/historial/core/<mes>.json).
// Corre una vez en el flujo "Posiciones de jugadores" (y se puede volver a correr: lo
// que ya tiene posición no se toca).
// Uso: node scripts/historico/posiciones.mjs [--prueba]   (--prueba: no escribe nada)
import fs from 'node:fs';
import path from 'node:path';
import { getPlayerLogs, leagueRosters, matchEspnTeam } from '../../extension/sources/espn.js';
import { CORE_FROM, coreEntry, corePath, dayPlayers, playerOf } from '../../docs/js/history.js';
import { isPlayerMarket } from '../../docs/js/analysis/picks.js';
import { basketballLeague, isPreseason, matchPlayer, positionOf } from '../../docs/js/analysis/players.js';

const DOCS = path.resolve('docs');
const DIR = path.join(DOCS, 'data/historial');
const dry = process.argv.includes('--prueba');
const log = (...a) => console.log(...a);

const rosters = new Map();
const rostersOf = (league) => {
  if (!rosters.has(league))
    rosters.set(
      league,
      leagueRosters(league).catch((e) => {
        log(`ESPN ${league}: sin planteles (${e.message})`);
        return [];
      }),
    );
  return rosters.get(league);
};

// Jugadores de los dos equipos de un partido con su rol habitual ({ home, away } o null),
// de los últimos 10 partidos de cada equipo antes de ese partido.
const logs = new Map();
const logsOf = (ev, league) => {
  if (!logs.has(ev.id))
    logs.set(
      ev.id,
      getPlayerLogs({ league, home: ev.home, away: ev.away, start: ev.start, n: 10, names: [], regular: !isPreseason(ev) }).catch((e) => {
        log(`ESPN ${ev.home} - ${ev.away}: sin últimos partidos (${e.message})`);
        return null;
      }),
    );
  return logs.get(ev.id);
};

// Todas las apuestas de un día (también las patas de las combinadas y los sorteos de
// Random Bets).
function allBets(day) {
  const out = [...(day.errores || []), ...(day.erroresGrid || []), ...(day.random || []).flatMap((r) => r.bets || [])];
  for (const a of day.analyses || []) {
    out.push(...(a.picks || []), ...(a.valuePicks || []));
    for (const k of [...(a.combos || []), ...(a.valueCombos || [])]) out.push(...(k.legs || []));
  }
  return out.filter((b) => b && b.sport === 'basketball' && isPlayerMarket(b.market));
}

const files = fs
  .readdirSync(DIR)
  .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
  .sort();
const core = {};
const count = { bets: 0, side: 0, pos: 0, starter: 0, days: 0 };
for (const f of files) {
  const file = path.join(DIR, f);
  const day = JSON.parse(fs.readFileSync(file, 'utf8'));
  const events = Object.assign({}, ...(day.analyses || []).map((a) => a.events || {}));
  const known = dayPlayers(day);
  let changed = false;
  for (const b of allBets(day)) {
    count.bets++;
    if (b.pl?.side && b.pl?.pos && b.pl?.starter != null) continue;
    const ev = events[b.eventId];
    if (!ev) continue;
    const name = playerOf(b.market);
    let { side = null, pos = null, starter = null, starts = null } = { ...(known(b) || {}), ...(b.pl || {}) };
    const league = basketballLeague(ev);
    if (league) {
      const all = await rostersOf(league);
      const teams = all.map((r) => r.team);
      const of = (teamName) => all.find((r) => r.team === matchEspnTeam(teamName, teams))?.players || [];
      const home = of(ev.home);
      const away = of(ev.away);
      if (!side) {
        const inHome = matchPlayer(name, home);
        const inAway = matchPlayer(name, away);
        side = inHome && !inAway ? 'home' : inAway && !inHome ? 'away' : null;
      }
      const own = side ? (side === 'home' ? home : away) : [];
      const p = matchPlayer(name, own) || matchPlayer(name, all.flatMap((r) => r.players));
      pos = pos || positionOf(p?.pos);
      if (side && starter == null) {
        const r = await logsOf(ev, league);
        const mine = matchPlayer(name, r?.[side]?.players || []);
        if (mine?.starts) ({ starter, starts } = mine);
      }
    }
    if (!side) continue;
    const pl = { side, team: side === 'home' ? ev.home : ev.away, ...(pos ? { pos } : {}), ...(starter != null ? { starter, ...(starts ? { starts } : {}) } : {}) };
    if (JSON.stringify(pl) === JSON.stringify(b.pl)) continue;
    if (!b.pl?.side) count.side++;
    if (pos && !b.pl?.pos) count.pos++;
    if (starter != null && b.pl?.starter == null) count.starter++;
    b.pl = pl;
    changed = true;
  }
  const date = f.slice(0, 10);
  if (changed) {
    count.days++;
    if (!dry) fs.writeFileSync(file, JSON.stringify(day));
  }
  if (date >= CORE_FROM) core[date] = coreEntry(day);
}

// Listas de Core de esos días (con el lado y la posición), un archivo por mes.
const months = new Map();
for (const [date, entry] of Object.entries(core)) {
  const m = date.slice(0, 7);
  if (!months.has(m)) months.set(m, {});
  months.get(m)[date] = entry;
}
for (const [month, entries] of months) {
  const file = path.join(DOCS, corePath(month));
  let old = { days: {} };
  try {
    old = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    // sin archivo de ese mes
  }
  const next = { ...old, days: { ...(old.days || {}), ...entries } };
  if (!dry) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next));
  }
}
log(`Apuestas de jugador: ${count.bets}; con lado nuevo: ${count.side}; con posición nueva: ${count.pos}; con titular o suplente nuevo: ${count.starter}; días cambiados: ${count.days}; listas de Core: ${Object.keys(core).length} días${dry ? ' (prueba: no se escribió nada)' : ''}`);
