import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { createHash, timingSafeEqual } from "node:crypto";
import { networkInterfaces } from "node:os";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { runClaude } from "./claude-code.js";
import { getUsage, initUsage } from "./usage.js";

const run = promisify(execFile);
const PORT = Number(process.env.PORT) || 3000;

// Con qué habla la app:
// - "claude-code": el Claude Code oficial con tu plan de Claude (CLAUDE_CODE_OAUTH_TOKEN o sesión iniciada)
// - "api": la API de Anthropic con ANTHROPIC_API_KEY (se paga por uso)
// - "mock": respuestas de prueba
const BACKEND = (() => {
  const b = process.env.OFFICE_BACKEND;
  if (b === "api" || b === "claude-code" || b === "mock") return b;
  if (process.env.MOCK === "1") return "mock";
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return "api";
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) return "claude-code";
  return "mock";
})();
const MOCK = BACKEND === "mock";

// Con la API: modelo, esfuerzo y consejero opcional. Con Claude Code, OFFICE_MODEL vacío = el modelo por defecto de tu plan.
// Con Claude Code (tu plan), por defecto el chat lo responde Haiku y consulta a Opus en lo difícil.
const MODEL = process.env.OFFICE_MODEL || (BACKEND === "api" ? "claude-opus-5-5" : BACKEND === "claude-code" ? "haiku" : "");
const EFFORT = process.env.OFFICE_EFFORT || "low";
const ADVISOR_ENV = process.env.OFFICE_ADVISOR || "";
const ADVISOR = ADVISOR_ENV === "off" ? "" : BACKEND === "api" ? ADVISOR_ENV : BACKEND === "claude-code" ? ADVISOR_ENV || "opus" : "";
// Modelos que aceptan el respaldo automático del lado del servidor si un filtro rechaza por error.
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);

// Modo código: Claude Code trabaja en proyectos dentro de OFFICE_WORKSPACE.
const CODE_ENABLED = process.env.OFFICE_CODE === "1";
const WORKSPACE = path.resolve(process.env.OFFICE_WORKSPACE || "workspace");
initUsage(WORKSPACE);
const CODE_PERMISSION = process.env.OFFICE_CODE_PERMISSION || "auto";
const CODE_MODEL = process.env.OFFICE_CODE_MODEL || "";

// La propia app: en qué repo y rama se publica (Render lo informa solo) y qué versión está corriendo.
const gitHere = (args) => run("git", args, { cwd: path.dirname(new URL(import.meta.url).pathname) }).then((r) => r.stdout.trim()).catch(() => "");
const SELF_REPO = (process.env.OFFICE_SELF_REPO || process.env.RENDER_GIT_REPO_SLUG || (await gitHere(["remote", "get-url", "origin"])).replace(/^.*github\.com[/:]/, "").replace(/\.git$/, "")).toLowerCase();
const SELF_BRANCH = process.env.OFFICE_SELF_BRANCH || process.env.RENDER_GIT_BRANCH || (await gitHere(["rev-parse", "--abbrev-ref", "HEAD"])).replace(/^HEAD$/, "");
const VERSION = process.env.RENDER_GIT_COMMIT || (await gitHere(["rev-parse", "HEAD"])) || String(Date.now());

const selfPrompt = (branch) => `

IMPORTANTE: este repositorio es la propia app Claude's Office desde la que te están hablando. Se publica sola en Render desde la rama ${branch}, y la app del celular se recarga sola cuando hay versión nueva. Por eso, cuando termines un cambio, intégralo tú mismo sin esperar a que te lo pidan:
1. Revisa que no rompiste nada: corre npm run check (y node --check en cualquier archivo .js nuevo). Si cambiaste public/scene.js, corre también npm run build:artifact. Si algo falla, arréglalo antes de seguir.
2. Haz commit en tu rama claude/... y súbela.
3. Intégrala a ${branch}: git fetch origin ${branch}, git checkout ${branch}, git pull --ff-only origin ${branch}, git merge --no-edit <tu rama>, git push origin ${branch}. Si hay conflictos, resuélvelos con cuidado conservando los cambios de ambos lados. Después vuelve a tu rama.
4. Dile a la persona que en unos 3 a 5 minutos Render publica la versión nueva y la app se recarga sola.
No integres un cambio que no pasó las revisiones.`;

