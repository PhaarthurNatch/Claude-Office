import { Scene, makeDrawing } from "./scene.js";
import { Voice } from "./voice.js";

// Si la última vez estaba sin energía, la luz empieza apagada (sin un segundo de luz al abrir).
const startOff = (() => {
  try {
    const u = JSON.parse(localStorage.getItem("claude-office:usage") || "null");
    return Boolean(u?.limited) && (!u.limitedUntil || u.limitedUntil * 1000 > Date.now());
  } catch {
    return false;
  }
})();
const scene = new Scene(document.getElementById("scene"), { offDuty: startOff });
window.scene = scene; // útil para depurar desde la consola

// ---------- Sus ruiditos (no sabe hablar) ----------
const MUTE_KEY = "claude-office:muted";
const voice = new Voice();
scene.voice = voice;
try {
  voice.muted = localStorage.getItem(MUTE_KEY) === "1";
} catch {}
// el navegador deja sonar recién después del primer toque
for (const ev of ["pointerdown", "keydown"]) document.addEventListener(ev, () => voice.unlock(), { passive: true });
// con la app en segundo plano no suena nada (ni el microondas)
document.addEventListener("visibilitychange", () => {
  if (document.hidden) voice.ctx?.suspend().catch(() => {});
  else if (voice.ctx) voice.unlock();
});
const soundBtn = document.getElementById("sound");
const showSound = () => {
  soundBtn.textContent = voice.muted ? "🔇" : "🔊";
  soundBtn.setAttribute("aria-label", voice.muted ? "Activar sus ruiditos" : "Silenciar sus ruiditos");
  soundBtn.title = soundBtn.getAttribute("aria-label");
};
soundBtn.addEventListener("click", () => {
  voice.muted = !voice.muted;
  try {
    localStorage.setItem(MUTE_KEY, voice.muted ? "1" : "0");
  } catch {}
  showSound();
  if (!voice.muted) voice.play("happy");
});
showSound();
const log = document.getElementById("log");
const form = document.getElementById("form");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const statusEl = document.getElementById("status");
const doingEl = document.getElementById("doing");
const resetBtn = document.getElementById("reset");
const loginDialog = document.getElementById("login");
const loginForm = document.getElementById("login-form");
const passwordInput = document.getElementById("password");
const loginError = document.getElementById("login-error");

const HISTORY_KEY = "claude-office:history";
const PASSWORD_KEY = "claude-office:password";
const MOOD_TAG = /^\s*\[mood:\s*(\w+)\s*\]\s*/i;
// Lo que hace con el cuerpo (no lo escribe): [act:jump], [act:draw]…
const ACT_TAG = /\[act:\s*([\w-]+)\s*\]/gi;
// Lo que se muestra en el chat: solo sus ruiditos (sin etiquetas ni gestos escritos entre paréntesis)
const cleanReply = (raw) =>
  raw
    .replace(MOOD_TAG, "")
    .replace(ACT_TAG, "")
    .replace(/\[[^\]]*$/, "")
    .replace(/\s*\([^)]*\)?/g, "")
    .replace(/\s{2,}/g, " ")
    .trimStart();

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

let serverMode = null; // "online" | "demo" | "offline"
fetch("/api/status")
  .then((r) => r.json())
  .then((s) => {
    serverMode = s.mock ? "demo" : "online";
    codeBtn.hidden = !s.code;
    appVersion = s.version || null;
    applyUsage(s.usage, s.tokens);
    if (s.needsPassword && !password) askPassword();
    else refreshUsage();
    renderStatus();
  })
  .catch(() => {
    serverMode = "offline";
    renderStatus();
  });

