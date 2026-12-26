# Análisis BDP

Página web para analizar partidos de fútbol, básquet y béisbol, encontrar las
mejores cuotas de Apuesta Total y Betano por nivel de confianza y llevar el
historial de resultados. Funciona en el **celular y en la PC**:
<https://analisis-bdp.marcaoficialf.workers.dev/> (detrás de Cloudflare Access: solo entran las personas
autorizadas).

- **Partidos**: fútbol, básquet y béisbol, agrupados por país y liga, con los
  países de la A a la Z (en cada país, la liga más importante primero). El pin 📌
  de cada liga la fija arriba (se recuerda en ese navegador). Marca ligas
  completas o partidos sueltos. Dos fuentes:
  - **Automático** (celular y PC, sin instalar nada): partidos de hoy y mañana de
    Flashscore con los mercados analizados de Apuesta Total, últimos partidos, H2H
    y estadísticas promedio de cada equipo (córners, tarjetas, tiros...) y xG de
    Understat/Flashscore. GitHub Actions los actualiza **cada 8 horas**. Los
    partidos con cuotas llevan la marca *cuotas*.
  - **Sofascore** (PC con la extensión): cualquier día, con forma, bajas y votos
    de Sofascore. Al analizar, la extensión suma las estadísticas de equipo de
    Sofascore **y** de Flashscore, todos los mercados de Betano (abre la página
    de cada partido) y los de Apuesta Total en vivo.
- **Datos** (entre Partidos y Análisis): todos los partidos de ayer, hoy y mañana
  con datos publicados, por liga (o solo los que tienen cuotas), con los botones
  *Ayer*, *Hoy* y *Mañana*. Los que ya empezaron o terminaron (y todos los de ayer)
  se ven como estaban antes de jugarse, con sus jugadores y las cuotas que tenían,
  para comparar con lo que pasó (la recolección guarda la última versión de cada
  partido por jugar en la caché `datos-previos`; ayer sale en `indice.json` → `past`
  y la pestaña Partidos sigue con hoy y mañana). Al tocar uno se ven
  sus números en **barras, como en bettingpros**: una barra por partido con su
  valor, la línea punteada (la de Apuesta Total o una elegida con − y +) y el
  promedio como línea continua; azul si pasó la línea, rojo si quedó por debajo y
  gris si quedó justo en ella. Arriba de cada gráfico, el promedio, la mediana y
  cuántas veces pasó la línea; debajo, la tabla con los partidos. Tocar una barra
  muestra su partido.
  - **Cada equipo**: sus últimos 5, 10 o 15 partidos, todos o solo el local de
    local y la visita de visita; del partido, a favor o en contra. Fútbol: goles,
    córners, tarjetas, remates, tiros al arco, córners del 1.er tiempo y faltas;
    básquet: puntos, rebotes, asistencias y triples (los totales de puntos salen
    desde la línea, hacia arriba o hacia abajo, para que se note la diferencia);
    béisbol: carreras.
  - **Enfrentamientos**: los últimos entre ambos (hasta 10, los que da
    Flashscore), quién ganó cada uno y la misma estadística en cada uno; y un
    resumen de los dos equipos (ganados, goles, más de 2.5, ambos marcan, córners
    y tarjetas a favor y en contra).
  - **Básquet, 1.er tiempo**: los puntos (con la línea del total del 1.er tiempo de la
    casa) y el hándicap (la diferencia) del 1.er tiempo de cada partido de los dos
    equipos, de los cuartos del resumen de Flashscore de cada partido.
  - **Jugadores del básquet**: en la NBA y la WNBA salen de ESPN (los 8 de cada
    equipo con más minutos en sus últimos 30 partidos, también en la pretemporada,
    con su registro de dos temporadas); en las demás ligas (Euroliga, ACB, LNB,
    Lega A, NBL, CBA...), de la tabla de estadísticas de jugadores de Flashscore de
    los últimos 15 partidos de cada equipo y de sus enfrentamientos (los 8 con más
    minutos; las tablas quedan en caché y se completan de a poco, con un tope de
    pedidos por actualización). Más los que ofrece la casa. Sus últimos 5, 10, 15 o
    20 partidos, los de local o de visita de sus últimos 20 (como juega hoy) o todos
    los que jugó contra el rival de hoy, en puntos, rebotes, asistencias y los combinados (P+R+A,
    P+R, P+A, R+A); tiros de campo, triples, de 2 y libres, anotados e intentados;
    robos, tapones, robos+tapones, pérdidas y minutos. Con la línea de la casa si
    la ofrece (si no, una cerca del promedio). En la NBA y la WNBA, el botón
    **Primer cuarto** muestra lo mismo solo en el 1.er cuarto de cada partido (de la
    jugada a jugada de ESPN; sin minutos ni líneas de la casa, que son del partido):
    la publicación lo calcula una vez por partido terminado y lo guarda en caché.
  - **Jugadores del fútbol**: de las estadísticas de jugadores de Flashscore de los
    últimos 15 partidos de cada equipo y de sus enfrentamientos, los 8 que más
    rematan de cada equipo (sin arqueros). Sus últimos 5, 10, 15 o 20 partidos o
    los que jugó contra el rival de hoy, en tiros al arco y remates totales; y
    goles, goles esperados (xG) y minutos. Las ligas menores no tienen esa tabla
    (en cada corrida, una liga cuyos primeros 3 partidos no la tienen no se sigue
    pidiendo); los partidos quedan en caché y se completan de a poco (hasta 1500
    partidos nuevos o 4 minutos por actualización).
  - **Abridores de la MLB**: sus últimas 5, 10 o 20 aperturas en ponches, hits
    y carreras limpias permitidos, bases por bolas y entradas lanzadas.
  - Cada partido es un archivo `data/fuente/datos/<id>.json` (unos 4 KB) que la
    página baja al tocarlo. Primero se arman los partidos con cuotas y después los
    demás; las estadísticas de cada partido (córners, tarjetas...) se piden a
    Flashscore de a poco y quedan en caché, así que en las primeras
    actualizaciones algunos partidos salen solo con el marcador y los que todavía
    no tienen archivo se completan en las siguientes (la lista dice cuántos
    faltan).