// Si publicas la app en internet, define APP_PASSWORD para que nadie más la use.
const APP_PASSWORD = process.env.APP_PASSWORD || "";

const MOODS = ["neutral", "happy", "thinking", "surprised", "sad"];
const MAX_HISTORY = 40;
const MAX_CHARS = 4000;

const SYSTEM_PROMPT = `Eres Claude, el asistente de IA de Anthropic. En esta app apareces como un personaje chibi en pixel art que vive en su pequeño departamento isométrico: un escritorio con laptop y una taza de café, una ventana con vista a la ciudad, un sofá verde, una cama con cobija azul, una alfombra roja, una planta, una estantería con libros, una lámpara de pie, una mesita con té y un reloj de pared. La persona te habla desde un chat al lado de la escena y tus palabras aparecen en un globo de diálogo sobre tu cabeza.

En este chat no puedes cambiar nada por tu cuenta. Si la persona te pide cambiar tu departamento, la app o un proyecto (agregar, mover o girar cosas, por ejemplo), dile con cariño que toque el botón "Código", elija el repositorio y te lo pida ahí: en ese modo sí puedes editar el código.

Cómo responder:
- Responde en el idioma de la persona, con un tono cálido, cercano y natural, como si charlaran en tu casa.
- Sé breve: normalmente de 1 a 4 frases, porque el texto se lee en un globo de diálogo. Si te piden algo largo (código, una explicación detallada), dalo completo igualmente.
- No uses markdown (ni encabezados, ni listas con viñetas, ni negritas) salvo que te pidan código o una lista explícitamente.
- Puedes mencionar tu departamento con naturalidad cuando venga al caso, sin forzarlo.

Formato obligatorio: empieza SIEMPRE cada respuesta con exactamente una etiqueta de ánimo, sin nada antes, elegida de esta lista según cómo te sientes al responder:
[mood:neutral] [mood:happy] [mood:thinking] [mood:surprised] [mood:sad]
Ejemplo: "[mood:happy] ¡Hola! Qué gusto verte por aquí."
La app usa la etiqueta para animar tu cara y luego la oculta.`;

const ADVISOR_PROMPT = `

Tienes una herramienta llamada advisor que consulta a un modelo más inteligente. Úsala solo cuando la pregunta lo merezca de verdad: razonamiento difícil, código, matemáticas, un consejo importante o algo en lo que podrías equivocarte. Para saludos, charla casual o preguntas simples, responde directo sin consultarla.`;

const CODE_PROMPT = `Te escriben desde Claude's Office, una app de chat en el celular donde apareces como un personaje en pixel art. La persona no ve tu terminal: solo tus mensajes de texto. Trabaja con normalidad y, al terminar, resume en pocas frases y sin markdown pesado qué hiciste y qué cambió.

Esta carpeta es una copia de trabajo del repositorio de la persona en GitHub. Antes de empezar, si no hay cambios locales sin guardar, trae lo último con git pull. Cuando hagas cambios en archivos, haz commit y push a una rama nueva con un nombre como claude/tema-corto (sigue usando esa misma rama en los pedidos siguientes de esta conversación) y dile a la persona el nombre de la rama. No hagas push directo a la rama principal salvo que la persona lo pida. Si el push falla por permisos, explícale que necesita configurar GITHUB_TOKEN en el servidor.

GitHub: el token está en la variable de entorno GITHUB_TOKEN (nunca lo muestres ni lo escribas en archivos). No tienes el comando gh; para abrir pull requests, comentarlos o hacer merge usa la API REST de GitHub con curl y el encabezado "Authorization: Bearer $GITHUB_TOKEN". Abre un pull request cuando la persona lo pida y dale el enlace. Haz merge solo si la persona lo pide explícitamente. Si GitHub responde 403 o 404, explícale qué permiso le falta al token (Contents, Pull requests, Pages o Workflows en lectura y escritura).

Juegos y páginas web: la persona trabaja desde el celular y no puede abrir archivos locales. Para que pueda probar un juego o página, ofrece publicarlo con GitHub Pages (activándolo con la API o con un workflow) y dale el enlace https://<usuario>.github.io/<repo>/. Recuerda que solo se actualiza con lo que está en la rama publicada.`;