// Debajo del nombre se ve lo que está haciendo en su pieza.
function renderStatus() {
  if (!serverMode) return;
  const label = scene.statusLabel();
  doingEl.textContent = label; // también arriba de la escena
  statusEl.textContent = serverMode === "offline" ? "sin conexión con el servidor" : serverMode === "demo" ? `modo demo · ${label}` : label;
  statusEl.className = `status ${serverMode === "online" ? "online" : "demo"}`;
}
setInterval(renderStatus, 1500);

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
    refreshUsage();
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
    for (const m of history) addMsg(m.role, m.role === "assistant" ? cleanReply(m.content) : m.content);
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
  input.placeholder = codeMode ? "¿Qué hacemos en el proyecto?" : "Escríbele al duende…";
  if (codeMode) loadProjects();
});
projectSel.addEventListener("change", describeSession);
newSessBtn.addEventListener("click", () => {
  if (busy || !projectSel.value) return;
  delete sessions[projectSel.value];
  saveSessions();
  codeLog(projectSel.value, null);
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

// ---------- Imágenes: adjuntar las tuyas y ver las capturas de Claude Code ----------
const attachBtn = document.getElementById("attach");
const fileInput = document.getElementById("file");
const attachmentsEl = document.getElementById("attachments");
let attached = []; // { mediaType, data, url }

// Achica la imagen antes de mandarla: llega más rápido y gasta menos tokens.
async function shrinkImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  const data = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(blob);
  });
  return { mediaType: "image/jpeg", data, url: URL.createObjectURL(blob) };
}

function renderAttachments() {
  attachmentsEl.replaceChildren();
  attachmentsEl.hidden = attached.length === 0;
  attached.forEach((img, i) => {
    const chip = document.createElement("div");
    chip.className = "chip";
    const im = document.createElement("img");
    im.src = img.url;
    im.alt = "Imagen adjunta";
    const x = document.createElement("button");
    x.type = "button";
    x.textContent = "✕";
    x.setAttribute("aria-label", "Quitar imagen");
    x.addEventListener("click", () => {
      attached.splice(i, 1);
      renderAttachments();
    });
    chip.append(im, x);
    attachmentsEl.appendChild(chip);
  });
}

attachBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  for (const f of [...fileInput.files].slice(0, Math.max(0, 4 - attached.length))) {
    try {
      attached.push(await shrinkImage(f));
    } catch {
      addMsg("error", "No pude abrir esa imagen.");
    }
  }
  fileInput.value = "";
  renderAttachments();
});

function takeAttachments() {
  const imgs = attached;
  attached = [];
  renderAttachments();
  return imgs;
}

function addPics(el, urls) {
  if (!urls.length) return;
  const box = document.createElement("div");
  box.className = "pics";
  for (const url of urls) {
    const im = document.createElement("img");
    im.src = url;
    im.alt = "Imagen";
    im.addEventListener("click", () => window.open(url, "_blank"));
    box.appendChild(im);
  }
  el.appendChild(box);
}

function addUserMsg(text, imgs = []) {
  const el = addMsg("user", text);
  addPics(el, imgs.map((i) => i.url));
  return el;
}

// Claude Code escribe [captura:nombre.png] para mostrarte una captura: aquí se ve la imagen.
const CAPTURE_RE = /\[captura:([\w.-]+\.png)\]/g;
async function renderCaptures(el) {
  if (!el) return;
  const names = [...new Set([...el.textContent.matchAll(CAPTURE_RE)].map((m) => m[1]))];
  if (!names.length) return;
  el.textContent = el.textContent.replace(CAPTURE_RE, "").trim();
  const urls = [];
  for (const name of names) {
    try {
      const res = await fetch(`/api/shots/${encodeURIComponent(name)}`, { headers: jsonHeaders() });
      if (res.ok) urls.push(URL.createObjectURL(await res.blob()));
    } catch {}
  }
  addPics(el, urls);
  log.scrollTop = log.scrollHeight;
}

// Lo último que hablaste en cada proyecto, por si el servidor pierde la sesión.
const CODELOG_KEY = "claude-office:code-log";
function codeLog(project, entry) {
  let all = {};
  try {
    all = JSON.parse(store.get(CODELOG_KEY) || "{}") || {};
  } catch {}
  if (entry === null) delete all[project];
  else if (entry) all[project] = [...(all[project] || []), { r: entry.r, t: entry.t.slice(0, 400) }].slice(-8);
  store.set(CODELOG_KEY, JSON.stringify(all));
  return all[project] || [];
}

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

