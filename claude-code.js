// Corre el Claude Code oficial en modo no interactivo (`claude -p`) y traduce lo que va
// haciendo a eventos simples para la app. Se autentica con tu plan de Claude:
// CLAUDE_CODE_OAUTH_TOKEN (de `claude setup-token`) o una sesión ya iniciada con `claude`.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { recordRate, recordUsage } from "./usage.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const localBin = path.join(here, "node_modules", ".bin", process.platform === "win32" ? "claude.cmd" : "claude");
export const CLAUDE_BIN = process.env.OFFICE_CLAUDE_BIN || (existsSync(localBin) ? localBin : "claude");

// Resume en palabras simples lo que hace una herramienta (sin mostrar comandos).
function describeTool(block) {
  const input = block.input || {};
  const name = String(block.name || "").replace(/^mcp__[^_]+__/, "");
  const file = String(input.file_path || input.notebook_path || input.path || "").replace(/^.*[\\/]/, "").slice(0, 40);
  switch (name) {
    case "Bash":
    case "PowerShell":
      return "usando la terminal";
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return file ? `editando ${file}` : "editando archivos";
    case "Write":
      return file ? `escribiendo ${file}` : "escribiendo un archivo";
    case "Read":
      return file ? `leyendo ${file}` : "leyendo archivos";
    case "Glob":
    case "Grep":
      return "buscando en el proyecto";
    case "WebFetch":
    case "WebSearch":
      return "buscando en internet";
    case "TodoWrite":
      return "organizando la tarea";
    case "Agent":
    case "Task":
      return "pidiéndole ayuda a un ayudante";
    default:
      return "trabajando";
  }
}

/**
 * Lanza `claude -p` y llama a onEvent con:
 *   {type: "session", id}            al empezar
 *   {type: "text", text}             fragmentos de la respuesta mientras se escribe
 *   {type: "tool", label}            cada vez que usa una herramienta
 *   {type: "done", sessionId, isError, result}
 *   {type: "error", message}
 * Devuelve el proceso, por si hay que detenerlo.
 */
export function runClaude({ prompt, cwd, args = [], env = {}, images = [], onEvent }) {
  // Con imágenes, el mensaje va por la entrada estándar en formato stream-json (texto + imágenes).
  const withImages = images.length > 0;
  const head = withImages ? ["-p", "--input-format", "stream-json"] : ["-p", prompt];
  const child = spawn(CLAUDE_BIN, [...head, "--output-format", "stream-json", "--verbose", "--include-partial-messages", ...args], {
    cwd,
    env: { ...process.env, ...env },
    stdio: [withImages ? "pipe" : "ignore", "pipe", "pipe"],
  });
  if (withImages) {
    const content = [
      ...images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } })),
      { type: "text", text: prompt },
    ];
    child.stdin.end(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
  }
  let buffer = "";
  let stderr = "";
  let finished = false;

  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (e.type === "rate_limit_event") recordRate(e.rate_limit_info);
      if (e.parent_tool_use_id) continue; // trabajo de ayudantes internos
      if (e.type === "rate_limit_event" && e.rate_limit_info) {
        onEvent({ type: "usage", info: e.rate_limit_info });
      } else if (e.type === "system" && e.subtype === "init") {
        onEvent({ type: "session", id: e.session_id });
      } else if (e.type === "stream_event") {
        const d = e.event?.delta;
        if (e.event?.type === "content_block_delta" && d?.type === "text_delta" && d.text) onEvent({ type: "text", text: d.text });
      } else if (e.type === "assistant") {
        for (const block of e.message?.content || []) {
          if (block.type === "tool_use") onEvent({ type: "tool", label: describeTool(block) });
        }
      } else if (e.type === "result") {
        finished = true;
        recordUsage(e.usage);
        const errors = Array.isArray(e.errors) ? e.errors.map(String).join(" ") : "";
        if (e.is_error && /no conversation found/i.test(errors)) {
          // La sesión anterior ya no existe (por ejemplo, el servidor se reinició): el que llama empieza otra.
          onEvent({ type: "error", message: "RESUME_FAILED" });
        } else {
          if (e.is_error) console.error("Claude Code terminó con error:", e.subtype, errors || e.result);
          const result = typeof e.result === "string" && e.result ? e.result : e.is_error ? errors || `Claude Code terminó con un error (${e.subtype || "desconocido"}).` : "";
          onEvent({ type: "done", sessionId: e.session_id, isError: Boolean(e.is_error), result });
        }
      }
    }
  });
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  child.on("error", (err) => {
    if (finished) return;
    finished = true;
    onEvent({
      type: "error",
      message: err.code === "ENOENT" ? "No encontré Claude Code en el servidor. Corre `npm install` de nuevo." : `No pude iniciar Claude Code: ${err.message}`,
    });
  });
  child.on("close", (code) => {
    if (finished) return;
    if (stderr.trim()) console.error("Claude Code stderr:", stderr.trim().slice(-1000));
    finished = true;
    onEvent({ type: "error", message: explainFailure(stderr, code) });
  });
  return child;
}

function explainFailure(stderr, code) {
  const s = stderr.toLowerCase();
  if (s.includes("no conversation found")) return "RESUME_FAILED";
  if (s.includes("invalid api key") || s.includes("not logged in") || s.includes("please run /login") || s.includes("oauth") || s.includes("401")) {
    return "Claude Code no tiene sesión iniciada. Pon tu CLAUDE_CODE_OAUTH_TOKEN (de `claude setup-token`) en el servidor.";
  }
  if (s.includes("rate limit") || s.includes("usage limit") || s.includes("429")) return "Llegaste al límite de uso de tu plan. Espera un rato.";
  const tail = stderr.trim().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300);
  return `Claude Code terminó con un error (código ${code}).${tail ? ` ${tail}` : ""}`;
}
