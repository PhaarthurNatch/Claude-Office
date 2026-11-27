// Escena 2D en canvas: el departamento y el personaje chibi.
// Todo se dibuja con código (sin imágenes) en un espacio lógico de 960x540.

const W = 960;
const H = 540;
const WALL_BOTTOM = 330;
const S = 1.3; // escala del personaje

const C = {
  outline: "#3a2b2b",
  skin: "#ffe1c9",
  hair: "#5a3a2e",
  hairLight: "#7d5443",
  shirt: "#d97757",
  shirtDark: "#b65e41",
  pants: "#4b4559",
  shoe: "#2e2a33",
  blush: "rgba(255,120,130,0.45)",
};

// Lugares a los que el personaje camina. y = posición de los pies al llegar.
const SPOTS = {
  desk: { x: 255, y: 466, pose: "sitBack", hipsY: 436 },
  window: { x: 480, y: 470, pose: "standBack" },
  couch: { x: 765, y: 440, pose: "sit", hipsY: 404 },
  plant: { x: 548, y: 474, pose: "stand", look: 1 },
  shelf: { x: 150, y: 476, pose: "stand", look: -1 },
  center: { x: 480, y: 490, pose: "stand" },
};
const WANDER_SPOTS = ["desk", "window", "couch", "plant", "shelf"];

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => t * t * (3 - 2 * t);

function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function fillStroke(ctx, fill, lw = 2.5) {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = C.outline;
  ctx.stroke();
}

