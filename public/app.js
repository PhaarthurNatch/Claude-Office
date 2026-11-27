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
    statusEl.textContent = s.mock ? "modo demo" : s.backend === "claude-code" ? "en línea · con tu plan" : "en línea en su depa";
    statusEl.className = `status ${s.mock ? "demo" : "online"}`;
    codeBtn.hidden = !s.code;
    appVersion = s.version || null;
    showUsage(s.usage);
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

// Estimación del contexto usado por la conversación (≈ 3.5 caracteres por token).
const CONTEXT_LIMIT = 200000;
const tokensEl = document.getElementById("tokens");
function updateTokens() {
  if (!tokensEl) return;
  const chars = history.reduce((n, m) => n + m.content.replace(MOOD_TAG, "").length, 0);
  const used = Math.ceil(chars / 3.5);
  const left = Math.max(0, CONTEXT_LIMIT - used);
  const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
  tokensEl.textContent = `${fmt(left)} tokens`;
  tokensEl.title = `Contexto restante aprox.: ${left.toLocaleString("es")} de ${CONTEXT_LIMIT.toLocaleString("es")} (usados ~${used.toLocaleString("es")})`;
  tokensEl.dataset.level = left < CONTEXT_LIMIT * 0.1 ? "low" : left < CONTEXT_LIMIT * 0.3 ? "mid" : "ok";
}

// Uso del plan (lo cuenta el servidor): tokens de esta semana y aviso de límites si Claude Code lo reporta.
const usageEl = document.getElementById("usage");
const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
function showUsage(u) {
  if (!usageEl || !u) return;
  const seven = u.rate?.seven_day;
  const pct = typeof seven?.utilization === "number" ? Math.round(seven.utilization <= 1 ? seven.utilization * 100 : seven.utilization) : null;
  usageEl.hidden = false;
  usageEl.textContent = pct !== null ? `sem ${pct}%` : `sem ${fmtTok(u.week)}`;
  const lines = [`Hoy: ${u.today.toLocaleString("es")} tokens`, `Esta semana: ${u.week.toLocaleString("es")} tokens (lunes a domingo, UTC)`];
  for (const [name, r] of Object.entries(u.rate || {})) {
    const label = name === "five_hour" ? "Límite de 5 h" : name === "seven_day" ? "Límite semanal" : `Límite ${name}`;
    const reset = r.resetsAt ? `, se reinicia ${new Date(r.resetsAt * (r.resetsAt < 1e12 ? 1000 : 1)).toLocaleString("es")}` : "";
    lines.push(`${label}: ${r.status || "?"}${typeof r.utilization === "number" ? ` (${Math.round(r.utilization <= 1 ? r.utilization * 100 : r.utilization)}%)` : ""}${reset}`);
  }
  usageEl.title = lines.join("\n");
  usageEl.dataset.level = pct === null ? "ok" : pct >= 90 ? "low" : pct >= 70 ? "mid" : "ok";
}
const refreshUsage = () => fetch("/api/status", { cache: "no-store" }).then((r) => r.json()).then((s) => showUsage(s.usage)).catch(() => {});

