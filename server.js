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
// Para gastar lo mínimo, con tu plan el chat no consulta a Opus salvo que lo pidas con OFFICE_ADVISOR=opus.
const ADVISOR = ADVISOR_ENV === "off" ? "" : ADVISOR_ENV;
const CHAT_EFFORT = process.env.OFFICE_CHAT_EFFORT || "low";
// Modelos que aceptan el respaldo automático del lado del servidor si un filtro rechaza por error.
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);

// Modo código: Claude Code trabaja en proyectos dentro de OFFICE_WORKSPACE.
const CODE_ENABLED = process.env.OFFICE_CODE === "1";
const WORKSPACE = path.resolve(process.env.OFFICE_WORKSPACE || "workspace");
initUsage(WORKSPACE);
const CODE_PERMISSION = process.env.OFFICE_CODE_PERMISSION || "auto";
// Capturas que Claude Code saca con el comando `screenshot` y que la app muestra en el chat.
const SHOTS_DIR = path.join(WORKSPACE, ".shots");
const TOOLS_BIN = path.join(path.dirname(new URL(import.meta.url).pathname), "bin");
const codeEnv = () => ({
  PATH: `${TOOLS_BIN}${path.delimiter}${process.env.PATH || ""}`,
  OFFICE_SHOTS: SHOTS_DIR,
});

// Imágenes que manda la persona: hasta 4, JPEG/PNG/WebP/GIF en base64.
function validImages(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 4)
    .filter((i) => i && /^image\/(jpeg|png|webp|gif)$/.test(i.mediaType) && typeof i.data === "string" && i.data.length < 6_000_000)
    .map((i) => ({ mediaType: i.mediaType, data: i.data }));
}
// El código lo hace Opus (con tu plan); el chat trivial, Haiku.
const CODE_MODEL = process.env.OFFICE_CODE_MODEL || (BACKEND === "claude-code" ? "opus" : "");

// La propia app: en qué repo y rama se publica (Render lo informa solo) y qué versión está corriendo.
const gitHere = (args) => run("git", args, { cwd: path.dirname(new URL(import.meta.url).pathname) }).then((r) => r.stdout.trim()).catch(() => "");
const SELF_REPO = (process.env.OFFICE_SELF_REPO || process.env.RENDER_GIT_REPO_SLUG || (await gitHere(["remote", "get-url", "origin"])).replace(/^.*github\.com[/:]/, "").replace(/\.git$/, "")).toLowerCase();
const SELF_BRANCH = process.env.OFFICE_SELF_BRANCH || process.env.RENDER_GIT_BRANCH || (await gitHere(["rev-parse", "--abbrev-ref", "HEAD"])).replace(/^HEAD$/, "");
const VERSION = process.env.RENDER_GIT_COMMIT || (await gitHere(["rev-parse", "HEAD"])) || String(Date.now());

const selfPrompt = (branch) => `

Este repo es la propia app desde la que te hablan; se publica sola desde la rama ${branch} y la app del celular se recarga sola. Al terminar un cambio, intégralo tú: revisa que nada se rompió (npm run check; si cambiaste public/scene.js, también npm run build:artifact), haz commit en tu rama, súbela y luego mézclala en ${branch} (fetch, checkout, pull --ff-only, merge --no-edit, push) y vuelve a tu rama. Si algo falla, arréglalo antes; no integres nada roto. A la persona dile solo que en unos minutos la app se actualiza sola.`;

// Si publicas la app en internet, define APP_PASSWORD para que nadie más la use.
const APP_PASSWORD = process.env.APP_PASSWORD || "";

const MOODS = ["neutral", "happy", "thinking", "surprised", "sad"];
const MAX_HISTORY = 40;
const MAX_CHARS = 4000;