- **Errores de cuota** (después de Datos): tras lanzar el análisis (estadístico,
  red neuronal o ambos), la línea más pareja de cada casa frente a los datos del
  partido (los de la pestaña Datos). Si el promedio de los últimos 5, 10 o 15
  partidos de cada equipo (todos o local de local y visita de visita), o del
  jugador, queda lejos de la línea y lo confirma cuántas veces la pasaron, la opción
  que favorecen los datos aparece como error de cuota, con su cuota, la de la otra
  opción y la probabilidad del análisis. Ejemplo: promedio de 3.5 goles con la línea
  en 2.5 → "Más de 2.5". Los enfrentamientos entre ambos (los mismos últimos 5, 10
  o 15 de la pestaña Datos; en los de jugador, sus partidos contra el rival de hoy)
  tienen que decir lo mismo: si hay al menos 3 con esa estadística, su promedio
  también queda de ese lado de la línea y al menos la mitad la pasó hacia ese lado
  (si los dos equipos promedian 3.4 goles pero sus enfrentamientos 2.2, "Más de
  2.5" no es error). La tarjeta y el Historial muestran lo de los enfrentamientos.
  Qué tan lejos depende de cuánto varía cada mercado (la
  diferencia se mide en desviaciones de esos partidos: un gol pesa lo que varios
  puntos en el básquet) y de la exigencia elegida:
  - baja: 0.25 desviaciones y 55 % de los partidos de ese lado;
  - media (por defecto): 0.4 y 60 %;
  - alta: 0.6 y 70 %.
  Cubre los totales y los hándicaps (en el hándicap, lo que suele sacar cada equipo
  frente a la línea del local) y los Más/Menos de jugador; no ambos marcan, el
  ganador ni el 1.er tiempo del básquet. "Ver en Datos" abre el partido en Datos
  con esa estadística y esa línea. Solo partidos con datos publicados (hoy y
  mañana, de Flashscore).
  **Seguimiento:** los errores que hay al lanzar el análisis (con los partidos,
  local/visita y exigencia elegidos en la pestaña) se guardan en el historial del
  día, aparte de los métodos (son los mismos en el estadístico y en el de red
  neuronal), y se liquidan con los mismos resultados que los picks. En Historial,
  el panel "Errores de cuota" da resueltas, aciertos, ganancia y ROI (a 1 u cada
  uno), en total y por deporte, y cada día muestra los suyos. Si se vuelve a
  analizar un partido, sus errores pendientes se reemplazan por los nuevos.
- **Mercados analizados** (solo estos):
  - Fútbol: goles totales Más/Menos, ambos equipos anotan (en el partido y en el
    **primer tiempo**), **hándicap de goles** (el asiático, solo líneas .5: sin
    devolución), Más/Menos córners, **hándicap de córners** (el de dos
    opciones; el de tres, con empate, no), total de tarjetas, tiros al arco,
    remates totales y córners del primer tiempo (siempre el total del partido, no
    los de cada equipo). Ambos anotan en el primer tiempo: en Betano, "Ambos
    equipos anotan en el Primer tiempo" (pestañas Todo y Primer Tiempo); en
    Apuesta Total, "1ra Mitad - Ambos equipos anotan" (tipo QA2934). Hándicap de
    goles: "Hándicap asiático" de Apuesta Total (tipo HC0) y de Betano (pestaña
    Hándicaps).
  - Básquet: **ganador** (con prórroga: no hay empate), total de puntos, hándicap,
    hándicap y total de puntos del primer
    tiempo y los **Más/Menos de jugador** (puntos, rebotes, asistencias, robos,
    tapones, pérdidas, rebotes ofensivos y defensivos; triples, tiros de campo,
    tiros de 2 y tiros libres, anotados **e intentados**; y los combinados
    P+R+A, P+R, P+A, R+A y robos+tapones). Sus cuotas son de **Apuesta Total**
    (puntos, rebotes, asistencias, triples y sus combinados; también en el
    celular, sin la extensión) y de **Betano** (con la extensión, en la PC). Los
    intentados (tiros de campo, triples, de 2 y libres) solo si alguna casa los
    ofrece. Los últimos partidos de cada jugador salen de **ESPN** en la NBA y
    la WNBA (si con su equipo tiene menos de 10, p. ej. un traspasado o al
    comenzar la temporada, se completan con su registro de partidos, también
    los que jugó con otro equipo) y de **Sofascore** en las demás ligas.
    Primer tiempo: Apuesta Total publica sus líneas pocas horas antes del
    partido y la principal a veces es entera (88, +1): se usan sus líneas
    "extra" con .5 y, si solo hay enteras, la entera más pareja (si el
    resultado queda justo en la línea, se devuelve; la probabilidad es sin
    contar ese empate y la tarjeta lo avisa).
  - Béisbol: ganador, hándicap (run line) y total de carreras.
- **Una línea por mercado**: solo líneas .5 (sin enteras ni asiáticas, así solo
  hay dos resultados posibles y nunca devolución; la excepción es el 1.er tiempo
  del básquet sin .5) y, en cada casa por separado,
  la línea con **menos diferencia entre sus dos cuotas**. Ejemplo: Más 2.5 @1.75 /
  Menos 2.5 @1.80 (diferencia 0.05) gana a Más 3.5 @1.90 / Menos 3.5 @2.05
  (0.15). Si las dos casas eligen la misma línea, el pick muestra la mejor cuota.
- **Análisis estadístico** (datos de Sofascore y Flashscore, sin noticias): la
  probabilidad sale **solo de la estadística**, las cuotas no la cambian. Goles y
  ambos marcan: modelo de Poisson con la forma de los últimos 30 partidos de cada
  equipo (los más recientes pesan más), H2H y xG; béisbol: ver
  abajo (abridores);
  básquet: modelo de puntos (sin los partidos de la Summer League, que duran 40
  minutos); córners (total y hándicap), tarjetas y tiros:
  promedios de cada equipo (lo que hace y lo que le permite el rival); primer
  tiempo del básquet: partido
  simulado miles de veces. Hacen falta al menos 4 partidos con datos de cada
  equipo. Jugadores: sus últimos 10 partidos (los más recientes pesan más; al
  menos 5 jugados). Si figura como baja, no se analiza. La probabilidad que dan
  las cuotas se muestra solo como referencia. Prueba con las líneas reales de la
  NBA del archivo diario (`scripts/historico/prueba-jugadores.mjs`, 11/11/2026: 8 777
  líneas del 20/10 al 9/11, ajustado con la primera mitad y medido en la segunda):
  calibrado, el modelo queda en 0.6894 de pérdida frente a 0.6922 de la casa; calcular
  por minuto, sumar los minutos de los compañeros que no juegan, el rival por posición
  o las palizas no lo mejoró (la casa ya los tiene en la línea), así que no se usan.
- **Béisbol: gira en torno a los abridores.** Carreras esperadas de cada equipo
  con su ofensiva (últimos partidos, muy acercados a la media de la liga: en
  béisbol la forma reciente es casi ruido) frente al pitcheo del rival: su
  **abridor** en las entradas que suele lanzar (carreras por 9 entradas y FIP de
  sus últimas aperturas, de la API oficial de la MLB) y su **bullpen** en el resto
  (peor si lanzó mucho en los 3 días anteriores). **Contexto**: localía, estadio
  (carreras de local frente a visita), clima (temperatura y viento) y serie de
  playoffs; los **enfrentamientos** recientes entre ambos (últimos 2 años) se
  muestran y pesan poco. Binomial negativa (las carreras varían más que una
  Poisson) y entradas extra para el ganador, el total y el run line. Sin datos de
  abridores (Japón, Corea, ligas de invierno) se usa lo mismo sin el abridor.
  Los ajustes salen de una prueba retrospectiva con los 2176 partidos de la MLB
  2026 (abril a septiembre, cada partido solo con lo que se sabía antes de
  jugarse), revisada por periodos para no ajustarse a unos meses. Pérdida
  logarítmica (menos es mejor):

  | | Ganador | Total | Run line |
  |---|---|---|---|
  | Modelo anterior | 0.838 | 0.750 | 0.804 |
  | Siempre la frecuencia de la liga | 0.692 | 0.683 | 0.652 |
  | Sin abridores | 0.690 | 0.682 | 0.651 |
  | **Actual** | **0.684** | **0.673** | **0.645** |

  El ganador de un partido de béisbol es difícil de anticipar: la mejora sobre
  la frecuencia de la liga es chica (lo normal en este deporte) y viene sobre
  todo de los abridores; la ventaja frente a la casa suele ser pequeña.
- **Análisis con red neuronal**: **26 redes especializadas** y ninguna mezcla
  mercados (los córners del primer tiempo no aprenden de los del partido, ni los
  tiros al arco de los remates, ni los rebotes de un jugador de sus puntos):
  - Una por mercado de la lista (18): `Football_Goals_Model` (goles totales),
    `Football_BTTS_Model` (ambos anotan), `Football_BTTSH1_Model` (ambos anotan
    en el primer tiempo), `Football_Handicap_Model` (hándicap de goles),
    `Football_Corners_Model` (córners),
    `Football_CornersHandicap_Model` (hándicap de córners),
    `Football_Cards_Model` (tarjetas), `Football_ShotsOnTarget_Model` (tiros al
    arco), `Football_Shots_Model` (remates totales), `Football_CornersH1_Model`
    (córners del primer tiempo), `Basketball_Winner_Model` (ganador, con
    prórroga), `Basketball_Totals_Model` (total de puntos),
    `Basketball_Handicap_Model` (hándicap), `Basketball_HandicapH1_Model`
    (hándicap del primer tiempo), `Basketball_TotalsH1_Model` (total del primer
    tiempo), `Baseball_Winner_Model` (ganador), `Baseball_RunLine_Model`
    (run line) y `Baseball_Totals_Model` (total de carreras).
  - Una por estadística de los Más/Menos de jugador (8):
    `Basketball_PlayerPoints_Model` (puntos), `Basketball_PlayerRebounds_Model`
    (rebotes), `Basketball_PlayerAssists_Model` (asistencias),
    `Basketball_PlayerThreesMade_Model` (triples anotados),
    `Basketball_PlayerPtsRebAst_Model` (P+R+A), `Basketball_PlayerPtsReb_Model`
    (P+R), `Basketball_PlayerPtsAst_Model` (P+A) y `Basketball_PlayerRebAst_Model`
    (R+A). Las de triples intentados, tiros de campo (anotados e intentados),
    tiros de 2 y libres (anotados e intentados), robos, tapones, pérdidas,
    rebotes ofensivos y defensivos y robos + tapones se quitaron el 10/11/2026:
    la casa no ofrece esas líneas con cuotas reales (tenían 0 de las 200 que
    pide el examen). Esos Más/Menos se siguen analizando, con la probabilidad
    estadística.

  Cada una aprende solo de los resultados de su mercado (con los datos del
  partido y la distancia de la línea a lo esperado; las noticias de Flashscore,
  ESPN y FotMob se quitaron el 11/11/2026: casi ninguna red corregía y juntarlas
  tomaba tiempo en cada análisis) y corrige la probabilidad estadística solo cuando tiene 200
  resultados de su mercado y mejora en partidos que no usó para entrenar
  (validación en el tiempo: cada tramo reciente se predice con lo aprendido
  antes; la mejora debe ser de al menos 1 % y no explicarse por azar). Ese examen
  se hace **solo con apuestas de cuotas reales de la casa** (al menos 200): las
  filas históricas con línea simulada sirven para aprender, pero ganarle a una
  línea simulada no cuenta. Mientras no apruebe (las redes de hándicap de córners
  y de jugadores no tienen cuotas reales históricas), su mercado queda con la
  probabilidad estadística. Aprenden de la
  apuesta de cada mercado de cada partido (el lado más probable, también si no
  tiene valor o su probabilidad es muy alta); en las de jugador, hasta 8
  jugadores por partido en cada red. Como aprenden con el lado más probable,
  corrigen ese lado y el otro es lo que falta para 100 % (los dos lados de una
  línea nunca quedan por debajo de 50 % a la vez). Se reentrenan **los lunes,
  miércoles y viernes en GitHub Actions** (unos 36 minutos cada vez) con los resultados guardados y los partidos históricos (ver
  *Datos históricos*); la página solo lee `docs/data/modelo/redes.json`. El
  Historial muestra el estado de cada una, agrupadas por deporte.
- **Todos los mercados de cada partido con su nivel de confianza**, según la
  **nota de acierto** (la probabilidad de acertar según la cuota sin margen, el
  modelo y el lado de la apuesta): alta (≥ 63 %), moderada-alta (60–63 %),
  moderada (57,5–60 %) y **baja** (menos de 57,5 %), con la mejor cuota entre
  Apuesta Total y Betano. Con el historial desde el 18/10 (cuota ≥ 1.5), Alta
  acierta 65 % (unas 4 por día), Moderada-alta y Moderada 59 % y Baja 51 %; el
  ROI sigue negativo en todos los niveles. Cada mercado tiene su
  apuesta aunque no tenga valor o su cuota sea muy baja. **Con cuota menor a 1.5**
  la apuesta se muestra y se guarda **sin nivel** ("Sin nivel"), y no cuenta en
  ninguna estadística (niveles, resúmenes del Historial, Core, errores de cuota,
  Con valor y Random Bets), también las ya guardadas: aciertan mucho pero no ganan
  y suben los porcentajes (del 18/10 al 11/11, los picks de menos de 1.5 acertaron
  el 72.8 % con ROI −6 %). Si un mercado como el ganador o ambos anotan en el 1.er
  tiempo sale a 1.5 o más, lleva nivel y cuenta como cualquiera. Si no se pudo apostar,
  el partido lo muestra igual con el motivo (ninguna casa tiene línea .5, o
  faltan datos de los equipos). La pestaña Análisis muestra los partidos **por
  deporte y, dentro, por liga** (los de jugador aparte en su partido), con un
  filtro por nivel y otro por deporte; el detalle de cada día del Historial va
  en el mismo orden y también se filtra por deporte.
- **Combinadas** de cuota 5 o más (y 10 o más) en una misma casa, con la mayor
  probabilidad estimada posible y selecciones de cuota 1.5 o más.
- **Mercados sin calibrar**: hándicap de goles, ganador del básquet, hándicap de córners, córners del 1.er tiempo,
  remates, tiros al arco, los Más/Menos de jugador y el run line de la MLB solo se
  probaron con líneas simuladas (la media reciente: más fáciles de ganar que las
  de la casa), así que su probabilidad puede estar inflada. Se ven con la marca
  "sin calibrar" y no entran en "Con valor" ni en las combinadas (el nivel sale de
  la nota de acierto, que pesa sobre todo la cuota). **Se calibran solos** con 300 resultados con la
  línea real de Apuesta Total: los de todos los partidos con cuotas que guarda el
  archivo diario (no solo los analizados). Cada día, al llegar a 300, el flujo
  *Archivo diario* busca la calibración que menos pierde
  (`docs/data/modelo/calibracion.json`). Desde ahí la página la aplica y el
  mercado deja de ser "sin calibrar". El panel "Por tipo de mercado" del
  Historial dice cuántos van.
- **Recalibración semanal**: cada lunes se revisan también los mercados ya
  calibrados con los históricos. Si, con al menos 1000 resultados del archivo, una
  calibración nueva baja la pérdida 0.0005 o más, la página la usa; si no, queda la
  de siempre. Solo cambia la probabilidad del estadístico: la red neuronal sigue
  recibiendo la probabilidad con que se entrenó.
- **Valor y "Con valor"**: cada pick muestra su valor (probabilidad × cuota − 1;
  negativo: a la larga pierde). El filtro **Con valor** de la pestaña Análisis
  muestra, de cada mercado, la opción con más valor si llega al mínimo de ⚙ Ajustes
  (3 % de fábrica) y su cuota no pasa de 3 —puede ser el lado menos probable; del
  18/10 al 11/11 las de cuota mayor a 3 acertaron 33 de 209, ROI −25 %—, con lo que cree la casa (su
  probabilidad sin el margen), y las **combinadas con valor** de cada casa (con
  cualquier selección que tenga valor en esa casa, aunque en la lista quede el otro
  lado porque en la otra casa vale más). Se guarda con el análisis y se sigue **aparte** de los picks:
  en el Historial, cada método tiene las filas "Con valor (aparte)" y "Combinadas
  con valor", y cada día su lista, para ver si rinde mejor que los picks antes de
  cambiar cómo se eligen.
- **RN All** (una sola red para todos los mercados, del 12/11 al 18/12/2026) se quitó:
  aprobó su examen solo 12 días y, con cuota de 1.5 o más, acertó lo mismo que el
  estadístico (51,0 % frente a 51,1 % y 53,1 % frente a 53,0 %) con peor ROI. Sus
  análisis guardados siguen en los archivos de cada día, pero ya no se muestran ni
  cuentan en el Historial ni en Core.
- **Doble Análisis**: hace los dos (estadístico y red neuronal) con los
  mismos partidos (los datos se piden una sola vez). La pestaña Análisis los compara
  (picks por nivel, cuántos coinciden) y deja ver el detalle de cada uno; cada uno se
  guarda y se sigue por separado en el Historial y en Core.
- **Selector** (entre Análisis e Historial): al terminar un análisis individual o
  un Doble Análisis, elige de sus picks (todos los niveles, también Baja; sin "Con
  valor", combinadas, Ganador ni Ambos anotan en el 1.er tiempo) los de las ligas,
  tipos de mercado y lados que mejor o peor salieron en Core ("Por liga", todos los
  días y los tres deportes). Si el mercado de una liga tiene al menos 10 resueltas y
  67 % o más, se elige su lado con mayor % (aunque tenga menos de 10) y el otro si
  también llega; si el mercado no llega, se elige un lado que solo tenga 10
  resueltas y 67 % o más. Con 33 % o menos, lo mismo al revés: **Elegir inversa**
  (se muestra la apuesta original y acierta si la original pierde; se paga a la
  cuota del lado contrario en Apuesta Total al momento del análisis). Los % se
  comparan redondeados como se ven en Core. **Por línea**: de lo elegido en General,
  solo los picks de la línea de ese lado con mayor % (la de menor % en las inversas)
  en esa liga, sin mínimo; con empate no hay línea. Lo elegido aparece al final de la
  pestaña Análisis y se guarda en el día (`selector.general` y `selector.linea`);
  la pestaña Selector tiene las secciones por separado, con los totales de las
  elegidas tal cual y de las inversas aparte, las reglas de hoy y el historial por día.
  **Jugadores** (aparte, sin tocar General): con Core → Jugadores, solo picks, por
  jugador y estadística; si un lado (Más o Menos) tiene al menos 10 resueltas y 66 % o
  más, se elige ese lado solo en una línea más exigente que todas las de su historial
  (a Menos, igual o más alta que la más alta; a Más, igual o más baja que la más baja).
  Con 34 % o menos, "Elegir inversa": el pick de hoy de ese lado en una línea que
  favorezca al contrario. Una línea sola con 10 resueltas o más también vale, con esa
  línea de referencia. **Jugadores (últimos 5)**: lo mismo, si además cumplió lo que se
  apuesta en sus últimos 5 partidos con dato, con más peso los recientes (5, 4, 3, 2 y
  1): al menos 9 de 15. Al costado de cada apuesta van esos 5 valores. En las dos, las
  **destacadas** (triples, rebotes + asistencias y puntos + rebotes de básquet) van
  primero, con color y ★, y con sus aciertos aparte de las demás; el total las sigue
  contando una vez. Se eligieron con los resultados hasta el 22/12/2026, así que lo que
  sirve para medirlas es la línea "desde el 23/12" (`HIGHLIGHT_STATS` en `history.js`).
  **Calibradas NBA** (la primera sección; no usa las reglas de Core): hasta 10 apuestas
  por día de tapones, robos, robos + tapones, pérdidas y tiros libres (intentados y
  anotados) con cuota de Betano de 1.50 o más y probabilidad de 70 % o más, una por
  jugador en cada partido (`analysis/calibradas.js`). Son los mercados de jugador donde
  las cuotas de Betano más se alejan de lo que pasa; en puntos, rebotes y asistencias el
  modelo no le gana a la casa. Va en tres pasos: los minutos de cada jugador (sus
  partidos recientes, quién falta y quién vuelve, con el parte de lesionados de ESPN), la
  probabilidad de cada línea con esos minutos, su ritmo y el rival, y la calibración, que
  mezcla esa probabilidad con la de la cuota sin margen y con los minutos que la casa da
  por hechos según sus líneas de puntos, rebotes y asistencias. Los minutos y las
  probabilidades salen de árboles entrenados con las temporadas 2014-15 a 2025-26; los
  pesos de la mezcla, de las líneas de Betano ya resueltas de los últimos 45 días. Prueba
  del 14 al 23/12/2026 (5 219 líneas), eligiendo cada día con pesos ajustados sin ese
  día: 63 de 82 (77 %; el modelo esperaba 76 %) y ROI +23 %. Son 10 días: con otros
  partidos el acierto puede quedar entre 68 y 85 %. La tabla de la sección cuenta solo
  las apuestas que salieron en la página.
- **Historial**: cada análisis se guarda con sus picks y se sigue **por
  separado**: el botón *Actualizar resultados* los marca como ganados o
  perdidos (o medio ganados/perdidos en líneas asiáticas) y calcula aciertos,
  ganancia y ROI por nivel y de las combinadas para el análisis estadístico y
  para el de red neuronal: los tres niveles principales con su total ("Total sin
  Baja"), Baja aparte, el **total con Baja** (hoy Baja son casi todos los picks) y
  las combinadas. Cuenta solo desde la **versión actual del análisis**
  (calibrada con las líneas reales desde el 17 de octubre y, desde el 18, el fútbol
  con los últimos 30 partidos de cada equipo): las anteriores usaban
  otras líneas u otro modelo y no se mezclan; sus días se siguen viendo, con la
  marca "versión anterior", pero no suman en los resultados. Las apuestas de mercados que ya no se
  analizan (resultado, hándicap con empate... de la primera versión) se ven en su
  día pero no cuentan en ningún total. Se liquidan con el registro completo del partido (marcador por
  periodo, goles con minuto, tarjetas y estadísticas de Flashscore y Sofascore;
  las de jugador, con su estadística en el partido: ESPN o Sofascore; si no
  jugó, la apuesta queda nula). Si un mismo pick sale en dos análisis del mismo día
  y método, cuenta una sola vez; una apuesta cuyo dato no publica ninguna
  fuente queda nula a los 4 días. **Guardar desde varios dispositivos**: cada
  archivo se guarda solo si nadie lo cambió desde que se leyó; si otro
  dispositivo (o pestaña) guardó en el medio, se vuelve a leer y el cambio se
  aplica encima, así no se pierde nada.
  El **detalle de cada día** se ve de ocho maneras: *Ambos*, *Estadístico*,
  *Red neuronal*, **Nivel de confianza** (los picks del método elegido en una
  lista desplegable —Estadístico o Red neuronal—, de todos los deportes juntos:
  arriba, resueltas, aciertos, ganancia y ROI de Alta, Moderada-alta, Moderada y
  Baja en todos los días; en cada día, un bloque por nivel con sus apuestas),
  **Por tipo de mercado** (las apuestas del día de los dos
  métodos y los errores de cuota, una vez cada una, agrupadas por mercado —goles,
  ambos anotan, córners, tarjetas, cada estadística de jugador...— con los
  aciertos y la ganancia de cada tipo; arriba, los resultados de cada tipo en todos
  los días), **Errores de cuota** (las 18 combinaciones de lugar —Todos o Local /
  Visita—, partidos —últimos 5, 10 y 15— y exigencia —Baja, Media y Alta— que se
  guardan con cada análisis: con **listas desplegables** se elige el lugar, los
  partidos y la exigencia; arriba, una tabla de 3 × 3 del lugar elegido con
  aciertos, ganancia y ROI de cada combinación, marcada la de mejor ROI con al menos
  10 resueltos (tocar una casilla la elige), y en cada día su propia tabla de
  3 × 3 y un bloque por combinación elegida; empiezan con los análisis de esta
  versión)
  y **Random Bets** (solo los días con sorteos, con cada sorteo).
  Todo va en **bloques plegables** con el resumen de cada uno (apuestas, aciertos,
  pendientes y ganancia): la tabla del día por nivel, los errores de cuota, cada
  deporte, cada liga y cada partido (los botones **Desplegar todo** y **Plegar
  todo** de cada día los abren o cierran de una vez); en el básquet, dentro de cada partido, las
  apuestas de equipo y un bloque por **jugador**, con su equipo, si es local o
  visita, su **posición** (base/escolta G, alero/ala-pívot F o pívot C, la de
  ESPN en la NBA y la WNBA y la de Sofascore en las demás ligas) y si es
  **titular o suplente** (su rol habitual antes del partido: titular si lo fue en
  al menos la mitad de los que jugó de los últimos 10 de su equipo, del box score
  de ESPN o la alineación de Sofascore; p. ej. "Titular (9 de 10)"). Se guardan con
  cada apuesta de jugador (`pl: { side, team, pos, starter, starts }`); las
  apuestas de antes del 10/11 se completan con el flujo *Posiciones de jugadores*
  (`scripts/historico/posiciones.mjs`: el equipo, de los factores del pick; la
  posición, del plantel de ESPN; titular o suplente, de los box scores de ESPN de
  los 10 partidos anteriores de su equipo). En *Ambos* cada apuesta va una
  vez (la última de cada mercado de cada partido, la que cuenta en los
  resultados), con el nivel de cada método si no coinciden ("solo Est." o "solo
  Red" si la mandó uno). Arriba se filtra por **nivel** (de entrada *Sin Baja*;
  también *Todos* o *Solo Baja*) y por **resultado** (*Pendientes*, *Ganadas* o
  *Perdidas*).
- **Core**: suma todo lo guardado desde el 18/10, de un día o de todos los días
  juntos, con filtro por deporte. Si los métodos mandaron los dos lados del mismo partido,
  mercado y línea (por ejemplo Más 2.5 de la red neuronal y Menos 2.5 del estadístico), en los
  picks cuenta solo el lado al que le dieron más % (con el mismo %, los dos); "Con valor"
  y los errores de cuota se cuentan como siempre. El Historial no cambia. Seis secciones: *Aciertos por tipo de mercado*
  (todas las apuestas: picks de los dos métodos de todos los niveles, con valor y
  errores de cuota; sin combinadas ni Random Bets; si una apuesta salió en dos
  orígenes cuenta en cada uno), *Errores de cuota* (lugar Todos, cualquier
  combinación), *Con valor* y *Por liga* (todas las apuestas de la global, una fila
  por liga con apuestas, acertadas, falladas, %, cuota media, ganancia, ROI y
  pendientes; al tocar una liga se abren sus tipos de mercado y, debajo de cada uno,
  sus dos lados uno al costado del otro —Más y Menos, Sí y No, Local y Visita— con
  acertadas/resueltas y %, sin separar por línea) y *% de la apuesta*
  (calibración: el % que le dio el modelo a cada pick frente a lo que pasó, del
  estadístico, de la red neuronal o de los dos; en grupos de 5 puntos o de a uno;
  *General*, *Por tipo de mercado*, *Por lado* y *Por tipo de mercado y lado* (los dos
  lados de cada pareja en columnas, uno al lado del otro), *Cuota y
  ROI* con el % de la casa, *Gráfico* con la diagonal y *Modelo vs casa*, por cuántos
  puntos el modelo le da más o menos que la casa) y *Jugadores* (los Más/Menos de jugador de **todo el historial**, sin los filtros de las
  demás secciones: los de cada análisis del día —también si después se volvió a
  analizar—, con cualquier cuota y los errores de cuota de cualquier lugar; cada apuesta
  una vez en cada origen; de Picks, Con valor, Errores de cuota o Todos, con buscador y
  filtro de equipo y orden por apuestas, % o nombre: los jugadores agrupados por **equipo**
  —el de su apuesta más reciente—, cada equipo con su total a Más y a Menos; una ficha por
  jugador con su posición y liga y, debajo,
  *Por mercado* —cada tipo de mercado con apuestas, aciertos y % a Más, a Menos y en
  total—, *Por línea* —lo mismo en cada línea— o *Por línea y fecha* —cada línea con su
  acierto a Más y a Menos y debajo cada apuesta, con la fecha, el partido, lo que
  promediaba el jugador en sus últimos 10 partidos y el resultado en la columna del lado
  apostado—; se guardan en la lista de cada día como `pl`, con el equipo del jugador). Las tres primeras tienen *Por mercado y liga*, *Por lado* (los
  dos lados de cada mercado en columnas: Más/Menos, Sí/No, Local/Visita; cada liga
  con sus líneas debajo, en rangos si tiene más de 8, con un botón para separarlas);
  la global, además, *Por tipo de mercado*. Los errores de cuota
  tienen también *Repetidos en últimos 5, 10 y 15* y *Repetidos en Alta, Media y Baja* (desde el 23/10, cuando empezaron a
  guardarse todas las combinaciones). Columnas: resueltas, acierto, cuota media,
  ganancia, ROI y pendientes; en gris, las filas con menos de 10 resueltas. Para no
  leer cada día entero, al guardar o liquidar se escribe una lista corta del día en
  `data/historial/core/<mes>.json` (la página la rehace si falta;
  `node scripts/historico/core.mjs` las rehace todas).
- **Random Bets** (en Historial): eliges cuántas y el botón *Random Bets* las
  sortea entre todas las apuestas que mandó el análisis del día elegido arriba:
  los picks del estadístico y de la red neuronal (de todos los niveles; lo
  último de cada mercado si se volvió a analizar) y los errores de cuota. Solo
  las de partidos que todavía no empiezan y una vez cada una (si dos métodos
  mandaron la misma, cuenta una, con la mejor cuota y de dónde salió). Cada
  mercado de cada partido tiene la misma probabilidad de salir: se barajan con el
  generador criptográfico del navegador (`crypto.getRandomValues`, no
  `Math.random`) y, si los análisis mandaron dos opciones del mismo mercado (el
  otro lado u otra línea), sale una de ellas, al azar. Cada sorteo se guarda en el historial del día y se
  liquida como los picks; el panel "Random Bets" da resueltas, aciertos, ganancia
  y ROI (a 1 u cada una), en total, por tipo de sorteo y por deporte, y la pestaña
  *Random Bets* del detalle de cada día muestra los sorteos.
  **Sorteo de cada vista**: cada vista del detalle (Ambos, Estadístico, Red
  neuronal, Nivel de confianza, Por tipo de mercado y Errores de cuota) tiene
  su bloque *Sorteo de esta vista* con sus listas desplegables: nivel y deporte;
  en Nivel de confianza, del método elegido en la vista; en Por tipo de mercado, el tipo; en Errores de cuota, lugar, partidos
  (últimos 5, 10 o 15) y exigencia. Sortea igual que Random Bets, pero solo entre
  las apuestas por jugar del día que cumplen lo elegido, y se guarda con lo
  elegido ("Errores de cuota · Últimos 10 · Exigencia Media · Lugar: Todos"). Todos
  los sorteos se siguen en Random Bets; el general sigue como estaba.

Los niveles, la cuota mínima de las selecciones de las combinadas, las cuotas
objetivo de las combinadas, **cuáles
de los mercados analizados pueden salir como pick** (también los de jugador),
si se abre la página de cada partido en Betano y el token de GitHub se cambian
en **⚙ Ajustes**.

## Datos históricos y prueba retrospectiva

Para ajustar el análisis estadístico y entrenar las redes sin esperar meses de
resultados propios, `data/historico/` guarda partidos pasados (se descargan en
GitHub Actions con el flujo *Datos históricos*):

Todo va desde 2010 (unos 200 MB):

- **Fútbol** (ESPN, unos 17 000 partidos desde 2023-24): Premier League, LaLiga,
  Bundesliga, Serie A, Ligue 1, Portugal, Bélgica, MLS, Brasil, Noruega,
  Suecia, Liga 1 de Perú, Champions, Europa League, Conference League,
  Libertadores, Sudamericana, Liga de Naciones, Eurocopa, Copa América,
  Mundiales, eliminatorias y amistosos. Con córners, tarjetas, remates, tiros
  al arco, goles por tiempo y córners del 1.er tiempo. Más las cuotas de cierre
  de football-data.co.uk (desde 2010-11; hasta 2018-19 es el promedio previo
  al partido, no el cierre; también en 15 ligas de Sofascore: Championship,
  League One y Two, National League, Escocia, 2. Bundesliga, Serie B, LaLiga
  Hypermotion, Ligue 2, Eredivisie, Süper Lig y Grecia) y el xG de Understat
  (desde 2014-15). Lo que ESPN no trae (córners del
  1.er tiempo de Bélgica, Noruega, Suecia y Perú, estadísticas de la Liga 1 2024,
  de eliminatorias y amistosos...) se completa con Sofascore
  (`scripts/historico/completar.mjs`, desde una sesión con internet: Sofascore
  no responde a GitHub Actions); solo faltan algunos amistosos y eliminatorias
  que Sofascore tampoco tiene.
- **Fútbol, resto de ligas apostables** (Sofascore, unos 633 000 partidos de
  191 torneos desde 2010, en `data/historico/futbol/sofascore/`, más las
  temporadas 2010 a 2023 de las competiciones de ESPN): segundas y
  terceras divisiones (Championship, LaLiga Hypermotion, 2. Bundesliga, Serie
  B, Ligue 2...), Eredivisie, Süper Lig, Escocia, Austria, Suiza, Grecia,
  Dinamarca, Polonia, Chequia y el resto de Europa; Argentina, Colombia, Chile,
  Ecuador, Uruguay, Paraguay, Bolivia, Venezuela, Liga 2 de Perú, Série B y C y
  estaduales de Brasil; Liga MX, USL, Centroamérica; Japón, Corea, China,
  Arabia Saudí, Australia...; Egipto, Marruecos, Sudáfrica...; copas
  nacionales; ligas femeninas; Concacaf, AFC, CAF, Mundial de Clubes y
  amistosos de clubes (estos, desde 2023). Mismo formato que ESPN. Sofascore
  tiene estadísticas de las ligas principales desde 2010 y córners del 1.er
  tiempo desde 2015 más o menos; de las ligas chicas, en los años viejos, solo
  el resultado (277 000 partidos con córners, 162 000 con los del 1.er tiempo) (`scripts/historico/sofascore.mjs`, también desde
  una sesión con internet). `equipos.json` une 698 equipos de Sofascore con su
  id de ESPN para que, por ejemplo, un equipo de la Premier tenga en su
  historia también la FA Cup y la EFL Cup.
- **NBA** (ESPN, desde 2010-11, 16 temporadas): cuartos y estadísticas de
  cada jugador.
- **Euroliga y Liga ACB** (Sofascore, desde 2010-11, en `data/historico/basquet/`;
  `scripts/historico/basquet.mjs`): cuartos y, desde 2016-17 en la Euroliga y
  2021-22 en la ACB, estadísticas de cada jugador.
- **MLB** (statsapi, 2010 a 2026): abridores probables y sus aperturas.

Cada red usa sus 15 000 filas más recientes, así que cada entrenamiento
solo reproduce los últimos 3 años de fútbol, 2 de jugadores de la NBA y 8 de
los mercados de equipo de la NBA (cada partido se simula y más no entra en el
tiempo de GitHub Actions); la MLB usa todas las temporadas. Los años viejos
sirven para la historia de cada equipo (forma, enfrentamientos directos) y para
la prueba retrospectiva.

**Cada día** (flujo *Archivo diario*, `.github/workflows/archivo.yml`, a las 03:00
de Lima; si todo sale bien, los lunes, miércoles y viernes termina entrenando las
redes; a mano, con el flujo *Entrenar redes*):

- Se completan la MLB, la NBA y las ligas de ESPN con los partidos del día anterior
  (Sofascore no responde a GitHub Actions: sus ligas se siguen con el archivo de
  Flashscore).
- **Calibradas NBA** (`docs/data/modelo/calibradas.json`,
  `scripts/historico/calibradas.mjs`): lo que se sabe de cada jugador y equipo, los
  pesos de la mezcla con las líneas de Betano ya resueltas y la prueba de cada día sin
  verlo. El workflow **Página** los vuelve a calcular en cada publicación, sin guardarlos:
  desde las 3:30 el análisis ya cuenta los partidos de esa noche.
- **Archivo de Flashscore con las cuotas de Apuesta Total**
  (`data/historico/flashscore/<deporte>/<año>/<mes-día>.json`,
  `scripts/historico/archivo-diario.mjs`): los partidos terminados de fútbol,
  básquet y béisbol de las ligas que ofrece Apuesta Total, con el marcador, los
  tiempos (o cuartos), las estadísticas del fútbol (córners, también del 1.er
  tiempo, tarjetas, remates, tiros al arco, faltas, posesión, xG) y los jugadores
  del básquet con Más/Menos de jugador. Cada partido lleva **la línea y la cuota
  real de Apuesta Total** de todos sus mercados en la última publicación antes del
  inicio: cada publicación (cada 8 horas) las guarda en su caché
  (`scripts/historico/archivo.mjs`) y el archivo diario las junta con el resultado.
  Mismo formato que los históricos de ESPN y de la Euroliga (`k`: cuotas reales,
  `ka`: cuándo se leyeron). Se revisan los últimos 3 días: un partido que terminó
  tarde o cuyas estadísticas todavía no estaban se completa al día siguiente. Unos
  800 partidos con cuotas por día (unos 150–250 MB por año). Cada partido lleva
  también la **probabilidad del análisis estadístico** en esas líneas (`kp`): la
  publicación la calcula como la página, con los mismos datos, junto
  a la cuota. Con eso `scripts/historico/calibracion.mjs` calibra los mercados sin
  calibrar sin esperar los resultados de los análisis propios. La prueba
  retrospectiva y el entrenamiento de las redes todavía no leen el archivo: los
  equipos de Flashscore no tienen el id de los de ESPN y Sofascore.
  El archivo solo tiene Apuesta Total (Betano responde solo desde el Perú, con la
  extensión). Para comparar las dos casas, cada día del historial guarda también
  (`casas`) las cuotas de las dos en las líneas que ofrecen ambas, con sus dos lados,
  de los partidos analizados antes de empezar (la lectura más nueva de cada uno);
  `scripts/historico/casas.mjs` las cruza con los resultados del archivo.
  Fuera del archivo quedan las cuotas leídas con el partido ya en vivo en Apuesta
  Total y los partidos de fútbol sin los tiempos (no se sabe si hubo prórroga); un
  mercado que falta en la última lectura se queda con la cuota de la anterior
  (`kt`: su hora).
  Desde el 19/12/2026 cada partido de fútbol y básquet lleva también el
  **consenso de las otras casas** (`cs`, leído a la hora `csa`): la probabilidad
  sin margen de cada línea según la comparación de cuotas de Flashscore (Betsson,
  Caliente, bet365, 1xBet, Stake, DoradoBet…, sin Betano), de al menos 3 casas
  (`docs/js/analysis/consensus.js`). Y los de fútbol, el **árbitro** (`ref`, del
  feed de incidencias). Los dos se guardan para medir si ayudan (el consenso con
  la cuota de cierre; el árbitro, en las tarjetas) antes de usarlos en la nota.

Otras fuentes de fútbol revisadas (guardadas por si hacen falta; hoy no se usan
porque Sofascore, ESPN, football-data y Understat ya cubren lo mismo):

| Página | Qué tiene | Estado |
|---|---|---|
| [FotMob](https://www.fotmob.com/) | estadísticas y xG por partido | su API cambió; solo por la página |
| [WhoScored](https://www.whoscored.com/) | estadísticas de Opta por partido | bloquea los pedidos automáticos (403) |
| [FBref](https://fbref.com/) | estadísticas por temporada y partido | bloquea los pedidos automáticos (403) |
| [dataref](https://dataref.net/) | estadísticas de jugadores argentinos en el exterior | accesible; no aporta a los mercados |
| [Understat](https://understat.com/) | xG de las 5 grandes ligas desde 2014 | ya se usa |
| [Flashscore](https://www.flashscore.com/) | cuotas de varias casas por partido | se usa para las cuotas de NBA, MLB, Euroliga y ACB |
| [Oddspedia](https://oddspedia.com/) | cuotas por partido | bloquea los pedidos automáticos (403) |

`scripts/historico/repeticion/` analiza cada partido **con el mismo código de
la página y solo con lo que se sabía antes de que empezara** (últimos
partidos, estadísticas, enfrentamientos, xG, abridores) y lo liquida igual que
la página. Las cuotas son las reales del cierre donde las hay (`k` en cada
partido): en el fútbol, de Sofascore desde 2024-25 (goles en todas las líneas,
ambos anotan, tarjetas y córners; `scripts/historico/cuotas-sofascore.mjs`) y,
antes, Más/Menos 2.5 de football-data en 22 ligas; en la NBA, la MLB, la
Euroliga y la Liga ACB, de Flashscore (total, hándicap y ganador, y en el
básquet también el 1.er tiempo; promedio de las casas,
`scripts/historico/cuotas-flashscore.mjs`). En el resto, la línea la pone una
casa simulada con la media reciente y las variables de cuotas quedan fijas, para
que la red no aprenda de una cuota inventada.

Con esa prueba (pérdida logarítmica: menos es mejor; 0.693 es tirar una
moneda) se ajustó el análisis estadístico con los partidos hasta junio de
2025 y se comprobó con los posteriores:

| Mercado (prueba: jul 2025 – oct 2026) | Antes | Ahora |
|---|---|---|
| Fútbol: goles Más/Menos | 0.6900 | 0.6839 |
| Fútbol: ambos anotan | 0.6942 | 0.6865 |
| Fútbol: remates totales | 0.6935 | 0.6899 |
| Fútbol: tiros al arco | 0.6894 | 0.6877 |
| Fútbol: tarjetas | 0.6811 | 0.6802 |
| Fútbol: córners del 1.er tiempo | 0.6834 | 0.6824 |
| Fútbol: córners (total y hándicap) | sin cambios | |
| NBA: hándicap (temporada 2025-26) | 0.7055 | 0.6923 |
| NBA: total | 0.6923 | 0.6909 |
| NBA: jugadores | 0.6810 | 0.6782 |

- **Fútbol**: el modelo de goles se pasaba de seguro (decía 58 % y acertaba
  55 %) y ambos anotan era peor que la frecuencia fija; ahora se calibran. En
  los partidos con cuotas reales la casa al cierre sigue siendo mejor (0.666
  contra 0.682): la ventaja frente a la casa es chica. Con las ligas de
  Sofascore (61 000 partidos de prueba en vez de 7 000) los mismos ajustes
  siguen ganando a la frecuencia fija en todos los mercados (goles 0.6850
  contra 0.6875, ambos anotan 0.6863, córners 0.6839, tarjetas 0.6835).
- **Ambos anotan en el 1.er tiempo** (octubre de 2026): con los goles esperados
  del modelo y el 45 % de ellos en el 1.er tiempo, calibrado con los 470 000
  partidos hasta junio de 2025 que tienen el marcador de cada tiempo y probado con
  62 000 posteriores: 0.4939 contra 0.4976 de la frecuencia fija (ambos anotan en
  el 1.er tiempo en el 19 % de los partidos) y 0.4947 sin calibrar; gana en cada
  temporada. No hay cuotas reales de la casa de este mercado en los históricos,
  así que no se sabe cuánto gana frente a ella: queda sin calibrar.
- **Hándicap de goles** (octubre de 2026): con la línea de cierre real del
  hándicap asiático de football-data (21 600 partidos de las ligas con cuotas en
  que esa línea es .5; hasta junio de 2025 para ajustar, 7 900 posteriores para
  probar). El modelo de goles casi no sabe más que esa línea: sin calibrar se pasa
  de seguro (0.7391, peor que decir 50 %: 0.6935) y separar más a los equipos no
  ayuda. Calibrado (casi todo hacia el 50 %) queda en 0.6934; la casa, en 0.6921.
  Por eso sus picks salen en Baja: se siguen en el Historial y entrenan su red, que
  tiene filas con cuotas reales de la casa para aprobar si encuentra algo.
- **Ganador del básquet** (octubre de 2026, con prórroga): con la cuota real de
  cierre de la NBA, la Euroliga y la Liga ACB (11 000 partidos hasta junio de 2024
  para ajustar, 4 070 posteriores para probar). Con los desvíos amplios del modelo
  de puntos se quedaba corto; calibrado (más lejos del 50 %) queda en 0.6282, sin
  calibrar 0.6416, decir 50 % 0.6931 y la casa 0.5874. El favorito del modelo ganó
  el 64 % de las veces; el de la casa, el 68 %. Apostar donde el modelo veía valor
  perdió (ROI −6 %). Queda sin calibrar frente a los resultados propios hasta
  juntarlos, como el hándicap de goles.
- **NBA**: frente a una línea puesta con la media reciente el modelo casi no
  tiene ventaja, así que sus desvíos se ampliaron: ya no inventa ventajas.
- **MLB**: el modelo (ajustado con 2026) también gana a la frecuencia fija en
  los 40 000 partidos de 2010 a 2026 (ganador 0.6861 contra 0.6886, run line
  0.6700 contra 0.6721, total 0.6803 contra 0.6846) y está calibrado.

**Frente a las líneas reales de la casa** (las que usa la página: la más pareja
de cada mercado) el análisis se pasaba de seguro: una línea puesta con la media
reciente es fácil de ganar, la de la casa no. Se calibró con las cuotas reales de
2024-25 (fútbol) y 2023-2025 (básquet; MLB 2021-2024) y se comprobó con lo
posterior:

| Frente a la línea real (prueba posterior) | Antes | Calibrado | Casa al cierre |
|---|---|---|---|
| Fútbol: goles Más/Menos | 0.6941 | 0.6895 | 0.6812 |
| Fútbol: tarjetas | 0.7112 | 0.6890 | 0.6879 |
| Fútbol: córners | 0.6934 | 0.6906 | 0.6901 |
| Fútbol: ambos anotan | 0.6869 | sin cambio | 0.6805 |
| Básquet: total | 0.7078 | 0.6935 | 0.6931 |
| Básquet: hándicap | 0.7060 | 0.6925 | 0.6935 |
| Básquet: 1.er tiempo (total y hándicap) | 0.70 | 0.693 | 0.693 |
| MLB: total de carreras | 0.6979 | 0.6926 | 0.6912 |
| MLB: ganador | 0.6869 | sin cambio | 0.6781 |

- Antes, en tarjetas un 70–80 % acertaba 62 %, y en el básquet un 60 % acertaba
  50 %. Ahora las probabilidades son honestas, pero más cerca del 50 %: salen
  menos picks altos (en el básquet, casi ninguno en total y hándicap).
- Las líneas de la casa en el básquet y en el total de la MLB son muy eficientes:
  el modelo casi no tiene información que la casa no tenga. Donde hay algo es en
  el fútbol (goles, ambos anotan) y el ganador de la MLB, pero ahí la casa al
  cierre sigue siendo mejor.
- Las redes se entrenan ahora con esas cuotas reales (variables de cuotas de
  verdad, no fijas), así que pueden aprender cuándo la casa sabe más.

**Más datos históricos en el estadístico** (octubre de 2026; ajustado con jul 2023 -
jun 2025 y probado desde jul 2025, frente a la línea real más pareja, 32 800
partidos de prueba):

| Fútbol, frente a la línea real | Goles Más/Menos | Ambos anotan |
|---|---|---|
| Casa al cierre | 0.6812 | 0.6805 |
| Antes (últimos 10 partidos de cada equipo) | 0.6897 | 0.6863 |
| **Últimos 30 partidos** (más acercados a la media, los recientes pesan más) | **0.6875** | **0.6851** |
| Últimos 50 partidos | 0.6870 | 0.6847 |
| Referencia de la liga en el último año (en vez de la de los dos equipos) | 0.6900–0.6910 | 0.6866–0.6872 |
| Fuerza de los rivales de cada partido anterior | 0.6901–0.6922 | 0.6866–0.6883 |

- Con 30 partidos mejora en cada temporada por separado; con 50 apenas más (y los
  archivos de la página pesarían el doble), así que la página publica 30.
- La referencia de la liga (goles, ventaja de local, y también córners y tarjetas)
  y la fuerza de los rivales no mejoran frente a la línea de la casa: la línea ya
  trae el nivel de la liga. Frente a líneas simuladas sí mejoraban (tarjetas
  0.6852 → 0.6765), pero esas líneas no lo traen. Conviene volver a probarlo en los
  remates y los tiros al arco cuando el archivo diario tenga sus líneas reales.
- En el básquet más partidos no cambian nada (total y hándicap 0.693, como la casa).

```
NODE_USE_ENV_PROXY=1 node scripts/historico/sofascore.mjs          # actualiza las ligas de fútbol de Sofascore (sesión con internet)
NODE_USE_ENV_PROXY=1 node scripts/historico/basquet.mjs            # Euroliga y Liga ACB
NODE_USE_ENV_PROXY=1 node scripts/historico/cuotas-sofascore.mjs   # cuotas reales de Sofascore (fútbol, básquet)
NODE_USE_ENV_PROXY=1 node scripts/historico/cuotas-flashscore.mjs  # cuotas reales de Flashscore (NBA, MLB, Euroliga, ACB)
node scripts/historico/prueba.mjs [futbol] [nba] [mlb]   # prueba retrospectiva por mercado (nba: también Euroliga y ACB)
node scripts/historico/ajuste-futbol.mjs                 # busca los ajustes del fútbol
node scripts/historico/ajuste-nba.mjs                    # y los de la NBA
node scripts/historico/prueba-jugadores.mjs             # Más/Menos de jugador de la NBA con las líneas reales del archivo diario
node scripts/historico/entrenar.mjs                      # entrena las 26 redes (docs/data/modelo/redes.json)
node scripts/historico/archivo-diario.mjs [días]          # archivo de Flashscore con las cuotas de Apuesta Total (de la caché de la publicación)
node scripts/historico/calibracion.mjs                   # calibra los mercados sin calibrar con el archivo (docs/data/modelo/calibracion.json)
node scripts/historico/casas.mjs [--desde AAAA-MM-DD]   # Apuesta Total frente a Betano con los resultados del archivo (solo lee)
node scripts/historico/calibradas.mjs                    # datos del día y pesos de Calibradas NBA (docs/data/modelo/calibradas.json)
node scripts/historico/calibradas.mjs --matriz /tmp/cal  # una vez por temporada: variables para entrenar
python3 scripts/historico/calibradas-entrenar.py /tmp/cal 2026  # y los árboles (docs/data/modelo/calibradas-arboles.json); 2026: última temporada que entra
```

## Cómo se usa

1. Abre <https://analisis-bdp.marcaoficialf.workers.dev/> en el celular o en la PC.
2. Pega tu token de GitHub en **⚙ Ajustes** (una vez en cada dispositivo; ver
   abajo) para que el historial se guarde en el repositorio.
3. Marca partidos o ligas y pulsa **Análisis estadístico**, **Análisis red
   neuronal** o **Doble Análisis**. El botón **Empiezan en 3 h** marca los
   partidos de la lista que empiezan en las próximas 3 horas, para un segundo
   análisis con las bajas y alineaciones más claras. En el detalle de cada apuesta
   se ven, solo como referencia, el **consenso de las otras casas** (si hay al
   menos 3 en Flashscore) y, en los jugadores de la NBA y la WNBA, las **bajas de
   su equipo que jugaban** (con sus minutos). Ninguno de los dos cambia la
   probabilidad: con el archivo de la NBA, cuando falta alguien que jugaba sus
   compañeros producen más, pero la casa ya sube sus líneas y las apuestas que
   pasaban a Más por ese ajuste acertaban 48 %. Cada análisis se guarda solo en el historial y
   los partidos analizados se desmarcan; los que ya empezaron o terminaron también
   se desmarcan solos (no se pueden analizar).
4. Al día siguiente, en **Historial**, pulsa **Actualizar resultados**. Los
   partidos automáticos se liquidan con los resultados publicados (cada 8 horas);
   los de Sofascore necesitan la extensión.

### Guardar en GitHub

Sin token, el historial se guarda solo en ese navegador (y sus resultados no
entrenan la red hasta subirlos a GitHub). Con el token se guarda en `docs/data/`
del repositorio y lo ves igual en el celular y en la PC:

1. En GitHub: **Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token**. Acceso solo a este repositorio,
   permiso **Contents: Read and write**.
2. En la página: **⚙ Ajustes → Guardar el historial en GitHub** → pega el token →
   **Guardar y probar**. Repite en cada dispositivo.
3. Si ya tenías datos en el navegador, en Historial aparece el botón para
   subirlos.

El token se guarda solo en ese navegador (solo lo puede leer esta página: cada
dirección de `workers.dev` tiene su propio almacenamiento) y la página solo lo usa
para escribir archivos JSON dentro de `docs/data/`. Para quitarlo: **Olvidar
token**. Con el repositorio privado y la página detrás de Cloudflare Access, el
historial solo lo ven las personas autorizadas. En la PC también
puedes guardar el token en la extensión (clic en su ícono → Guardar en GitHub).

### Extensión (opcional, solo PC)

Sofascore y Betano solo responden desde tu navegador en Perú. Con la extensión
la página suma Sofascore (cualquier día) y Betano. Instrucciones en
[`extension/README.md`](extension/README.md).

## Publicar la página

La página se publica en **Cloudflare Workers** (solo archivos estáticos, entra en
el plan gratuito) y queda detrás de **Cloudflare Access**: solo entran las
personas autorizadas. El workflow **Página** (`.github/workflows/pagina.yml`)
copia `docs/`, le suma los datos automáticos y la sube con Wrangler
(`wrangler.jsonc`) cada 8 horas (3:30, 11:30 y 19:30 de Lima, las mismas de
Analisis-BDP) y cada vez que cambia la página en `main`; en ese caso, con los datos de la
última recolección si tienen menos de 6 horas (`scripts/datos-recientes.mjs`). La lanza el
**reloj** (ver abajo), porque GitHub atrasa las corridas programadas. Para publicar en el momento:
**Actions → Página → Run workflow**. Si Flashscore devuelve muchos menos partidos que la corrida
anterior (bloqueo, firma o formato nuevos) o falla con algún deporte de hoy o
mañana (aun después de un segundo intento), no se publica: queda la página
anterior y la corrida sale en rojo (GitHub avisa por correo). Si faltan cuotas de
Apuesta Total, se publica con un aviso. La página avisa cuando los datos tienen 9
horas o más.

Configuración (una vez):

1. En Cloudflare, crea un token de API de la cuenta con el rol **Admin** en
   **Workers** (la primera publicación crea el Worker; después bastaría Editor).
2. En GitHub: **Settings → Secrets and variables → Actions**. En *Secrets*,
   `CLOUDFLARE_API_TOKEN` con el token; en *Variables*, `CLOUDFLARE_ACCOUNT_ID`
   con el ID de la cuenta de Cloudflare. Sin esa variable el workflow no corre.
3. **Actions → Página → Run workflow**. El paso *Publicar en Cloudflare* muestra
   la dirección (`analisis-bdp.marcaoficialf.workers.dev`).
4. Access: activa Zero Trust en la cuenta (plan gratuito, hasta 50 usuarios) y,
   en **Workers & Pages → analisis-bdp → Access → Protect this Worker behind
   Access**, elige **All traffic** y la política **Cloudflare account** (solo los
   miembros de la cuenta).

### Reloj

GitHub atrasa horas los workflows programados, pero los que se lanzan a mano empiezan en
segundos. El Worker de Cloudflare `reloj-analisis-bdp` (`reloj/reloj.js`) los lanza a su
hora de Lima:

| Workflow | Horas |
|---|---|
| **Archivo diario** (y las redes, los lunes, miércoles y viernes) | 3:00 |
| **Página** | 3:30, 11:30 y 19:30 |
| **Página** del repositorio Analisis-BDP | 3:30, 11:30 y 19:30 |

El horario de cada workflow en GitHub queda de respaldo, una vez al día: el de **Página**
solo publica si pasaron 8 horas sin que publicaran ni el reloj ni un cambio en la página, y
el del **Archivo diario** solo corre si no se hizo en las últimas 20. Usa una sola regla de horario: el
plan gratuito de Cloudflare permite 5 por cuenta, así que si agregas una hora que la regla no
cubre hay que cambiarla en `reloj/wrangler.jsonc`. No se sube con la página:
`npx wrangler deploy -c reloj/wrangler.jsonc`.

Necesita el secreto `GITHUB_TOKEN` en ese Worker (**Settings → Variables and Secrets**): una
clave *fine-grained* de GitHub con acceso a los dos repositorios y el permiso **Actions: Read
and write**. `reloj-analisis-bdp.marcaoficialf.workers.dev` muestra el horario y si la clave
puede lanzar cada workflow; abrirla no lanza nada.

## Estructura

```
docs/                 página web (Cloudflare Workers)
  index.html, css/    interfaz
  js/app.js           une todo
  js/views/           pestañas Partidos, Datos, Errores de cuota, Análisis, Historial y Core (barras.js: gráfico de barras)
  js/analysis/        modelos, cuotas y línea más pareja, emparejamiento, picks, combinadas, red neuronal
    catalog.js        traduce los mercados de Betano y Apuesta Total a un formato común
    outcomes.js       liquida cualquier mercado con el registro del partido
    simulate.js       simula partidos (primer tiempo del básquet)
    stats.js          córners, tarjetas y tiros con los promedios de cada equipo
    players.js        Más/Menos de jugador: modelo, nombres y liquidación
    networks.js       redes especializadas (una por mercado y una por estadística de jugador)
    calibradas.js     Calibradas NBA (Selector): minutos, probabilidad y mezcla con la cuota de Betano
    records.js        registro del partido con datos de Flashscore y Sofascore
    teamstats.js      estadísticas promedio de cada equipo
  js/flashscore-link.js  partidos de Sofascore + datos de Flashscore (con la extensión)
  js/provider.js      lee los datos automáticos (data/fuente/)
  js/data-format.js   formato compacto de esos datos
  js/datos.js         cálculos de la pestaña Datos (últimos N, local/visita, línea, resumen)
  js/errores.js       cálculos de la pestaña Errores de cuota (línea de la casa frente a los datos)
  js/github.js        guardar en GitHub con el token del navegador
  js/history.js       guardar y liquidar resultados, filas de entrenamiento de la red
  data/               historial, filas de entrenamiento y redes especializadas
data/historico/       partidos históricos (fútbol, NBA, MLB) para la prueba y la red
  flashscore/         archivo diario: partidos terminados con las cuotas reales de Apuesta Total
extension/            extensión de Chrome (Sofascore, Betano) y conectores de las fuentes
scripts/              recolección de datos y prueba de las fuentes (GitHub Actions)
  historico/          descarga de partidos históricos, archivo diario, reproducción, ajustes y entrenamiento
tests/                pruebas unitarias y de punta a punta
wrangler.jsonc        publicación en Cloudflare Workers (workflow Página)
reloj/                Worker que lanza los workflows a su hora
```

## Pruebas

```
node --test tests/*.test.mjs                 # cálculo: modelos, cuotas, combinadas, red
node tests/e2e/run.cjs                       # página completa, con y sin extensión (requiere Playwright)
node scripts/collect-data.mjs site           # recolecta los datos automáticos en site/data/fuente/
```

Las probabilidades son estimaciones, no garantías. Apuesta solo lo que estés
dispuesto a perder.