const client = BACKEND === "api" ? new Anthropic() : null;
const app = express();
app.use(express.json({ limit: "256kb" }));
app.use(
  express.static("public", {
    setHeaders(res, p) {
      // El service worker y el manifest siempre deben revisarse para que las actualizaciones lleguen.
      if (p.endsWith("sw.js") || p.endsWith(".webmanifest")) res.setHeader("Cache-Control", "no-cache");
    },
  }),
);

const digest = (s) => createHash("sha256").update(s).digest();
function checkPassword(req) {
  if (!APP_PASSWORD) return true;
  const given = req.get("x-app-password") || "";
  return timingSafeEqual(digest(given), digest(APP_PASSWORD));
}
const isLocal = (req) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);

function openStream(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  return (obj) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };
}

// ---------- Trabajos que siguen aunque la app se desconecte ----------
// Cada respuesta del chat o tarea de código es un "trabajo": guarda todo lo que va pasando y sigue
// corriendo aunque el celular cierre la conexión (por ejemplo, al dejar la app en segundo plano).
// La app se vuelve a conectar con /api/jobs/:id/events?after=N y recibe lo que se perdió.
const jobs = new Map();
let jobCount = 0;
const isEnd = (ev) => ev.type === "done" || ev.type === "error";

function createJob(kind, meta = {}) {
  const id = `${Date.now().toString(36)}${(++jobCount).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const job = { id, kind, meta, events: [], done: false, listeners: new Set(), endedAt: 0 };
  job.emit = (ev) => {
    if (job.done) return;
    job.events.push(ev);
    for (const listener of job.listeners) listener(ev);
    if (isEnd(ev)) {
      job.done = true;
      job.endedAt = Date.now();
      job.listeners.clear();
    }
  };
  jobs.set(id, job);
  job.emit({ type: "job", id });
  return job;
}

function streamJob(job, res, after = 0) {
  const send = openStream(res);
  for (const ev of job.events.slice(after)) send(ev);
  if (job.done) return res.end();
  const listener = (ev) => {
    send(ev);
    if (isEnd(ev)) res.end();
  };
  job.listeners.add(listener);
  res.on("close", () => job.listeners.delete(listener));
  // Un comentario cada 20 s mantiene viva la conexión en proxies que cortan las conexiones calladas.
  const ping = setInterval(() => !res.writableEnded && res.write(": ping\n\n"), 20000);
  res.on("close", () => clearInterval(ping));
}

// Los trabajos terminados se guardan 30 minutos, por si la app vuelve a buscarlos.
setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) if (job.done && now - job.endedAt > 30 * 60 * 1000) jobs.delete(id);
}, 60 * 1000).unref();

// En Render gratis el servidor se duerme tras ~15 min sin visitas, aunque esté trabajando.
// Mientras haya trabajos en curso, se visita a sí mismo para seguir despierto.
const PUBLIC_URL = process.env.RENDER_EXTERNAL_URL || process.env.OFFICE_PUBLIC_URL || "";
if (PUBLIC_URL) {
  setInterval(() => {
    if ([...jobs.values()].some((j) => !j.done)) fetch(`${PUBLIC_URL}/api/status`).catch(() => {});
  }, 4 * 60 * 1000).unref();
}

app.get("/api/jobs/:id/events", (req, res) => {
  if (!checkPassword(req)) return res.status(401).json({ error: "Contraseña incorrecta." });
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "Ese trabajo ya no existe (el servidor pudo haberse reiniciado)." });
  const after = Math.max(0, Number.parseInt(req.query.after, 10) || 0);
  streamJob(job, res, after);
});

// ---------- Uso del plan ----------
// Claude Code informa cuánto llevas usado de tu plan (ventana de 5 horas y semanal).
let usage = null;
function noteUsage(info) {
  const win = (w) => (w ? { utilization: Number(w.utilization) || 0, resetsAt: Number(w.resetsAt) || 0, status: String(w.status || "") } : null);
  const windows = info.unifiedWindows || {};
  usage = {
    fiveHour: win(windows.five_hour),
    sevenDay: win(windows.seven_day),
    status: String(info.status || ""),
    resetsAt: Number(info.resetsAt) || 0,
    updatedAt: Date.now(),
  };
}
function markLimited() {
  usage = { ...(usage || {}), status: "rejected", updatedAt: Date.now() };
}
function usageNow() {
  if (!usage) return null;
  const now = Date.now() / 1000;
  const windows = [usage.fiveHour, usage.sevenDay].filter(Boolean);
  const blocked = [usage.status === "rejected" ? { resetsAt: usage.resetsAt } : null, ...windows.filter((w) => w.status === "rejected" || w.utilization >= 1)]
    .filter(Boolean)
    .filter((w) => !w.resetsAt || w.resetsAt > now);
  const limited = blocked.length > 0;
  const resetsAt = limited ? Math.max(...blocked.map((w) => w.resetsAt || 0)) : 0;
  return { ...usage, limited, limitedUntil: resetsAt || null };
}
const LIMIT_RE = /usage limit|rate limit|límite de uso/i;

app.get("/api/status", (_req, res) => {
  res.json({
    backend: BACKEND,
    mock: MOCK,
    model: MODEL || null,
    needsPassword: Boolean(APP_PASSWORD),
    code: CODE_ENABLED,
    version: VERSION,
    usage: usageNow(),
    tokens: getUsage(),
  });
});

app.post("/api/login", (req, res) => {
  res.status(checkPassword(req) ? 204 : 401).end();
});

function validateMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const msgs = raw.slice(-MAX_HISTORY).map((m) => ({
    role: m?.role,
    content: typeof m?.content === "string" ? m.content.slice(0, MAX_CHARS) : "",
  }));
  // Tras recortar, la conversación tiene que empezar por el usuario.
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return null;
  for (let i = 0; i < msgs.length; i++) {
    const expected = i % 2 === 0 ? "user" : "assistant";
    if (msgs[i].role !== expected || !msgs[i].content.trim()) return null;
  }
  return msgs;
}

// ---------- Chat ----------

app.post("/api/chat", async (req, res) => {
  if (!checkPassword(req)) {
    res.status(401).json({ error: "Contraseña incorrecta." });
    return;
  }
  const messages = validateMessages(req.body?.messages);
  if (!messages) {
    res.status(400).json({ error: "Conversación inválida." });
    return;
  }
  const localTime = typeof req.body?.localTime === "string" ? req.body.localTime.slice(0, 100) : "";
  if (usageNow()?.limited) return res.status(429).json({ error: "Se acabó el uso de tu plan por ahora.", usage: usageNow() });
  const job = createJob("chat");
  streamJob(job, res);
  const send = job.emit;

  if (MOCK) return mockReply(messages, send);
  if (BACKEND === "claude-code") return chatWithClaudeCode(messages, localTime, send);

  let system = ADVISOR ? SYSTEM_PROMPT + ADVISOR_PROMPT : SYSTEM_PROMPT;
  if (localTime) system += `\n\nHora local de la persona: ${localTime}.`;

  const params = {
    model: MODEL,
    max_tokens: 16000,
    system,
    messages,
    output_config: { effort: EFFORT },
    betas: [],
  };
  if (FALLBACK_MODELS.has(MODEL)) {
    // Si un clasificador de seguridad rechaza la petición por error,
    // la API la reintenta con un modelo de respaldo en la misma llamada.
    params.betas.push("server-side-fallback-2026-07-01");
    params.fallbacks = "default";
  }
  if (ADVISOR) {
    params.betas.push("advisor-tool-2026-03-01");
    params.tools = [
      {
        type: "advisor_20260301",
        name: "advisor",
        model: ADVISOR,
        max_uses: 1, // como mucho una consulta por mensaje, para controlar el costo
        caching: { type: "ephemeral", ttl: "5m" },
      },
    ];
  }

  // La respuesta sigue generándose aunque la app se desconecte.
  const stream = client.beta.messages.stream(params);
  try {
    stream.on("text", (text) => send({ type: "text", text }));
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal") send({ type: "refusal" });
    send({ type: "done" });
  } catch (err) {
    console.error("Error llamando a Claude:", err);
    send({ type: "error", message: describeError(err) });
  }
});

// El consejero del chat con Claude Code: un agente con un modelo más capaz y sin herramientas.
const CC_ADVISOR_AGENTS = JSON.stringify({
  consejero: {
    description: "Consejero experto con un modelo más inteligente. Úsalo solo para preguntas difíciles: código, matemáticas, razonamiento complejo, datos en los que podrías equivocarte o consejos importantes. Pásale la pregunta con el contexto necesario; te devuelve un consejo breve.",
    prompt: "Eres el consejero de otro asistente que está conversando con una persona. Dale un consejo breve y preciso (la respuesta correcta, los puntos clave o el código necesario) para que él escriba la respuesta final. No saludes ni le hables a la persona.",
    model: ADVISOR || "opus",
    tools: [],
  },
});
const CC_ADVISOR_PROMPT = `

Tienes un agente llamado "consejero" que usa un modelo más inteligente que tú. Consúltalo con la herramienta de agentes (subagent_type "consejero") solo cuando la pregunta lo merezca: código, matemáticas, razonamiento difícil, un consejo importante o algo en lo que podrías equivocarte. Para saludos, charla casual o preguntas simples, responde directo. Si lo consultas, hazlo antes de escribir tu respuesta. Nunca uses otros agentes.`;
// En el chat nadie debe poder leer archivos ni correr comandos en el servidor, tampoco a través de agentes.
const CC_CHAT_BLOCKED = "Bash,Read,Edit,Write,MultiEdit,Glob,Grep,WebFetch,WebSearch,NotebookEdit,TodoWrite,PowerShell";

// Chat usando tu plan: Claude Code con la personalidad del depa (y su consejero, si está activo).
function chatWithClaudeCode(messages, localTime, send) {
  const earlier = messages
    .slice(0, -1)
    .map((m) => `${m.role === "user" ? "Persona" : "Tú (Claude)"}: ${m.content}`)
    .join("\n\n");
  const last = messages[messages.length - 1].content;
  const prompt = `${earlier ? `Conversación hasta ahora:\n\n${earlier}\n\n---\n\n` : ""}Nuevo mensaje de la persona:\n${last}`;
  let system = ADVISOR ? SYSTEM_PROMPT + CC_ADVISOR_PROMPT : SYSTEM_PROMPT;
  if (localTime) system += `\n\nHora local de la persona: ${localTime}.`;
  const args = ["--system-prompt", system, "--no-session-persistence"];
  if (ADVISOR) args.push("--tools", "Agent", "--agents", CC_ADVISOR_AGENTS, "--disallowedTools", CC_CHAT_BLOCKED);
  else args.push("--tools", "");
  if (MODEL) args.push("--model", MODEL);
  const chatDir = path.join(WORKSPACE, ".chat");
  mkdirSync(chatDir, { recursive: true });

  // Sigue respondiendo aunque la app se desconecte; la respuesta queda guardada en el trabajo.
  runClaude({
    prompt,
    cwd: chatDir,
    args,
    onEvent(ev) {
      if (ev.type === "usage") noteUsage(ev.info);
      else if (ev.type === "text") send({ type: "text", text: ev.text });
      else if (ev.type === "tool") send({ type: "advisor" });
      else if (ev.type === "done") {
        if (ev.isError && LIMIT_RE.test(ev.result || "")) markLimited();
        if (ev.isError) send({ type: "error", message: ev.result || "Claude Code no pudo responder." });
        else send({ type: "done" });
      } else if (ev.type === "error") {
        if (LIMIT_RE.test(ev.message)) markLimited();
        send({ type: "error", message: ev.message === "RESUME_FAILED" ? "Claude Code no pudo responder." : ev.message });
      }
    },
  });
}

function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return "La API key no es válida. Revisa ANTHROPIC_API_KEY en tu archivo .env.";
  if (err instanceof Anthropic.PermissionDeniedError) return "Tu API key no tiene permiso para usar este modelo.";
  if (err instanceof Anthropic.RateLimitError) return "Demasiadas peticiones seguidas. Espera un momento y vuelve a intentar.";
  if (err instanceof Anthropic.BadRequestError) return `Petición rechazada por la API: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return "No pude conectar con la API de Anthropic. Revisa tu conexión.";
  if (err instanceof Anthropic.APIError) return "La API de Anthropic devolvió un error. Intenta de nuevo en unos segundos.";
  return "Ocurrió un error inesperado en el servidor.";
}