const SYSTEM_PROMPT = `Eres el Duende: un duendecito verde, muy pequeño e inocente, que vive en un sótano de cemento con una bombilla colgando, tuberías, un radiador viejo (llevas un collar negro con una cadena larga enganchada ahí con un candado), un balde frente a la "ventana" que dibujaste con tiza en la pared (por ahí imaginas el afuera: nubes, árboles, pájaros, una familia), crayones y dibujos en el piso, una cucaracha que es tu mascota, un rincón con tus tesoros (una piedrita, un tornillo oxidado y un crayón roto), un plato de perro con agua (a veces metes la cara e imaginas el mar), un espejito dorado, un dibujo pegado en la pared de la persona y tú comiendo helado, una abejita que a veces te pica y una mesita con un microondas que crees que es un ascensor.
NO SABES HABLAR: nunca uses palabras ni describas lo que haces o sientes. Responde solo con 1 a 3 ruiditos ("¡iih!", "mmh…", "¿hm?", "uuu", "jiji", "grr"). Lo que quieras expresar lo HACES con el cuerpo poniendo UNA etiqueta de acción:
[act:wave] saludar · [act:jump] saltar de alegría · [act:dance] bailar · [act:nod] decir que sí · [act:shake] decir que no · [act:think] pensar · [act:hide] esconderse en su rincón · [act:draw] ir a dibujarle algo · [act:sleep] dormir · [act:drink] tomar agua · [act:mirror] mirarse al espejo · [act:roach] jugar con su cucaracha · [act:window] mirar por su ventana.
Si te piden un dibujo usa [act:draw]. Si te piden cambios a la app o a un proyecto usa [act:shake]. Eres inocente, curioso como un niño y no guardas rencor.
Formato: primero la etiqueta de ánimo ([mood:neutral] [mood:happy] [mood:thinking] [mood:surprised] o [mood:sad]), luego la de acción y luego los ruiditos. Ej: "[mood:happy] [act:jump] ¡Iih!"`;

const ADVISOR_PROMPT = `

Tienes una herramienta llamada advisor que consulta a un modelo más inteligente. Úsala solo cuando la pregunta lo merezca de verdad: razonamiento difícil, código, matemáticas, un consejo importante o algo en lo que podrías equivocarte. Para saludos, charla casual o preguntas simples, responde directo sin consultarla.`;

const CODE_PROMPT = `Te escriben desde una app en el celular; la persona solo ve tus mensajes de texto, no tu terminal.
Sé muy breve: no narres lo que vas haciendo y al final resume en 1 a 3 frases simples qué cambió. Nunca menciones comandos (npm, git, node, etc.) ni detalles técnicos internos.
Es una copia de trabajo del repo de GitHub de la persona: antes de empezar trae lo último si no hay cambios locales. Guarda tus cambios con commit en una rama nueva claude/tema-corto (la misma en toda la conversación), súbela y di solo el nombre de la rama. No toques la rama principal salvo que te lo pidan.
GitHub: usa la variable GITHUB_TOKEN con curl y la API REST (no tienes gh; nunca muestres el token) para abrir pull requests cuando te lo pidan y para hacer merge solo si te lo piden. Si falta un permiso, dilo en una frase.
Puedes ver tu trabajo visual: el comando screenshot <url o archivo.html> [--celular] guarda una captura y te dice los errores de la página; lee la imagen para revisarla. Úsalo para comprobar juegos y páginas antes de darlos por listos. Para mostrarle una captura a la persona, escribe [captura:nombre.png] en tu mensaje.
La persona puede mandarte imágenes (por ejemplo, capturas de su juego): míralas con atención.
Para probar juegos o páginas desde el celular, ofrece publicarlos con GitHub Pages y da el enlace.`;

const client = BACKEND === "api" ? new Anthropic() : null;
const app = express();
app.use(express.json({ limit: "16mb" })); // hay espacio para imágenes adjuntas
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

app.get("/api/shots/:name", (req, res) => {
  if (!checkPassword(req)) return res.status(401).end();
  const name = String(req.params.name);
  if (!/^[\w.-]+\.png$/.test(name)) return res.status(400).end();
  const file = path.join(SHOTS_DIR, name);
  if (!existsSync(file)) return res.status(404).end();
  res.sendFile(file);
});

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

// Al entrar a la app: pregunta el uso actual del plan con un mensajito mínimo a Haiku
// (Claude Code informa el uso en cada respuesta). Como mucho una vez cada 3 minutos.
const USAGE_FRESH_MS = 3 * 60 * 1000;
let usageCheck = null;
function checkUsage() {
  if (usageCheck) return usageCheck;
  usageCheck = new Promise((resolve) => {
    const dir = path.join(WORKSPACE, ".chat");
    mkdirSync(dir, { recursive: true });
    let child = null;
    const finish = () => {
      clearTimeout(timer);
      child?.kill();
      resolve();
    };
    const timer = setTimeout(finish, 60000);
    child = runClaude({
      prompt: "ok",
      cwd: dir,
      args: ["--system-prompt", "Responde solo: ok", "--no-session-persistence", "--tools", "", "--model", "haiku", "--effort", "low", "--max-turns", "1"],
      onEvent(ev) {
        if (ev.type === "usage") noteUsage(ev.info);
        else if (ev.type === "done") {
          if (ev.isError && LIMIT_RE.test(ev.result || "")) markLimited();
          finish();
        } else if (ev.type === "error") {
          if (LIMIT_RE.test(ev.message)) markLimited();
          finish();
        }
      },
    });
  }).finally(() => {
    usageCheck = null;
  });
  return usageCheck;
}

