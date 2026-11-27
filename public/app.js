import { Scene } from "./scene.js";

const scene = new Scene(document.getElementById("scene"));
window.scene = scene; // útil para depurar desde la consola
const log = document.getElementById("log");
const form = document.getElementById("form");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const statusEl = document.getElementById("status");

// Historial que se manda al servidor (incluye la etiqueta [mood:...]).
const history = [];
let busy = false;

fetch("/api/status")
  .then((r) => r.json())
  .then((s) => {
    statusEl.textContent = s.mock ? "modo demo (sin API key)" : "en línea en su depa";
    statusEl.className = `status ${s.mock ? "demo" : "online"}`;
  })
  .catch(() => (statusEl.textContent = "sin conexión con el servidor"));

function addMsg(kind, text = "") {
  log.querySelector(".hint")?.remove();
  const el = document.createElement("div");
  el.className = `msg ${kind}`;
  el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

function autosize() {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
}

input.addEventListener("input", () => {
  autosize();
  if (input.value.trim()) scene.userTyping();
});

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit();
  }
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || busy) return;
  busy = true;
  sendBtn.disabled = true;
  input.value = "";
  autosize();

  const userEl = addMsg("user", text);
  history.push({ role: "user", content: text });
  scene.startThinking();
  const bubble = addMsg("assistant pending");

  let raw = "";
  let shownLen = 0;
  let moodParsed = false;
  let failure = null;

  const handleText = (chunk) => {
    raw += chunk;
    let visible;
    if (!moodParsed) {
      const m = raw.match(/^\s*\[mood:\s*(\w+)\s*\]\s*/i);
      if (m) {
        scene.setMood(m[1].toLowerCase());
        moodParsed = true;
      } else if (raw.trimStart().startsWith("[") && raw.length < 24) {
        return; // esperar a que llegue la etiqueta completa
      } else {
        moodParsed = true;
      }
    }
    visible = raw.replace(/^\s*\[mood:\s*\w+\s*\]\s*/i, "");
    const delta = visible.slice(shownLen);
    if (!delta) return;
    shownLen = visible.length;
    bubble.textContent = visible;
    scene.say(delta);
    log.scrollTop = log.scrollHeight;
  };

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: history,
        localTime: new Date().toLocaleString("es", {
          weekday: "long",
          day: "numeric",
          month: "long",
          hour: "2-digit",
          minute: "2-digit",
        }),
      }),
    });
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Error del servidor (${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 2);
        if (!line.startsWith("data:")) continue;
        const evt = JSON.parse(line.slice(5));
        if (evt.type === "text") handleText(evt.text);
        else if (evt.type === "refusal") failure = "Claude no pudo responder a este mensaje.";
        else if (evt.type === "error") failure = evt.message;
        else if (evt.type === "done") finished = true;
      }
    }
    if (!finished && !failure) failure = "La conexión se cortó antes de terminar.";
  } catch (err) {
    failure = err.message || "No se pudo conectar con el servidor.";
  }

  bubble.classList.remove("pending");
  const visible = raw.replace(/^\s*\[mood:\s*\w+\s*\]\s*/i, "").trim();
  if (failure || !visible) {
    // Quitamos el turno fallido para que el historial siga alternando usuario/asistente.
    if (!visible) bubble.remove();
    else history.push({ role: "assistant", content: raw });
    if (!visible) {
      history.pop();
      userEl.classList.add("failed");
    }
    addMsg("error", failure || "No llegó respuesta. Intenta de nuevo.");
    scene.fail();
  } else {
    history.push({ role: "assistant", content: raw });
    scene.endSpeech();
  }

  busy = false;
  sendBtn.disabled = false;
  input.focus();
});
