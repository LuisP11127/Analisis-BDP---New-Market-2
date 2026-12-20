# Simulación del método del original frente al actual (cuotas de Apuesta Total, cuota ≥ 1,50)

Datos: archivo diario del 15/10 al 18/12/2026. Las cuotas recién empiezan el 19/10, así que P1 tiene 27 días con cuotas, P2 20 y P3 14. Hay 26 640 partidos con cuotas (17 973 de fútbol, 8 246 de básquet y 421 de béisbol). El original pudo analizar 14 743, los que tenían 4 o más partidos previos de cada equipo, usando solo partidos anteriores al inicio. Cada apuesta es de 1 unidad. "Casa" es la probabilidad sin margen media de Apuesta Total en esas apuestas. Las devoluciones no cuentan como apuesta.

## Lo principal

1. **Con su código actual, el original no da ninguna Alta ni Moderada-alta con cuota ≥ 1,50.** La mezcla con el mercado tiene tope (TAU / W_MARKET) y además aplica `conservativeProb`. A cuota 1,50 la casa da unos 63 %, y el modelo solo puede mover eso unos pocos puntos, lejos del 70 % o del 80 %. Esto coincide con su historial de diciembre: 1 538 picks y ninguna Alta.
2. **Sus 220 Alta de octubre y noviembre venían de una versión sin ese tope.** En el historial, la probabilidad de esas apuestas estaba en mediana 37 puntos por encima de la del mercado. Un ejemplo: Coastal Carolina +41 ante Duke, con modelo 98 % y mercado 50 %; Duke ganó por 61. No pude confirmar en qué fecha cambió el código (el clon tiene un solo commit).
3. **El hándicap de básquet de esas Alta no era al visitante favorito.** Las 122 apuestas al visitante eran al visitante que **recibe** puntos, es decir, al no favorito (línea del local < 0). Las otras 22 eran al local que recibe puntos. No hubo ninguna al favorito que da puntos.
4. **Ningún método gana dinero en ningún nivel.** En todas las variantes el acierto queda a 0–3 puntos de la probabilidad de la casa y el ROI está entre −5 % y −10 %, que es más o menos el margen. El nivel sobre todo agrupa por cuota.

## Tablas por nivel (n · por día · acierto · casa · cuota · ROI)

**(a1) Original 80/70/60, rango 1.35–1.75.** Alta y Moderada-alta: 0 en los tres periodos.

| Nivel | P1 | P2 | P3 | Total |
|---|---|---|---|---|
| Moderada | 574 · 21,3 · 59,4 % · 59,3 % · 1,57 · −6,9 % | 880 · 44,0 · 60,7 % · 58,8 % · 1,57 · −5,0 % | 844 · 60,3 · 60,3 % · 58,7 % · 1,57 · −5,4 % | 2 298 · 60,2 % · −5,6 % |

**(a2) Original 80/70/60, sin rango.** Alta y Moderada-alta: 0.

| Nivel | P1 | P2 | P3 | Total |
|---|---|---|---|---|
| Moderada | 590 · 21,9 · 58,8 % · 59,0 % · 1,57 · −7,5 % | 895 · 44,8 · 60,4 % · 58,7 % · 1,57 · −5,3 % | 863 · 61,6 · 59,9 % · 58,6 % · 1,57 · −5,9 % | 2 348 · 59,8 % · −6,0 % |

**(b1) Original con los cortes 63/60/57,5, rango 1.35–1.75**

| Nivel | P1 | P2 | P3 | Total |
|---|---|---|---|---|
| Alta | 231 · 8,6 · 58,4 % · 61,0 % · 1,53 · −10,9 % | 292 · 14,6 · 64,0 % · 60,2 % · 1,53 · −2,1 % | 318 · 22,7 · 60,1 % · 60,2 % · 1,53 · −8,1 % | 841 · 61,0 % · −6,8 % |
| Mod-alta | 546 · 20,2 · 57,1 % · 58,6 % · 1,58 · −9,4 % | 691 · 34,5 · 58,3 % · 58,1 % · 1,58 · −7,7 % | 633 · 45,2 · 61,5 % · 58,0 % · 1,59 · −2,4 % | 1 870 · 59,0 % · −6,4 % |
| Moderada | 506 · 18,7 · 57,5 % · 56,3 % · 1,65 · −5,2 % | 618 · 30,9 · 55,0 % · 56,0 % · 1,65 · −9,5 % | 531 · 37,9 · 57,4 % · 56,2 % · 1,65 · −5,5 % | 1 655 · 56,6 % · −6,9 % |