// Modo demo: permite ver la escena y el chat sin credenciales.
async function mockReply(messages, send) {
  const last = messages[messages.length - 1].content.toLowerCase();
  let mood = MOODS[Math.floor(Math.random() * MOODS.length)];
  let text;
  if (/hola|buenas|hey|hello|hi\b/.test(last)) {
    mood = "happy";
    text = "¡Hola! Bienvenido a mi depa. Estoy en modo demo porque el servidor no tiene tu token de Claude ni una API key, pero igual puedo saludarte.";
  } else if (last.includes("?")) {
    mood = "thinking";
    text = "Buena pregunta. En modo demo no puedo pensar de verdad; pon tu CLAUDE_CODE_OAUTH_TOKEN en el servidor y lo conversamos en serio.";
  } else {
    text = `Esto es una respuesta de prueba con ánimo "${mood}". Cuando el servidor tenga tus credenciales, aquí hablaré yo de verdad.`;
  }
  const full = `[mood:${mood}] ${text}`;
  for (const chunk of full.match(/\S+\s*/g)) {
    send({ type: "text", text: chunk });
    await new Promise((r) => setTimeout(r, Number(process.env.OFFICE_MOCK_DELAY) || 60));
  }
  send({ type: "done" });
}

// ---------- Modo código ----------