async function codeRun(text, recover = null, images = []) {
  if (!recover && isLimited()) {
    addMsg("user", text);
    const until = limitedUntil ? new Date(limitedUntil * 1000).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }) : "";
    addMsg("error", `Se acabó el uso de tu plan por ahora${until ? `; se renueva a las ${until}` : ""}. Claude está descansando en su pieza.`);
    return;
  }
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
  addUserMsg(text, images);
  const recent = codeLog(project);
  if (!recover) codeLog(project, { r: "user", t: images.length ? `${text} (con ${images.length} imagen/es)` : text });
  const bubbles = [];
  let bubble = addMsg("assistant pending");
  bubbles.push(bubble);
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
      setCodeStatus(`Claude Code está ${ev.label}…`);
      log.scrollTop = log.scrollHeight;
    } else if (ev.type === "text") {
      if (!bubble) {
        bubble = addMsg("assistant");
        bubbles.push(bubble);
      }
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
            body: JSON.stringify({
              project,
              message: text,
              sessionId: sessions[project] || "",
              recent,
              images: images.map(({ mediaType, data }) => ({ mediaType, data })),
            }),
          }),
      },
      onEvent,
      remember,
    );
    if (!finished) addMsg("error", "Se cortó la conexión. Claude Code sigue trabajando en el servidor; escribe de nuevo para continuar la sesión.");
  } catch (err) {
    if (err.status === 429) {
      applyUsage(err.body?.usage);
      addMsg("error", err.message);
    } else if (err.status === 409 && err.body?.jobId) {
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
  const said = bubbles.map((b) => b.textContent).join(" ").trim();
  if (said) codeLog(project, { r: "assistant", t: said.replace(CAPTURE_RE, "") });
  for (const b of bubbles) renderCaptures(b);
  scene.stopWorking();
  describeSession();
  activeProject = null;
  refreshStatus();
  busy = false;
  sendBtn.disabled = false;
  newSessBtn.disabled = false;
  stopBtn.hidden = true;
}

// ---------- Chat ----------

// Sin energía: responde él mismo, sin gastar nada, y sigue con lo suyo.
function restReply(text) {
  addMsg("user", text);
  const until = limitedUntil ? new Date(limitedUntil * 1000).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }) : null;
  const reply = `Uuu…${until ? ` 💤 ${until}` : ""}`;
  addMsg("assistant", reply);
  scene.setMood("sad");
  scene.say(reply);
  scene.endSpeech();
}

async function runChat({ text, jobId = null, images = [] }) {
  if (!jobId && isLimited()) return restReply(text);
  busy = true;
  sendBtn.disabled = true;
  const userEl = addUserMsg(text, images);
  history.push({ role: "user", content: images.length ? `${text} (adjunté ${images.length} imagen/es)` : text });
    const turns = history.slice();
  scene.startThinking();
  const bubble = addMsg("assistant pending");
  if (jobId) bubble.dataset.note = "retomando la respuesta";

  let raw = "";
  let shownLen = 0;
  let moodParsed = false;
  const acts = [];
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
    // lo que hace con el cuerpo, apenas llega cada etiqueta
    for (const m of raw.matchAll(ACT_TAG)) {
      const a = m[1].toLowerCase();
      if (acts.length < [...raw.matchAll(ACT_TAG)].length && !acts.includes(a)) {
        acts.push(a);
        if (a !== "draw") scene.perform(a);
      }
    }
    const visible = cleanReply(raw);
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
            body: JSON.stringify({
              messages: turns,
              localTime: localTime(),
              doing: scene.activityLabel(),
              images: images.map(({ mediaType, data }) => ({ mediaType, data })),
            }),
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
    if (err.status === 429) {
      applyUsage(err.body?.usage);
      userEl.remove();
      bubble.remove();
      history.pop();
      busy = false;
      sendBtn.disabled = false;
      store.remove(PENDING_KEY);
      return restReply(text);
    }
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
  const visible = cleanReply(raw).trim();
  if (!visible && !acts.length) {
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
      maybeGiftDrawing(text, acts.includes("draw"));
    }
  }

  busy = false;
  sendBtn.disabled = false;
  refreshStatus();
  if (!matchMedia("(pointer: coarse)").matches) input.focus();
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (busy) return;
  const images = takeAttachments();
  const text = input.value.trim() || (images.length ? "Mira esta imagen." : "");
  if (!text) return;
  input.value = "";
  autosize();
  if (codeMode) codeRun(text, null, images);
  else runChat({ text, images });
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
    applyUsage(s.usage, s.tokens);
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