export class Scene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.t = 0;
    this.scale = 1;
    this.dpr = 1;

    this.ch = {
      x: SPOTS.desk.x,
      y: SPOTS.desk.y,
      tx: SPOTS.desk.x,
      ty: SPOTS.desk.y,
      spot: "desk",
      arrived: true,
      sitT: 1,
      moving: false,
      facing: 0,
      walkPhase: 0,
      look: { x: 0, y: 0 },
      lookTarget: { x: 0, y: 0 },
      nextBlink: 2,
      blink: 0,
    };
    this.mode = "wander"; // "wander" | "attend"
    this.nextMoveAt = 6;
    this.lastInteraction = -999;
    this.mood = "neutral";
    this.moodUntil = 0;
    this.thinking = false;
    this.wavingUntil = 0;
    this.emote = null;
    this.particles = [];
    this.speech = { full: "", shown: 0, active: false, done: true, hideAt: 0 };
    this.nextSteam = 0;
    this.nextDust = 0;

    this.buildStatic();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    canvas.addEventListener("click", (e) => this.onClick(e));

    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this.update(dt);
      this.draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // ---------- API pública (usada por app.js) ----------

  userTyping() {
    if (this.mode !== "attend") this.attend();
    this.lastInteraction = this.t;
  }

  startThinking() {
    this.attend();
    this.thinking = true;
    this.speech = { full: "", shown: 0, active: false, done: false, hideAt: 0 };
  }

  setMood(mood) {
    const valid = ["neutral", "happy", "thinking", "surprised", "sad"];
    this.mood = valid.includes(mood) ? mood : "neutral";
    this.moodUntil = Infinity;
    const { x } = this.ch;
    const headY = this.headWorldY();
    if (this.mood === "happy") {
      if (this.mode === "attend" && Math.random() < 0.6) this.wavingUntil = this.t + 1.6;
      for (let i = 0; i < 3; i++) this.spawn("heart", x + (Math.random() - 0.5) * 40, headY - 30);
    } else if (this.mood === "surprised") {
      this.emote = { char: "!", color: "#e8553f", start: this.t, until: this.t + 1.4 };
    } else if (this.mood === "thinking") {
      this.emote = { char: "?", color: "#5b7bd5", start: this.t, until: this.t + 1.6 };
    }
  }

  say(text) {
    this.thinking = false;
    this.speech.active = true;
    this.speech.full += text;
    this.lastInteraction = this.t;
  }

  endSpeech() {
    this.thinking = false;
    this.speech.done = true;
    this.lastInteraction = this.t;
  }

  fail() {
    this.thinking = false;
    this.speech.done = true;
    this.setMood("sad");
    this.moodUntil = this.t + 5;
  }

  // ---------- Lógica ----------

  attend() {
    this.mode = "attend";
    this.goTo("center");
  }

  goTo(name) {
    const s = SPOTS[name];
    if (this.ch.spot === name && this.ch.arrived) return;
    this.ch.spot = name;
    this.ch.tx = s.x;
    this.ch.ty = s.y;
    this.ch.arrived = false;
  }

  hipsWorldY() {
    const spot = SPOTS[this.ch.spot];
    const standHips = this.ch.y - 16 * S;
    return spot.pose.startsWith("sit") ? lerp(standHips, spot.hipsY, ease(this.ch.sitT)) : standHips;
  }

  headWorldY() {
    return this.hipsWorldY() - 62 * S;
  }

  update(dt) {
    this.t += dt;
    const t = this.t;
    const ch = this.ch;
    const spot = SPOTS[ch.spot];

    // Movimiento
    ch.moving = false;
    if (!ch.arrived) {
      if (ch.sitT > 0) {
        ch.sitT = Math.max(0, ch.sitT - dt * 4); // levantarse antes de caminar
      } else {
        const dx = ch.tx - ch.x;
        const dy = ch.ty - ch.y;
        const dist = Math.hypot(dx, dy);
        const step = 120 * dt;
        if (dist <= step) {
          ch.x = ch.tx;
          ch.y = ch.ty;
          ch.arrived = true;
          if (this.mode === "wander") this.nextMoveAt = t + 7 + Math.random() * 8;
        } else {
          ch.x += (dx / dist) * step;
          ch.y += (dy / dist) * step;
          ch.moving = true;
          ch.facing = Math.sign(dx);
          ch.walkPhase += dt * 11;
        }
      }
    } else if (spot.pose.startsWith("sit")) {
      ch.sitT = Math.min(1, ch.sitT + dt * 4);
    }

    // Deambular por el depa cuando nadie le habla
    if (this.mode === "wander" && ch.arrived && t > this.nextMoveAt) {
      const options = WANDER_SPOTS.filter((s) => s !== ch.spot);
      this.goTo(options[Math.floor(Math.random() * options.length)]);
    }
    const speaking = this.speech.shown < this.speech.full.length;
    if (
      this.mode === "attend" &&
      !this.thinking &&
      !speaking &&
      this.speech.done &&
      t - this.lastInteraction > 30
    ) {
      this.mode = "wander";
      this.nextMoveAt = t + 1;
      this.mood = "neutral";
    }

    // Ánimo vuelve a neutral un rato después de terminar de hablar
    if (this.speech.done && !speaking && this.moodUntil === Infinity) {
      this.moodUntil = t + 8;
    }
    if (t > this.moodUntil) {
      this.mood = "neutral";
      this.moodUntil = 0;
    }

    // Revelado del texto al "hablar"
    const sp = this.speech;
    if (sp.active && sp.shown < sp.full.length) {
      const backlog = sp.full.length - sp.shown;
      const cps = backlog > 220 ? 90 : backlog > 120 ? 55 : 34;
      sp.shown = Math.min(sp.full.length, sp.shown + cps * dt);
      sp.hideAt = 0;
    } else if (sp.active && sp.done && !sp.hideAt) {
      sp.hideAt = t + clamp(sp.full.length / 25, 3, 9);
    }
    if (sp.hideAt && t > sp.hideAt) sp.active = false;

    // Mirada
    if (this.mode === "attend" && ch.arrived) {
      ch.lookTarget = this.thinking ? { x: -2, y: -2.5 } : { x: 0, y: 0 };
    } else if (ch.moving) {
      ch.lookTarget = { x: ch.facing * 2.5, y: 0 };
    } else if (spot.look) {
      ch.lookTarget = { x: spot.look * 2.5, y: -0.5 };
    } else if (Math.random() < dt * 0.4) {
      ch.lookTarget = { x: (Math.random() - 0.5) * 4, y: (Math.random() - 0.5) * 2 };
    }
    ch.look.x = lerp(ch.look.x, ch.lookTarget.x, Math.min(1, dt * 8));
    ch.look.y = lerp(ch.look.y, ch.lookTarget.y, Math.min(1, dt * 8));

    // Parpadeo
    if (t > ch.nextBlink) {
      ch.blink = 0.13;
      ch.nextBlink = t + 2.5 + Math.random() * 3.5;
    }
    ch.blink = Math.max(0, ch.blink - dt);

    // Partículas ambientales
    if (t > this.nextSteam) {
      this.spawn("steam", 318 + (Math.random() - 0.5) * 6, 336);
      this.nextSteam = t + 0.5 + Math.random() * 0.5;
    }
    if (t > this.nextDust && this.daylight() > 0.4) {
      this.spawn("dust", 400 + Math.random() * 170, 240 + Math.random() * 200);
      this.nextDust = t + 0.4;
    }
    if (ch.spot === "couch" && ch.arrived && this.mode === "wander" && Math.random() < dt * 0.6) {
      this.spawn("note", ch.x + 18, this.headWorldY() - 36);
    }
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
  }

  spawn(type, x, y) {
    const p = { type, x, y, life: 0, vx: 0, vy: 0, max: 1, seed: Math.random() * 10 };
    if (type === "heart") Object.assign(p, { vx: (Math.random() - 0.5) * 30, vy: -40 - Math.random() * 20, max: 1.6 });
    if (type === "steam") Object.assign(p, { vy: -14, max: 2.2 });
    if (type === "dust") Object.assign(p, { vx: (Math.random() - 0.5) * 6, vy: -3 + Math.random() * 6, max: 4 });
    if (type === "note") Object.assign(p, { vx: 10 + Math.random() * 10, vy: -25, max: 2 });
    if (type === "sparkle") Object.assign(p, { vx: (Math.random() - 0.5) * 80, vy: -30 - Math.random() * 50, max: 0.9 });
    this.particles.push(p);
  }

  onClick(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const y = ((e.clientY - rect.top) / rect.height) * H;
    const headY = this.headWorldY();
    if (Math.abs(x - this.ch.x) < 45 && y > headY - 45 && y < this.ch.y + 5) {
      for (let i = 0; i < 6; i++) this.spawn("sparkle", this.ch.x, headY);
      this.spawn("heart", this.ch.x, headY - 30);
      if (this.mood === "neutral") {
        this.mood = "happy";
        this.moodUntil = this.t + 2;
      }
    }
  }

  // ---------- Hora del día ----------

  hour() {
    const forced = Number(new URLSearchParams(location.search).get("hora"));
    if (forced >= 0 && forced < 24 && location.search.includes("hora=")) return forced;
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  }

  daylight() {
    const h = this.hour();
    if (h >= 7.5 && h <= 17.5) return 1;
    if (h > 17.5 && h < 20) return 1 - (h - 17.5) / 2.5;
    if (h > 5 && h < 7.5) return (h - 5) / 2.5;
    return 0;
  }

  // ---------- Render ----------

  resize() {
    const parent = this.canvas.parentElement;
    const pw = parent.clientWidth;
    const ph = parent.clientHeight;
    const cssW = Math.max(200, Math.min(pw, (ph * W) / H));
    const cssH = (cssW * H) / W;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.scale = cssW / W;
  }

  buildStatic() {
    const r = seeded(7);
    const palette = ["#d97757", "#5b7bd5", "#e9b44c", "#6aa58e", "#a26bb5", "#e07a8a", "#4f6d7a", "#c9b37e"];
    this.books = [];
    for (let shelf = 0; shelf < 3; shelf++) {
      let x = 38;
      const baseY = 205 + shelf * 62;
      while (x < 128) {
        const w = 7 + r() * 8;
        if (x + w > 132) break;
        const h = 32 + r() * 18;
        const lean = r() < 0.12 ? 0.18 : 0;
        this.books.push({ x, y: baseY, w, h, color: palette[Math.floor(r() * palette.length)], lean });
        x += w + 1 + (lean ? 6 : 0);
      }
    }
    this.buildings = [];
    let bx = 380;
    while (bx < 580) {
      const w = 18 + r() * 26;
      const h = 30 + r() * 80;
      const windows = [];
      for (let wy = 6; wy < h - 6; wy += 10) {
        for (let wx = 4; wx < w - 6; wx += 8) windows.push({ x: wx, y: wy, on: r() < 0.45 });
      }
      this.buildings.push({ x: bx, w, h, windows, shade: r() });
      bx += w + 2;
    }
    this.stars = Array.from({ length: 28 }, () => ({ x: 395 + r() * 170, y: 65 + r() * 100, p: r() * 6 }));
    this.clouds = Array.from({ length: 3 }, (_, i) => ({ x: r() * 200, y: 80 + i * 28, s: 0.7 + r() * 0.6 }));
    this.seams = [];
    for (let y = WALL_BOTTOM + 10; y < H; y += 26) {
      const off = r() * 120;
      for (let x = -off; x < W; x += 120 + r() * 60) this.seams.push({ x, y });
    }
  }

  draw() {
    const ctx = this.ctx;
    ctx.setTransform(this.scale * this.dpr, 0, 0, this.scale * this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const ch = this.ch;
    const atDesk = ch.spot === "desk" && ch.sitT > 0;

    this.drawRoom(ctx);
    if (!atDesk) this.drawChair(ctx);
    this.drawCharacter(ctx);
    if (atDesk) this.drawChair(ctx);
    this.drawParticles(ctx);
    this.drawLighting(ctx);
    this.drawEmote(ctx);
    this.drawThought(ctx);
    this.drawSpeech(ctx);
  }

  drawRoom(ctx) {
    const t = this.t;
    // Pared
    ctx.fillStyle = "#f3e2cc";
    ctx.fillRect(0, 0, W, WALL_BOTTOM);
    ctx.fillStyle = "rgba(255,255,255,0.25)";
    for (let x = 0; x < W; x += 48) ctx.fillRect(x, 0, 18, WALL_BOTTOM);
    // Piso de madera
    const floor = ctx.createLinearGradient(0, WALL_BOTTOM, 0, H);
    floor.addColorStop(0, "#a8744c");
    floor.addColorStop(1, "#c4905f");
    ctx.fillStyle = floor;
    ctx.fillRect(0, WALL_BOTTOM, W, H - WALL_BOTTOM);
    ctx.strokeStyle = "rgba(80,45,25,0.25)";
    ctx.lineWidth = 1.5;
    for (let y = WALL_BOTTOM + 10; y < H; y += 26) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    for (const s of this.seams) {
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x, s.y + 26);
      ctx.stroke();
    }
    // Zócalo
    ctx.fillStyle = "#e9d5bb";
    ctx.fillRect(0, WALL_BOTTOM - 4, W, 14);
    ctx.fillStyle = "rgba(60,35,20,0.25)";
    ctx.fillRect(0, WALL_BOTTOM + 10, W, 3);

    this.drawLights(ctx);
    this.drawWindow(ctx);
    this.drawPoster(ctx);
    this.drawClock(ctx);
    this.drawShelf(ctx);
    this.drawDesk(ctx);
    this.drawCouch(ctx);
    this.drawLamp(ctx);
    this.drawPlant(ctx, t);

    // Alfombra
    ctx.beginPath();
    ctx.ellipse(480, 484, 190, 40, 0, 0, Math.PI * 2);
    fillStroke(ctx, "#e7b19c", 2);
    ctx.beginPath();
    ctx.ellipse(480, 484, 160, 30, 0, 0, Math.PI * 2);
    ctx.strokeStyle = "#f6dccd";
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 8]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  drawLights(ctx) {
    // Guirnalda de luces en la pared
    const night = 1 - this.daylight();
    ctx.strokeStyle = "#6b5a4e";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = 160; x <= 940; x += 4) {
      const y = 22 + Math.abs(Math.sin(((x - 160) / 130) * Math.PI)) * 18;
      x === 160 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
    const colors = ["#ffcf6b", "#ff8f8f", "#9fd3ff", "#b8f0a0"];
    let i = 0;
    for (let x = 175; x < 940; x += 32, i++) {
      const y = 22 + Math.abs(Math.sin(((x - 160) / 130) * Math.PI)) * 18 + 6;
      const tw = 0.6 + 0.4 * Math.sin(this.t * 2 + i);
      ctx.beginPath();
      ctx.ellipse(x, y, 3.5, 5, 0, 0, Math.PI * 2);
      ctx.fillStyle = colors[i % 4];
      ctx.globalAlpha = 0.55 + 0.45 * night * tw;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  drawWindow(ctx) {
    const x = 390, y = 60, w = 180, h = 170;
    const day = this.daylight();
    const hour = this.hour();
    const sky = ctx.createLinearGradient(0, y, 0, y + h);
    const dusk = hour > 16 && hour < 21 ? 1 - Math.abs(hour - 18.5) / 2.5 : hour > 4.5 && hour < 8.5 ? 1 - Math.abs(hour - 6.5) / 2 : 0;
    const top = mixColor(mixColor("#1b2146", "#7ec3f0", day), "#f08a5d", clamp(dusk, 0, 1) * 0.5);
    const bottom = mixColor(mixColor("#3a3f72", "#d4eefc", day), "#ffc27a", clamp(dusk, 0, 1) * 0.8);
    sky.addColorStop(0, top);
    sky.addColorStop(1, bottom);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = sky;
    ctx.fillRect(x, y, w, h);
    // Estrellas
    if (day < 0.6) {
      for (const s of this.stars) {
        ctx.globalAlpha = (1 - day / 0.6) * (0.5 + 0.5 * Math.sin(this.t * 2 + s.p));
        ctx.fillStyle = "#fff";
        ctx.fillRect(s.x, s.y, 2, 2);
      }
      ctx.globalAlpha = 1;
    }
    // Sol / luna
    if (day > 0.2) {
      ctx.globalAlpha = day;
      ctx.beginPath();
      ctx.arc(530, 100, 16, 0, Math.PI * 2);
      ctx.fillStyle = "#ffe08a";
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (day < 0.8) {
      ctx.globalAlpha = 1 - day;
      ctx.beginPath();
      ctx.arc(440, 95, 13, 0, Math.PI * 2);
      ctx.fillStyle = "#f4f1dc";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(446, 91, 11, 0, Math.PI * 2);
      ctx.fillStyle = top;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    // Nubes
    for (const c of this.clouds) {
      const cx = x + ((c.x + this.t * 6 * c.s) % (w + 80)) - 40;
      ctx.fillStyle = `rgba(255,255,255,${0.35 + 0.5 * day})`;
      ctx.beginPath();
      ctx.ellipse(cx, c.y, 22 * c.s, 8 * c.s, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + 12 * c.s, c.y - 6 * c.s, 13 * c.s, 9 * c.s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Ciudad
    for (const b of this.buildings) {
      const by = y + h - b.h;
      ctx.fillStyle = mixColor(mixColor("#252a4a", "#8aa0b8", day), "#000", b.shade * 0.25);
      ctx.fillRect(b.x, by, b.w, b.h);
      for (const win of b.windows) {
        if (day < 0.5 && win.on) ctx.fillStyle = "rgba(255,214,120,0.9)";
        else ctx.fillStyle = `rgba(255,255,255,${0.15 * day})`;
        ctx.fillRect(b.x + win.x, by + win.y, 4, 5);
      }
    }
    ctx.restore();
    // Marco
    ctx.lineWidth = 8;
    ctx.strokeStyle = "#fff7ea";
    ctx.strokeRect(x, y, w, h);
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w / 2, y + h);
    ctx.moveTo(x, y + h / 2);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = C.outline;
    ctx.strokeRect(x - 4, y - 4, w + 8, h + 8);
    // Repisa
    roundRect(ctx, x - 14, y + h + 2, w + 28, 10, 3);
    fillStroke(ctx, "#fff7ea", 2);
    // Maceta pequeña en la repisa
    roundRect(ctx, x + 18, y + h - 12, 16, 14, 3);
    fillStroke(ctx, "#d98b62", 2);
    ctx.fillStyle = "#6aa58e";
    ctx.beginPath();
    ctx.ellipse(x + 26, y + h - 16, 9, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    // Cortinas
    const sway = Math.sin(this.t * 0.8) * 2;
    for (const side of [-1, 1]) {
      const cx = side < 0 ? x - 22 : x + w + 22;
      ctx.beginPath();
      ctx.moveTo(cx - 18, y - 16);
      ctx.lineTo(cx + 18, y - 16);
      ctx.quadraticCurveTo(cx + 12 + sway, y + h / 2, cx + 16 + sway * 1.5, y + h + 20);
      ctx.lineTo(cx - 16 + sway * 1.5, y + h + 20);
      ctx.quadraticCurveTo(cx - 12 + sway, y + h / 2, cx - 18, y - 16);
      fillStroke(ctx, "#8fb5a6", 2);
      ctx.strokeStyle = "rgba(40,70,60,0.25)";
      ctx.lineWidth = 2;
      for (const f of [-6, 6]) {
        ctx.beginPath();
        ctx.moveTo(cx + f, y - 10);
        ctx.quadraticCurveTo(cx + f + sway, y + h / 2, cx + f + sway * 1.5, y + h + 16);
        ctx.stroke();
      }
    }
    roundRect(ctx, x - 50, y - 22, w + 100, 7, 3);
    fillStroke(ctx, "#9c6b47", 2);
  }

  drawPoster(ctx) {
    const x = 200, y = 80, w = 90, h = 110;
    roundRect(ctx, x, y, w, h, 3);
    fillStroke(ctx, "#fffaf1", 2.5);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 8, y + 8, w - 16, h - 16);
    ctx.clip();
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, "#ffd29c");
    g.addColorStop(1, "#f29e7c");
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#fff1c9";
    ctx.beginPath();
    ctx.arc(x + w / 2, y + 62, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#c8664a";
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x + 30, y + 66);
    ctx.lineTo(x + 50, y + 84);
    ctx.lineTo(x + 70, y + 60);
    ctx.lineTo(x + w, y + 90);
    ctx.lineTo(x + w, y + h);
    ctx.fill();
    ctx.restore();
  }

  drawClock(ctx) {
    const cx = 720, cy = 95, r = 28;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    fillStroke(ctx, "#fffaf1", 3);
    ctx.fillStyle = C.outline;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.fillRect(cx + Math.cos(a) * (r - 6) - 1, cy + Math.sin(a) * (r - 6) - 1, 2, 2);
    }
    const d = new Date();
    const hA = ((d.getHours() % 12) + d.getMinutes() / 60) / 12 * Math.PI * 2 - Math.PI / 2;
    const mA = (d.getMinutes() + d.getSeconds() / 60) / 60 * Math.PI * 2 - Math.PI / 2;
    const sA = (d.getSeconds() + d.getMilliseconds() / 1000) / 60 * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(hA) * 13, cy + Math.sin(hA) * 13);
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(mA) * 20, cy + Math.sin(mA) * 20);
    ctx.stroke();
    ctx.strokeStyle = C.shirt;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sA) * 22, cy + Math.sin(sA) * 22);
    ctx.stroke();
  }

  drawShelf(ctx) {
    roundRect(ctx, 28, 140, 112, 250, 4);
    fillStroke(ctx, "#9c6b47", 2.5);
    ctx.fillStyle = "#7d5236";
    ctx.fillRect(36, 148, 96, 234);
    for (const b of this.books) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.lean);
      roundRect(ctx, 0, -b.h, b.w, b.h, 1.5);
      fillStroke(ctx, b.color, 1.5);
      ctx.fillStyle = "rgba(255,255,255,0.4)";
      ctx.fillRect(1.5, -b.h + 6, b.w - 3, 2);
      ctx.restore();
    }
    for (let i = 0; i < 4; i++) {
      roundRect(ctx, 32, 205 + i * 62 - (i === 3 ? 0 : 0), 104, 7, 2);
      fillStroke(ctx, "#b07d55", 1.5);
    }
    // Plantita encima
    roundRect(ctx, 60, 122, 22, 18, 3);
    fillStroke(ctx, "#e9e1d4", 2);
    ctx.fillStyle = "#6aa58e";
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.ellipse(71 + i * 8, 116 - Math.abs(i) * -3, 5, 10, i * 0.5 + Math.sin(this.t + i) * 0.05, 0, Math.PI * 2);
      ctx.fill();
    }
    // Globo terráqueo
    ctx.beginPath();
    ctx.arc(112, 124, 12, 0, Math.PI * 2);
    fillStroke(ctx, "#7fb8d8", 2);
    ctx.fillStyle = "#8fc49a";
    ctx.beginPath();
    ctx.ellipse(108, 121, 5, 4, 0.4, 0, Math.PI * 2);
    ctx.ellipse(116, 129, 4, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#9c6b47";
    ctx.fillRect(106, 136, 12, 4);
  }

  drawDesk(ctx) {
    // Patas
    ctx.fillStyle = "#8c5d3e";
    for (const lx of [178, 324]) {
      roundRect(ctx, lx, 362, 9, 64, 2);
      fillStroke(ctx, "#8c5d3e", 2);
    }
    roundRect(ctx, 168, 350, 176, 14, 4);
    fillStroke(ctx, "#b07d55", 2.5);
    // Libros apilados
    roundRect(ctx, 180, 336, 30, 7, 2);
    fillStroke(ctx, "#5b7bd5", 1.5);
    roundRect(ctx, 183, 329, 26, 7, 2);
    fillStroke(ctx, "#e9b44c", 1.5);
    // Laptop (vemos la tapa por detrás)
    const glow = this.ch.spot === "desk" && this.ch.sitT > 0.5;
    if (glow) {
      ctx.fillStyle = "rgba(150,200,255,0.25)";
      roundRect(ctx, 218, 304, 74, 50, 8);
      ctx.fill();
    }
    roundRect(ctx, 224, 310, 62, 40, 4);
    fillStroke(ctx, "#cfd4dc", 2.5);
    roundRect(ctx, 214, 347, 82, 5, 2);
    fillStroke(ctx, "#b9bfc9", 2);
    // Pegatina
    ctx.fillStyle = C.shirt;
    ctx.beginPath();
    ctx.arc(255, 328, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffcf6b";
    ctx.fillRect(266, 318, 8, 8);
    // Taza
    roundRect(ctx, 309, 334, 18, 16, 3);
    fillStroke(ctx, "#fffaf1", 2);
    ctx.beginPath();
    ctx.arc(328, 342, 5, -Math.PI / 2, Math.PI / 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = C.outline;
    ctx.stroke();
    ctx.fillStyle = C.shirt;
    ctx.fillRect(312, 340, 12, 3);
  }

  drawChair(ctx) {
    const x = 255;
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, 448);
    ctx.lineTo(x, 470);
    ctx.moveTo(x - 20, 476);
    ctx.lineTo(x + 20, 476);
    ctx.stroke();
    for (const wx of [x - 20, x + 20]) {
      ctx.beginPath();
      ctx.arc(wx, 478, 3, 0, Math.PI * 2);
      ctx.fillStyle = C.outline;
      ctx.fill();
    }
    roundRect(ctx, x - 26, 440, 52, 9, 4);
    fillStroke(ctx, "#5c6b8a", 2.5);
    roundRect(ctx, x - 22, 412, 44, 30, 9);
    fillStroke(ctx, "#6d7ea1", 2.5);
  }

  drawCouch(ctx) {
    roundRect(ctx, 660, 326, 210, 64, 18);
    fillStroke(ctx, "#7d93b2", 2.5);
    ctx.strokeStyle = "rgba(40,50,80,0.25)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(765, 334);
    ctx.lineTo(765, 384);
    ctx.stroke();
    // Patas
    for (const lx of [672, 850]) {
      roundRect(ctx, lx, 430, 8, 12, 2);
      fillStroke(ctx, "#6b4a33", 2);
    }
    roundRect(ctx, 664, 382, 202, 50, 10);
    fillStroke(ctx, "#8aa1c0", 2.5);
    ctx.beginPath();
    ctx.moveTo(765, 388);
    ctx.lineTo(765, 418);
    ctx.stroke();
    // Brazos
    roundRect(ctx, 640, 356, 34, 78, 14);
    fillStroke(ctx, "#7089aa", 2.5);
    roundRect(ctx, 856, 356, 34, 78, 14);
    fillStroke(ctx, "#7089aa", 2.5);
    // Cojín
    ctx.save();
    ctx.translate(830, 364);
    ctx.rotate(0.2);
    roundRect(ctx, -18, -18, 36, 34, 10);
    fillStroke(ctx, "#e9b44c", 2.5);
    ctx.restore();
    // Manta
    ctx.beginPath();
    ctx.moveTo(676, 332);
    ctx.quadraticCurveTo(690, 360, 682, 420);
    ctx.lineTo(702, 420);
    ctx.quadraticCurveTo(712, 362, 700, 330);
    fillStroke(ctx, "#e7b19c", 2);
  }

  drawLamp(ctx) {
    const x = 912;
    const on = this.daylight() < 0.7;
    ctx.beginPath();
    ctx.ellipse(x, 440, 20, 6, 0, 0, Math.PI * 2);
    fillStroke(ctx, "#6b5a4e", 2);
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, 438);
    ctx.lineTo(x, 230);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 22, 186);
    ctx.lineTo(x + 22, 186);
    ctx.lineTo(x + 32, 232);
    ctx.lineTo(x - 32, 232);
    ctx.closePath();
    fillStroke(ctx, on ? "#ffe2a8" : "#f3e7cf", 2.5);
  }

  drawPlant(ctx, t) {
    const x = 610;
    const leaves = [
      [-24, -58, -0.7, 26], [20, -62, 0.6, 26], [-6, -80, -0.1, 28],
      [-30, -30, -1.1, 20], [28, -34, 1.0, 20], [8, -48, 0.3, 22],
    ];
    for (const [dx, dy, rot, len] of leaves) {
      const sway = Math.sin(t * 1.3 + dx) * 0.05;
      ctx.save();
      ctx.translate(x + dx * 0.4, 402);
      ctx.rotate(rot * 0.6 + sway);
      ctx.strokeStyle = "#4f7d63";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, dy + len * 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, dy, len * 0.55, len, 0, 0, Math.PI * 2);
      fillStroke(ctx, "#6aa58e", 2);
      ctx.strokeStyle = "rgba(30,70,50,0.35)";
      ctx.beginPath();
      ctx.moveTo(0, dy + len * 0.8);
      ctx.lineTo(0, dy - len * 0.8);
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.moveTo(x - 24, 398);
    ctx.lineTo(x + 24, 398);
    ctx.lineTo(x + 18, 442);
    ctx.lineTo(x - 18, 442);
    ctx.closePath();
    fillStroke(ctx, "#d98b62", 2.5);
    roundRect(ctx, x - 27, 394, 54, 9, 3);
    fillStroke(ctx, "#e39c74", 2);
  }

  // ---------- Personaje ----------

  drawCharacter(ctx) {
    const t = this.t;
    const ch = this.ch;
    const spot = SPOTS[ch.spot];
    const seatedPose = spot.pose.startsWith("sit");
    const sitAmount = seatedPose ? ease(ch.sitT) : 0;
    const back = ch.arrived && (spot.pose === "sitBack" || spot.pose === "standBack");
    const seated = sitAmount > 0.5;
    const hipsY = this.hipsWorldY();
    const walkBob = ch.moving ? Math.abs(Math.sin(ch.walkPhase)) * 3 : 0;
    const breathe = Math.sin(t * 2.2);
    const speaking = this.speech.shown < this.speech.full.length;
    const mood = this.thinking ? "thinking" : this.mood;

    // Sombra
    if (!(seated && ch.spot === "couch")) {
      ctx.fillStyle = "rgba(40,20,10,0.18)";
      ctx.beginPath();
      ctx.ellipse(ch.x, ch.y + 2, 24 * S, 6 * S, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(ch.x, hipsY - walkBob);
    ctx.scale(S, S);
    const happyHop = mood === "happy" && speaking ? Math.abs(Math.sin(t * 6)) * 1.5 : 0;
    ctx.translate(0, -happyHop);

    // Piernas
    if (!(back && seated)) this.drawLegs(ctx, seated, ch.moving ? ch.walkPhase : null);

    // Brazos traseros (vista de espalda tecleando)
    const typing = back && seated;
    if (back) {
      const jig = typing ? Math.sin(t * 16) * 1.5 : 0;
      this.drawArm(ctx, -14, -30, typing ? -20 : -19, typing ? -12 + jig : -6);
      this.drawArm(ctx, 14, -30, typing ? 20 : 19, typing ? -12 - jig : -6);
    }

    // Torso
    const sy = 1 + breathe * 0.012;
    ctx.save();
    ctx.scale(1, sy);
    ctx.beginPath();
    ctx.moveTo(-18, 2);
    ctx.lineTo(18, 2);
    ctx.quadraticCurveTo(19, -24, 14, -36);
    ctx.lineTo(-14, -36);
    ctx.quadraticCurveTo(-19, -24, -18, 2);
    ctx.closePath();
    fillStroke(ctx, C.shirt);
    if (!back) {
      // Cuello y detalle
      ctx.beginPath();
      ctx.moveTo(-8, -36);
      ctx.lineTo(0, -28);
      ctx.lineTo(8, -36);
      ctx.fillStyle = "#fff4ea";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = C.outline;
      ctx.stroke();
      ctx.strokeStyle = C.shirtDark;
      ctx.beginPath();
      ctx.moveTo(-10, -12);
      ctx.lineTo(-4, -12);
      ctx.stroke();
    } else {
      ctx.strokeStyle = C.shirtDark;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -32);
      ctx.lineTo(0, -4);
      ctx.stroke();
    }
    ctx.restore();

    // Brazos (vista frontal)
    let lateArm = null;
    if (!back) {
      const swing = ch.moving ? Math.sin(ch.walkPhase) * 7 : Math.sin(t * 2) * 0.8;
      // Brazo izquierdo (del espectador)
      if (seated) this.drawArm(ctx, -14, -30, -16, -6);
      else this.drawArm(ctx, -14, -30, -21 - swing * 0.3, -6 + swing * 0.2);
      // Brazo derecho: depende de la acción
      if (t < this.wavingUntil) {
        lateArm = [14, -30, 30 + Math.sin(t * 16) * 4, -60];
      } else if (mood === "thinking" && ch.arrived) {
        lateArm = [14, -30, 9, -38];
      } else if (speaking && ch.arrived && !seated) {
        const g = (Math.sin(t * 3.1) + 1) / 2;
        this.drawArm(ctx, 14, -30, 26 + g * 4, -22 - g * 10);
      } else if (seated) {
        this.drawArm(ctx, 14, -30, 16, -6);
      } else {
        this.drawArm(ctx, 14, -30, 21 + swing * 0.3, -6 - swing * 0.2);
      }
    }

    // Cabeza
    const headY = -62 + breathe * 0.6;
    const tilt =
      mood === "thinking" ? -0.08 : mood === "happy" ? Math.sin(t * 3) * 0.04 : back && !seated ? 0 : Math.sin(t * 0.7) * 0.02;
    ctx.save();
    ctx.translate(0, headY);
    ctx.rotate(tilt);
    if (back) this.drawHeadBack(ctx, t);
    else this.drawHeadFront(ctx, t, mood, speaking);
    ctx.restore();

    if (lateArm) this.drawArm(ctx, ...lateArm);
    ctx.restore();
  }

  drawLegs(ctx, seated, phase) {
    if (seated) {
      const kick = Math.sin(this.t * 2.4) * 2;
      for (const s of [-1, 1]) {
        roundRect(ctx, s * 8 - 5, -2, 10, 16, 4);
        fillStroke(ctx, C.pants, 2);
        ctx.beginPath();
        ctx.ellipse(s * 8, 16 + (s > 0 ? kick : -kick), 7, 4.5, 0, 0, Math.PI * 2);
        fillStroke(ctx, C.shoe, 2);
      }
      return;
    }
    for (const s of [-1, 1]) {
      const lift = phase === null ? 0 : Math.max(0, Math.sin(phase) * s) * 5;
      roundRect(ctx, s * 7 - 5, -2, 10, 16 - lift, 4);
      fillStroke(ctx, C.pants, 2);
      ctx.beginPath();
      ctx.ellipse(s * 7 + s * 1.5, 14 - lift, 7, 4.5, 0, 0, Math.PI * 2);
      fillStroke(ctx, C.shoe, 2);
    }
  }

  drawArm(ctx, sx, sy, ex, ey) {
    ctx.lineCap = "round";
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.strokeStyle = C.shirt;
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ex, ey, 5, 0, Math.PI * 2);
    fillStroke(ctx, C.skin, 2);
  }

  drawAhoge(ctx, t) {
    const sway = Math.sin(t * 2.5) * 3;
    ctx.beginPath();
    ctx.moveTo(-2, -30);
    ctx.quadraticCurveTo(4 + sway, -52, 14 + sway, -44);
    ctx.quadraticCurveTo(6 + sway, -44, 4, -30);
    fillStroke(ctx, C.hair, 2);
  }

  drawHeadBack(ctx, t) {
    this.drawAhoge(ctx, t);
    // Orejas
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(s * 31, 6, 5, 7, 0, 0, Math.PI * 2);
      fillStroke(ctx, C.skin, 2);
    }
    ctx.beginPath();
    ctx.ellipse(0, 0, 34, 32, 0, 0, Math.PI * 2);
    fillStroke(ctx, C.hair);
    // Nuca con mechones
    ctx.beginPath();
    ctx.moveTo(-26, 18);
    ctx.lineTo(-20, 32);
    ctx.lineTo(-12, 24);
    ctx.lineTo(-4, 34);
    ctx.lineTo(4, 25);
    ctx.lineTo(12, 33);
    ctx.lineTo(20, 24);
    ctx.lineTo(26, 18);
    fillStroke(ctx, C.hair, 2);
    ctx.strokeStyle = C.hairLight;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, -2, 24, -2.6, -1.6);
    ctx.stroke();
  }

  drawHeadFront(ctx, t, mood, speaking) {
    const ch = this.ch;
    this.drawAhoge(ctx, t);
    // Pelo trasero
    ctx.beginPath();
    ctx.ellipse(0, 0, 35, 33, 0, 0, Math.PI * 2);
    ctx.moveTo(-33, 4);
    ctx.quadraticCurveTo(-36, 26, -28, 32);
    ctx.lineTo(-20, 22);
    ctx.lineTo(20, 22);
    ctx.lineTo(28, 32);
    ctx.quadraticCurveTo(36, 26, 33, 4);
    fillStroke(ctx, C.hair);
    // Cara
    ctx.beginPath();
    ctx.ellipse(0, 6, 29, 26, 0, 0, Math.PI * 2);
    fillStroke(ctx, C.skin);
    // Flequillo
    ctx.beginPath();
    ctx.moveTo(-33, 6);
    ctx.bezierCurveTo(-36, -38, 36, -38, 33, 6);
    ctx.lineTo(28, 0);
    ctx.lineTo(22, -8);
    ctx.lineTo(17, 0);
    ctx.lineTo(9, -11);
    ctx.lineTo(2, -3);
    ctx.lineTo(-7, -12);
    ctx.lineTo(-14, -1);
    ctx.lineTo(-22, -9);
    ctx.lineTo(-28, 1);
    ctx.closePath();
    fillStroke(ctx, C.hair);
    ctx.strokeStyle = C.hairLight;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(-4, -6, 22, -2.5, -1.7);
    ctx.stroke();

    // Mejillas
    ctx.fillStyle = mood === "happy" ? "rgba(255,110,120,0.6)" : C.blush;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(s * 18, 17, 5.5, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cejas
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 2;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      if (mood === "sad") {
        ctx.moveTo(s * 15, 1);
        ctx.lineTo(s * 7, -2);
      } else if (mood === "surprised") {
        ctx.moveTo(s * 15, -4);
        ctx.quadraticCurveTo(s * 11, -7, s * 7, -4);
      } else if (mood === "thinking") {
        ctx.moveTo(s * 15, s < 0 ? -3 : 0);
        ctx.lineTo(s * 7, s < 0 ? -4 : 0);
      } else {
        ctx.moveTo(s * 15, -1);
        ctx.quadraticCurveTo(s * 11, -3, s * 7, -1);
      }
      ctx.stroke();
    }

    // Ojos
    const lx = ch.look.x;
    const ly = ch.look.y;
    for (const s of [-1, 1]) {
      const ex = s * 11 + lx;
      const ey = 8 + ly;
      ctx.save();
      ctx.translate(ex, ey);
      if (ch.blink > 0) {
        ctx.strokeStyle = C.outline;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(-4.5, 0);
        ctx.quadraticCurveTo(0, 2.5, 4.5, 0);
        ctx.stroke();
      } else if (mood === "happy") {
        ctx.strokeStyle = C.outline;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(-5, 2);
        ctx.quadraticCurveTo(0, -5, 5, 2);
        ctx.stroke();
      } else if (mood === "surprised") {
        ctx.beginPath();
        ctx.ellipse(0, 0, 5.5, 7, 0, 0, Math.PI * 2);
        fillStroke(ctx, "#fff", 2);
        ctx.beginPath();
        ctx.arc(0, 0.5, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = "#3b2a24";
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(-1, -1, 1.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const squash = mood === "thinking" ? 0.8 : 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, 4.3, 6 * squash, 0, 0, Math.PI * 2);
        ctx.fillStyle = "#3b2a24";
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(-1.4, -2, 1.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(1.5, 2, 0.8, 0, Math.PI * 2);
        ctx.fill();
        if (mood === "thinking") {
          ctx.strokeStyle = C.outline;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(-5, -4);
          ctx.lineTo(5, -4);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Boca
    ctx.save();
    ctx.translate(0, 19);
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 2.2;
    if (speaking) {
      const ch2 = this.speech.full[Math.floor(this.speech.shown)] || " ";
      const voiced = /[\p{L}\p{N}]/u.test(ch2);
      const open = voiced ? 0.35 + 0.65 * Math.abs(Math.sin(t * 17)) : 0.15;
      ctx.beginPath();
      ctx.ellipse(0, 0, 4 + open * 1.5, 1.2 + open * 4.5, 0, 0, Math.PI * 2);
      fillStroke(ctx, "#8a3a3f", 2);
      if (open > 0.5) {
        ctx.fillStyle = "#e9858c";
        ctx.beginPath();
        ctx.ellipse(0, open * 2.5, 2.6, 1.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (mood === "happy") {
      ctx.beginPath();
      ctx.moveTo(-6, -1);
      ctx.quadraticCurveTo(0, 9, 6, -1);
      ctx.closePath();
      fillStroke(ctx, "#8a3a3f", 2);
    } else if (mood === "surprised") {
      ctx.beginPath();
      ctx.ellipse(0, 1, 3, 4, 0, 0, Math.PI * 2);
      fillStroke(ctx, "#8a3a3f", 2);
    } else if (mood === "sad") {
      ctx.beginPath();
      ctx.moveTo(-5, 3);
      ctx.quadraticCurveTo(0, -2, 5, 3);
      ctx.stroke();
    } else if (mood === "thinking") {
      ctx.beginPath();
      ctx.moveTo(-2, 1);
      ctx.quadraticCurveTo(2, -1, 6, 1);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(-4, 0);
      ctx.quadraticCurveTo(0, 4, 4, 0);
      ctx.stroke();
    }
    ctx.restore();

    // Gota de sudor
    if (mood === "sad") {
      const dy = (t * 6) % 6;
      ctx.beginPath();
      ctx.moveTo(30, -6 + dy);
      ctx.quadraticCurveTo(37, 4 + dy, 30, 6 + dy);
      ctx.quadraticCurveTo(23, 4 + dy, 30, -6 + dy);
      fillStroke(ctx, "#a9d8f5", 1.8);
    }
  }

  // ---------- Efectos ----------

  drawParticles(ctx) {
    for (const p of this.particles) {
      const k = p.life / p.max;
      ctx.globalAlpha = Math.max(0, 1 - k);
      if (p.type === "heart") {
        ctx.fillStyle = "#ff6b8a";
        ctx.font = "bold 18px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("♥", p.x + Math.sin(p.life * 6 + p.seed) * 5, p.y);
      } else if (p.type === "note") {
        ctx.fillStyle = "#5b7bd5";
        ctx.font = "bold 16px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(p.seed > 5 ? "♪" : "♫", p.x + Math.sin(p.life * 5) * 4, p.y);
      } else if (p.type === "steam") {
        ctx.globalAlpha = 0.5 * Math.sin(k * Math.PI);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.quadraticCurveTo(p.x + Math.sin(p.life * 3 + p.seed) * 6, p.y - 6, p.x, p.y - 12);
        ctx.stroke();
      } else if (p.type === "dust") {
        ctx.globalAlpha = 0.5 * Math.sin(k * Math.PI) * this.daylight();
        ctx.fillStyle = "#fff6d8";
        ctx.fillRect(p.x, p.y, 2, 2);
      } else if (p.type === "sparkle") {
        ctx.fillStyle = "#ffd36b";
        ctx.font = "bold 14px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("✦", p.x, p.y);
      }
    }
    ctx.globalAlpha = 1;
  }

  drawLighting(ctx) {
    const day = this.daylight();
    // Haz de luz desde la ventana durante el día
    if (day > 0) {
      ctx.save();
      ctx.globalAlpha = 0.12 * day;
      ctx.fillStyle = "#fff4cf";
      ctx.beginPath();
      ctx.moveTo(394, 230);
      ctx.lineTo(566, 230);
      ctx.lineTo(650, 520);
      ctx.lineTo(340, 520);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    const night = 1 - day;
    if (night > 0) {
      ctx.fillStyle = `rgba(18,20,52,${0.38 * night})`;
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const lamp = ctx.createRadialGradient(912, 230, 10, 912, 300, 330);
      lamp.addColorStop(0, `rgba(255,190,110,${0.35 * night})`);
      lamp.addColorStop(1, "rgba(255,190,110,0)");
      ctx.fillStyle = lamp;
      ctx.fillRect(0, 0, W, H);
      if (this.ch.spot === "desk" && this.ch.sitT > 0.5) {
        const scr = ctx.createRadialGradient(255, 330, 5, 255, 330, 120);
        scr.addColorStop(0, `rgba(120,170,255,${0.3 * night})`);
        scr.addColorStop(1, "rgba(120,170,255,0)");
        ctx.fillStyle = scr;
        ctx.fillRect(100, 200, 320, 280);
      }
      ctx.restore();
    }
  }

  drawEmote(ctx) {
    const e = this.emote;
    if (!e || this.t > e.until) return;
    const k = clamp((this.t - e.start) / 0.2, 0, 1);
    const s = 0.6 + 0.4 * ease(k) + Math.sin(this.t * 10) * 0.03;
    const x = this.ch.x + 38;
    const y = this.headWorldY() - 40;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.font = "900 30px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#fff";
    ctx.strokeText(e.char, 0, 0);
    ctx.fillStyle = e.color;
    ctx.fillText(e.char, 0, 0);
    ctx.restore();
  }

  drawThought(ctx) {
    if (!this.thinking || !this.ch.arrived) return;
    const x = this.ch.x + 54;
    const y = this.headWorldY() - 54;
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 2;
    for (const [dx, dy, r] of [[-18, 30, 4], [-10, 20, 6]]) {
      ctx.beginPath();
      ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    roundRect(ctx, x - 6, y - 26, 62, 32, 16);
    ctx.fill();
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const a = 0.3 + 0.7 * Math.max(0, Math.sin(this.t * 5 - i * 0.8));
      ctx.fillStyle = `rgba(58,43,43,${a})`;
      ctx.beginPath();
      ctx.arc(x + 11 + i * 14, y - 10, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawSpeech(ctx) {
    const sp = this.speech;
    if (!sp.active) return;
    const text = sp.full.slice(0, Math.floor(sp.shown)).replace(/\s+/g, " ").trim();
    if (!text) return;
    // En pantallas chicas el canvas se encoge: agrandamos la letra para que siga legible.
    const fs = Math.max(15, 11 / this.scale);
    ctx.font = `${fs}px 'Nunito', system-ui, sans-serif`;
    const maxW = Math.min(300 * (fs / 15), W - 60);
    const words = text.split(" ");
    const lines = [];
    let line = "";
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line);
        line = w;
      } else line = test;
    }
    if (line) lines.push(line);
    const maxLines = fs > 20 ? 3 : 4;
    const shown = lines.slice(-maxLines);
    if (lines.length > maxLines) shown[0] = `… ${shown[0]}`;
    const lh = fs * 1.33;
    const bw = Math.max(...shown.map((l) => ctx.measureText(l).width)) + 28;
    const bh = shown.length * lh + fs * 1.2;
    const ax = this.ch.x;
    const ay = this.headWorldY() - 52;
    const bx = clamp(ax - bw / 2, 10, W - bw - 10);
    const by = Math.max(8, ay - bh - 14);
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    ctx.strokeStyle = C.outline;
    ctx.lineWidth = 2.5;
    roundRect(ctx, bx, by, bw, bh, 14);
    ctx.fill();
    ctx.stroke();
    // Cola del globo
    const tx = clamp(ax, bx + 18, bx + bw - 18);
    ctx.beginPath();
    ctx.moveTo(tx - 9, by + bh - 1);
    ctx.lineTo(tx + 2, by + bh + 13);
    ctx.lineTo(tx + 9, by + bh - 1);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(tx - 8, by + bh - 4, 16, 4);
    ctx.fillStyle = "#2b2222";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    shown.forEach((l, i) => ctx.fillText(l, bx + 14, by + fs * 0.6 + i * lh));
    ctx.textBaseline = "alphabetic";
  }
}

function mixColor(a, b, t) {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const r = Math.round(lerp((pa >> 16) & 255, (pb >> 16) & 255, t));
  const g = Math.round(lerp((pa >> 8) & 255, (pb >> 8) & 255, t));
  const bl = Math.round(lerp(pa & 255, pb & 255, t));
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}