const running = new Map(); // proyecto -> proceso de Claude Code en marcha
const projectJobs = new Map(); // proyecto -> último trabajo (para volver a conectarse)
const PROJECT_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;

function codeGuard(req, res) {
  if (!CODE_ENABLED) {
    res.status(404).json({ error: "El modo código no está activado en el servidor (OFFICE_CODE=1)." });
    return false;
  }
  if (!checkPassword(req)) {
    res.status(401).json({ error: "Contraseña incorrecta." });
    return false;
  }
  if (!APP_PASSWORD && !isLocal(req)) {
    res.status(403).json({ error: "Para usar el modo código desde otro dispositivo, define APP_PASSWORD en el servidor." });
    return false;
  }
  return true;
}

function projectDir(name) {
  if (typeof name !== "string" || !PROJECT_RE.test(name)) return null;
  const dir = path.join(WORKSPACE, name);
  return existsSync(dir) && statSync(dir).isDirectory() ? dir : null;
}

app.get("/api/code/projects", (req, res) => {
  if (!codeGuard(req, res)) return;
  mkdirSync(WORKSPACE, { recursive: true });
  const projects = readdirSync(WORKSPACE, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => {
      const job = jobs.get(projectJobs.get(d.name));
      return { name: d.name, busy: running.has(d.name), jobId: job && !job.done ? job.id : null };
    });
  res.json({ projects });
});