function saveHistory() {
  setTimeout(refreshUsage, 1500);
  updateTokens();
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
updateTokens();

resetBtn.addEventListener("click", () => {
  if (busy) return;
  if (history.length && !confirm("¿Empezar una conversación nueva? Se borrará la actual.")) return;
  history = [];
  updateTokens();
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

// ---------- Modo código: Claude Code trabajando en tus proyectos ----------

const codeBtn = document.getElementById("code");
const codebar = document.getElementById("codebar");
const projectSel = document.getElementById("project");
const newSessBtn = document.getElementById("newsess");
const stopBtn = document.getElementById("stop");
const cloneForm = document.getElementById("cloneform");
const cloneUrl = document.getElementById("cloneurl");
const codeStatus = document.getElementById("codestatus");
const SESS_KEY = "claude-office:code-sessions";
const PROJECT_KEY = "claude-office:project";
let codeMode = false;
let sessions = {};
try {
  sessions = JSON.parse(store.get(SESS_KEY) || "{}") || {};
} catch {}
const saveSessions = () => store.set(SESS_KEY, JSON.stringify(sessions));
const jsonHeaders = () => ({ "Content-Type": "application/json", "x-app-password": password });

function setCodeStatus(text, warn = false) {
  codeStatus.textContent = text;
  codeStatus.className = `codestatus${warn ? " warn" : ""}`;
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, { ...options, headers: jsonHeaders() });
  if (res.status === 401) {
    password = "";
    store.remove(PASSWORD_KEY);
    askPassword(true);
  }
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Error del servidor (${res.status})`);
  return body;
}

async function loadProjects(select) {
  try {
    const [{ projects }, gh] = await Promise.all([apiJson("/api/code/projects"), apiJson("/api/code/repos").catch(() => ({ repos: [] }))]);
    const local = new Map(projects.map((p) => [p.name, p]));
    projectSel.replaceChildren();
    const addOption = (value, label) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      projectSel.appendChild(opt);
    };
    // Tus repos de GitHub: si todavía no están en el servidor, se preparan al usarlos.
    for (const r of gh.repos || []) {
      const here = local.get(r.name);
      addOption(here ? r.name : `gh:${r.fullName}`, `${r.fullName}${here?.busy ? " (trabajando…)" : ""}`);
      local.delete(r.name);
    }
    for (const p of local.values()) addOption(p.name, p.busy ? `${p.name} (trabajando…)` : p.name);
    const wanted = select || store.get(PROJECT_KEY);
    const values = [...projectSel.options].map((o) => o.value);
    const match = values.find((v) => v === wanted || v.endsWith(`/${wanted}`));
    if (match) projectSel.value = match;
    if (!projectSel.options.length) {
      setCodeStatus(gh.needsToken ? "Pega el enlace de uno de tus repos y toca Agregar. (Con un GITHUB_TOKEN en el servidor, aquí aparecen tus repos solos.)" : gh.error || "No encontré repos.", Boolean(gh.error));
    } else if (gh.error) setCodeStatus(gh.error, true);
    else describeSession();
  } catch (err) {
    setCodeStatus(err.message, true);
  }
}

// Si elegiste un repo de GitHub que aún no está en el servidor, lo descarga (no crea una copia en GitHub).
async function ensureLocal(value) {
  if (!value.startsWith("gh:")) return value;
  const fullName = value.slice(3);
  const name = fullName.split("/")[1];
  setCodeStatus(`Preparando ${fullName}…`);
  try {
    await apiJson("/api/code/clone", { method: "POST", body: JSON.stringify({ url: `https://github.com/${fullName}` }) });
  } catch (err) {
    if (!/Ya existe/.test(err.message)) throw err;
  }
  await loadProjects(name);
  return name;
}

function describeSession() {
  const value = projectSel.value;
  if (!value) return;
  const p = value.startsWith("gh:") ? value.split("/")[1] : value;
  store.set(PROJECT_KEY, p);
  setCodeStatus(sessions[p] ? `Seguimos en la misma sesión de ${p}. Escribe la siguiente tarea.` : `Escribe una tarea y Claude Code la hará en ${p}.`);
}

codeBtn.addEventListener("click", () => {
  codeMode = !codeMode;
  codeBtn.setAttribute("aria-pressed", String(codeMode));
  codebar.hidden = !codeMode;
  input.placeholder = codeMode ? "¿Qué hacemos en el proyecto?" : "Escríbele a Claude…";
  if (codeMode) loadProjects();
});
projectSel.addEventListener("change", describeSession);
newSessBtn.addEventListener("click", () => {
  if (busy || !projectSel.value) return;
  delete sessions[projectSel.value];
  saveSessions();
  describeSession();
});
stopBtn.addEventListener("click", () => {
  apiJson("/api/code/stop", { method: "POST", body: JSON.stringify({ project: activeProject || projectSel.value }) }).catch(() => {});
  setCodeStatus("Deteniendo…");
});
cloneForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = cloneUrl.value.trim();
  if (!url || busy) return;
  setCodeStatus("Agregando…");
  try {
    const { name } = await apiJson("/api/code/clone", { method: "POST", body: JSON.stringify({ url }) });
    cloneUrl.value = "";
    await loadProjects(name);
  } catch (err) {
    setCodeStatus(err.message, true);
  }
});

// ---------- Trabajos que siguen en segundo plano ----------
// El servidor sigue respondiendo o trabajando aunque la app se vaya a segundo plano. Aquí la app
// lo sigue, y si se corta la conexión (o Android cierra la app) se vuelve a conectar y se pone al día.
const PENDING_KEY = "claude-office:pending";
let activeProject = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readEvents(res, onEvent, onChunk = () => {}) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    onChunk();
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);
      if (line.startsWith("data:")) onEvent(JSON.parse(line.slice(5)));
    }
  }
}

function waitUntilVisible() {
  if (document.visibilityState === "visible") return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", check);
      resolve();
    };
    document.addEventListener("visibilitychange", check);
  });
}