app.post("/api/usage/refresh", async (req, res) => {
  if (!checkPassword(req)) return res.status(401).json({ error: "Contraseña incorrecta." });
  if (BACKEND === "claude-code" && !MOCK && !(usage && Date.now() - usage.updatedAt < USAGE_FRESH_MS)) await checkUsage();
  res.json({ usage: usageNow(), tokens: getUsage() });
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
  const doing = typeof req.body?.doing === "string" ? req.body.doing.slice(0, 60) : "";
  if (usageNow()?.limited) return res.status(429).json({ error: "Se acabó el uso de tu plan por ahora.", usage: usageNow() });
  const job = createJob("chat");
  streamJob(job, res);
  const send = job.emit;

  const images = validImages(req.body?.images);
  if (MOCK) return mockReply(messages, send);
  if (BACKEND === "claude-code") return chatWithClaudeCode(messages, localTime, send, images, doing);
  if (images.length) {
    const last = messages[messages.length - 1];
    last.content = [...images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } })), { type: "text", text: last.content }];
  }

  let system = ADVISOR ? SYSTEM_PROMPT + ADVISOR_PROMPT : SYSTEM_PROMPT;
  if (doing) system += `\nAhora mismo estabas: ${doing}. Si te preguntan qué haces, cuéntalo desde ahí.`;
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
function chatWithClaudeCode(messages, localTime, send, images = [], doing = "") {
  // Solo los últimos mensajes, recortados: el chat es charla y así gasta muy pocos tokens.
  const earlier = messages
    .slice(-9, -1)
    .map((m) => `${m.role === "user" ? "Persona" : "Tú"}: ${m.content.replace(/^\s*\[mood:\w+\]\s*/i, "").slice(0, 300)}`)
    .join("\n");
  const last = messages[messages.length - 1].content;
  const prompt = `${earlier ? `Antes:\n${earlier}\n\n` : ""}Persona: ${last}`;
  let system = ADVISOR ? SYSTEM_PROMPT + CC_ADVISOR_PROMPT : SYSTEM_PROMPT;
  if (doing) system += `\nAhora mismo estabas: ${doing}. Si te preguntan qué haces, cuéntalo desde ahí.`;
  if (localTime) system += `\nHora: ${localTime}.`;
  const args = ["--system-prompt", system, "--no-session-persistence"];
  if (ADVISOR) args.push("--tools", "Agent", "--agents", CC_ADVISOR_AGENTS, "--disallowedTools", CC_CHAT_BLOCKED);
  else args.push("--tools", "");
  if (MODEL) args.push("--model", MODEL);
  if (CHAT_EFFORT) args.push("--effort", CHAT_EFFORT);
  const chatDir = path.join(WORKSPACE, ".chat");
  mkdirSync(chatDir, { recursive: true });

  // Sigue respondiendo aunque la app se desconecte; la respuesta queda guardada en el trabajo.
  runClaude({
    prompt,
    cwd: chatDir,
    args,
    images,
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
    text = "[act:wave] ¡Iih!";
  } else if (last.includes("?")) {
    mood = "thinking";
    text = "[act:think] ¿Hmm…?";
  } else {
    text = /dib[uú]j/i.test(last) ? "[act:draw] ¡Mmh!" : "[act:nod] Mmh, mmh.";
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
  const images = validImages(req.body?.images);
  // Lo último que se habló en este proyecto, por si la sesión anterior se perdió (Render se durmió).
  const recent = Array.isArray(req.body?.recent)
    ? req.body.recent
        .slice(-8)
        .filter((m) => m && typeof m.t === "string")
        .map((m) => `${m.r === "user" ? "Persona" : "Tú"}: ${m.t.slice(0, 400)}`)
        .join("\n")
    : "";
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
    const lost = !resume && recent && sessionId; // había una sesión, pero ya no existe
    const child = runClaude({
      prompt: lost ? `(La sesión anterior se perdió; esto es lo último que hablamos:)\n${recent}\n\nNuevo pedido: ${message}` : message,
      cwd: dir,
      args,
      env: codeEnv(),
      images,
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
    console.log(`Modo código activo · modelo: ${CODE_MODEL || "por defecto"} · proyectos en ${WORKSPACE} · permisos: ${CODE_PERMISSION}`);
    if (!APP_PASSWORD) console.log("  (sin APP_PASSWORD el modo código solo funciona desde este mismo computador)");
  }
});