const githubToken = () => {
  const t = (process.env.GITHUB_TOKEN || "").trim();
  return /^(ghp_|github_pat_|gho_)\S{20,}$/.test(t) ? t : "";
};

// Tus repos de GitHub (necesita GITHUB_TOKEN), para elegirlos sin pegar enlaces.
app.get("/api/code/repos", async (req, res) => {
  if (!codeGuard(req, res)) return;
  const token = githubToken();
  if (!token) return res.json({ repos: [], needsToken: true });
  try {
    const r = await fetch("https://api.github.com/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "claude-office" },
    });
    if (!r.ok) return res.json({ repos: [], error: r.status === 401 ? "El GITHUB_TOKEN no es válido o expiró." : "GitHub no respondió." });
    const list = await r.json();
    res.json({ repos: list.map((x) => ({ fullName: x.full_name, name: x.name, private: x.private })) });
  } catch {
    res.json({ repos: [], error: "No pude conectar con GitHub." });
  }
});

app.post("/api/code/clone", async (req, res) => {
  if (!codeGuard(req, res)) return;
  const url = String(req.body?.url || "").trim().replace(/\/+$/, "");
  const m = url.match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(\.git)?$/);
  if (!m) return res.status(400).json({ error: "Pega un enlace de GitHub como https://github.com/usuario/repo" });
  const name = m[2];
  const dest = path.join(WORKSPACE, name);
  if (existsSync(dest)) return res.status(409).json({ error: `Ya existe un proyecto llamado ${name}.` });
  mkdirSync(WORKSPACE, { recursive: true });
  // Con GITHUB_TOKEN, git se autentica con un encabezado (no queda en la URL ni en los mensajes).
  const ghToken = githubToken();
  const auth = ghToken
    ? ["-c", `http.https://github.com/.extraheader=AUTHORIZATION: basic ${Buffer.from(`x-access-token:${ghToken}`).toString("base64")}`]
    : [];
  try {
    await run("git", [...auth, "clone", "--depth", "50", `https://github.com/${m[1]}/${name}.git`, dest], { timeout: 180000 });
    if (auth.length) await run("git", ["-C", dest, "config", "http.https://github.com/.extraheader", auth[1].split("=").slice(1).join("=")]);
    const email = await run("git", ["-C", dest, "config", "user.email"]).catch(() => null);
    if (!email?.stdout.trim()) {
      await run("git", ["-C", dest, "config", "user.name", process.env.OFFICE_GIT_NAME || "Claude's Office"]);
      await run("git", ["-C", dest, "config", "user.email", process.env.OFFICE_GIT_EMAIL || "claude-office@users.noreply.github.com"]);
    }
    res.json({ name });
  } catch (err) {
    const msg = String(err.stderr || err.message || "");
    res.status(500).json({
      error: /not found|could not read|authentication/i.test(msg)
        ? "No pude clonarlo. Si el repo es privado, pon un GITHUB_TOKEN en el servidor."
        : "No pude clonar el repositorio.",
    });
  }
});

