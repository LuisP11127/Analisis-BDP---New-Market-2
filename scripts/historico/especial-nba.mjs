// Estado diario de los jugadores y equipos de la NBA para "Especial NBA" (sección del
// Selector): con las tres últimas temporadas de data/historico/nba escribe
// docs/data/modelo/especial-nba.json. Corre en el flujo "Archivo diario", después de
// descargar los partidos de la noche anterior.
import fs from 'node:fs/promises';
import { buildState } from '../../docs/js/analysis/especial-nba.js';

const DIR = 'data/historico/nba';
const OUT = 'docs/data/modelo/especial-nba.json';
const files = (await fs.readdir(DIR)).filter((f) => /^\d{4}\.json$/.test(f)).sort().slice(-3);
const games = [];
for (const f of files) games.push(...JSON.parse(await fs.readFile(`${DIR}/${f}`, 'utf8')).games);
const state = buildState(games);
await fs.writeFile(OUT, JSON.stringify(state));
console.log(`Especial NBA: ${Object.keys(state.jugadores).length} jugadores y ${Object.keys(state.equipos).length} equipos, hasta ${new Date(state.hasta * 1000).toISOString()}`);