// ---------- Contador de uso del plan ----------
const usageEl = document.getElementById("usage");
const USAGE_KEY = "claude-office:usage";
let limitedUntil = null;
let usageLimited = false;

const isLimited = () => usageLimited && (!limitedUntil || limitedUntil * 1000 > Date.now());
const hhmm = (sec) => new Date(sec * 1000).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
const dayHhmm = (sec) => new Date(sec * 1000).toLocaleString("es", { weekday: "short", hour: "2-digit", minute: "2-digit" });

const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
let lastTokens = null;

function applyUsage(u, tokens) {
  if (tokens) lastTokens = tokens;
  if (u) store.set(USAGE_KEY, JSON.stringify(u));
  else {
    // El servidor se reinició y aún no sabe: mostrar lo último conocido.
    try {
      u = JSON.parse(store.get(USAGE_KEY) || "null");
    } catch {}
  }
  if (!u || (!u.fiveHour && !u.sevenDay && !u.limited)) return;
  usageEl.hidden = false;
  const setBar = (bar, label, w) => {
    const pct = w ? Math.round(Math.min(1, w.utilization) * 100) : null;
    const i = document.getElementById(bar);
    i.style.width = `${pct ?? 0}%`;
    i.className = pct >= 85 ? "high" : pct >= 60 ? "mid" : "";
    document.getElementById(label).textContent = pct === null ? "–" : `${pct}%`;
  };
  // la bombilla parpadea más mientras más cerca del límite
  scene.setUsage(Math.max(u.fiveHour?.utilization || 0, u.sevenDay?.utilization || 0));
  setBar("u5", "u5t", u.fiveHour);
  setBar("u7", "u7t", u.sevenDay);
  usageLimited = Boolean(u.limited);
  limitedUntil = u.limitedUntil || null;
  const limitEl = document.getElementById("ulimit");
  limitEl.hidden = !isLimited();
  limitEl.textContent = limitedUntil ? `Sin energía · vuelve a las ${hhmm(limitedUntil)}` : "Sin energía por ahora";
  usageEl.classList.toggle("limited", isLimited());
  const detail = [];
  if (u.fiveHour?.resetsAt) detail.push(`5 h se renueva ${hhmm(u.fiveHour.resetsAt)}`);
  if (u.sevenDay?.resetsAt) detail.push(`semana: ${dayHhmm(u.sevenDay.resetsAt)}`);
  if (lastTokens) detail.push(`tokens hoy ${fmtTok(lastTokens.today)} · semana ${fmtTok(lastTokens.week)}`);
  // Cuánto queda de contexto en esta conversación (≈ 3,5 caracteres por token, de 200k).
  const used = Math.ceil(history.reduce((n, m) => n + m.content.replace(MOOD_TAG, "").length, 0) / 3.5);
  detail.push(`contexto del chat: quedan ~${fmtTok(Math.max(0, 200000 - used))}`);
  document.getElementById("udetail").textContent = detail.join(" · ");
  scene.setOffDuty(isLimited());
}

usageEl.addEventListener("click", () => {
  const d = document.getElementById("udetail");
  d.hidden = !d.hidden || !d.textContent;
});