// Sigue un trabajo hasta que termina. `start` lo crea (POST); con `jobId` se retoma uno existente.
async function followJob({ start, jobId = null }, onEvent, onJobId = () => {}) {
  let seen = 0;
  let ended = false;
  let first = !jobId;
  let attempts = 0;
  const handle = (ev) => {
    seen++;
    if (ev.type === "job") {
      jobId = ev.id;
      onJobId(ev.id);
      return;
    }
    if (ev.type === "done" || ev.type === "error") ended = true;
    onEvent(ev);
  };
  while (!ended) {
    if (!first) {
      if (!jobId) return;
      await waitUntilVisible();
      if (attempts > 0) await sleep(Math.min(5000, 700 * attempts));
      if (++attempts > 60) {
        onEvent({ type: "error", message: "No pude volver a conectarme con el servidor." });
        return;
      }
    }
    const ctl = new AbortController();
    let stall;
    const kick = () => {
      clearTimeout(stall);
      stall = setTimeout(() => ctl.abort(), 50000); // el servidor manda señales cada 20 s
    };
    // Al volver a la app, la conexión vieja puede haber quedado colgada: reconectar en limpio.
    const onVisible = () => document.visibilityState === "visible" && jobId && ctl.abort();
    document.addEventListener("visibilitychange", onVisible);
    try {
      kick();
      const res = first
        ? await start(ctl.signal)
        : await fetch(`/api/jobs/${jobId}/events?after=${seen}`, { headers: jsonHeaders(), signal: ctl.signal, cache: "no-store" });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        if (first || res.status === 401) throw Object.assign(new Error(body.error || `Error del servidor (${res.status})`), { fatal: true, status: res.status, body });
        if (res.status === 404) {
          onEvent({ type: "error", message: "Se perdió ese trabajo porque el servidor se reinició. Vuelve a pedírselo." });
          return;
        }
      } else {
        await readEvents(res, handle, () => {
          kick();
          attempts = 0;
        });
      }
    } catch (err) {
      if (err.fatal) throw err;
    } finally {
      clearTimeout(stall);
      document.removeEventListener("visibilitychange", onVisible);
    }
    first = false;
  }
}

