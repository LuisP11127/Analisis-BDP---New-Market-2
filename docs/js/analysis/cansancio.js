// Cansancio en la NBA: días de descanso de cada equipo (de sus últimos partidos) y los
// partidos en que el local jugó el día anterior y la visita descansó 2 días o más.
// Prueba retrospectiva (octubre de 2026, líneas reales de la casa de 2018-19 a
// 2025-26, ~1.90 por lado): en esos partidos la casa no lo ajustaba del todo (Más del
// total 81 de 128, 63 %; hándicap de la visita 72 de 116, 62 %); en los demás casos de
// cansancio, sí. Son pocos partidos (unos 16 por temporada), así que no cambian los
// picks: se marcan en el análisis y esas dos apuestas se siguen en el Historial.
import { basketballLeague } from './players.js';

const DAY = 86400000;
export const FATIGUE_MIN_ODDS = 1.5; // sin cuotas bajas
// Las dos apuestas que se siguen: [mercado, selección].
export const FATIGUE_BETS = [
  ['OU', 'over'],
  ['HCP', 'away'],
];

// Días desde su último partido (1: jugó ayer), o null sin partidos anteriores.
export function restDays(last = [], start) {
  const prev = (last || []).map((m) => m?.start).filter((t) => Number.isFinite(t) && t < start - 3 * 3600000);
  return prev.length ? Math.round((start - Math.max(...prev)) / DAY) : null;
}

// { home, away, flag } de un partido de la NBA (null en las demás ligas). Con más de
// 7 días (inicio de temporada, parones) no se marca.
export function fatigueOf(ev, details) {
  if (basketballLeague(ev) !== 'nba') return null;
  const home = restDays(details?.lastHome, ev.start);
  const away = restDays(details?.lastAway, ev.start);
  return { home, away, flag: home === 1 && away >= 3 && away <= 7 };
}

// Las apuestas a seguir de un partido marcado, en la línea más pareja de Apuesta
// Total (lines: engine.baseCandidates), como los errores de cuota (se liquidan igual).
export function fatigueBets(ev, info, lines = [], rest) {
  const out = [];
  for (const [market, sel] of FATIGUE_BETS) {
    const o = lines.find((x) => x.source === 'apuestatotal' && x.market === market && x.sel === sel);
    if (!o || !(o.price >= FATIGUE_MIN_ODDS)) continue;
    out.push({
      key: `${market}|${sel}|${o.line ?? ''}`,
      eventId: ev.id,
      sport: ev.sport,
      start: ev.start,
      match: `${info.home} vs ${info.away}`,
      url: info.url || null,
      ...(info.fsId ? { fsId: info.fsId } : {}),
      market,
      sel,
      line: o.line,
      label: o.label,
      odds: o.price,
      source: o.source,
      rest: { home: rest.home, away: rest.away },
      status: 'pending',
    });
  }
  return out;
}

export const fatigueText = (rest) => `el local jugó ayer y la visita descansó ${rest.away - 1} ${rest.away - 1 === 1 ? 'día' : 'días'}`;