function refreshStatus() {
  fetch("/api/status", { cache: "no-store" })
    .then((r) => r.json())
    .then((s) => applyUsage(s.usage, s.tokens))
    .catch(() => {});
}
// Cada vez que entras a la app (o vuelves a ella), pregunta el uso actualizado del plan.
let lastUsageCheck = 0;
function refreshUsage() {
  if (serverMode !== "online" || document.hidden || Date.now() - lastUsageCheck < 60000) return;
  lastUsageCheck = Date.now();
  fetch("/api/usage/refresh", { method: "POST", headers: { "x-app-password": password }, cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((s) => s && applyUsage(s.usage, s.tokens))
    .catch(() => {});
}
document.addEventListener("visibilitychange", refreshUsage);

// Cuando llega la hora de renovarse, vuelve a trabajar.
setInterval(() => {
  if (usageLimited && !isLimited()) {
    usageLimited = false;
    usageEl.classList.remove("limited");
    document.getElementById("ulimit").hidden = true;
    scene.setOffDuty(false);
  }
}, 30000);

// ---------- Dibujos que te regala ----------
// Si le pides un dibujo, o cada tantos mensajes amables, te manda uno hecho con crayones.
const DRAW_ASK = /dib[uú]j|p[ií]ntame|crayon/i;
const KIND_WORDS = /gracias|te quiero|lind[oa]|bonit[oa]|amig[oa]|abrazo|cariño|precios[oa]|tiern[oa]|feliz|genial|♥|❤/i;
const KIND_KEY = "claude-office:kind";
const CAPTIONS = {
  nosotros: "¡Mmh!",
  familia: "Jiji…",
  cucaracha: "¡Iih!",
  afuera: "¿Hm?",
};

function drawingFor(text) {
  if (/cucarach/i.test(text)) return "cucaracha";
  if (/famil/i.test(text)) return "familia";
  if (/afuera|árbol|arbol|cielo|pájaro|pajaro/i.test(text)) return "afuera";
  if (/nosotros|tú y yo|tu y yo|los dos|de la mano|a mí|a mi\b|conmigo/i.test(text)) return "nosotros";
  const kinds = Object.keys(CAPTIONS);
  return kinds[Math.floor(Math.random() * kinds.length)];
}

function maybeGiftDrawing(text, asked = false) {
  let gift = asked || DRAW_ASK.test(text);
  if (!gift && KIND_WORDS.test(text)) {
    const n = (Number(store.get(KIND_KEY)) || 0) + 1;
    store.set(KIND_KEY, String(n));
    gift = n % 5 === 0;
  }
  if (!gift) return;
  const kind = drawingFor(text);
  // va a su papel, lo dibuja de verdad y te lo trae; ahí aparece en el chat y queda en la galería
  scene.drawGift(() => {
    const seed = Math.floor(Math.random() * 1e9);
    const el = addMsg("assistant", CAPTIONS[kind]);
    addPics(el, [makeDrawing(kind, seed)]);
    saveToGallery(kind, seed);
  });
}

resumePending();

// ---------- Esconder el chat ----------
const CHAT_HIDDEN_KEY = "claude-office:chat-hidden";
const appEl = document.querySelector(".app");
const chatToggle = document.getElementById("chattoggle");
function setChatHidden(hidden) {
  appEl.classList.toggle("chat-hidden", hidden);
  scene.setChatOpen(!hidden);
  chatToggle.setAttribute("aria-expanded", String(!hidden));
  const label = hidden ? "Mostrar el chat" : "Esconder el chat";
  chatToggle.setAttribute("aria-label", label);
  chatToggle.title = label;
  if (!hidden) {
    chatToggle.classList.remove("unread");
    log.scrollTop = log.scrollHeight;
  } else if (document.activeElement === input) input.blur();
  store.set(CHAT_HIDDEN_KEY, hidden ? "1" : "0");
}
chatToggle.addEventListener("click", () => setChatHidden(!appEl.classList.contains("chat-hidden")));
setChatHidden(store.get(CHAT_HIDDEN_KEY) === "1");
// Si llega un mensaje con el chat escondido, la flecha muestra un puntito.
new MutationObserver(() => {
  if (appEl.classList.contains("chat-hidden")) chatToggle.classList.add("unread");
}).observe(log, { childList: true });

// ---------- Zoom con dos dedos (y con la rueda del mouse) ----------
{
  const canvas = document.getElementById("scene");
  const resetBtn = document.getElementById("zoomreset");
  const MAX = 5;
  let z = 1;
  let tx = 0;
  let ty = 0;
  const pointers = new Map();
  let gesture = null;
  let moved = false;

  const apply = () => {
    const w = canvas.offsetWidth;
    const h = canvas.offsetHeight;
    z = Math.min(MAX, Math.max(1, z));
    // la vista puede llegar hasta la orilla del dibujo (así cualquier cuarto queda al medio)
    tx = Math.min(w / 2, Math.max(w / 2 - w * z, tx));
    ty = Math.min(h / 2, Math.max(h / 2 - h * z, ty));
    if (z < 1.02) z = 1, tx = 0, ty = 0;
    canvas.style.transform = z === 1 ? "" : `translate(${tx}px, ${ty}px) scale(${z})`;
    resetBtn.hidden = z === 1;
    scene.zoomed = z > 1;
  };
  // Acercar la vista a un punto del lienzo (suavecito)
  let anim = 0;
  const centerOn = (lx, ly, zz = z) => {
    const [LW, LH] = scene.worldSize;
    const w = canvas.offsetWidth;
    const h = canvas.offsetHeight;
    const goal = { z: zz, tx: w / 2 - (lx / LW) * w * zz, ty: h / 2 - (ly / LH) * h * zz };
    const from = { z, tx, ty };
    const t0 = performance.now();
    cancelAnimationFrame(anim);
    const step = (now) => {
      if (pointers.size) return; // si tocas, manda tu dedo
      const k = Math.min(1, (now - t0) / 600);
      const e = k * k * (3 - 2 * k);
      z = from.z + (goal.z - from.z) * e;
      tx = from.tx + (goal.tx - from.tx) * e;
      ty = from.ty + (goal.ty - from.ty) * e;
      apply();
      if (k < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };
  // Al abrir, la vista está acercada a su cuarto; alejando con dos dedos se ven los dos cuartos completos.
  const START_ZOOM = 1.8;
  requestAnimationFrame(() => {
    const [cx, cy] = scene.roomCenter(1);
    const [LW, LH] = scene.worldSize;
    const w = canvas.offsetWidth;
    const h = canvas.offsetHeight;
    z = START_ZOOM;
    tx = w / 2 - (cx / LW) * w * z;
    ty = h / 2 - (cy / LH) * h * z;
    apply();
  });
  // Si él se cambia de cuarto y estás acercado, la vista lo sigue
  scene.onRoomChange = (room) => {
    if (z <= 1) return;
    const [cx, cy] = scene.roomCenter(room);
    centerOn(cx, cy);
  };
  // esquina del dibujo sin zoom, en coordenadas de la pantalla
  const origin = () => {
    const r = canvas.getBoundingClientRect();
    return { x: r.left - tx, y: r.top - ty };
  };
  const startGesture = () => {
    const pts = [...pointers.values()];
    const o = origin();
    if (pts.length >= 2) {
      const [a, b] = pts;
      const mx = (a.x + b.x) / 2 - o.x;
      const my = (a.y + b.y) / 2 - o.y;
      gesture = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: z, px: (mx - tx) / z, py: (my - ty) / z };
    } else if (pts.length === 1 && !onGoblin) {
      gesture = { kind: "pan", x0: pts[0].x, y0: pts[0].y, tx0: tx, ty0: ty };
    } else gesture = null;
  };

  let onGoblin = false; // si el dedo empieza sobre el duende, es para tocarlo, no para mover la vista
  // la vista se mueve arrastrando desde cualquier parte de la pantalla (no solo sobre el dibujo)
  const area = canvas.parentElement;
  area.style.touchAction = "none";
  area.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, dialog, input, a")) return; // los botones siguen siendo botones
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      moved = false;
      // si el dedo tomó algo de la escena (el duende, la cadena, la lámpara…), la vista no se mueve
      onGoblin = scene.ownsPointer(e.pointerId);
    }
    if (pointers.size >= 2) moved = true;
    startGesture();
  });
  area.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!gesture) return;
    const pts = [...pointers.values()];
    if (gesture.kind === "pinch" && pts.length >= 2) {
      const [a, b] = pts;
      const o = origin();
      z = gesture.z0 * (Math.hypot(a.x - b.x, a.y - b.y) / gesture.d0);
      z = Math.min(MAX, Math.max(1, z));
      tx = (a.x + b.x) / 2 - o.x - gesture.px * z;
      ty = (a.y + b.y) / 2 - o.y - gesture.py * z;
      apply();
    } else if (gesture.kind === "pan" && z > 1) {
      const dx = e.clientX - gesture.x0;
      const dy = e.clientY - gesture.y0;
      if (Math.hypot(dx, dy) > 6) moved = true;
      if (moved) {
        tx = gesture.tx0 + dx;
        ty = gesture.ty0 + dy;
        apply();
      }
    }
  });
  const lift = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    startGesture();
  };
  area.addEventListener("pointerup", lift);
  area.addEventListener("pointercancel", lift);
  area.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && lift(e));
  area.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const o = origin();
      const mx = e.clientX - o.x;
      const my = e.clientY - o.y;
      const px = (mx - tx) / z;
      const py = (my - ty) / z;
      z = Math.min(MAX, Math.max(1, z * Math.exp(-e.deltaY * 0.0015)));
      tx = mx - px * z;
      ty = my - py * z;
      apply();
    },
    { passive: false },
  );
  resetBtn.addEventListener("click", () => {
    z = 1;
    apply();
  });
  // si cambia el tamaño (teclado, chat escondido, girar el celular) la vista se reacomoda
  new ResizeObserver(apply).observe(canvas);
}