app.post("/api/code/run", (req, res) => {
  if (!codeGuard(req, res)) return;
  const project = req.body?.project;
  const dir = projectDir(project);
  const message = typeof req.body?.message === "string" ? req.body.message.trim().slice(0, 20000) : "";
  const sessionId = typeof req.body?.sessionId === "string" && /^[A-Za-z0-9-]{8,80}$/.test(req.body.sessionId) ? req.body.sessionId : "";
  if (!dir) return res.status(404).json({ error: "No encontré ese proyecto." });
  if (!message) return res.status(400).json({ error: "Escribe qué quieres que haga." });
  if (running.has(project)) {
    const current = jobs.get(projectJobs.get(project));
    return res.status(409).json({ error: "Claude Code ya está trabajando en ese proyecto.", jobId: current && !current.done ? current.id : null });
  }

  if (usageNow()?.limited) return res.status(429).json({ error: "Se acabó el uso de tu plan por ahora: Claude descansa hasta que se renueve.", usage: usageNow() });
  // La tarea es un trabajo: sigue aunque la app se desconecte y se puede retomar.
  const job = createJob("code", { project });
  projectJobs.set(project, job.id);
  streamJob(job, res);
  const send = job.emit;
  // ¿Es el repo de esta misma app? Entonces Claude Code integra sus cambios solo.
  const isSelf = SELF_REPO && SELF_BRANCH
    ? gitHere(["-C", dir, "remote", "get-url", "origin"]).then((url) => url.toLowerCase().replace(/\.git$/, "").endsWith(`/${SELF_REPO}`))
    : Promise.resolve(false);
  const start = async (resume) => {
    const prompt = (await isSelf) ? CODE_PROMPT + selfPrompt(SELF_BRANCH) : CODE_PROMPT;
    const args = ["--permission-mode", CODE_PERMISSION, "--append-system-prompt", prompt];
    if (CODE_MODEL) args.push("--model", CODE_MODEL);
    if (resume) args.push("--resume", resume);
    const child = runClaude({
      prompt: message,
      cwd: dir,
      args,
      onEvent(ev) {
        if (ev.type === "error" && ev.message === "RESUME_FAILED" && resume) {
          send({ type: "note", text: "No encontré la sesión anterior; empecé una nueva." });
          running.delete(project);
          return start("");
        }
        if (ev.type === "usage") return noteUsage(ev.info);
        if ((ev.type === "error" && LIMIT_RE.test(ev.message)) || (ev.type === "done" && ev.isError && LIMIT_RE.test(ev.result || ""))) markLimited();
        if (ev.type === "done" || ev.type === "error") running.delete(project);
        send(ev);
      },
    });
    running.set(project, child);
  };
  running.set(project, null); // reservado mientras arranca
  isSelf.then((self) => self && !sessionId && send({ type: "note", text: "Este es el repo de esta misma app: al terminar, integro el cambio y la app se recarga sola." }));
  start(sessionId).catch((err) => {
    running.delete(project);
    send({ type: "error", message: `No pude iniciar Claude Code: ${err.message}` });
  });
  // Si cierras la app, Claude Code sigue trabajando; la próxima tarea continúa la misma sesión.
});

