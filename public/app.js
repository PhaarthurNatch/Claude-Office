import { Scene } from "./scene.js";

const scene = new Scene(document.getElementById("scene"));
window.scene = scene; // útil para depurar desde la consola
const log = document.getElementById("log");
const form = document.getElementById("form");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const statusEl = document.getElementById("status");
const resetBtn = document.getElementById("reset");
const loginDialog = document.getElementById("login");
const loginForm = document.getElementById("login-form");
const passwordInput = document.getElementById("password");
const loginError = document.getElementById("login-error");

const HISTORY_KEY = "claude-office:history";
const PASSWORD_KEY = "claude-office:password";
const MOOD_TAG = /^\s*\[mood:\s*(\w+)\s*\]\s*/i;

// localStorage puede fallar (modo privado, almacenamiento bloqueado): la app sigue igual sin él.
const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch {}
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch {}
  },
};

// Historial que se manda al servidor (incluye la etiqueta [mood:...]).
let history = [];
let busy = false;
let password = store.get(PASSWORD_KEY) || "";

// ---------- Servicio offline / instalación ----------

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

// ---------- Teclado en el celular ----------
// iOS no achica la página al abrir el teclado: ajustamos la altura a la parte visible.
if (window.visualViewport) {
  const fit = () => {
    document.documentElement.style.setProperty("--app-h", `${window.visualViewport.height}px`);
    window.scrollTo(0, 0);
    log.scrollTop = log.scrollHeight;
  };
  window.visualViewport.addEventListener("resize", fit);
  fit();
}

// ---------- Estado y contraseña ----------

fetch("/api/status")
  .then((r) => r.json())
  .then((s) => {
    statusEl.textContent = s.mock ? "modo demo (sin API key)" : "en línea en su depa";
    statusEl.className = `status ${s.mock ? "demo" : "online"}`;
    if (s.needsPassword && !password) askPassword();
  })
  .catch(() => (statusEl.textContent = "sin conexión con el servidor"));

function askPassword(wrong = false) {
  loginError.hidden = !wrong;
  passwordInput.value = "";
  if (!loginDialog.open) loginDialog.showModal();
  passwordInput.focus();
}

loginDialog.addEventListener("cancel", (e) => e.preventDefault()); // no se puede cerrar sin entrar

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const attempt = passwordInput.value;
  const res = await fetch("/api/login", { method: "POST", headers: { "x-app-password": attempt } }).catch(() => null);
  if (res && res.ok) {
    password = attempt;
    store.set(PASSWORD_KEY, password);
    loginDialog.close();
    input.focus();
  } else {
    askPassword(true);
  }
});

// ---------- Conversación ----------

function addMsg(kind, text = "") {
  log.querySelector(".hint")?.remove();
  const el = document.createElement("div");
  el.className = `msg ${kind}`;
  el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

function saveHistory() {
  store.set(HISTORY_KEY, JSON.stringify(history.slice(-60)));
}

function restoreHistory() {
  try {
    const saved = JSON.parse(store.get(HISTORY_KEY) || "[]");
    if (!Array.isArray(saved)) return;
    history = saved.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string");
    // Debe alternar y terminar en respuesta de Claude para poder seguir conversando.
    while (history.length && history[history.length - 1].role !== "assistant") history.pop();
    for (const m of history) addMsg(m.role, m.content.replace(MOOD_TAG, ""));
  } catch {
    history = [];
  }
}
restoreHistory();

resetBtn.addEventListener("click", () => {
  if (busy) return;
  if (history.length && !confirm("¿Empezar una conversación nueva? Se borrará la actual.")) return;
  history = [];
  store.remove(HISTORY_KEY);
  log.innerHTML = '<div class="hint">Conversación nueva. ¿De qué hablamos? ✦</div>';
});

function autosize() {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
}

input.addEventListener("input", () => {
  autosize();
  if (input.value.trim()) scene.userTyping();
});

input.addEventListener("keydown", (e) => {
  // En el celular, Enter hace salto de línea y se envía con el botón.
  const touch = matchMedia("(pointer: coarse)").matches;
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !touch) {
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
    if (!moodParsed) {
      const m = raw.match(MOOD_TAG);
      if (m) {
        scene.setMood(m[1].toLowerCase());
        moodParsed = true;
      } else if (raw.trimStart().startsWith("[") && raw.length < 24) {
        return; // esperar a que llegue la etiqueta completa
      } else {
        moodParsed = true;
      }
    }
    const visible = raw.replace(MOOD_TAG, "");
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
      headers: { "Content-Type": "application/json", "x-app-password": password },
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
    if (res.status === 401) {
      password = "";
      store.remove(PASSWORD_KEY);
      askPassword(true);
      throw new Error("Necesitas la contraseña para hablar con Claude.");
    }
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
  const visible = raw.replace(MOOD_TAG, "").trim();
  if (!visible) {
    // Quitamos el turno fallido para que el historial siga alternando usuario/asistente.
    bubble.remove();
    history.pop();
    userEl.classList.add("failed");
    addMsg("error", failure || "No llegó respuesta. Intenta de nuevo.");
    scene.fail();
  } else {
    history.push({ role: "assistant", content: raw });
    saveHistory();
    if (failure) {
      addMsg("error", failure);
      scene.fail();
    } else {
      scene.endSpeech();
    }
  }

  busy = false;
  sendBtn.disabled = false;
  if (!matchMedia("(pointer: coarse)").matches) input.focus();
});
