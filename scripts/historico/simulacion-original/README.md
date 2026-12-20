# Simulación del método del original

Reproduce el método estadístico de [LuisP11127/Analisis-BDP](https://github.com/LuisP11127/analisis-bdp)
(su propio `engine.js`, `models.js`, `simulate.js`, `players.js` y `picks.js`) con los mercados
del catálogo de este repositorio y las cuotas reales de Apuesta Total del archivo diario
(`data/historico/flashscore`), y lo compara con el método actual (`hitScore`/`levelOf` con `kp`).
No cambia nada de la página, del recolector ni de los flujos.

```
GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 https://github.com/LuisP11127/analisis-bdp /home/user/luisp11127/analisis-bdp
for s in football basketball baseball; do node scripts/historico/simulacion-original/simular.mjs $s; done   # ~7 min
node scripts/historico/simulacion-original/reporte.mjs > resultados.md
node scripts/historico/simulacion-original/por-deporte.mjs
node scripts/historico/simulacion-original/handicap-basquet.mjs      # hándicap de básquet sin modelo
node scripts/historico/simulacion-original/revision.mjs              # casos para revisar a mano
node scripts/historico/simulacion-original/revision-asiaticas.mjs    # líneas asiáticas y enteras de fútbol
```

`ORIG_JS` cambia la ruta del clon (`<clon>/docs/js/`) y `OUT` la carpeta de salida
(por defecto `.cache/simulacion-original/`). `resultados.md` tiene las tablas de la corrida del 20/12/2026.

- Historia de cada equipo: partidos del archivo anteriores al inicio (−3 h) y, en fútbol, los de
  ESPN y Sofascore de antes del 15/10 de los equipos que se pudieron unir (día, marcador y nombre).
  Se analiza un partido si cada equipo tiene 4 o más partidos anteriores.
- Props de jugador: solo NBA, con las fichas de ESPN (`data/historico/nba/2027.json`), últimos 12 partidos.
- No se reproduce: la red neuronal y sus noticias, el xG de Understat, las cuotas de Betano y los partes médicos.
- Ambos anotan del 1.er tiempo (`BTTS@h1`) queda fuera a pedido, aunque está en el catálogo.
- Liquidación: `settle` de este repositorio con `archiveResult`; se compara con `evaluate` del original.
