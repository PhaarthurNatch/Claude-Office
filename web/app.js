// Abuse Goblin — versión web para cualquiera: sin servidor ni Claude.
// Cada navegador tiene su propio duende (todo se guarda en este dispositivo).
import { Scene, makeDrawing, buildSprite, OUTFIT_OPTIONS } from "./scene.js";
import { Voice } from "./voice.js";
import { initCloud } from "./cloud.js";

// La versión de la app (súbela junto con CACHE en sw.js en cada cambio)
const APP_VERSION = "v14";
document.getElementById("version").textContent = APP_VERSION;

// localStorage puede fallar (modo privado, almacenamiento bloqueado): la app sigue igual sin él.
const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch {}
  },
};

const scene = new Scene(document.getElementById("scene"));
window.scene = scene;
scene.setChatOpen(false); // no hay chat: hace sus cosas

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

// ---------- Sus ruiditos ----------
const MUTE_KEY = "duende:muted";
const voice = new Voice();
scene.voice = voice;
voice.muted = store.get(MUTE_KEY) === "1";
for (const ev of ["pointerdown", "keydown"]) document.addEventListener(ev, () => voice.unlock(), { passive: true });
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
  store.set(MUTE_KEY, voice.muted ? "1" : "0");
  showSound();
  if (!voice.muted) voice.play("happy");
});
showSound();

const GALLERY_KEY = "duende:gallery";
const KINDS = ["nosotros", "familia", "cucaracha", "afuera"];

// ---------- Su nombre ----------
const NAME_KEY = "duende:name";
const nameBtn = document.getElementById("name");
const nameText = document.getElementById("name-text");
const nameDlg = document.getElementById("name-dialog");
const nameForm = document.getElementById("name-form");
const nameInput = document.getElementById("name-input");
let goblinName = (store.get(NAME_KEY) || "").trim();
const showName = () => {
  nameText.textContent = goblinName || "Duende";
  document.title = "Abuse Goblin";
};
function askName(first) {
  document.getElementById("name-title").textContent = first ? "¡Hola!" : "Su nombre";
  document.getElementById("name-help").textContent = first
    ? "Un duende vive en este sótano. ¿Cómo se va a llamar el tuyo?"
    : "¿Cómo quieres que se llame?";
  nameInput.value = goblinName;
  nameDlg.showModal();
  setTimeout(() => nameInput.focus(), 50);
}
nameForm.addEventListener("submit", () => {
  const v = nameInput.value.trim().slice(0, 20);
  if (!v) return;
  const changed = v !== goblinName;
  goblinName = v;
  store.set(NAME_KEY, v);
  showName();
  saveCloud();
  if (changed) scene.hopUntil = scene.t + 1.3; // le gusta su nombre: salta de alegría
});
nameDlg.addEventListener("cancel", (e) => {
  if (!goblinName) e.preventDefault(); // la primera vez hay que ponerle nombre
});
nameBtn.addEventListener("click", () => askName(false));
showName();
if (!goblinName) askName(true);

// ---------- Lo que está haciendo ----------
const doingEl = document.getElementById("doing");
setInterval(() => (doingEl.textContent = scene.statusLabel()), 1000);