const localTime = () =>
  new Date().toLocaleString("es", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

// ---------- Tareas de código ----------

async function codeRun(text, recover = null) {
  let project = recover?.project;
  busy = true;
  if (!project) {
    if (!projectSel.value) {
      busy = false;
      return setCodeStatus("Primero elige un repositorio.", true);
    }
    try {
      project = await ensureLocal(projectSel.value);
    } catch (err) {
      busy = false;
      return setCodeStatus(err.message, true);
    }
  }
  activeProject = project;
  sendBtn.disabled = true;
  newSessBtn.disabled = true;
  stopBtn.hidden = false;
  addMsg("user", text);
  let bubble = addMsg("assistant pending");
  bubble.dataset.note = recover ? "retomando lo que estaba haciendo" : "abriendo Claude Code";
  let toolEl = null;
  let toolCount = 0;
  let finished = false;
  scene.startWorking();
  setCodeStatus(`Claude Code está trabajando en ${project}…`);

  const onEvent = (ev) => {
    if (ev.type === "session" && ev.id) {
      sessions[project] = ev.id;
      saveSessions();
    } else if (ev.type === "tool") {
      if (bubble && !bubble.textContent) bubble.remove();
      bubble = null;
      if (!toolEl) {
        toolEl = addMsg("tool");
        toolCount = 0;
      }
      toolCount++;
      toolEl.textContent = `› ${ev.label}${toolCount > 1 ? `  (${toolCount} pasos)` : ""}`;
      setCodeStatus(`Usando ${ev.label}…`);
      log.scrollTop = log.scrollHeight;
    } else if (ev.type === "text") {
      if (!bubble) bubble = addMsg("assistant");
      bubble.classList.remove("pending");
      bubble.textContent += ev.text;
      toolEl = null;
      scene.say(ev.text);
      log.scrollTop = log.scrollHeight;
    } else if (ev.type === "note") {
      addMsg("tool", ev.text);
    } else if (ev.type === "done") {
      finished = true;
      if (ev.sessionId) {
        sessions[project] = ev.sessionId;
        saveSessions();
      }
      if (ev.isError) addMsg("error", ev.result || "Claude Code terminó con un error.");
    } else if (ev.type === "error") {
      finished = true;
      addMsg("error", ev.message);
    }
  };
  const remember = (id) => store.set(PENDING_KEY, JSON.stringify({ kind: "code", jobId: id, text, project }));

  try {
    await followJob(
      {
        jobId: recover?.jobId,
        start: (signal) =>
          fetch("/api/code/run", {
            method: "POST",
            headers: jsonHeaders(),
            signal,
            body: JSON.stringify({ project, message: text, sessionId: sessions[project] || "" }),
          }),
      },
      onEvent,
      remember,
    );
    if (!finished) addMsg("error", "Se cortó la conexión. Claude Code sigue trabajando en el servidor; escribe de nuevo para continuar la sesión.");
  } catch (err) {
    if (err.status === 409 && err.body?.jobId) {
      addMsg("tool", "› Claude Code ya estaba trabajando en este proyecto; te muestro cómo va.");
      try {
        await followJob({ jobId: err.body.jobId }, onEvent, remember);
      } catch {}
    } else {
      if (err.status === 401) {
        password = "";
        store.remove(PASSWORD_KEY);
        askPassword(true);
      }
      addMsg("error", err.message || "No pude hablar con el servidor.");
    }
  }
  store.remove(PENDING_KEY);
  if (bubble && !bubble.textContent) bubble.remove();
  scene.stopWorking();
  describeSession();
  activeProject = null;
  busy = false;
  sendBtn.disabled = false;
  newSessBtn.disabled = false;
  stopBtn.hidden = true;
}

// ---------- Chat ----------

async function runChat({ text, jobId = null }) {
  busy = true;
  sendBtn.disabled = true;
  const userEl = addMsg("user", text);
  history.push({ role: "user", content: text });
  updateTokens();
  const turns = history.slice();
  scene.startThinking();
  const bubble = addMsg("assistant pending");
  if (jobId) bubble.dataset.note = "retomando la respuesta";

  let raw = "";
  let shownLen = 0;
  let moodParsed = false;
  let failure = null;
  let finished = false;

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
    await followJob(
      {
        jobId,
        start: (signal) =>
          fetch("/api/chat", {
            method: "POST",
            headers: jsonHeaders(),
            signal,
            body: JSON.stringify({ messages: turns, localTime: localTime() }),
          }),
      },
      (evt) => {
        if (evt.type === "text") handleText(evt.text);
        else if (evt.type === "advisor") {
          if (bubble.classList.contains("pending")) bubble.dataset.note = "consultando a Opus";
          scene.setMood("thinking");
        } else if (evt.type === "refusal") failure = "Claude no pudo responder a este mensaje.";
        else if (evt.type === "error") failure = evt.message;
        else if (evt.type === "done") finished = true;
      },
      (id) => store.set(PENDING_KEY, JSON.stringify({ kind: "chat", jobId: id, text })),
    );
    if (!finished && !failure) failure = "La conexión se cortó antes de terminar.";
  } catch (err) {
    if (err.status === 401) {
      password = "";
      store.remove(PASSWORD_KEY);
      askPassword(true);
      failure = "Necesitas la contraseña para hablar con Claude.";
    } else {
      failure = err.message || "No se pudo conectar con el servidor.";
    }
  }
  store.remove(PENDING_KEY);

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
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || busy) return;
  input.value = "";
  autosize();
  if (codeMode) codeRun(text);
  else runChat({ text });
});

// Si Android cerró la app mientras Claude respondía o trabajaba, al volver se retoma.
function resumePending() {
  let pending = null;
  try {
    pending = JSON.parse(store.get(PENDING_KEY) || "null");
  } catch {}
  if (!pending?.jobId || typeof pending.text !== "string") return;
  if (pending.kind === "chat") runChat({ text: pending.text, jobId: pending.jobId });
  else if (pending.kind === "code" && pending.project) codeRun(pending.text, pending);
}

// ---------- Versión nueva publicada: la app se recarga sola ----------
// Cuando Claude Code cambia esta misma app y Render publica, aquí se nota el cambio de versión.
let appVersion = null;
let reloadPending = false;
let reloadNoticeShown = false;

async function checkVersion() {
  try {
    const s = await (await fetch("/api/status", { cache: "no-store" })).json();
    showUsage(s.usage);
    if (!appVersion) appVersion = s.version || null;
    else if (s.version && s.version !== appVersion) reloadPending = true;
  } catch {}
  if (reloadPending) maybeReload();
}

function maybeReload() {
  // No interrumpir: espera a que no haya una respuesta o tarea en curso ni texto a medio escribir.
  if (busy || input.value.trim() || document.visibilityState !== "visible") {
    if (!reloadNoticeShown) {
      reloadNoticeShown = true;
      addMsg("tool", "› Hay una versión nueva del depa; se aplica apenas termines.");
    }
    return;
  }
  addMsg("tool", "› ¡Se publicó una versión nueva del depa! Recargando…");
  scene.setMood("happy");
  setTimeout(() => location.reload(), 1800);
  reloadPending = false;
}

setInterval(checkVersion, 20000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") checkVersion();
});

resumePending();