(b2), sin rango: Alta 466 apuestas, 62,2 %, −5,1 % (P1 −10,4 %, P2 −2,4 %, P3 −3,1 %). Mod-alta 1 930, 58,7 %, −6,8 %. Moderada 2 227, 57,0 %, −4,9 %.

**(c) Método actual (hitScore/levelOf con kp y la cuota sin margen de k)**

| Nivel | P1 | P2 | P3 | Total |
|---|---|---|---|---|
| Alta | 581 · 21,5 · 61,4 % · 60,6 % · 1,53 · −6,1 % | 330 · 16,5 · 58,2 % · 60,8 % · 1,52 · −11,6 % | 205 · 14,6 · 60,0 % · 60,9 % · 1,52 · −8,7 % | 1 116 · 60,2 % · −8,2 % |
| Mod-alta | 3 043 · 112,7 · 59,1 % · 58,9 % · 1,56 · −8,0 % | 1 879 · 94,0 · 58,4 % · 58,9 % · 1,55 · −9,2 % | 1 240 · 88,6 · 61,5 % · 59,0 % · 1,55 · −4,5 % | 6 162 · 59,4 % · −7,7 % |
| Moderada | 4 017 · 148,8 · 57,5 % · 56,3 % · 1,61 · −7,2 % | 2 334 · 116,7 · 56,4 % · 56,5 % · 1,61 · −9,0 % | 1 575 · 112,5 · 57,1 % · 56,5 % · 1,61 · −8,0 % | 7 926 · 57,1 % · −7,9 % |
| Baja | 37 388 · 50,4 % · −8,7 % | 24 820 · 50,7 % · −8,1 % | 18 394 · 50,0 % · −9,4 % | 80 602 · 50,4 % · −8,7 % |

