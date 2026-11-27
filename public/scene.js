// Escena en pixel art isométrico: el depa de Claude y su personaje chibi.
// Todo se dibuja pixel por pixel en un lienzo chico (232x216) y luego se agranda sin suavizado.

const LW = 232;
const LH = 216;
const OX = 116;
const OY = 100;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);

// ---------- Colores ----------

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const colCache = new Map();
function col(hex) {
  let c = colCache.get(hex);
  if (c === undefined) {
    const [r, g, b] = rgb(hex);
    c = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
    colCache.set(hex, c);
  }
  return c;
}
function toHex(r, g, b) {
  return `#${[r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
}
function shade(hex, f) {
  const [r, g, b] = rgb(hex);
  const m = (v) => (f > 0 ? v + (255 - v) * f : v * (1 + f));
  return toHex(m(r), m(g), m(b));
}
function mixHex(a, b, t) {
  const A = rgb(a);
  const B = rgb(b);
  return toHex(lerp(A[0], B[0], t), lerp(A[1], B[1], t), lerp(A[2], B[2], t));
}
// Variante más clara u oscura de un color ya empaquetado.
function tweak(c, f) {
  let r = c & 255;
  let g = (c >>> 8) & 255;
  let b = (c >>> 16) & 255;
  if (f > 0) {
    r += (255 - r) * f;
    g += (255 - g) * f;
    b += (255 - b) * f;
  } else {
    r *= 1 + f;
    g *= 1 + f;
    b *= 1 + f;
  }
  return (0xff000000 | (Math.round(b) << 16) | (Math.round(g) << 8) | Math.round(r)) >>> 0;
}
// Material de caja: arriba más claro, cara izquierda base, cara derecha en sombra.
const M = (base, extra = {}) => ({ top: shade(base, 0.16), left: base, right: shade(base, -0.24), ...extra });

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const bayer = (x, y) => (BAYER[((y & 3) << 2) | (x & 3)] + 0.5) / 16;
function hash(a, b = 0) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const BG = col("#101a21");

// ---------- Proyección isométrica y relleno de caras ----------
// Mundo: x hacia abajo-derecha, y hacia abajo-izquierda, z hacia arriba. 1 unidad ≈ 1 pixel.

const proj = (x, y, z) => [OX + x - y, OY + (x + y) / 2 - z];

class Buf {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.img = new ImageData(w, h);
    this.d = new Uint32Array(this.img.data.buffer);
  }
  set(x, y, c) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (c && x >= 0 && y >= 0 && x < this.w && y < this.h) this.d[y * this.w + x] = c;
  }
  dim(x, y, f) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) {
      const i = y * this.w + x;
      this.d[i] = tweak(this.d[i], -f);
    }
  }
}

function bounds(pts, b) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [Math.max(0, Math.floor(x0) - 1), Math.max(0, Math.floor(y0) - 1), Math.min(b.w - 1, Math.ceil(x1)), Math.min(b.h - 1, Math.ceil(y1))];
}

// Cara superior (plano z = Z).
function fillTop(b, x0, y0, x1, y1, z, fn) {
  const [bx0, by0, bx1, by1] = bounds([proj(x0, y0, z), proj(x1, y0, z), proj(x1, y1, z), proj(x0, y1, z)], b);
  for (let py = by0; py <= by1; py++) {
    const s = 2 * (py + 0.5 - OY + z);
    for (let px = bx0; px <= bx1; px++) {
      const a = px + 0.5 - OX;
      const x = (a + s) / 2;
      const y = (s - a) / 2;
      if (x >= x0 && x < x1 && y >= y0 && y < y1) {
        const c = fn(x, y, z, px, py);
        if (c) b.d[py * b.w + px] = c;
      }
    }
  }
}
// Cara que mira hacia +x (plano x = X): se ve abajo a la derecha.
function fillX(b, X, y0, y1, z0, z1, fn) {
  const [bx0, by0, bx1, by1] = bounds([proj(X, y0, z0), proj(X, y1, z0), proj(X, y0, z1), proj(X, y1, z1)], b);
  for (let py = by0; py <= by1; py++) {
    for (let px = bx0; px <= bx1; px++) {
      const y = X - (px + 0.5 - OX);
      const z = (X + y) / 2 - (py + 0.5 - OY);
      if (y >= y0 && y < y1 && z >= z0 && z < z1) {
        const c = fn(X, y, z, px, py);
        if (c) b.d[py * b.w + px] = c;
      }
    }
  }
}
// Cara que mira hacia +y (plano y = Y): se ve abajo a la izquierda.
function fillY(b, Y, x0, x1, z0, z1, fn) {
  const [bx0, by0, bx1, by1] = bounds([proj(x0, Y, z0), proj(x1, Y, z0), proj(x0, Y, z1), proj(x1, Y, z1)], b);
  for (let py = by0; py <= by1; py++) {
    for (let px = bx0; px <= bx1; px++) {
      const x = px + 0.5 - OX + Y;
      const z = (x + Y) / 2 - (py + 0.5 - OY);
      if (x >= x0 && x < x1 && z >= z0 && z < z1) {
        const c = fn(x, Y, z, px, py);
        if (c) b.d[py * b.w + px] = c;
      }
    }
  }
}

function box(b, x, y, z, w, d, h, m) {
  const x1 = x + w;
  const y1 = y + d;
  const z1 = z + h;
  const top = col(m.top);
  const left = col(m.left);
  const right = col(m.right);
  const rim = col(m.rim || shade(m.top, 0.25));
  const lFoot = tweak(left, -0.3);
  const rFoot = tweak(right, -0.3);
  fillX(b, x1, y, y1, z, z1, m.rightFn || ((X, yy, zz) => (z === 0 && zz < 1 ? rFoot : right)));
  fillY(b, y1, x, x1, z, z1, m.leftFn || ((xx, Y, zz) => (z === 0 && zz < 1 ? lFoot : left)));
  fillTop(b, x, y, x1, y1, z1, m.topFn || ((xx, yy) => (w > 2 && d > 2 && (xx >= x1 - 1 || yy >= y1 - 1) ? rim : top)));
}

function ellipse(b, cx, cy, rx, ry, c) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) b.set(x, y, c);
    }
  }
}

// ---------- Pequeños dibujos (corazón, nota, etc.) ----------

const GLYPHS = {
  heart: [".x.x.", "xxxxx", "xxxxx", ".xxx.", "..x.."],
  note: [".xxx", ".x.x", ".x..", "xx..", "xx.."],
  z: ["xxx", "..x", ".x.", "x..", "xxx"],
  spark: [".x.", "xxx", ".x."],
  bang: ["xx", "xx", "xx", "xx", "..", "xx"],
  q: [".xx.", "x..x", "...x", "..x.", "....", "..x."],
};
function glyph(b, name, x, y, c, outline) {
  const rows = GLYPHS[name];
  x = Math.round(x);
  y = Math.round(y);
  if (outline) {
    rows.forEach((r, j) =>
      [...r].forEach((ch, i) => {
        if (ch !== "x") return;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nr = rows[j + dy];
          if (!nr || nr[i + dx] !== "x") b.set(x + i + dx, y + j + dy, outline);
        }
      }),
    );
  }
  rows.forEach((r, j) => [...r].forEach((ch, i) => ch === "x" && b.set(x + i, y + j, c)));
}

// ---------- Personaje (sprite generado por código) ----------

const PAL = {
  o: col("#24181c"),
  h: col("#5a3a2e"),
  H: col("#8a5c42"),
  s: col("#ffe1c9"),
  S: col("#efbd9c"),
  e: col("#2a1c1c"),
  w: col("#ffffff"),
  b: col("#f59a9a"),
  m: col("#8a3a3f"),
  c: col("#d97757"),
  C: col("#ad573c"),
  l: col("#fff1e4"),
  p: col("#4b4559"),
  P: col("#393446"),
  k: col("#2e2a33"),
  d: col("#9fd3f0"),
};

export function buildSprite(o = {}) {
  const W = 22;
  const H = 33;
  const SX = 1;
  const SY = 3;
  const g = new Uint32Array(W * H);
  const { view = "front", pose = "stand", frame = 0, mood = "neutral", blink = false, mouth = 0, arm = "none", look = 0, t = 0, sip = false } = o;
  // Poses con objetos: "book" (leer), "cup" (tomar té), "jacks" (ejercicio), "can" (regar, de espaldas)
  const holding = arm === "book" || arm === "cup" || arm === "jacks" || arm === "can";
  const armsUp = arm === "jacks" && Math.sin(t * 5) > 0;
  const back = view === "back";
  const sit = pose === "sit";
  const walk = pose === "walk";
  const bob = walk && frame % 2 === 1 ? -1 : 0;
  const P = (x, y, c) => {
    const X = x + SX;
    const Y = y + SY;
    if (X >= 0 && Y >= 0 && X < W && Y < H) g[Y * W + X] = c;
  };
  const U = (x, y, c) => P(x, y + bob, c); // parte de arriba del cuerpo (sube y baja al caminar)

  // Piernas
  for (let x = 6; x <= 13; x++) for (let y = 22; y <= 23; y++) P(x, y, x === 13 ? PAL.P : PAL.p);
  if (sit) {
    const kick = Math.sin(t * 3) > 0 ? 1 : 0;
    for (let x = 6; x <= 8; x++) for (let y = 24; y <= 25; y++) P(x, y + kick, PAL.k);
    for (let x = 11; x <= 13; x++) for (let y = 24; y <= 25; y++) P(x, y + 1 - kick, PAL.k);
  } else {
    const lUp = walk && frame === 0 ? 1 : 0;
    const rUp = walk && frame === 2 ? 1 : 0;
    for (let y = 24; y <= 25 - lUp; y++) P(7, y, PAL.p), P(8, y, PAL.p);
    for (let y = 24; y <= 25 - rUp; y++) P(11, y, PAL.p), P(12, y, PAL.P);
    for (let x = 6; x <= 8; x++) for (let y = 26 - lUp; y <= 27 - lUp; y++) P(x, y, PAL.k);
    for (let x = 11; x <= 13; x++) for (let y = 26 - rUp; y <= 27 - rUp; y++) P(x, y, PAL.k);
  }

  // Brazos a los lados
  const swing = walk ? (frame === 0 ? 1 : frame === 2 ? -1 : 0) : 0;
  const sideArm = (x, handDx = 0) => {
    for (let y = 16; y <= 19; y++) U(x, y, PAL.c);
    U(x + handDx, 20, PAL.s);
  };
  if (back && arm === "type") {
    const j = Math.sin(t * 18) > 0 ? 1 : 0;
    for (let y = 16; y <= 18; y++) U(5, y + (y === 18 ? j : 0), PAL.c), U(14, y + (y === 18 ? 1 - j : 0), PAL.c);
  } else if (arm === "jacks" && armsUp) {
    // brazos arriba: se dibujan después del torso
  } else if (arm === "book") {
    // se dibujan después del torso, sosteniendo el libro
  } else {
    sideArm(5, swing);
    if (arm === "none" || (back && arm !== "can")) sideArm(14, -swing);
  }

  // Torso
  for (let y = 16; y <= 21; y++) {
    for (let x = 6; x <= 13; x++) U(x, y, x === 13 || y === 21 ? PAL.C : PAL.c);
  }
  for (let x = 6; x <= 13; x++) U(x, 15, x === 9 || x === 10 ? PAL.S : x === 13 ? PAL.C : PAL.c);
  if (back) {
    for (let x = 8; x <= 11; x++) U(x, 16, PAL.C);
  } else {
    U(8, 16, PAL.l);
    U(11, 16, PAL.l);
    U(9, 16, PAL.S);
    U(10, 16, PAL.S);
  }

  // Cabeza
  for (let py = 0; py <= 16; py++) {
    for (let px = 0; px <= 19; px++) {
      const hx = (px + 0.5 - 10) / 7.3;
      const hy = (py + 0.5 - 8) / 6.8;
      if (hx * hx + hy * hy > 1) continue;
      let c = PAL.h;
      if (!back) {
        const fx = (px + 0.5 - 10) / 5.7;
        const fy = (py + 0.5 - 9.8) / 4.9;
        const face = fx * fx + fy * fy <= 1;
        const bangs = py <= 6 || (py === 7 && px % 3 === 0);
        if (face && !bangs) c = PAL.s;
        else if (!face && py >= 11 && px >= 5 && px <= 14) continue; // nada de pelo bajo el mentón
      }
      U(px, py, c);
    }
  }
  for (let py = 8; py <= 13; py++) for (const px of [3, 4, 15, 16]) U(px, py, PAL.h);
  if (back) {
    for (let px = 5; px <= 14; px++) U(px, 14, PAL.h);
    for (let px = 5; px <= 14; px += 2) U(px, 15, PAL.h);
  }
  for (const [x, y] of [[6, 3], [7, 3], [8, 3], [5, 4]]) U(x, y, PAL.H);
  const sway = Math.sin(t * 2.5) > 0.3 ? 1 : 0;
  U(10, 0, PAL.h);
  U(11, -1, PAL.h);
  U(12 + sway, -2, PAL.h);
  U(13 + sway, -2, PAL.h);

  // Objetos y brazos que van delante del cuerpo
  if (arm === "jacks" && armsUp) {
    for (const [x, y] of [[5, 15], [4, 14], [4, 13], [14, 15], [15, 14], [15, 13]]) U(x, y, PAL.c);
    U(4, 12, PAL.s);
    U(15, 12, PAL.s);
  } else if (arm === "jacks") {
    sideArm(14, 0);
  }
  if (arm === "can") {
    // regadera verde en la mano derecha, vista de espaldas
    for (const [x, y] of [[14, 16], [15, 16], [16, 16]]) U(x, y, PAL.c);
    const green = col("#4f9a5c");
    for (let x = 16; x <= 19; x++) for (let y = 15; y <= 17; y++) U(x, y, green);
    U(20, 14, green);
    U(21, 13, green);
    U(17, 14, col("#3d7d4a"));
  }
  if (arm === "book") {
    for (const [x, y] of [[5, 16], [5, 17], [6, 18], [14, 16], [14, 17], [13, 18]]) U(x, y, PAL.c);
    const cover = col("#5b7bd5");
    const page = col("#f6f0e2");
    const flip = Math.sin(t * 0.9) > 0.92;
    for (let x = 7; x <= 12; x++) {
      U(x, 20, cover);
      for (let y = 18; y <= 19; y++) U(x, y, x === 9 || x === 10 ? col("#cfc6b4") : page);
    }
    if (flip) U(11, 17, page), U(12, 17, page);
    U(6, 19, PAL.s);
    U(13, 19, PAL.s);
  }

  if (!back) {
    // Brazo derecho según la acción
    if (arm === "cup") {
      const cupCol = col("#f2efe8");
      const stripe = col("#d97757");
      if (sip) {
        U(14, 16, PAL.c);
        U(13, 15, PAL.c);
        U(12, 14, PAL.s);
        for (let x = 9; x <= 11; x++) for (let y = 12; y <= 14; y++) U(x, y, y === 13 ? stripe : cupCol);
      } else {
        U(14, 16, PAL.c);
        U(14, 17, PAL.c);
        U(14, 18, PAL.s);
        for (let x = 12; x <= 14; x++) for (let y = 15; y <= 17; y++) U(x, y, y === 16 ? stripe : cupCol);
      }
    } else if (arm === "wave") {
      const w = Math.sin(t * 14) > 0 ? 1 : 0;
      U(14, 16, PAL.c);
      U(15, 15, PAL.c);
      U(15, 14, PAL.c);
      U(16 + w, 13, PAL.s);
      U(16 + w, 12, PAL.s);
    } else if (arm === "chin") {
      U(14, 16, PAL.c);
      U(14, 17, PAL.c);
      U(13, 16, PAL.c);
      U(12, 15, PAL.s);
      U(13, 15, PAL.s);
    } else if (arm === "talk") {
      const up = Math.sin(t * 3) > 0 ? 1 : 0;
      U(14, 16, PAL.c);
      U(15, 16, PAL.c);
      U(16, 15 - up, PAL.c);
      U(17, 14 - up, PAL.s);
    } else if (arm !== "none" && !holding) {
      sideArm(14, -swing);
    }

    // Cara
    const le = 6 + look;
    const re = 12 + look;
    const eye = (x, rows) => {
      for (const y of rows) U(x, y, PAL.e), U(x + 1, y, PAL.e);
      U(x, rows[0], PAL.w);
    };
    if (blink || arm === "book" || (arm === "cup" && sip)) {
      for (const x of [le, re]) U(x, 11, PAL.e), U(x + 1, 11, PAL.e);
    } else if (mood === "happy") {
      for (const x of [le, re]) {
        U(x, 10, PAL.e);
        U(x + 1, 10, PAL.e);
        U(x - 1, 11, PAL.e);
        U(x + 2, 11, PAL.e);
      }
    } else if (mood === "surprised") {
      eye(le, [9, 10, 11]);
      eye(re, [9, 10, 11]);
    } else if (mood === "sad") {
      for (const x of [le, re]) U(x, 11, PAL.e), U(x + 1, 11, PAL.e);
      U(le, 10, PAL.e);
      U(re + 1, 10, PAL.e);
    } else if (mood === "thinking") {
      eye(le - 1, [9, 10]);
      eye(re - 1, [9, 10]);
    } else {
      eye(le, [10, 11]);
      eye(re, [10, 11]);
    }
    U(5, 12, PAL.b);
    U(14, 12, PAL.b);
    if (mood === "happy") U(6, 12, PAL.b), U(13, 12, PAL.b);

    let mouthPx;
    if (mouth > 0.5 || mood === "surprised") mouthPx = [[9, 13], [10, 13], [9, 14], [10, 14]];
    else if (mood === "happy") mouthPx = [[8, 13], [9, 13], [10, 13], [11, 13], [9, 14], [10, 14]];
    else if (mood === "sad") mouthPx = [[8, 14], [9, 13], [10, 13], [11, 14]];
    else if (mood === "thinking") mouthPx = [[10, 13], [11, 13]];
    else mouthPx = [[9, 13], [10, 13]];
    if (!(arm === "cup" && sip)) for (const [x, y] of mouthPx) U(x, y, PAL.m);
    if (mood === "sad") U(17, 6, PAL.d), U(17, 7, PAL.d);
  }

  // Contorno automático
  const out = g.slice();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (g[i]) continue;
      if ((x > 0 && g[i - 1]) || (x < W - 1 && g[i + 1]) || (y > 0 && g[i - W]) || (y < H - 1 && g[i + W])) out[i] = PAL.o;
    }
  }
  return { g: out, w: W, h: H, ax: 10 + SX, ay: (sit ? 23 : 27) + SY };
}

function rotateCCW(s) {
  const r = new Uint32Array(s.w * s.h);
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.w; x++) r[(s.w - 1 - x) * s.h + y] = s.g[y * s.w + x];
  }
  return { g: r, w: s.h, h: s.w, ax: Math.floor(s.h / 2), ay: s.w - 3 };
}

function blit(b, s, sx, sy, mirror = false) {
  const x0 = Math.round(sx) - (mirror ? s.w - 1 - s.ax : s.ax);
  const y0 = Math.round(sy) - s.ay;
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.w; x++) {
      const c = s.g[y * s.w + (mirror ? s.w - 1 - x : x)];
      if (c) b.set(x0 + x, y0 + y, c);
    }
  }
}

// Avatar para íconos: busto del personaje en pixel art.
export function renderAvatar(canvas, { maskable = false, rounded = false } = {}) {
  const size = canvas.width;
  const ctx = canvas.getContext("2d");
  const s = buildSprite({ mood: "happy" });
  const cropH = 24;
  const tmp = document.createElement("canvas");
  tmp.width = s.w;
  tmp.height = cropH;
  const img = new ImageData(s.w, cropH);
  new Uint32Array(img.data.buffer).set(s.g.subarray(0, s.w * cropH));
  tmp.getContext("2d").putImageData(img, 0, 0);
  if (rounded) {
    ctx.beginPath();
    ctx.roundRect(0, 0, size, size, size * 0.22);
    ctx.clip();
  }
  const g = ctx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, "#3b5a80");
  g.addColorStop(1, "#16242f");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const px = Math.max(1, Math.floor((size * (maskable ? 0.6 : 0.84)) / s.w));
  ctx.imageSmoothingEnabled = false;
  const w = s.w * px;
  const h = cropH * px;
  ctx.drawImage(tmp, Math.round((size - w) / 2), Math.round(size - h - (maskable ? size * 0.14 : 0)), w, h);
}

// ---------- El depa ----------

// Lugares a los que camina. z = altura del asiento.
const SPOTS = {
  desk: { x: 70, y: 21, z: 10, pose: "sit", view: "back", via: [{ x: 80, y: 31 }] },
  window: { x: 35, y: 10, z: 0, pose: "stand", view: "back" },
  couch: { x: 11, y: 64, z: 8, pose: "sit", view: "front", via: [{ x: 26, y: 64 }] },
  shelf: { x: 18, y: 25, z: 0, pose: "stand", view: "back" },
  rug: { x: 44, y: 60, z: 0, pose: "lie" },
  bed: { x: 77, y: 53, z: 8, pose: "lie", bed: true, via: [{ x: 56, y: 52 }] },
  bedside: { x: 76, y: 60, z: 8, pose: "sit", view: "front", via: [{ x: 62, y: 67 }] },
  plantcare: { x: 25, y: 7, z: 0, pose: "stand", view: "back", mirror: true }, // a la derecha de la planta, mirándola
  center: { x: 58, y: 66, z: 0, pose: "stand", view: "front" },
};
const HUB = { x: 52, y: 46 };

// Su vida en el cuarto: actividades y en qué lugar las hace.
const ACTIVITIES = {
  work: { spot: "desk", label: "trabajando en su escritorio", work: true },
  window: { spot: "window", label: "mirando por la ventana" },
  shelf: { spot: "shelf", label: "eligiendo un libro" },
  plant: { spot: "plantcare", arm: "can", label: "regando la planta" },
  read: { spot: "couch", arm: "book", label: "leyendo en el sofá" },
  bedread: { spot: "bedside", arm: "book", label: "leyendo en la cama" },
  tea: { spot: "couch", arm: "cup", label: "tomando té" },
  music: { spot: "couch", label: "escuchando música" },
  daydream: { spot: "rug", label: "soñando despierto" },
  exercise: { spot: "center", arm: "jacks", label: "haciendo ejercicio" },
  sleep: { spot: "bed", label: "durmiendo", sleep: true },
};

// Qué le gusta hacer a cada hora del día (con pesos). Sin energía, no trabaja.
function routine(hour, offDuty) {
  let list;
  if (hour >= 23 || hour < 7) list = [["sleep", 1]];
  else if (hour < 8.5) list = [["tea", 3], ["exercise", 2], ["window", 2], ["plant", 2]];
  else if (hour < 12.5) list = [["work", 6], ["window", 1], ["plant", 1], ["shelf", 1], ["tea", 1]];
  else if (hour < 14) list = [["tea", 3], ["read", 2], ["music", 2], ["daydream", 1]];
  else if (hour < 18.5) list = [["work", 5], ["shelf", 1], ["window", 1], ["read", 1], ["plant", 1]];
  else if (hour < 20.5) list = [["exercise", 2], ["read", 2], ["music", 2], ["tea", 1], ["daydream", 1]];
  else list = [["bedread", 3], ["read", 2], ["tea", 2], ["music", 1], ["daydream", 1]];
  if (offDuty) {
    list = list.filter(([a]) => a !== "work");
    if (!list.length) list = [["read", 2], ["tea", 2], ["daydream", 1], ["music", 1]];
  }
  return list;
}

export class Scene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.low = document.createElement("canvas");
    this.low.width = LW;
    this.low.height = LH;
    this.lowCtx = this.low.getContext("2d");
    this.buf = new Buf(LW, LH);
    this.t = 0;

    // Al abrir la app ya está haciendo lo que le toca a esta hora (de noche, durmiendo).
    this.offDuty = false;
    this.activity = this.pickActivity();
    const startName = ACTIVITIES[this.activity].spot;
    const start = SPOTS[startName];
    this.ch = {
      x: start.x,
      y: start.y,
      path: [],
      spot: startName,
      seat: start.pose === "stand" ? null : start,
      sitT: 1,
      arrived: true,
      moving: false,
      view: start.view || "front",
      mirror: false,
      frame: 0,
      frameT: 0,
      nextBlink: 2,
      blink: 0,
      look: 0,
    };
    this.mode = "life";
    this.activityUntil = this.activityDuration(this.activity);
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
    this.head = { x: 0, y: 0, foot: 0 };

    this.buildStatic();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    canvas.addEventListener("click", (e) => this.onClick(e));

    let last = performance.now();
    let acc = 0;
    const loop = (now) => {
      acc += Math.min(0.1, (now - last) / 1000);
      last = now;
      // 30 cuadros por segundo bastan para pixel art y ahorran batería en el celular.
      if (acc >= 1 / 31) {
        this.update(Math.min(acc, 0.1));
        this.draw();
        acc = 0;
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // ---------- API pública (usada por app.js) ----------

  userTyping() {
    // Sin energía no se levanta a conversar: sigue con lo suyo.
    if (this.mode === "life" && !this.offDuty) this.attend();
    this.lastInteraction = this.t;
  }

  // Sin energía (se acabó el uso del plan): no trabaja y se dedica a sus cosas.
  setOffDuty(off) {
    if (this.offDuty === off) return;
    this.offDuty = off;
    if (off && this.activity === "work") this.activityUntil = 0;
  }

  // Qué está haciendo ahora, para mostrarlo en la app.
  statusLabel() {
    if (this.mode === "work") return "programando";
    if (this.mode === "attend") return this.thinking ? "pensando" : "conversando contigo";
    const act = ACTIVITIES[this.activity];
    return this.ch.arrived ? act.label : "caminando por su pieza";
  }

  activityLabel() {
    return ACTIVITIES[this.activity]?.label || "descansando";
  }

  hourNow() {
    return this.hour();
  }

  pickActivity() {
    const options = routine(this.hour(), this.offDuty);
    const pool = options.length > 1 ? options.filter(([a]) => a !== this.activity) : options;
    let r = Math.random() * pool.reduce((sum, [, w]) => sum + w, 0);
    for (const [name, w] of pool) if ((r -= w) <= 0) return name;
    return pool[0][0];
  }

  activityDuration(name) {
    return (this.t || 0) + (ACTIVITIES[name].sleep ? 90 : 25 + Math.random() * 45);
  }

  // Modo código: se sienta en el escritorio a teclear mientras Claude Code trabaja.
  startWorking() {
    this.mode = "work";
    this.thinking = false;
    this.speech = { full: "", shown: 0, active: false, done: false, hideAt: 0 };
    this.goTo("desk");
    this.lastInteraction = this.t;
  }

  stopWorking() {
    this.speech.done = true;
    if (this.mode === "work") {
      this.mode = "attend";
      this.goTo("center");
    }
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
    if (this.mood === "happy") {
      if (this.mode === "attend" && Math.random() < 0.6) this.wavingUntil = this.t + 1.6;
      for (let i = 0; i < 3; i++) this.spawn("heart", this.head.x + (Math.random() - 0.5) * 14, this.head.y - 4);
    } else if (this.mood === "surprised") {
      this.emote = { name: "bang", color: col("#ff6b4a"), start: this.t, until: this.t + 1.4 };
    } else if (this.mood === "thinking") {
      this.emote = { name: "q", color: col("#7fa8ff"), start: this.t, until: this.t + 1.6 };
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

  // ---------- Movimiento ----------

  attend() {
    // Si estaba durmiendo, se despierta.
    if (this.mode === "life" && ACTIVITIES[this.activity]?.sleep) {
      this.emote = { name: "bang", color: col("#ffd36b"), start: this.t, until: this.t + 1.2 };
    }
    this.mode = "attend";
    this.goTo("center");
  }

  goTo(name) {
    const ch = this.ch;
    if (ch.spot === name && (ch.arrived || ch.path.length)) return;
    const from = SPOTS[ch.spot];
    const to = SPOTS[name];
    const path = [];
    if (ch.arrived && from.via) path.push(...[...from.via].reverse());
    const last = path[path.length - 1] || ch;
    if (Math.hypot(last.x - HUB.x, last.y - HUB.y) > 8) path.push(HUB);
    if (to.via) path.push(...to.via);
    path.push(to);
    ch.path = path;
    ch.spot = name;
    ch.arrived = false;
  }

  update(dt) {
    this.t += dt;
    const t = this.t;
    const ch = this.ch;

    ch.moving = false;
    if (!ch.arrived) {
      if (ch.seat && ch.sitT > 0) {
        ch.sitT = Math.max(0, ch.sitT - dt * 4); // levantarse antes de caminar
        if (ch.sitT === 0) ch.seat = null;
      } else {
        const target = ch.path[0];
        const dx = target.x - ch.x;
        const dy = target.y - ch.y;
        const dist = Math.hypot(dx, dy);
        const step = 26 * dt;
        if (dist <= step) {
          ch.x = target.x;
          ch.y = target.y;
          ch.path.shift();
          if (!ch.path.length) {
            ch.arrived = true;
            const spot = SPOTS[ch.spot];
            if (spot.pose !== "stand") {
              ch.seat = spot;
              ch.sitT = 0;
            }
            ch.view = spot.view || "front";
            ch.mirror = Boolean(spot.mirror);
            if (this.mode === "life") this.activityUntil = this.activityDuration(this.activity);
          }
        } else {
          ch.x += (dx / dist) * step;
          ch.y += (dy / dist) * step;
          ch.moving = true;
          ch.view = dx + dy >= 0 ? "front" : "back";
          ch.mirror = dx - dy < 0;
          ch.frameT += dt;
          if (ch.frameT > 0.13) {
            ch.frameT = 0;
            ch.frame = (ch.frame + 1) % 4;
          }
        }
      }
    } else if (ch.seat) {
      ch.sitT = Math.min(1, ch.sitT + dt * 4);
    }

    // Su vida: cuando termina una actividad, elige la siguiente según la hora.
    if (this.mode === "life" && ch.arrived && t > this.activityUntil) {
      this.activity = this.pickActivity();
      this.activityUntil = this.activityDuration(this.activity);
      this.goTo(ACTIVITIES[this.activity].spot);
    }
    const speaking = this.speech.shown < this.speech.full.length;
    if (this.mode === "attend" && !this.thinking && !speaking && this.speech.done && t - this.lastInteraction > 30) {
      this.mode = "life";
      this.activityUntil = 0;
      this.mood = "neutral";
    }
    if (this.speech.done && !speaking && this.moodUntil === Infinity) this.moodUntil = t + 8;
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

    if (t > ch.nextBlink) {
      ch.blink = 0.14;
      ch.nextBlink = t + 2.5 + Math.random() * 3.5;
    }
    ch.blink = Math.max(0, ch.blink - dt);
    if (!ch.moving && Math.random() < dt * 0.3) ch.look = this.mode === "attend" ? 0 : Math.floor(Math.random() * 3) - 1;

    // Partículas ambientales
    if (t > this.nextSteam) {
      const [mx, my] = proj(81.5, 7.5, 21);
      this.spawn("steam", mx + (Math.random() - 0.5) * 2, my);
      this.nextSteam = t + 0.35 + Math.random() * 0.4;
    }
    if (t > this.nextDust && this.daylight() > 0.4) {
      const [dx, dy] = proj(26 + Math.random() * 30, 6 + Math.random() * 30, 4 + Math.random() * 40);
      this.spawn("dust", dx, dy);
      this.nextDust = t + 0.3;
    }
    // Detalles de cada actividad
    const doing = this.mode === "life" && ch.arrived && (!ch.seat || ch.sitT > 0.9) ? this.activity : null;
    if (doing === "music" && Math.random() < dt * 0.7) this.spawn("note", this.head.x + 6, this.head.y);
    if (doing === "sleep" && Math.random() < dt * 0.6) this.spawn("z", this.head.x - 6, this.head.y - 2);
    if (doing === "daydream" && Math.random() < dt * 0.5) {
      this.spawn(this.daylight() < 0.5 ? "z" : "note", this.head.x - 4, this.head.y - 2);
    }
    if (doing === "tea" && Math.random() < dt * 2.5) {
      const sipping = this.sipping();
      this.spawn("steam", this.head.x + (sipping ? 0 : 3) + (Math.random() - 0.5) * 2, this.head.y + (sipping ? 11 : 14));
    }
    if (doing === "plant" && this.spout && Math.random() < dt * 14) {
      // el agua sale del pico de la regadera y cae sobre la planta
      const p = this.spawn("drop", this.spout.x, this.spout.y);
      p.vx = this.spout.dir * (10 + Math.random() * 8);
      p.vy = 2 + Math.random() * 4;
    }
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.type === "drop") p.vy += 90 * dt; // gravedad
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
  }

  // Tomando té: cada tanto se lleva la taza a la boca.
  sipping() {
    return this.t % 6 < 1.4;
  }

  spawn(type, x, y) {
    const p = { type, x, y, life: 0, vx: 0, vy: 0, max: 1, seed: Math.random() * 10 };
    if (type === "drop") Object.assign(p, { vy: 22, max: 0.45 });
    if (type === "heart") Object.assign(p, { vx: (Math.random() - 0.5) * 10, vy: -14 - Math.random() * 6, max: 1.6 });
    if (type === "steam") Object.assign(p, { vy: -5, max: 1.8 });
    if (type === "dust") Object.assign(p, { vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, max: 4 });
    if (type === "note" || type === "z") Object.assign(p, { vx: 3 + Math.random() * 3, vy: -8, max: 2 });
    if (type === "spark") Object.assign(p, { vx: (Math.random() - 0.5) * 30, vy: -12 - Math.random() * 16, max: 0.8 });
    this.particles.push(p);
    return p;
  }

  onClick(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * LW;
    const y = ((e.clientY - rect.top) / rect.height) * LH;
    const h = this.head;
    if (Math.abs(x - h.x) < 12 && y > h.y - 4 && y < h.foot + 3) {
      for (let i = 0; i < 6; i++) this.spawn("spark", h.x, h.y + 4);
      this.spawn("heart", h.x, h.y - 4);
      if (this.mood === "neutral") {
        this.mood = "happy";
        this.moodUntil = this.t + 2;
      }
    }
  }

  // ---------- Hora del día ----------

  hour() {
    const q = new URLSearchParams(location.search).get("hora");
    if (q !== null && q !== "" && Number(q) >= 0 && Number(q) < 24) return Number(q);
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

  // ---------- Pantalla ----------

  resize() {
    const parent = this.canvas.parentElement;
    const cs = getComputedStyle(parent);
    const pw = parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ph = parent.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    let s = Math.max(0.5, Math.min(pw / LW, ph / LH));
    if (s >= 2) s = Math.floor(s); // escala entera = pixeles parejos
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${LW * s}px`;
    this.canvas.style.height = `${LH * s}px`;
    this.canvas.width = Math.round(LW * s * this.dpr);
    this.canvas.height = Math.round(LH * s * this.dpr);
    this.cssScale = s;
  }

  buildStatic() {
    let seed = 11;
    const r = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const palette = ["#d97757", "#5b7bd5", "#e9b44c", "#6aa58e", "#a26bb5", "#e07a8a", "#4fa3b8", "#c9b37e"];
    // Libros de la estantería: por cada repisa, lista de [desde y, hasta y, alto, color]
    this.books = [0, 1, 2].map(() => {
      const list = [];
      let y = 7.2;
      while (y < 26.5) {
        const w = 1 + Math.floor(r() * 2.2);
        if (r() < 0.12) {
          y += 2;
          continue;
        }
        list.push([y, Math.min(26.8, y + w), 7 + Math.floor(r() * 4), col(palette[Math.floor(r() * palette.length)])]);
        y += w;
      }
      return list;
    });
    this.skyline = [];
    let x = 22;
    while (x < 48) {
      const w = 2 + Math.floor(r() * 4);
      const h = 3 + Math.floor(r() * 10);
      for (let i = 0; i < w; i++) this.skyline[x + i] = h;
      x += w;
    }
  }

  // ---------- Dibujo ----------

  draw() {
    const b = this.buf;
    b.d.fill(BG);
    const day = this.daylight();
    this.prepareSky(day);
    this.drawWalls(b);
    this.drawFloor(b, day);

    const items = this.furnitureItems();
    const inBed = this.ch.seat?.bed && this.ch.sitT > 0.5;
    items.push({ depth: inBed ? 137 : this.ch.x + this.ch.y + 0.5, draw: () => this.drawCharacter(b) });
    items.sort((a, c) => a.depth - c.depth);
    for (const it of items) it.draw(b);

    this.applyLight(b, day);
    this.drawStringLights(b, day);
    this.drawParticles(b);
    this.drawEmote(b);
    this.drawThought(b);

    this.lowCtx.putImageData(b.img, 0, 0);
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.low, 0, 0, this.canvas.width, this.canvas.height);
    this.drawSpeech(ctx);
  }

  prepareSky(day) {
    const h = this.hour();
    const dusk = h > 16 && h < 21 ? 1 - Math.abs(h - 18.5) / 2.5 : h > 4.5 && h < 8.5 ? 1 - Math.abs(h - 6.5) / 2 : 0;
    const top = mixHex(mixHex("#141a3a", "#6fb6ea", day), "#e8875a", clamp(dusk, 0, 1) * 0.5);
    const bottom = mixHex(mixHex("#2e3466", "#cdebfa", day), "#ffbf73", clamp(dusk, 0, 1) * 0.8);
    this.sky = [0, 1, 2, 3, 4].map((i) => col(mixHex(bottom, top, i / 4)));
    this.skyDay = day;
  }

  windowFn(x, z, px, py) {
    const day = this.skyDay;
    if (x < 22 || x >= 48 || z < 28 || z >= 56) {
      const inner = x >= 21 && x < 49 && z >= 27 && z < 57;
      return inner ? col("#cdbfa8") : col("#efe3cf");
    }
    if ((x >= 34.5 && x < 35.5) || (z >= 41.5 && z < 42.5)) return col("#efe3cf");
    const fx = Math.floor(x);
    const bh = this.skyline[fx] || 0;
    if (z < 28 + bh) {
      const lit = day < 0.5 && hash(fx * 7, Math.floor(z)) > 0.62 && fx % 2 === 0 && Math.floor(z) % 2 === 0;
      if (lit) return col("#ffd27a");
      return col(mixHex("#1d2447", "#7d93ad", day));
    }
    // Sol o luna
    const cx = day > 0.5 ? 44 : 27;
    const cz = 50;
    if (Math.hypot((x - cx) * 0.9, z - cz) < 3.2) {
      if (day > 0.5) return col("#ffe58a");
      if (Math.hypot(x - cx - 1.6, z - cz - 0.8) > 2.6) return col("#f4f1dc");
    }
    // Nubes
    for (const [ox, oz, w] of [[0, 52, 6], [13, 47, 5]]) {
      const ccx = ((this.t * 1.5 + ox) % 32) + 22;
      if (Math.abs(x - ccx) < w && Math.abs(z - oz) < 1.4 - Math.abs(x - ccx) / (w * 2)) {
        return col(day > 0.5 ? "#ffffff" : "#5a6190");
      }
    }
    if (day < 0.6 && hash(fx * 13, Math.floor(z) * 7) > 0.94 && Math.sin(this.t * 2 + fx) > -0.3) return col("#ffffff");
    const k = clamp((z - 28) / 28, 0, 0.999);
    return this.sky[clamp(Math.floor(k * 4 + bayer(px, py)), 0, 4)];
  }

  drawWalls(b) {
    const cap = col(shade("#d9a066", 0.16));
    const wallFn = (base) => {
      const wall = col(base);
      const dot = col(shade(base, 0.1));
      const panel = col(shade(base, -0.18));
      const seam = col(shade(base, -0.3));
      const rail = col(shade(base, 0.2));
      const skirting = col("#2b3d58");
      const crown = col(shade(base, -0.25));
      const ao = col(shade(base, -0.15));
      return (a, z) => {
        if (z < 0) return 0;
        if (z < 3) return skirting;
        if (z >= 69) return crown;
        if (z >= 21 && z < 22) return rail;
        if (z < 21) return a - Math.floor(a / 8) * 8 < 0.8 ? seam : panel;
        if (a < 2) return ao;
        return Math.floor(a) % 6 === 0 && Math.floor(z) % 6 === 0 ? dot : wall;
      };
    };
    const lw = wallFn("#46628a");
    const rw = wallFn("#5273a0");
    const edge = col("#22324a");

    // Pared izquierda (plano x = 0) y pared derecha (plano y = 0)
    fillX(b, 0, -4, 96, -6, 72, (X, y, z) => lw(y, z));
    fillY(b, 96, -4, 0, -6, 72, () => edge);
    fillTop(b, -4, -4, 0, 96, 72, () => cap);
    fillY(b, 0, 0, 96, -6, 72, (x, Y, z) => rw(x, z));
    fillX(b, 96, -4, 0, -6, 72, () => edge);
    fillTop(b, 0, -4, 96, 0, 72, () => cap);

    // Cuadro grande con atardecer
    fillX(b, 0, 54, 76, 28, 50, (X, y, z) => {
      if (y < 55 || y >= 75 || z < 29 || z >= 49) return col("#2b2433");
      if (Math.hypot((y - 69) * 0.8, z - 41) < 3) return col("#fff0b3");
      const ridge = 33 + 6 * (1 - Math.abs(((y - 55) % 10) - 5) / 5);
      if (z < ridge) return col(z < 32 ? "#5b2f45" : "#7a3b4a");
      return col(z > 43 ? "#f6c27a" : z > 37 ? "#f0a06a" : "#e0705a");
    });
    // Noche estrellada
    fillX(b, 0, 38, 52, 30, 44, (X, y, z) => {
      if (y < 39 || y >= 51 || z < 31 || z >= 43) return col("#2b2433");
      if (hash(Math.floor(y) * 3, Math.floor(z) * 5) > 0.9) return col("#ffe58a");
      return col(z > 37 ? "#1f2a5c" : "#2d3d7a");
    });
    // Cuadrito con una hoja
    fillX(b, 0, 41, 49, 48, 56, (X, y, z) => {
      if (y < 42 || y >= 48 || z < 49 || z >= 55) return col("#e8dcc4");
      return Math.abs(y - 45 - (z - 52) * 0.6) < 1.2 ? col("#4f9a5c") : col("#f6f0e2");
    });

    // Ventana con cortinas
    fillY(b, 0, 20, 50, 26, 58, (x, Y, z, px, py) => this.windowFn(x, z, px, py));
    const sway = Math.sin(this.t * 0.8) > 0.6 ? 1 : 0;
    const curtain = (x0, x1) =>
      fillY(b, 0, x0, x1, 23, 61, (x, Y, z) => {
        if (z < 23 + ((Math.floor(x) + sway) % 2)) return 0;
        return Math.floor(x) % 2 === 0 ? col("#c8706a") : col("#a95550");
      });
    curtain(16, 21);
    curtain(49, 54);
    fillY(b, 0, 14, 56, 60, 62, () => col("#6b4a33"));
    box(b, 18, 0, 25, 34, 3, 1.5, M("#efe3cf"));
    box(b, 22, 0.5, 26.5, 3, 2, 2.5, M("#c4683f"));
    for (const [dx, dz] of [[0, 0], [1, 1], [2, 0], [1, -1]]) {
      const [sx, sy] = proj(23 + dx * 0.5, 1.5, 30.5 + dz);
      b.set(sx, sy, col(dz > 0 ? "#6cc07a" : "#4f9a5c"));
    }

    // Reloj con la hora real
    const d = new Date();
    const hA = (((d.getHours() % 12) + d.getMinutes() / 60) / 12) * Math.PI * 2;
    const mA = (d.getMinutes() / 60) * Math.PI * 2;
    fillY(b, 0, 64, 77, 45, 59, (x, Y, z) => {
      const dx = x - 70.5;
      const dz = z - 52;
      const r = Math.hypot(dx, dz);
      if (r > 5.6) return 0;
      if (r > 4.6) return col("#2b2433");
      for (const [a, len] of [[hA, 2.6], [mA, 3.8]]) {
        const ux = Math.sin(a);
        const uz = Math.cos(a);
        const along = dx * ux + dz * uz;
        if (along > -0.3 && along < len && Math.abs(dx * uz - dz * ux) < 0.55) return col("#2b2433");
      }
      return col("#f6efe0");
    });
    // Corcho con notitas
    fillY(b, 0, 79, 91, 29, 40, (x, Y, z) => {
      if (x < 80 || x >= 90 || z < 30 || z >= 39) return col("#7a4a33");
      for (const [nx, nz, c] of [[81, 33, "#ffe58a"], [85, 35, "#8fd0ff"], [86, 30.5, "#ffb3c1"]]) {
        if (x >= nx && x < nx + 3 && z >= nz && z < nz + 3) return col(c);
      }
      return col("#c9925e");
    });
  }

  drawFloor(b, day) {
    const tones = ["#a8693f", "#9c6139", "#b07345"].map(col);
    const seam = col("#74452a");
    const rug = col("#b9473a");
    const rugEdge = col("#e8a15c");
    const rugIn = col("#d9695a");
    fillTop(b, 0, 0, 96, 96, 0, (x, y, z, px, py) => {
      let c;
      const rx = (x - 48) / 22;
      const ry = (y - 60) / 15;
      const rd = rx * rx + ry * ry;
      if (rd < 1) {
        c = rd > 0.78 ? rugEdge : rd > 0.42 && rd < 0.52 ? rugIn : rug;
        if (rd < 0.2 && (Math.floor(x) + Math.floor(y)) % 4 === 0) c = rugIn;
      } else {
        const row = Math.floor(y / 5);
        if (y - row * 5 < 0.7) c = seam;
        else {
          const off = hash(row) * 30;
          const seg = Math.floor((x + off) / 26);
          c = x + off - seg * 26 < 0.8 ? seam : tones[Math.floor(hash(row, seg) * 3)];
          if (hash(px, py) > 0.96) c = tweak(c, -0.12);
        }
      }
      // Luz de la ventana sobre el piso
      if (day > 0 && y >= 3 && y < 46) {
        const s = y * 0.55;
        const edge = Math.min(x - (20 + s), 50 + s - x, y - 3, 46 - y);
        if (edge > 0 && bayer(px, py) < clamp(edge / 5, 0, 1) * day * (1 - (y - 3) / 70)) c = tweak(c, 0.16);
      }
      if (x < 2.5 || y < 2.5) c = tweak(c, -0.22);
      return c;
    });
    fillX(b, 96, 0, 96, -6, 0, (X, y, z) => (z > -1 ? col("#8a5634") : col("#5a361f")));
    fillY(b, 96, 0, 96, -6, 0, (x, Y, z) => (z > -1 ? col("#9a6a45") : col("#6e4328")));
  }

  furnitureItems() {
    const night = 1 - this.daylight();
    const atDesk = this.ch.seat === SPOTS.desk && this.ch.sitT > 0.5;
    const items = [];
    const add = (depth, draw) => items.push({ depth, draw });

    // Planta en la esquina
    add(17, (b) => {
      box(b, 4, 4, 0, 9, 9, 10, M("#c4683f"));
      box(b, 3.5, 3.5, 10, 10, 10, 1.5, M("#d47a50"));
      const [cx, cy] = proj(8.5, 8.5, 12);
      const leaves = [[-8, -6], [7, -8], [0, -16], [-10, -1], [9, -2], [3, -5], [-4, -12], [5, -14], [-2, -3]];
      const off = leaves.map((_, i) => (Math.sin(this.t * 1.2 + i) > 0.7 ? 1 : 0));
      leaves.forEach(([dx, dy], i) => ellipse(b, cx + dx + off[i], cy + dy, 4.6, 2.9, col("#24402c")));
      leaves.forEach(([dx, dy], i) => {
        ellipse(b, cx + dx + off[i], cy + dy, 3.8, 2.1, col(i % 2 ? "#4f9a5c" : "#3d7d4a"));
        b.set(cx + dx + off[i] - 1, cy + dy - 1, col("#78c27f"));
      });
    });

    // Estantería con libros
    add(32, (b) => {
      const wood = M("#7a4a33");
      const back = col("#3d2419");
      const board = col("#9a6243");
      box(b, 0, 14, 0, 10, 22, 46, {
        ...wood,
        rightFn: (X, y, z) => {
          if (y < 15 || y >= 35) return col(wood.right);
          if (z < 2 || (z >= 15 && z < 16.5) || (z >= 29 && z < 30.5) || z >= 44) return board;
          const levels = [2, 16.5, 30.5];
          for (let i = 0; i < 3; i++) {
            const base = levels[i];
            if (z >= base && z < base + 13) {
              for (const [a, bb, h, c] of this.books[i]) {
                if (y + 8 >= a && y + 8 < bb && z < base + h) return z > base + h - 1 ? tweak(c, 0.25) : c;
              }
              return back;
            }
          }
          return back;
        },
      });
      box(b, 1, 26, 46, 8, 8, 5, M("#c9a46a"));
      const [gx, gy] = proj(5, 19, 49);
      ellipse(b, gx, gy, 3, 3, col("#24181c"));
      ellipse(b, gx, gy, 2.2, 2.2, col("#5aa4d6"));
      b.set(gx - 1, gy, col("#6cc07a"));
      b.set(gx, gy + 1, col("#6cc07a"));
    });

    // Escritorio con laptop, libros y taza
    add(60, (b) => {
      const wood = M("#8a5a3b");
      box(b, 56, 0, 0, 2, 2, 14, wood);
      box(b, 56, 13, 0, 2, 2, 14, wood);
      box(b, 76, 0, 0, 12, 15, 14, {
        ...M("#7c5034"),
        leftFn: (x, Y, z) => (z > 7 && z < 8 ? col("#5a3825") : Math.abs(x - 82) < 1 && Math.abs(z - 10.5) < 0.6 ? col("#d9a066") : col("#7c5034")),
      });
      box(b, 55, 0, 14, 34, 16, 3, wood);
      box(b, 57, 4, 17, 5, 7, 2, M("#5b7bd5"));
      box(b, 57.5, 4.5, 19, 4, 6, 2, M("#e9b44c"));
      box(b, 63, 4, 17, 12, 8, 1, M("#b8bcc8"));
      box(b, 63, 2, 18, 12, 1.5, 10, {
        ...M("#b8bcc8"),
        leftFn: (x, Y, z) => {
          if (x < 64 || x >= 74 || z < 19 || z >= 27) return col("#8d92a0");
          const row = Math.floor(27 - z);
          const scroll = atDesk ? Math.floor(this.t * 3) : 0;
          const len = 2 + Math.floor(hash(row + scroll, 3) * 7);
          const indent = Math.floor(hash(row + scroll, 9) * 3);
          if (row % 2 === 1 && x >= 65 + indent && x < 65 + indent + len) {
            return col(["#e9b44c", "#7fd1a6", "#ff8a7a", "#9fc3ff"][(row + scroll) % 4]);
          }
          return col(atDesk || night < 0.5 ? "#26324d" : "#1c2438");
        },
      });
      box(b, 80, 6, 17, 3, 3, 4, {
        ...M("#f2efe8"),
        leftFn: (x, Y, z) => (z >= 18.5 && z < 19.5 ? col("#d97757") : col("#f2efe8")),
      });
      const [hx, hy] = proj(83, 8, 19.5);
      b.set(hx, hy, col("#c9c4bb"));
      b.set(hx + 1, hy, col("#c9c4bb"));
    });

    // Silla: el asiento va antes del personaje y el respaldo después
    add(80, (b) => {
      box(b, 66, 18, 0, 8, 8, 1.5, M("#2a2d3a"));
      box(b, 69, 21, 1.5, 2, 2, 6.5, M("#2a2d3a"));
      box(b, 65, 17, 8, 10, 10, 2, M("#3b3f52"));
    });
    add(100, (b) => box(b, 66, 26, 10, 8, 2, 10, M("#4a5070")));

    // Sofá
    const sofa = M("#4f8a7b");
    add(54, (b) => {
      box(b, 0, 50, 8, 5, 34, 13, M("#467d70"));
      box(b, 0, 50, 0, 17, 4, 13, sofa);
    });
    add(58, (b) =>
      box(b, 0, 54, 0, 17, 26, 8, {
        ...sofa,
        topFn: (x, y) => (Math.abs(y - 67) < 0.6 ? col("#3f7366") : y >= 79 || x >= 16 ? col(shade(sofa.top, 0.2)) : col(sofa.top)),
      }),
    );
    add(84, (b) => box(b, 4, 73, 8, 3, 6, 7, M("#e9b44c")));
    add(88, (b) => box(b, 0, 80, 0, 17, 4, 13, sofa));

    // Cama con almohadas y cobija
    add(118, (b) => {
      const wood = M("#7a4a33");
      box(b, 62, 38, 0, 32, 24, 4, wood);
      box(b, 92, 38, 0, 2, 24, 9, M("#8a5a3b"));
      box(b, 63, 39, 4, 29, 22, 4, {
        ...M("#e8e2d6"),
        topFn: (x, y) => (x <= 64 || y >= 60 ? col("#cfc8ba") : col("#f2efe8")),
      });
      box(b, 85, 51, 8, 6, 9, 2, M("#ffffff"));
      box(b, 85, 40, 8, 6, 9, 2, M("#ffffff"));
    });
    add(136, (b) =>
      box(b, 63, 39, 8, 13, 22, 1.5, {
        ...M("#5b7bd5"),
        topFn: (x, y) => (Math.floor((x + y) / 3) % 2 ? col("#6a8be3") : col("#5b7bd5")),
      }),
    );

    // Lámpara de pie
    add(94, (b) => {
      box(b, 3, 87, 0, 6, 6, 1.5, M("#2d2a33"));
      box(b, 5.5, 89.5, 1.5, 1, 1, 42, M("#3a3644"));
      box(b, 1, 85, 43, 10, 10, 9, night > 0.3 ? M("#ffe6a0", { right: "#f5c86e" }) : M("#efdcb4"));
    });

    // Mesita baja con té y un cojín
    add(160, (b) => {
      const wood = M("#9a6a45");
      for (const [x, y] of [[75, 73], [89, 73], [75, 83], [89, 83]]) box(b, x, y, 0, 2, 2, 5, wood);
      box(b, 74, 72, 5, 18, 14, 2, wood);
      box(b, 78, 76, 7, 6, 5, 1, M("#d97757"));
      box(b, 85, 77, 7, 3, 3, 3, M("#f2efe8"));
      box(b, 77, 88, 0, 12, 6, 3, M("#a65c84"));
    });
    return items;
  }

  drawCharacter(b) {
    const ch = this.ch;
    const t = this.t;
    const seat = ch.seat && ch.sitT > 0.5 ? ch.seat : null;
    const z = ch.seat ? ch.seat.z * ease(ch.sitT) : 0;
    const speaking = this.speech.shown < this.speech.full.length;
    const mood = this.thinking ? "thinking" : this.mood;
    let arm = "none";
    const act = this.mode === "life" && ch.arrived ? ACTIVITIES[this.activity] : null;
    if (seat === SPOTS.desk) arm = "type";
    else if (act?.arm && act.spot === ch.spot && (!seat || ch.sitT > 0.9)) arm = act.arm;
    else if (!seat && ch.arrived && this.mode === "attend") {
      if (t < this.wavingUntil) arm = "wave";
      else if (mood === "thinking") arm = "chin";
      else if (speaking) arm = "talk";
    }
    let mouth = 0;
    if (speaking) {
      const c = this.speech.full[Math.floor(this.speech.shown)] || " ";
      mouth = /[\p{L}\p{N}]/u.test(c) && Math.sin(t * 17) > -0.2 ? 1 : 0;
    }
    let [fx, fy] = proj(ch.x, ch.y, z);
    if (arm === "jacks" && Math.sin(t * 5) > 0) fy -= 1; // saltito al hacer ejercicio

    // En la cama: solo la cabeza sobre la almohada y el cuerpo tapado hasta el cuello, a lo largo de la cama.
    if (seat?.bed) return this.drawSleeper(b, act);

    let sprite;
    let mirror = false;
    if (seat && seat.pose === "lie") {
      sprite = rotateCCW(buildSprite({ mood: "happy", blink: Boolean(act?.sleep) || this.daylight() < 0.5, t }));
      mirror = true;
    } else {
      sprite = buildSprite({
        view: seat ? seat.view : ch.view,
        pose: seat ? "sit" : ch.moving ? "walk" : "stand",
        frame: ch.frame,
        mood,
        blink: ch.blink > 0,
        mouth,
        arm,
        look: ch.moving ? 1 : ch.look,
        t,
        sip: arm === "cup" && this.sipping(),
      });
      mirror = !seat && ch.mirror;
    }
    if (!seat) {
      const [sx, sy] = proj(ch.x, ch.y, 0);
      for (let y = -2; y <= 2; y++) {
        for (let x = -6; x <= 6; x++) if ((x / 6.5) ** 2 + (y / 2.4) ** 2 <= 1) b.dim(sx + x, sy + y, 0.25);
      }
    }
    blit(b, sprite, fx, fy, mirror);
    this.head = { x: Math.round(fx), y: Math.round(fy) - sprite.ay + 3, foot: Math.round(fy) };
    // Dónde está el pico de la regadera (para que el agua salga de ahí)
    if (arm === "can") {
      const SPOUT = { x: 22, y: 16 }; // en la grilla del sprite
      const x0 = Math.round(fx) - (mirror ? sprite.w - 1 - sprite.ax : sprite.ax);
      this.spout = { x: x0 + (mirror ? sprite.w - 1 - SPOUT.x : SPOUT.x), y: Math.round(fy) - sprite.ay + SPOUT.y, dir: mirror ? -1 : 1 };
    } else this.spout = null;
  }

  drawSleeper(b, act) {
    const t = this.t;
    const asleep = Boolean(act?.sleep) || this.daylight() < 0.5;
    // Cabeza sola (sin cuerpo), acostada con la coronilla hacia la cabecera.
    const full = buildSprite({ mood: asleep ? "neutral" : "happy", blink: asleep, t });
    const rows = 19;
    const head = { g: full.g.slice(0, full.w * rows), w: full.w, h: rows, ax: 0, ay: 0 };
    const rot = rotateCCW(head);
    rot.ax = Math.floor(rot.w / 2);
    rot.ay = Math.floor(rot.h / 2);
    const HEAD_X = 87.5;
    const NECK_X = 82;
    box(b, 83, 43.5, 8, 7, 13, 2, M("#ffffff")); // almohada
    const [hx, hy] = proj(HEAD_X, 50, 11.5);
    blit(b, rot, hx, hy, true);
    // Cuerpo bajo la cobija: un bulto a lo largo de la cama, con el borde de la sábana en el cuello.
    const breathe = Math.sin(t * 1.6) > 0.4 ? 0.5 : 0;
    const blanket = M("#5b7bd5");
    box(b, 64, 42, 8, NECK_X - 64, 16, 3 + breathe, {
      ...blanket,
      topFn: (x, y) => (Math.floor((x + y) / 3) % 2 ? col("#6a8be3") : col("#5b7bd5")),
    });
    box(b, NECK_X - 2.5, 42, 8, 2.5, 16, 3.3 + breathe, M("#f2efe8")); // doblez de la sábana
    this.head = { x: Math.round(hx), y: Math.round(hy) - 9, foot: Math.round(hy) + 6 };
    this.spout = null;
  }

  applyLight(b, day) {
    const night = 1 - day;
    if (night < 0.02) return;
    const tr = lerp(1, 0.42, night);
    const tg = lerp(1, 0.47, night);
    const tb = lerp(1, 0.78, night);
    const glows = [];
    const [lx, ly] = proj(6, 90, 46);
    glows.push({ x: lx, y: ly, r: 78, c: [255, 186, 105], k: 0.65 * night });
    if (this.ch.seat === SPOTS.desk && this.ch.sitT > 0.5) {
      const [sx, sy] = proj(69, 4, 23);
      glows.push({ x: sx, y: sy, r: 32, c: [110, 160, 255], k: 0.6 * night });
    }
    const d = b.d;
    for (let y = 0; y < b.h; y++) {
      for (let x = 0; x < b.w; x++) {
        const i = y * b.w + x;
        const v = d[i];
        if (v === BG) continue;
        let r = (v & 255) * tr;
        let g = ((v >>> 8) & 255) * tg;
        let bl = ((v >>> 16) & 255) * tb;
        for (const L of glows) {
          const dist = Math.hypot(x - L.x, (y - L.y) * 1.3);
          if (dist >= L.r) continue;
          // Luz en escalones con tramado, como en el pixel art clásico
          const f = Math.floor((1 - dist / L.r) ** 2 * L.k * 5 + bayer(x, y)) / 5;
          r += L.c[0] * f * 0.6;
          g += L.c[1] * f * 0.6;
          bl += L.c[2] * f * 0.6;
        }
        d[i] = (0xff000000 | (Math.min(255, bl) << 16) | (Math.min(255, g) << 8) | Math.min(255, r)) >>> 0;
      }
    }
  }

  drawStringLights(b, day) {
    const wire = col("#2b2433");
    const colors = ["#ffcf6b", "#ff8f8f", "#9fd3ff", "#b8f0a0"].map(col);
    const on = day < 0.7;
    const sag = (a) => 67 - Math.abs(Math.sin((a / 24) * Math.PI)) * 3;
    for (let a = 2; a < 94; a += 0.5) {
      const [x1, y1] = proj(0.2, a, sag(a));
      const [x2, y2] = proj(a, 0.2, sag(a));
      b.set(x1, y1, wire);
      b.set(x2, y2, wire);
    }
    let i = 0;
    for (let a = 6; a < 94; a += 8, i++) {
      const lit = on && Math.sin(this.t * 2 + i) > -0.4;
      const c = colors[i % 4];
      for (const [x, y] of [proj(0.2, a, sag(a) - 1.5), proj(a, 0.2, sag(a) - 1.5)]) {
        b.set(x, y, lit ? c : tweak(c, -0.35));
        b.set(x, y + 1, lit ? tweak(c, 0.4) : tweak(c, -0.35));
      }
    }
  }

  drawParticles(b) {
    for (const p of this.particles) {
      const k = p.life / p.max;
      const wob = Math.round(Math.sin(p.life * 5 + p.seed) * 1.5);
      if (p.type === "heart") glyph(b, "heart", p.x + wob - 2, p.y, col("#ff6b8a"), k < 0.7 ? col("#ffffff") : 0);
      else if (p.type === "note") glyph(b, "note", p.x + wob, p.y, col(k < 0.6 ? "#9fc3ff" : "#5b7bd5"));
      else if (p.type === "z") glyph(b, "z", p.x + wob, p.y, col("#e6e9ff"));
      else if (p.type === "spark") glyph(b, "spark", p.x - 1, p.y, col("#ffd36b"));
      else if (p.type === "steam") {
        if (k < 0.8 && bayer(Math.round(p.x), Math.round(p.y)) < 1 - k) b.set(p.x + wob * 0.5, p.y, col("#e8eef5"));
      } else if (p.type === "drop") {
        b.set(p.x, p.y, col("#8fd0ff"));
      } else if (p.type === "dust") {
        if (Math.sin(k * Math.PI) > 0.3 && this.daylight() > 0.4) b.set(p.x, p.y, col("#fff3c4"));
      }
    }
  }

  drawEmote(b) {
    const e = this.emote;
    if (!e || this.t > e.until) return;
    const pop = this.t - e.start < 0.15 ? 2 : 0;
    glyph(b, e.name, this.head.x + 9, this.head.y - 10 - pop, e.color, col("#ffffff"));
  }

  drawThought(b) {
    if (!this.thinking || !this.ch.arrived) return;
    const x = this.head.x + 10;
    const y = this.head.y - 6;
    const o = col("#24181c");
    const w = col("#ffffff");
    ellipse(b, x, y + 2, 1.8, 1.8, o);
    ellipse(b, x, y + 2, 1, 1, w);
    ellipse(b, x + 4, y - 2, 2.6, 2.6, o);
    ellipse(b, x + 4, y - 2, 1.8, 1.8, w);
    ellipse(b, x + 14, y - 10, 10, 6, o);
    ellipse(b, x + 14, y - 10, 9, 5, w);
    for (let i = 0; i < 3; i++) {
      const c = col(Math.sin(this.t * 5 - i * 0.9) > 0 ? "#24181c" : "#b9b2ad");
      b.set(x + 10 + i * 4, y - 10, c);
      b.set(x + 11 + i * 4, y - 10, c);
    }
  }

  // El globo de diálogo se dibuja en alta resolución para que el texto se lea bien.
  drawSpeech(ctx) {
    const sp = this.speech;
    if (!sp.active) return;
    const text = sp.full.slice(0, Math.floor(sp.shown)).replace(/\s+/g, " ").trim();
    if (!text) return;
    const u = this.canvas.width / LW;
    const dpr = this.dpr;
    const fs = Math.round(clamp(6 * this.cssScale, 13, 17) * dpr);
    ctx.font = `${fs}px 'Pixelify Sans', 'Nunito', monospace`;
    const maxW = Math.min(250 * dpr, this.canvas.width - 40 * dpr);
    const lines = [];
    let line = "";
    for (const w of text.split(" ")) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line);
        line = w;
      } else line = test;
    }
    if (line) lines.push(line);
    const shown = lines.slice(-3);
    if (lines.length > 3) shown[0] = `… ${shown[0]}`;
    const lh = Math.round(fs * 1.25);
    const pad = Math.round(fs * 0.7);
    const bw = Math.ceil(Math.max(...shown.map((l) => ctx.measureText(l).width)) + pad * 2);
    const bh = Math.round(shown.length * lh + pad * 1.4);
    const px = Math.max(1, Math.round(u));
    const ax = this.head.x * u;
    const ay = (this.head.y - 3) * u;
    const bx = Math.round(clamp(ax - bw / 2, 6 * dpr, this.canvas.width - bw - 6 * dpr));
    const by = Math.round(Math.max(4 * dpr, ay - bh - px * 4));
    const ink = "#24181c";
    const paper = "#fffaf1";
    // Borde con esquinas recortadas, estilo pixel
    ctx.fillStyle = ink;
    ctx.fillRect(bx + px, by, bw - 2 * px, bh);
    ctx.fillRect(bx, by + px, bw, bh - 2 * px);
    ctx.fillStyle = paper;
    ctx.fillRect(bx + 2 * px, by + px, bw - 4 * px, bh - 2 * px);
    ctx.fillRect(bx + px, by + 2 * px, bw - 2 * px, bh - 4 * px);
    // Colita en escalera
    const tx = Math.round(clamp(ax, bx + 4 * px, bx + bw - 6 * px));
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = ink;
      ctx.fillRect(tx - px + i * px, by + bh - px + i * px, (4 - i) * px, px);
      if (i < 2) {
        ctx.fillStyle = paper;
        ctx.fillRect(tx + i * px, by + bh - px + i * px, (2 - i) * px, px);
      }
    }
    ctx.fillStyle = ink;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    shown.forEach((l, i) => ctx.fillText(l, bx + pad, by + pad * 0.75 + i * lh));
  }
}