// ---------- Su casa se guarda (cada uno tiene su propio duende) ----------
const SAVE_KEY = "duende:estado";
function snapshot() {
  const s = scene;
  return {
    v: 1,
    free: Boolean(s.free),
    doors: [s.doorOpen, s.door2Open, s.door4Open].map(Boolean),
    sw: [s.lightSwitch, s.lightSwitch2, s.lightSwitch3, s.lightSwitch4].map((x) => x !== false),
    burn: s.burn || 0,
    bruise: s.bruise || 0,
    box: s.box ? { x: s.box.x, y: s.box.y } : null,
    slots: s.slots?.map((sl) => [sl.full ? 1 : 0, sl.kind, sl.color]),
    loose: (s.loose || []).slice(0, 40).map(({ kind, color, open, x, y, level }) => ({ kind, color, open: Boolean(open), x, y, level: level ? 1 : 0 })),
    goblin: s.goblinState?.(), // dónde estaba y qué hacía
    autoOff: s.autoOff ? { ...s.autoOff } : null,
    doorsOpen: { ...(s.doorsOpen || {}) }, // las puertas del resto de la casa
    sw2: Object.fromEntries([5, 6, 8, 9, 10, 11, 12].map((r) => [r, s[`lightSwitch${r}`] !== false])),
    mud: s.mud || 0,
    outfit: { ...(s.outfit || {}) },
    vase: s.vaseFlowers || 0,
  };
}
function restore() {
  let d;
  try {
    d = JSON.parse(store.get(SAVE_KEY) || "null");
  } catch {
    return;
  }
  applyState(d);
}
function applyState(d) {
  if (!d || d.v !== 1) return;
  const s = scene;
  const num = (v, lo, hi, def) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  s.free = Boolean(d.free);
  if (Array.isArray(d.doors)) [s.doorOpen, s.door2Open, s.door4Open] = d.doors.map(Boolean);
  if (Array.isArray(d.sw)) [s.lightSwitch, s.lightSwitch2, s.lightSwitch3, s.lightSwitch4] = d.sw.map((x) => x !== false);
  s.burn = num(d.burn, 0, 1, 0);
  s.bruise = num(d.bruise, 0, 1, 0);
  if (d.box && s.box) (s.box.x = num(d.box.x, 1, 95 - s.box.w, s.box.x)), (s.box.y = num(d.box.y, 1, 95 - s.box.d, s.box.y));
  if (Array.isArray(d.slots) && s.slots && d.slots.length === s.slots.length) {
    d.slots.forEach(([full, kind, color], i) => {
      const sl = s.slots[i];
      sl.full = Boolean(full);
      if (kind === "can" || kind === "jar") sl.kind = kind;
      if (/^#[0-9a-f]{6}$/i.test(color)) sl.color = color;
    });
  }
  if (Array.isArray(d.loose)) {
    s.loose = d.loose
      .filter((it) => (it.kind === "can" || it.kind === "jar") && /^#[0-9a-f]{6}$/i.test(it.color))
      .map((it) => ({ kind: it.kind, color: it.color, open: Boolean(it.open), x: num(it.x, 4, 188, 50), y: num(it.y, 4, 188, 50), level: it.level ? 1 : 0, fz: 0, vz: 0 }));
  }
  if (d.autoOff && s.autoOff) for (const r of Object.keys(s.autoOff)) s.autoOff[r] = Boolean(d.autoOff[r]);
  if (d.doorsOpen && s.doorsOpen) for (const [k, v] of Object.entries(d.doorsOpen)) if (/^\d+$/.test(k)) s.doorsOpen[k] = Boolean(v);
  if (d.sw2) for (const [k, v] of Object.entries(d.sw2)) if (/^\d+$/.test(k)) s[`lightSwitch${k}`] = v !== false;
  s.mud = num(d.mud, 0, 1, 0);
  if (d.outfit && s.outfit) for (const k of ["skin", "shirt", "hat", "pants"]) if (OUTFIT_OPTIONS[k].some((o) => o.id === d.outfit[k])) s.outfit[k] = d.outfit[k];
  s.vaseFlowers = Math.round(num(d.vase, 0, 5, 0));
  try {
    s.restoreGoblin?.(d.goblin); // vuelve a estar donde estaba, haciendo lo mismo
  } catch {}
}
restore();
const save = () => {
  store.set(SAVE_KEY, JSON.stringify(snapshot()));
  saveCloud();
};
setInterval(save, 15000);
document.addEventListener("visibilitychange", () => document.hidden && save());
window.addEventListener("pagehide", save);

// ---------- Tu cuenta de Google: el mismo duende en todos tus dispositivos ----------
const accountBtn = document.getElementById("account");
const accountDlg = document.getElementById("account-dialog");
let cloud = null;
let cloudUser = null;
let cloudReady = false; // ya se leyó lo que había en la nube (antes no se sobreescribe)
let lastCloud = "";
function cloudData() {
  return { name: goblinName, state: snapshot(), gallery: loadGallery() };
}
async function saveCloud(force = false) {
  if (!cloud || !cloudUser || !cloudReady) return;
  const data = cloudData();
  const text = JSON.stringify(data);
  if (!force && text === lastCloud) return;
  lastCloud = text;
  try {
    await cloud.save(data);
  } catch {
    lastCloud = ""; // se intenta de nuevo la próxima vez
  }
}
function showAccount() {
  accountBtn.hidden = !cloud;
  accountBtn.textContent = "";
  if (cloudUser?.photo) {
    const im = document.createElement("img");
    im.src = cloudUser.photo;
    im.alt = "";
    im.referrerPolicy = "no-referrer";
    accountBtn.appendChild(im);
  } else accountBtn.textContent = cloudUser ? (cloudUser.name || "?").slice(0, 1).toUpperCase() : "👤";
  const label = cloudUser ? `Conectado como ${cloudUser.name || "tu cuenta"}` : "Entrar con Google para guardar tu duende";
  accountBtn.title = label;
  accountBtn.setAttribute("aria-label", label);
  document.getElementById("name-google").hidden = !cloud || Boolean(cloudUser);
}
async function onUser(u) {
  cloudUser = u;
  cloudReady = false;
  showAccount();
  if (!u) return;
  try {
    const d = await cloud.load();
    if (d) {
      // ya tenía un duende guardado: es ese
      if (typeof d.name === "string" && d.name.trim()) {
        goblinName = d.name.trim().slice(0, 20);
        store.set(NAME_KEY, goblinName);
        showName();
        if (nameDlg.open) nameDlg.close();
      }
      if (Array.isArray(d.gallery)) store.set(GALLERY_KEY, JSON.stringify(d.gallery.slice(-200)));
      if (d.state) {
        applyState(d.state);
        store.set(SAVE_KEY, JSON.stringify(snapshot()));
      }
      lastCloud = JSON.stringify(cloudData());
      cloudReady = true;
    } else {
      // primera vez con esta cuenta: se sube el duende de este dispositivo
      cloudReady = true;
      if (!goblinName && cloudUser.name) askName(true);
      await saveCloud(true);
    }
  } catch {
    cloudReady = false;
  }
}
async function signIn() {
  if (!cloud) return;
  try {
    await cloud.signIn();
  } catch {
    alert("No se pudo entrar con Google. Intenta de nuevo.");
  }
}
accountBtn.addEventListener("click", () => {
  if (!cloudUser) return signIn();
  document.getElementById("account-who").textContent = `Conectado como ${cloudUser.name || "tu cuenta de Google"}. Tu duende se guarda en tu cuenta.`;
  accountDlg.showModal();
});
document.getElementById("account-out").addEventListener("click", async () => {
  await saveCloud(true);
  await cloud.signOut();
  accountDlg.close();
});
document.getElementById("account-close").addEventListener("click", () => accountDlg.close());
document.getElementById("name-google").addEventListener("click", (e) => {
  e.preventDefault();
  signIn();
});
initCloud({ onUser: (u) => onUser(u) })
  .then((c) => {
    cloud = c;
    showAccount();
  })
  .catch(() => {});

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

// ---------- Sus dibujos ----------
const galleryBtn = document.getElementById("gallery");
const galleryDlg = document.getElementById("gallery-dialog");
const galleryGrid = document.getElementById("gallery-grid");
const galleryView = document.getElementById("gallery-view");
const galleryTitle = document.getElementById("gallery-title");
const askBtn = document.getElementById("ask-drawing");

function loadGallery() {
  try {
    const list = JSON.parse(store.get(GALLERY_KEY) || "[]");
    return Array.isArray(list) ? list.filter((d) => KINDS.includes(d.kind) && Number.isFinite(d.seed)) : [];
  } catch {
    return [];
  }
}
function saveToGallery(kind, seed) {
  const list = loadGallery();
  list.push({ kind, seed, at: Date.now() });
  store.set(GALLERY_KEY, JSON.stringify(list.slice(-200)));
  saveCloud();
}
function showDrawing(url, title) {
  galleryTitle.textContent = title;
  galleryView.querySelector("img").src = url;
  galleryView.hidden = false;
  galleryGrid.hidden = true;
  if (!galleryDlg.open) galleryDlg.showModal();
}
function openGallery() {
  const list = loadGallery().slice().reverse();
  galleryTitle.textContent = `Dibujos de ${goblinName || "tu duende"}`;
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
    item.addEventListener("click", () => showDrawing(url, galleryTitle.textContent));
    galleryGrid.appendChild(item);
  }
  galleryDlg.showModal();
}
galleryBtn.addEventListener("click", openGallery);
galleryView.addEventListener("click", () => {
  if (!galleryGrid.childElementCount) return galleryDlg.close(); // era un regalo recién hecho
  galleryView.hidden = true;
  galleryGrid.hidden = false;
});
document.getElementById("gallery-close").addEventListener("click", () => galleryDlg.close());
galleryDlg.addEventListener("click", (e) => e.target === galleryDlg && galleryDlg.close());

// Va a su papel, lo dibuja de verdad y te lo trae; queda en la galería.
let drawingNow = false;
function giftDrawing() {
  if (drawingNow || scene.gift || scene.toss) return false;
  drawingNow = true;
  askBtn.disabled = true;
  const kind = KINDS[Math.floor(Math.random() * KINDS.length)];
  scene.drawGift(() => {
    drawingNow = false;
    askBtn.disabled = false;
    const seed = Math.floor(Math.random() * 1e9);
    saveToGallery(kind, seed);
    galleryGrid.textContent = "";
    showDrawing(makeDrawing(kind, seed), `¡${goblinName || "Tu duende"} te hizo un dibujo!`);
  });
  return true;
}
askBtn.addEventListener("click", () => {
  if (!giftDrawing()) {
    // no puede ir: se pregunta qué pasa
    scene.perform?.("shake");
  }
});
// A veces, por su cuenta, te regala uno
setInterval(() => {
  const busy = scene.mode !== "life" || scene.gift || scene.toss || scene.meal || scene.roomDark?.(scene.ch.level ? (scene.ch.y > 96 ? 4 : 3) : scene.ch.y > 96 ? 2 : 1);
  if (!document.hidden && !busy && Math.random() < 0.06) giftDrawing();
}, 60000);

// ---------- El ropero del dormitorio: ropa y color ----------
const wardDlg = document.getElementById("wardrobe-dialog");
const wardOpts = document.getElementById("ward-opts");
const wardCanvas = document.getElementById("ward-preview");
const WARD_TITLES = { skin: "Color", shirt: "Polera", hat: "Gorro", pants: "Trapo" };
let draft = null;
function drawPreview() {
  const sp = buildSprite({ outfit: draft, t: performance.now() / 1000, mood: "happy" });
  wardCanvas.width = sp.w;
  wardCanvas.height = sp.h;
  const ctx = wardCanvas.getContext("2d");
  const img = ctx.createImageData(sp.w, sp.h);
  new Uint32Array(img.data.buffer).set(sp.g);
  ctx.putImageData(img, 0, 0);
}
function buildWardrobe() {
  wardOpts.textContent = "";
  for (const kind of ["skin", "shirt", "hat", "pants"]) {
    const h = document.createElement("h3");
    h.textContent = WARD_TITLES[kind];
    const row = document.createElement("div");
    row.className = "ward-row";
    for (const opt of OUTFIT_OPTIONS[kind]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ward-chip" + (draft[kind] === opt.id ? " on" : "");
      if (opt.c) {
        const sw = document.createElement("i");
        sw.style.background = opt.c[0];
        b.appendChild(sw);
      }
      b.append(opt.label);
      b.addEventListener("click", () => {
        draft[kind] = opt.id;
        buildWardrobe();
        drawPreview();
      });
      row.appendChild(b);
    }
    wardOpts.append(h, row);
  }
}
scene.onWardrobe = () => {
  draft = { ...scene.outfit };
  buildWardrobe();
  drawPreview();
  wardDlg.showModal();
};
document.getElementById("ward-ok").addEventListener("click", () => {
  scene.dress(draft);
  wardDlg.close();
  save();
});
document.getElementById("ward-close").addEventListener("click", () => wardDlg.close());
wardDlg.addEventListener("close", () => (scene.wardrobeOpenUntil = 0));
wardDlg.addEventListener("click", (e) => e.target === wardDlg && wardDlg.close());
