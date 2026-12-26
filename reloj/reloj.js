// Reloj de los proyectos de análisis (Worker de Cloudflare «reloj-analisis-bdp»): Analisis-BDP y New Market 2.
// GitHub retrasa horas los workflows programados («schedule») y se salta algunos, pero los que se lanzan a mano
// («workflow_dispatch») arrancan en segundos. Este Worker lanza cada workflow a su hora; el horario que cada uno tiene
// en GitHub queda de respaldo.
// Usa un solo Cron Trigger, porque el plan gratuito de Cloudflare permite 5 por cuenta:
// 0,30,41 0,3,6,8,9,12,15,18,21 * * * (UTC). Se activa a todas las horas de la tabla y en cada una lanza lo que toca.
// Si agregas una hora que la regla no cubre, hay que cambiar también la regla.
// Necesita el secreto GITHUB_TOKEN: una clave fine-grained de GitHub con acceso a los dos repositorios y el permiso
// Actions: Read and write.
const NOMBRE = "reloj-analisis-bdp";

// Horas de Lima (UTC-5 todo el año).
const TAREAS = [
  { repo: "LuisP11127/Analisis-BDP---New-Market-2", workflow: "archivo.yml", horas: ["03:41"] },
  // Cada 3 horas. La de la 1:30 ya encuentra terminada la noche de la NBA; la de las 4:30, el archivo diario.
  { repo: "LuisP11127/Analisis-BDP---New-Market-2", workflow: "pagina.yml", horas: ["01:30", "04:30", "07:30", "10:30", "13:30", "16:30", "19:30", "22:30"] },
  // Cada 3 horas, media hora antes que New Market 2: los dos leen las mismas fuentes.
  { repo: "LuisP11127/Analisis-BDP", workflow: "pagina.yml", horas: ["01:00", "04:00", "07:00", "10:00", "13:00", "16:00", "19:00", "22:00"] },
];

const RAMA = "main";
// Rama que no existe en ningún repositorio: pedir que se lance ahí no lanza nada y dice si la clave tiene permiso.
const RAMA_DE_PRUEBA = "comprobacion-de-acceso-no-existe";

// "HH:MM" en Lima.
const enLima = (ms) => new Date(Math.round(ms / 60000) * 60000 - 5 * 3600000).toISOString().slice(11, 16);

function pedir(env, { repo, workflow }, rama) {
  return fetch("https://api.github.com/repos/" + repo + "/actions/workflows/" + workflow + "/dispatches", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.GITHUB_TOKEN,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": NOMBRE,
    },
    body: JSON.stringify({ ref: rama }),
    signal: AbortSignal.timeout(20000),
  });
}

async function lanzar(env, tarea) {
  let ultimo = "";
  for (let intento = 1; intento <= 3; intento++) {
    if (intento > 1) await new Promise((listo) => setTimeout(listo, 20000));
    try {
      const r = await pedir(env, tarea, RAMA);
      if (r.ok) {
        console.log("Lanzado " + tarea.repo + " " + tarea.workflow);
        return;
      }
      ultimo = r.status + " " + (await r.text()).slice(0, 300);
      if (r.status < 500 && r.status !== 429) break;  // 401, 403, 404: la clave no sirve y reintentar no ayuda
    } catch (e) {
      ultimo = "sin respuesta de GitHub (" + e.message + ")";
    }
  }
  throw new Error("No se pudo lanzar " + tarea.repo + " " + tarea.workflow + ": " + ultimo);
}

// Si la clave puede lanzar cada workflow. La respuesta se guarda unos minutos para que abrir muchas veces la página de
// estado no gaste las peticiones de la clave.
let visto = null;
async function acceso(env) {
  if (visto && Date.now() - visto.cuando < 5 * 60000) return visto.acceso;
  const pares = await Promise.all(TAREAS.map(async (tarea) => {
    const nombre = tarea.repo.split("/")[1] + " " + tarea.workflow;
    try {
      const r = await pedir(env, tarea, RAMA_DE_PRUEBA);
      const texto = await r.text();
      if (r.status === 422 && texto.includes("No ref found")) return [nombre, "sí"];
      return [nombre, "no (" + r.status + "): la clave de GitHub no puede lanzar este workflow"];
    } catch (e) {
      return [nombre, "sin respuesta de GitHub"];
    }
  }));
  visto = { cuando: Date.now(), acceso: Object.fromEntries(pares) };
  return visto.acceso;
}

export default {
  async scheduled(evento, env, ctx) {
    const hora = enLima(evento.scheduledTime);
    const tocan = TAREAS.filter((tarea) => tarea.horas.includes(hora));
    if (!tocan.length) return;
    if (!env.GITHUB_TOKEN) throw new Error("Falta el secreto GITHUB_TOKEN");
    // Cada workflow por su lado: si falla uno, los otros se lanzan igual.
    const resultados = await Promise.allSettled(tocan.map((tarea) => lanzar(env, tarea)));
    const fallos = resultados.filter((r) => r.status === "rejected").map((r) => r.reason.message);
    if (fallos.length) throw new Error(fallos.join(" | "));
  },
  // Página de estado: no lanza nada; dice si la clave está puesta y si puede lanzar cada workflow.
  async fetch(peticion, env) {
    if (new URL(peticion.url).pathname !== "/") return new Response("No existe", { status: 404 });
    return Response.json({
      que_hace: "Lanza estos workflows de GitHub a su hora (hora de Lima).",
      horario: Object.fromEntries(TAREAS.map((t) => [t.repo.split("/")[1] + " " + t.workflow, t.horas.join(", ")])),
      clave_de_github: env.GITHUB_TOKEN ? "configurada" : "falta: añade el secreto GITHUB_TOKEN",
      acceso: env.GITHUB_TOKEN ? await acceso(env) : "sin clave",
    });
  },
};