(c') El método actual, solo en los mismos 14 743 partidos que analizó el original: Alta 564 apuestas, 58,9 %, −10,4 % (P1 63,1 % y −3,6 %; P2 56,2 % y −14,6 %; P3 59,4 % y −9,7 %). Mod-alta 59,2 %, −7,9 %. Moderada 56,9 %, −8,2 %.

**(d) Original con el modelo crudo** (sin mezclar con el mercado; sirve como aproximación a la versión que dio las Alta del historial), 80/70/60, sin rango:

| Nivel | P1 | P2 | P3 | Total |
|---|---|---|---|---|
| Alta | 168 · 60,1 % · casa 53,9 % · 1,73 · +3,0 % | 304 · 53,0 % · 52,5 % · 1,77 · −6,9 % | 289 · 50,9 % · 52,5 % · 1,77 · −10,3 % | 761 · 53,7 % · −6,0 % |
| Mod-alta | 876 · 56,1 % · −2,7 % | 1 492 · 53,7 % · −7,2 % | 1 213 · 53,7 % · −6,8 % | 3 581 · 54,3 % · −6,0 % |
| Moderada | 1 847 · 52,8 % · −4,0 % | 3 953 · 52,1 % · −6,1 % | 3 382 · 51,9 % · −7,4 % | 9 182 · 52,2 % · −6,2 % |

Con el rango (d2), Alta da 67,3 % y +7,2 % en P1 (104 apuestas), pero en P2 baja a −14,5 % y en P3 a −13,9 %.

## Qué acierta más en cada nivel

- **Alta.** El original con los cortes de este repositorio: (b2) 62,2 % y (b1) 61,0 %. El actual da 60,2 %. Las diferencias frente a la casa son de +1,8, +0,6 y −0,5 puntos, todas dentro del ruido (con unas 800 apuestas, el error típico es de unos 1,7 puntos). El ROI menos malo es el de (b2), −5,1 %, contra −8,2 % del actual.
- **Moderada-alta.** Empate: actual 59,4 %, (b1) 59,0 %, (d2) 59,2 %. El original con 80/70/60 no da ninguna.
- **Moderada.** El original con 80/70/60, (a1), da 60,2 % y −5,6 %. El actual da 57,1 % y −7,9 %. La diferencia viene sobre todo de la cuota: 1,57 frente a 1,61.
- **¿Alguno se sostiene en los tres periodos?** No. Ninguna variante tiene ROI ≥ 0 en los tres periodos en ningún nivel. Lo único positivo es el modelo crudo en P1, y se da vuelta en P2 y P3.

## Por deporte (los tres niveles; detalle en resultados.md)

- **Fútbol.** El actual da Alta 60,0 % y −8,7 % (973 apuestas). (b1) da Alta 61,4 % y −6,1 %. El ROI del original en Moderada es −6,2 %. Por mercado, ambos anotan es el peor en las dos versiones: Alta del actual −8,9 % (665 apuestas) y de (b1) −14,1 %.
- **Básquet.** El actual da Alta 60,2 % y −6,8 % (133), con P2 en 50 % y −23,6 %. La caída de P2 está en los Menos de jugador de la NBA: 210 apuestas, 46 % de acierto contra 61 % en P1. Sin datos de lesiones en el archivo no puedo decir por qué. En (b1), el ganador de básquet da 66,7 % en Alta (27 apuestas) y el ganador en Moderada de (a2) da +4,5 % (113), pero son muestras chicas.
- **Béisbol.** Pocas apuestas (10–60 por nivel). No sirven para sacar conclusiones.

## Hándicap de básquet: visitante favorito y visitante que recibe puntos

Primero, sin modelo, en la línea principal de cada partido, con cuota ≥ 1,5 y líneas .5:

| Lado | P1 | P2 | P3 |
|---|---|---|---|
| Visita favorita, todas las ligas | 679 · 52,6 % · −1,7 % | 429 · 49,9 % · −6,4 % | 454 · 50,4 % · −5,4 % |
| Visita que recibe puntos, todas | 1 266 · 52,7 % · −1,1 % | 891 · 52,3 % · −1,6 % | 798 · 50,0 % · −6,2 % |
| Visita favorita, NCAA | 42 · 47,6 % · −9,6 % | 84 · 50,0 % · −5,0 % | 53 · 54,7 % · +4,3 % |
| Visita que recibe puntos, NCAA | 234 · 52,1 % · −1,0 % | 277 · 56,0 % · +6,4 % | 185 · 49,7 % · −5,5 % |
| Local favorito, todas | 1 266 · 47,3 % · −11,1 % | 891 · 47,7 % · −10,3 % | 798 · 50,0 % · −6,0 % |

Con el método:

- **Visitante favorito.** Casi no sale en ninguna variante (1 a 4 apuestas en total), así que no se puede evaluar.
- **Visitante que recibe puntos con el modelo crudo, Alta.** P1: 49 apuestas, +12,1 %. P2: 68, −3,4 %. P3: 77, −14,6 %. No se sostiene.
- **Lo mismo con el original actual (a1), Moderada.** P1 −6,7 %, P2 −6,5 %, P3 +7,4 % (135 apuestas en total).
- **NCAA.** El original casi no la analiza en P1, porque la temporada empezó el 3/11 y el archivo no tiene la anterior.

El único patrón que se repite es que el local pierde más que la visita: 5 a 10 puntos de ROI de diferencia en P1 y P2. Eso ya está en `HIT_SCORE.basketHome`.

## Comprobaciones

- **Liquidación.** El original (`evaluate`) y este repositorio (`settle` con `archiveResult`) dan exactamente lo mismo:
  - en 196 345 líneas de fútbol del archivo, incluidas las asiáticas (.25/.75) y las enteras;
  - en todas las apuestas de fútbol, básquet y béisbol, menos 337 props de NBA. En esas el archivo no trae la ficha del jugador y las liquidé con la de ESPN (210). Otras 127 quedaron sin liquidar porque el nombre no coincidió en ESPN.
  - En total quedaron 1 475 apuestas sin liquidar, 1 416 de ellas props de jugador, casi todas de ligas que no son la NBA.
- **Revisión a mano (16 casos):**
  - Fútbol:
    - OU 2,25 con 1-1: Más, media perdida.
    - OU 2,75 con 2-1: Más, media ganada.
    - OU 2 con 1-1: devolución.
    - HCP −0,25 con 2-2: local, media perdida.
    - HCP 0 con 2-2: devolución.
    - HCP −0,75 ganando 2-1: media ganada.
    - HCP −1 ganando 2-1: devolución.
    - Córners Menos 9,5 con 7 córners: ganada.
  - Básquet:
    - Total con prórroga, 70-76 en Menos 145,5: perdida, la prórroga cuenta.
    - Hándicap con prórroga, 123-127 en local +1,5: perdida.
    - Ganador NBA con prórroga, 127-125: visita perdida.
    - Total del 1.er tiempo con 77 exactos en la línea 77: devolución.
    - Hándicap del 1.er tiempo, 40-31 en local −6,5: ganada.
    - Cade Cunningham con 22 puntos en Más 24,5: perdida.
  - Béisbol: run line, 7-3 en visita +1,5: perdida.
  - Todos los casos están bien.
- **Prórroga en fútbol.** En el archivo no hay partidos con prórroga: los 26 248 tienen `st` FT y el marcador `g` siempre es la suma de los dos tiempos, o sea el resultado a los 90 minutos. No pude ver si los partidos que fueron a prórroga se quedaron fuera o se guardaron a los 90.
- **Dato dudoso.** Los córners del 1.er tiempo valen 0 en el 2,2 % de los partidos, cuando lo esperable sería alrededor del 1 %. En 27 de esos partidos hubo 8 o más córners en total. Probablemente es un dato que falta guardado como 0, sobre todo en Gales y San Marino. Afecta a muy pocas apuestas.
- **Diferencias entre periodos.** Son del tamaño del ruido: para unas 300 apuestas a cuota 1,5, el error típico del ROI es de unos 4 puntos. La excepción son los props Menos de la NBA en P2, explicados arriba. En P1 el original analiza menos partidos porque las cuotas empiezan el 19/10 y hay poca historia: solo 340 equipos de fútbol se pudieron unir con ESPN/Sofascore. P1 también incluye pocos partidos de la NCAA.
- **Lo que no se pudo reproducir:**
  - la red neuronal y sus noticias;
  - el xG de Understat;
  - las cuotas de Betano (el original elegía la mejor entre las dos casas);
  - los partes médicos de la NBA;
  - la historia de equipos anterior al 15/10 fuera de los 340 equipos de fútbol unidos.
- **Dos pedidos chocaban con el repositorio:**
  - `BTTS@h1` está en el catálogo de `picks.js`, pero lo dejé fuera como pediste.
  - El comentario de `picks.js` dice que Alta acierta 65 %, con unas 4 por día. Con `kp` y la cuota de `k` sale 60,2 % y 18 por día. La página usa además la calibración del archivo y el consenso de casas, y eso no lo reproduje.

## Qué valdría la pena llevar a este repositorio

Esto es opinión, a partir de las tablas:

- **Del original, como selector, nada.** Su probabilidad mezclada no da Alta con cuota ≥ 1,5, y la versión sin tope que sí las daba pierde en P2 y P3.
- **Su elección de una apuesta por partido y nivel**, la que tiene más valor esperado, reduce el volumen (Alta de 18 a 8–14 por día) y deja el ROI apenas menos malo (−5 % a −7 % frente a −8 %). No es una mejora clara. Si se quiere menos volumen, sirve.
- **Mostrar junto al acierto de cada nivel la probabilidad media de la casa** en esas mismas apuestas. Hoy el nivel acierta lo mismo que dice la cuota, y esa comparación lo deja a la vista sin depender del periodo.
- **No apostar al visitante (ni al favorito ni al que recibe puntos) en el hándicap de básquet como regla.** Ninguno de los dos aguanta los tres periodos.

Rama con los scripts y las tablas completas: `claude/simulacion-metodo-original`, carpeta `scripts/historico/simulacion-original/` (`resultados.md`). No toqué ni la página, ni el recolector, ni los flujos. No hice push a `main` ni abrí PR.