// ---------- Galería: todos los dibujos que te ha regalado ----------
const GALLERY_KEY = "claude-office:gallery";
const galleryBtn = document.getElementById("gallery");
const galleryDlg = document.getElementById("gallery-dialog");
const galleryGrid = document.getElementById("gallery-grid");
const galleryView = document.getElementById("gallery-view");

function loadGallery() {
  try {
    const list = JSON.parse(store.get(GALLERY_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function saveToGallery(kind, seed) {
  const list = loadGallery();
  list.push({ kind, seed, at: Date.now() });
  store.set(GALLERY_KEY, JSON.stringify(list.slice(-200)));
}
function openGallery() {
  const list = loadGallery().slice().reverse();
  galleryGrid.textContent = "";
  galleryView.hidden = true;
  galleryGrid.hidden = false;
  if (!list.length) {
    const empty = document.createElement("p");
    empty.className = "gallery-empty";
    empty.textContent = "Todavía no te ha regalado dibujos. Pídele uno.";
    galleryGrid.appendChild(empty);
  }
  for (const d of list) {
    const url = makeDrawing(d.kind, d.seed);
    const item = document.createElement("button");
    item.type = "button";
    item.className = "gallery-item";
    const im = document.createElement("img");
    im.src = url;
    im.alt = "Dibujo";
    const when = document.createElement("span");
    when.textContent = new Date(d.at).toLocaleDateString("es", { day: "numeric", month: "short" });
    item.append(im, when);
    item.addEventListener("click", () => {
      galleryView.querySelector("img").src = url;
      galleryView.hidden = false;
      galleryGrid.hidden = true;
    });
    galleryGrid.appendChild(item);
  }
  galleryDlg.showModal();
}
galleryBtn.addEventListener("click", openGallery);
galleryView.addEventListener("click", () => {
  galleryView.hidden = true;
  galleryGrid.hidden = false;
});
document.getElementById("gallery-close").addEventListener("click", () => galleryDlg.close());
galleryDlg.addEventListener("click", (e) => {
  if (e.target === galleryDlg) galleryDlg.close(); // tocar afuera cierra
});
