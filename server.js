import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { createHash, timingSafeEqual } from "node:crypto";
import { networkInterfaces } from "node:os";

const PORT = Number(process.env.PORT) || 3000;
const MODEL = process.env.OFFICE_MODEL || "claude-opus-5-5";
// Chat responde bien con esfuerzo bajo y así las respuestas llegan rápido.
// Puedes subirlo a "medium" o "high" en .env si quieres respuestas más pensadas.
const EFFORT = process.env.OFFICE_EFFORT || "low";
// Opcional: un modelo más inteligente al que el modelo principal consulta solo en preguntas difíciles.
// Ej.: OFFICE_MODEL=claude-haiku-5-5 + OFFICE_ADVISOR=claude-opus-5-5
const ADVISOR = process.env.OFFICE_ADVISOR || "";
// Modelos que aceptan el respaldo automático del lado del servidor si un filtro rechaza por error.
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);
const MOCK =
  process.env.MOCK === "1" ||
  !(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

// Si publicas la app en internet, define APP_PASSWORD para que nadie más gaste tu API key.
const APP_PASSWORD = process.env.APP_PASSWORD || "";

const MOODS =["neutral", "happy", "thinking", "surprised", "sad"];
const MAX_HISTORY = 40;
const MAX_CHARS = 4000;

const SYSTEM_PROMPT = `Eres Claude, el asistente de IA de Anthropic. En esta app apareces como un personaje chibi animado en 2D que vive en su pequeño departamento: un escritorio con laptop y una taza de café, una ventana con vista a la ciudad, un sofá, una planta, una estantería con libros y un reloj de pared. La persona te habla desde un chat al lado de la escena y tus palabras aparecen en un globo de diálogo sobre tu cabeza.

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

const client = MOCK ? null : new Anthropic();
const app = express();
app.use(express.json({ limit: "256kb" }));
app.use(
  express.static("public", {
    setHeaders(res, path) {
      // El service worker y el manifest siempre deben revisarse para que las actualizaciones lleguen.
      if (path.endsWith("sw.js") || path.endsWith(".webmanifest")) res.setHeader("Cache-Control", "no-cache");
    },
  }),
);

const digest = (s) => createHash("sha256").update(s).digest();
function checkPassword(req) {
  if (!APP_PASSWORD) return true;
  const given = req.get("x-app-password") || "";
  return timingSafeEqual(digest(given), digest(APP_PASSWORD));
}

app.get("/api/status", (_req, res) => {
  res.json({ mock: MOCK, model: MOCK ? null : MODEL, needsPassword: Boolean(APP_PASSWORD) });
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
  const localTime =
    typeof req.body?.localTime === "string" ? req.body.localTime.slice(0, 100) : "";

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  if (MOCK) {
    await mockReply(messages, send, res);
    return;
  }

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

  const stream = client.beta.messages.stream(params);

  res.on("close", () => {
    if (!res.writableEnded) stream.abort();
  });

  try {
    stream.on("text", (text) => send({ type: "text", text }));
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal") send({ type: "refusal" });
    send({ type: "done" });
  } catch (err) {
    if (err instanceof Anthropic.APIUserAbortError) return;
    console.error("Error llamando a Claude:", err);
    send({ type: "error", message: describeError(err) });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError)
    return "La API key no es válida. Revisa ANTHROPIC_API_KEY en tu archivo .env.";
  if (err instanceof Anthropic.PermissionDeniedError)
    return "Tu API key no tiene permiso para usar este modelo.";
  if (err instanceof Anthropic.RateLimitError)
    return "Demasiadas peticiones seguidas. Espera un momento y vuelve a intentar.";
  if (err instanceof Anthropic.BadRequestError)
    return `Petición rechazada por la API: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError)
    return "No pude conectar con la API de Anthropic. Revisa tu conexión.";
  if (err instanceof Anthropic.APIError)
    return "La API de Anthropic devolvió un error. Intenta de nuevo en unos segundos.";
  return "Ocurrió un error inesperado en el servidor.";
}

// Modo demo: permite ver la escena y el chat sin API key.
async function mockReply(messages, send, res) {
  const last = messages[messages.length - 1].content.toLowerCase();
  let mood = MOODS[Math.floor(Math.random() * MOODS.length)];
  let text;
  if (/hola|buenas|hey|hello|hi\b/.test(last)) {
    mood = "happy";
    text = "¡Hola! Bienvenido a mi depa. Estoy en modo demo porque falta la API key, pero igual puedo saludarte.";
  } else if (last.includes("?")) {
    mood = "thinking";
    text = "Buena pregunta. En modo demo no puedo pensar de verdad; agrega tu ANTHROPIC_API_KEY en el archivo .env y lo conversamos en serio.";
  } else {
    text = `Esto es una respuesta de prueba con ánimo "${mood}". Cuando configures tu API key, aquí hablaré yo de verdad.`;
  }
  const full = `[mood:${mood}] ${text}`;
  let closed = false;
  res.on("close", () => (closed = true));
  for (const chunk of full.match(/\S+\s*/g)) {
    if (closed) return;
    send({ type: "text", text: chunk });
    await new Promise((r) => setTimeout(r, 60));
  }
  send({ type: "done" });
  res.end();
}

app.listen(PORT, () => {
  console.log(`Claude's Office escuchando en http://localhost:${PORT}`);
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => `http://${i.address}:${PORT}`);
  if (lan.length) console.log(`Desde tu celular (misma red Wi-Fi): ${lan.join("  ")}`);
  if (APP_PASSWORD) console.log("Protegida con contraseña (APP_PASSWORD).");
  console.log(
    MOCK
      ? "Modo DEMO (sin API key): respuestas simuladas."
      : `Modelo: ${MODEL} · esfuerzo: ${EFFORT}${ADVISOR ? ` · consejero: ${ADVISOR}` : ""}`,
  );
});