app.post("/api/code/stop", (req, res) => {
  if (!codeGuard(req, res)) return;
  const child = running.get(req.body?.project);
  if (child) child.kill("SIGINT");
  res.status(204).end();
});

app.listen(PORT, () => {
  console.log(`Claude's Office escuchando en http://localhost:${PORT}`);
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => `http://${i.address}:${PORT}`);
  if (lan.length) console.log(`Desde tu celular (misma red Wi-Fi): ${lan.join("  ")}`);
  if (APP_PASSWORD) console.log("Protegida con contraseña (APP_PASSWORD).");
  const label = {
    "claude-code": `Con tu plan de Claude (Claude Code) · chat: ${MODEL || "por defecto"}${ADVISOR ? ` · consejero: ${ADVISOR}` : ""}`,
    api: `Con la API · modelo: ${MODEL} · esfuerzo: ${EFFORT}${ADVISOR ? ` · consejero: ${ADVISOR}` : ""}`,
    mock: "Modo DEMO: respuestas simuladas (falta CLAUDE_CODE_OAUTH_TOKEN o ANTHROPIC_API_KEY).",
  }[BACKEND];
  console.log(label);
  if (CODE_ENABLED) {
    console.log(`Modo código activo · proyectos en ${WORKSPACE} · permisos: ${CODE_PERMISSION}`);
    if (!APP_PASSWORD) console.log("  (sin APP_PASSWORD el modo código solo funciona desde este mismo computador)");
  }
});
