// Escena en pixel art isométrico: el sótano del duende.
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

// ---------- El duende (sprite generado por código) ----------
// Un duendecito propio: cabeza grande y ovalada, orejas largas un poco caídas, ojos negros grandes
// y separados, cuerpo flaquito, un trapo gris de taparrabos, curitas y un grillete en el tobillo.

const PAL = {
  o: col("#141b10"), // contorno
  g: col("#789c54"), // piel
  G: col("#5f7f42"), // piel en sombra
  L: col("#93b86c"), // brillo
  e: col("#0d0d0d"), // ojos
  w: col("#f4f4f0"),
  m: col("#3b2a22"), // boca
  M: col("#8a3a3f"), // boca abierta
  r: col("#8b8b82"), // trapo
  R: col("#6c6c64"),
  b: col("#e8c39e"), // curita
  B: col("#c99b74"),
  s: col("#9aa0a6"), // grillete
  S: col("#5a6068"),
  y: col("#ffd84a"), // crayón amarillo
  v: col("#6e4a8e"), // ojo morado
  V: col("#4b3066"),
};

// Ojo morado alrededor del ojo en (x, y0..y0+3): más oscuro abajo y hacia afuera.
function bruise(put, x, y0) {
  for (let y = y0 - 1; y <= y0 + 4; y++) {
    for (let xx = x - 1; xx <= x + 3; xx++) {
      const corner = (xx === x - 1 || xx === x + 3) && (y === y0 - 1 || y === y0 + 4);
      if (corner) continue;
      put(xx, y, y >= y0 + 3 || xx === x + 3 ? PAL.V : PAL.v);
    }
  }
}

const OUCH = ["¡ay!", "auch…", "ay… ¿por qué?", "¡ay! eso dolió…", "ay, ay…"];

// Pose: stand | walk | sit (en el balde) | crouch (agachado) | hug (abrazando las rodillas)
// Brazos: none | wave | talk | chin | reach (mano arriba) | ear (oreja en el tubo) | pet (mano al suelo)
export function buildSprite(o = {}) {
  const W = 28;
  const H = 34;
  const SX = 1;
  const SY = 2;
  const g = new Uint32Array(W * H);
  // flip: el dibujo se va a mostrar volteado; así el ojo morado queda siempre en su ojo izquierdo.
  const { view = "front", pose = "stand", frame = 0, mood = "neutral", blink = false, mouth = 0, arm = "none", look = 0, t = 0, flip = false } = o;
  const back = view === "back";
  const walk = pose === "walk";
  const sit = pose === "sit";
  const crouch = pose === "crouch";
  const hug = pose === "hug";
  const dangle = pose === "dangle"; // colgando de tu dedo
  const flail = pose === "flail"; // brazos y piernas abiertos, volando
  const drop = crouch ? 4 : hug ? 6 : 0; // cuánto baja el cuerpo
  const bob = walk && frame % 2 === 1 ? -1 : 0;
  const P = (x, y, c) => {
    const X = x + SX;
    const Y = y + SY;
    if (c && X >= 0 && Y >= 0 && X < W && Y < H) g[Y * W + X] = c;
  };
  const U = (x, y, c) => P(x, y + bob + drop, c); // parte de arriba (baja si está agachado)

  // Piernas, flaquitas
  if (sit && back) {
    // sentado de trasero visto por detrás: las piernas cuelgan por delante y no se ven;
    // solo asoma un poquito de pie a cada lado
    P(9, 23, PAL.G), P(16, 23, PAL.G);
  } else if (sit) {
    for (let y = 22; y <= 24; y++) P(11, y, PAL.g), P(14, y, PAL.g);
    P(10, 25, PAL.g), P(11, 25, PAL.g), P(14, 25, PAL.g), P(15, 25, PAL.g);
  } else if (crouch) {
    for (const [x, y] of [[10, 25], [9, 26], [16, 25], [17, 26], [10, 27], [11, 27], [15, 27], [16, 27], [10, 28], [11, 28], [15, 28], [16, 28]]) P(x, y, PAL.g);
  } else if (hug) {
    for (let x = 10; x <= 16; x++) P(x, 28, PAL.G);
    P(10, 27, PAL.g), P(16, 27, PAL.g);
  } else if (dangle) {
    // piernas colgando, pataleando
    const k = frame % 2;
    for (let y = 24; y <= 26; y++) P(11, y, PAL.g), P(14, y, PAL.G);
    for (let y = 27; y <= 29; y++) P(11 - k, y, PAL.g), P(15 - k, y, PAL.G);
    P(10 - k, 27, PAL.s), P(12 - k, 27, PAL.S);
  } else if (flail) {
    // piernas abiertas
    const k = frame % 2;
    for (const [x, y] of [[11, 24], [10, 25], [9, 26], [8, 27 - k], [7, 27 - k]]) P(x, y, PAL.g);
    for (const [x, y] of [[14, 24], [15, 25], [16, 26], [17, 26 + k], [18, 26 + k]]) P(x, y, PAL.G);
    P(9, 25, PAL.s), P(10, 26, PAL.S);
  } else {
    const lUp = walk && frame === 0 ? 1 : 0;
    const rUp = walk && frame === 2 ? 1 : 0;
    for (let y = 24; y <= 27 - lUp; y++) P(11, y, PAL.g);
    for (let y = 24; y <= 27 - rUp; y++) P(14, y, PAL.G);
    P(10, 28 - lUp, PAL.g), P(11, 28 - lUp, PAL.g);
    P(14, 28 - rUp, PAL.G), P(15, 28 - rUp, PAL.G);
    // grillete en el tobillo izquierdo
    P(10, 27 - lUp, PAL.s), P(11, 27 - lUp, PAL.s), P(12, 27 - lUp, PAL.S);
  }
  if ((sit && !back) || crouch) P(10, sit ? 24 : 27, PAL.s), P(11, sit ? 24 : 27, PAL.S);

  // Trapo gris de taparrabos
  for (let x = 10; x <= 15; x++) {
    U(x, 21, PAL.r);
    U(x, 22, x === 15 ? PAL.R : PAL.r);
    if (x % 2 === 0 || x === 15) U(x, 23, PAL.R);
  }

  // Torso flaquito y brazos
  for (let y = 15; y <= 20; y++) for (let x = 10; x <= 15; x++) U(x, y, x === 15 || y === 20 ? PAL.G : PAL.g);
  U(12, 14, PAL.G), U(13, 14, PAL.G);
  if (!back) U(12, 18, PAL.G); // ombligo
  const leftArm = () => {
    for (let y = 16; y <= 20; y++) U(9, y, PAL.g);
    U(8, 21, PAL.g);
  };
  const rightArm = () => {
    for (let y = 16; y <= 20; y++) U(16, y, PAL.G);
    U(17, 21, PAL.G);
    if (!back) U(16, 18, PAL.b); // curita en el brazo
  };
  if (hug) {
    // rodillas arriba y brazos abrazándolas
    for (const [x, y] of [[10, 18], [11, 17], [12, 17], [13, 17], [14, 17], [15, 18], [10, 19], [11, 18], [12, 18], [13, 18], [14, 18], [15, 19]]) U(x, y, PAL.g);
    for (let x = 9; x <= 16; x++) U(x, 19, x === 9 || x === 16 ? PAL.G : PAL.g);
    U(9, 18, PAL.g), U(16, 18, PAL.G);
  } else {
    if (!dangle && !flail && (arm !== "reach" || back)) leftArm();
    if (!dangle && !flail && (["none", "pet"].includes(arm) || back)) rightArm();
    if (arm === "pet" && !back) {
      for (const [x, y] of [[16, 16], [17, 17], [18, 18], [19, 19]]) U(x, y, PAL.G);
      U(20, 20, PAL.g);
    }
  }

  // Cabeza grande y ovalada
  for (let py = 0; py <= 15; py++) {
    for (let px = 0; px < 26; px++) {
      const hx = (px + 0.5 - 13) / 8.2;
      const hy = (py + 0.5 - 7.6) / 6.8;
      if (hx * hx + hy * hy > 1) continue;
      let c = PAL.g;
      if (py >= 11 || px >= 19) c = PAL.G;
      if (py <= 2 && px <= 10) c = PAL.L;
      U(px, py, c);
    }
  }
  // Orejas largas, un poco caídas
  const ear = [[5, 5], [4, 5], [5, 6], [4, 6], [3, 6], [2, 6], [3, 7], [2, 7], [1, 7], [0, 8], [1, 8]];
  for (const [x, y] of ear) {
    U(x, y, PAL.g);
    U(25 - x, y, PAL.G);
  }
  U(3, 6, PAL.G), U(2, 7, PAL.G), U(22, 6, PAL.o), U(23, 7, PAL.o);
  if (!back) {
    // curita en la frente
    U(16, 3, PAL.b), U(17, 3, PAL.b), U(18, 3, PAL.b), U(17, 2, PAL.B), U(17, 4, PAL.B);
  } else {
    U(9, 4, PAL.b), U(10, 4, PAL.b), U(10, 3, PAL.B);
  }
  const sway = Math.sin(t * 2) > 0.5 ? 1 : 0;
  U(12 + sway, -1, PAL.g), U(13, 0, PAL.g); // pelito

  if (dangle || flail) {
    // brazos arriba (colgando) o abiertos (volando), moviéndose
    const w = frame % 2;
    const arms = dangle
      ? [[9, 15], [8, 14], [7, 13], [6, 12], [5, 11], [4, 10 - w]]
      : [[9, 16], [8, 16], [7, 15], [6, 15], [5, 14 - w], [4, 14 - w]];
    for (const [x, y] of arms) U(x, y, PAL.g), U(25 - x, y === arms[5][1] ? y - 1 + 2 * w : y, PAL.G);
  }

  if (!back) {
    // Brazos de acción delante del cuerpo
    if (arm === "wave") {
      const w = Math.sin(t * 14) > 0 ? 1 : 0;
      for (const [x, y] of [[16, 15], [17, 14], [17, 13]]) U(x, y, PAL.G);
      U(18 + w, 12, PAL.g);
    } else if (arm === "talk") {
      const up = Math.sin(t * 3) > 0 ? 1 : 0;
      for (const [x, y] of [[16, 16], [17, 16], [18, 15 - up]]) U(x, y, PAL.G);
      U(19, 14 - up, PAL.g);
    } else if (arm === "chin") {
      for (const [x, y] of [[16, 16], [15, 15], [14, 14]]) U(x, y, PAL.G);
      U(13, 13, PAL.g);
    } else if (arm === "reach") {
      const w = Math.sin(t * 1.5) > 0 ? 1 : 0;
      for (const [x, y] of [[9, 15], [8, 14], [8, 13], [7, 12]]) U(x, y, PAL.g);
      U(7 - w, 11, PAL.g);
      rightArm();
    }

    // Cara: ojos negros grandes y separados, boca chiquita
    const le = 8 + look;
    const re = 16 + look;
    // su ojo izquierdo (a la derecha de quien lo mira) está morado
    const hurt = flip ? le : re;
    bruise(U, hurt, 7);
    const eyeAt = (x, up = 0) => {
      U(x + 1, 7 - up, PAL.e);
      for (let xx = x; xx <= x + 2; xx++) U(xx, 8 - up, PAL.e), U(xx, 9 - up, PAL.e);
      U(x + 1, 10 - up, PAL.e);
      U(x, 8 - up, PAL.w);
    };
    if (mood === "dizzy") {
      // ojos de mareo: x x
      for (const x of [le, re]) U(x, 7, PAL.e), U(x + 2, 7, PAL.e), U(x + 1, 8, PAL.e), U(x, 9, PAL.e), U(x + 2, 9, PAL.e);
    } else if (mood === "hurt") {
      // ojos apretados: > <
      U(le, 7, PAL.e), U(le + 1, 8, PAL.e), U(le + 2, 8, PAL.e), U(le, 9, PAL.e);
      U(re + 2, 7, PAL.e), U(re, 8, PAL.e), U(re + 1, 8, PAL.e), U(re + 2, 9, PAL.e);
    } else if (blink) {
      for (const x of [le, re]) for (let xx = x; xx <= x + 2; xx++) U(xx, 9, PAL.e);
    } else if (mood === "happy") {
      for (const x of [le, re]) U(x, 9, PAL.e), U(x + 1, 8, PAL.e), U(x + 2, 9, PAL.e);
    } else if (mood === "surprised") {
      for (const x of [le, re]) {
        eyeAt(x);
        U(x + 3, 8, PAL.e), U(x + 3, 9, PAL.e);
      }
    } else {
      const up = arm === "reach" || mood === "thinking" ? 1 : 0;
      eyeAt(le, up);
      eyeAt(re, up);
    }
    // ojeras de cansancio
    for (const x of [le, re]) if (x !== hurt) U(x, 11, PAL.G), U(x + 2, 11, PAL.G);
    if (mood === "sad") U(le - 1, 6, PAL.G), U(le, 5, PAL.G), U(re + 3, 6, PAL.G), U(re + 2, 5, PAL.G);

    let mouthPx;
    if (mood === "hurt" || mood === "dizzy") mouthPx = [[11, 13, PAL.m], [12, 12, PAL.m], [13, 13, PAL.m], [14, 12, PAL.m]];
    else if (mouth > 0.5) mouthPx = [[12, 12, PAL.M], [13, 12, PAL.M], [12, 13, PAL.M], [13, 13, PAL.M]];
    else if (mood === "happy") mouthPx = [[11, 12, PAL.m], [12, 13, PAL.m], [13, 13, PAL.m], [14, 12, PAL.m]];
    else if (mood === "sad") mouthPx = [[11, 13, PAL.m], [12, 12, PAL.m], [13, 12, PAL.m], [14, 13, PAL.m]];
    else if (mood === "surprised") mouthPx = [[12, 12, PAL.m], [13, 12, PAL.m], [12, 13, PAL.m], [13, 13, PAL.m]];
    else mouthPx = [[12, 13, PAL.m], [13, 13, PAL.m]];
    for (const [x, y, c] of mouthPx) U(x, y, c);
  } else if (arm === "ear") {
    // de espaldas, con la mano en el tubo y la cabeza ladeada
    for (const [x, y] of [[9, 15], [8, 14], [7, 13], [6, 12]]) U(x, y, PAL.g);
    U(5, 11, PAL.g);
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
  return { g: out, w: W, h: H, ax: 13 + SX, ay: (sit ? 23 : 28) + SY, ankle: { x: 11 + SX, y: (sit ? 24 : 27) + SY } };
}

// Boca abajo en el piso, dibujando con un crayón (de frente, la cabeza abajo y el cuerpo detrás).
function buildProne({ blink = false, t = 0 }) {
  const W = 30;
  const H = 22;
  const g = new Uint32Array(W * H);
  const P = (x, y, c) => {
    if (c && x >= 0 && y >= 0 && x < W && y < H) g[y * W + x] = c;
  };
  // cuerpo detrás de la cabeza (más lejos = más arriba y a la derecha)
  for (let y = 4; y <= 9; y++) for (let x = 15; x <= 24; x++) {
    const dx = (x + 0.5 - 20) / 5.2;
    const dy = (y + 0.5 - 7) / 3.2;
    if (dx * dx + dy * dy <= 1) P(x, y, x >= 21 ? PAL.r : PAL.G);
  }
  const kick = Math.sin(t * 3) > 0 ? 1 : 0;
  P(24, 2 + kick, PAL.g), P(25, 1 + kick, PAL.g), P(26, 3 - kick, PAL.G), P(27, 2 - kick, PAL.G); // pies al aire
  P(24, 3 + kick, PAL.s);
  // cabeza
  for (let py = 3; py <= 17; py++) for (let px = 2; px <= 22; px++) {
    const hx = (px + 0.5 - 12) / 8;
    const hy = (py + 0.5 - 10) / 6.4;
    if (hx * hx + hy * hy <= 1) P(px, py, py >= 14 ? PAL.G : PAL.g);
  }
  for (const [x, y] of [[2, 8], [1, 8], [0, 9], [1, 9], [22, 8], [23, 8], [24, 9], [23, 9]]) P(x, y, PAL.g);
  P(14, 5, PAL.b), P(15, 5, PAL.b), P(16, 5, PAL.b);
  // ojos mirando hacia abajo, al papel (el de la derecha, morado)
  bruise(P, 14, 9);
  for (const x of [7, 14]) {
    if (blink) for (let xx = x; xx <= x + 2; xx++) P(xx, 11, PAL.e);
    else for (let xx = x; xx <= x + 2; xx++) P(xx, 10, PAL.e), P(xx, 11, PAL.e);
  }
  P(11, 14, PAL.m), P(12, 14, PAL.m);
  // brazos al frente con el crayón
  const sc = Math.round(Math.sin(t * 9) * 1.5);
  for (const [x, y] of [[5, 16], [4, 17], [19, 16], [20, 17]]) P(x, y, PAL.g);
  P(21 + sc, 18, PAL.g);
  P(22 + sc, 18, col("#e0483b")), P(23 + sc, 19, col("#e0483b"));
  const out = g.slice();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (g[i]) continue;
    if ((x > 0 && g[i - 1]) || (x < W - 1 && g[i + 1]) || (y > 0 && g[i - W]) || (y < H - 1 && g[i + W])) out[i] = PAL.o;
  }
  return { g: out, w: W, h: H, ax: 12, ay: 19, ankle: { x: 24, y: 4 } };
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

// Dibuja el sprite girado y estirado: el punto (px, py) del sprite queda en (cx, cy) de la pantalla.
// Devuelve una función que ubica cualquier punto del sprite en la pantalla.
function blitX(b, s, cx, cy, px, py, ang = 0, sx = 1, sy = 1) {
  const c = Math.cos(ang);
  const n = Math.sin(ang);
  const X0 = Math.round(cx);
  const Y0 = Math.round(cy);
  const R = Math.ceil(Math.hypot(s.w, s.h) * Math.max(sx, sy, 1));
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const x = Math.floor(px + ((dx + 0.5) * c + (dy + 0.5) * n) / sx);
      const y = Math.floor(py + (-(dx + 0.5) * n + (dy + 0.5) * c) / sy);
      if (x < 0 || y < 0 || x >= s.w || y >= s.h) continue;
      const v = s.g[y * s.w + x];
      if (v) b.set(X0 + dx, Y0 + dy, v);
    }
  }
  return (x, y) => {
    const ux = (x - px) * sx;
    const uy = (y - py) * sy;
    return [X0 + ux * c - uy * n, Y0 + ux * n + uy * c];
  };
}
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Avatar para íconos: la cara del duende.
export function renderAvatar(canvas, { maskable = false, rounded = false } = {}) {
  const size = canvas.width;
  const ctx = canvas.getContext("2d");
  const s = buildSprite({ mood: "neutral" });
  const cropH = 20;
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
  const grad = ctx.createRadialGradient(size / 2, size * 0.35, size * 0.05, size / 2, size / 2, size * 0.75);
  grad.addColorStop(0, "#5a5340");
  grad.addColorStop(1, "#161616");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const px = Math.max(1, Math.floor((size * (maskable ? 0.7 : 0.94)) / s.w));
  ctx.imageSmoothingEnabled = false;
  const w = s.w * px;
  const h = cropH * px;
  ctx.drawImage(tmp, Math.round((size - w) / 2), Math.round((size - h) / 2 + size * 0.04), w, h);
}

// ---------- Ideas que imagina mirando la pared ----------
const IDEAS = {
  nube: ["..xxx...", ".xxxxx..", "xxxxxxxx", ".xxxxxx."],
  arbol: ["..xxx..", ".xxxxx.", "xxxxxxx", ".xxxxx.", "...x...", "...x..."],
  pajaro: ["x.....x", ".x...x.", "..x.x..", "...x..."],
  sol: ["x..x..x", ".xxxxx.", "xxxxxxx", ".xxxxx.", "x..x..x"],
  familia: ["x...x..x", "x...x..x", "xxx.xxxxx", ".x...x.x.", "x.x.x.x.x"],
  casa: ["...x...", "..xxx..", ".xxxxx.", "xxxxxxx", ".x.x.x.", ".xxxxx."],
};
const IDEA_COLORS = { nube: "#e8ecf2", arbol: "#4f9a5c", pajaro: "#3b3b3b", sol: "#ffd84a", familia: "#d9483b", casa: "#c98a4a" };
const IDEA_NAMES = Object.keys(IDEAS);

// ---------- El sótano ----------

// Lugares (x, y en el piso; z = altura si está sentado)
const SPOTS = {
  bucket: { x: 41, y: 16, z: 11, pose: "sit", view: "back" }, // sobre el balde, mirando su ventana de tiza
  roach: { x: 52, y: 60, z: 0, pose: "crouch", view: "front" },
  drawing: { x: 33, y: 66, z: 0, pose: "prone" },
  pipe: { x: 9, y: 79, z: 0, pose: "stand", view: "back", mirror: true }, // oreja en el tubo
  treasure: { x: 17, y: 17, z: 0, pose: "crouch", view: "back" },
  light: { x: 45, y: 58, z: 0, pose: "stand", view: "front" },
  corner: { x: 86, y: 14, z: 0, pose: "hug", view: "front" }, // junto al radiador
  center: { x: 56, y: 66, z: 0, pose: "stand", view: "front" },
};
const HUB = { x: 50, y: 48 };
const BULB = { x: 44, y: 55, z: 50 }; // un poco a la izquierda y más abajo, fuera de la línea de la esquina
const CHAIN_ANCHOR = { x: 70, y: 5, z: 4 };
const CHAIN_FLOOR = { x: 70, y: 8 }; // donde la cadena toca el piso junto al radiador
const CHAIN_LEN = 98; // más allá de esto la cadena se tensa y no lo deja avanzar
const GRAVITY = 330;
const CHAIN_LINKS = 30; // la cadena se simula como 30 eslabones con peso
const HANG = 28; // de la coronilla a los pies, colgando de tu dedo
const FALLS = {
  guata: { label: "cayó de guata", lines: ["mmf… de guatita…", "¡ay, mi guata!"] },
  espalda: { label: "cayó de espalda", lines: ["uy… veo estrellitas…", "ay… mi espaldita…"] },
  trasero: { label: "cayó sentado", lines: ["¡ay, mi potito!", "auch… de poto…"] },
};

const ACTIVITIES = {
  wall: { spot: "bucket", label: "mirando por su ventana", thoughts: true },
  roach: { spot: "roach", label: "con su cucaracha", arm: "pet" },
  draw: { spot: "drawing", label: "dibujando" },
  pipes: { spot: "pipe", label: "escuchando los tubos", arm: "ear" },
  treasures: { spot: "treasure", label: "ordenando sus cosas", arm: "pet" },
  dust: { spot: "light", label: "mirando el polvo flotar", arm: "reach" },
  corner: { spot: "corner", label: "en el rincón" },
  sleep: { spot: "corner", label: "durmiendo", sleep: true },
};

// Qué hace según la hora y cómo va todo. Sin energía (o tras mucho rato solo), al rincón.
function routine(hour, offDuty, lonely) {
  if (hour >= 23 || hour < 7) return [["sleep", 1]];
  if (offDuty) return [["corner", 1]];
  const list = [["wall", 3], ["roach", 2], ["draw", 2], ["pipes", 1], ["treasures", 1], ["dust", 1], ["corner", 1]];
  if (lonely) list.push(["corner", 5]);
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
    this.lastInteraction = 0;
    this.offDuty = false;
    this.chatOpen = true;
    // La bombilla parpadea de vez en cuando (cada medio minuto a un par de minutos).
    this.nextFlicker = 20 + Math.random() * 40;
    this.flicker = null;
    this.usage = 0; // cuánto del plan llevas usado (0 a 1): más cerca del límite, más parpadea
    // Toques: rápido = golpecito, arrastrando = cariño.
    this.touches = new Map();
    this.flinchUntil = 0;
    this.hurtUntil = 0;
    this.pettingUntil = 0;
    this.lastHit = -1e9;
    this.lastPet = -1e9;
    this.hits = [];
    this.petAcc = 0;
    this.nextPetHeart = 0;

    // Al abrir la app ya está haciendo lo suyo (de noche, durmiendo en el rincón).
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
      mirror: Boolean(start.mirror),
      frame: 0,
      frameT: 0,
      nextBlink: 2,
      blink: 0,
      look: 0,
      z: 0, // altura cuando lo tomas o lo lanzas
    };
    this.toss = null; // {phase: held | air | dizzy}
    this.lastToss = -1e9;
    this.chainTautAt = -1e9;
    this.chainYankAt = -1e9;
    this.mode = "life";
    this.activityUntil = this.activityDuration(this.activity);
    this.mood = "neutral";
    this.moodUntil = 0;
    this.thinking = false;
    this.wavingUntil = 0;
    this.emote = null;
    this.particles = [];
    this.speech = { full: "", shown: 0, active: false, done: true, hideAt: 0 };
    this.head = { x: 0, y: 0, foot: 0 };
    this.ankle = null;
    this.idea = IDEA_NAMES[0];
    this.nextIdea = 0;
    this.nextDust = 0;
    // La cucaracha mascota
    this.roach = { x: 62, y: 70, tx: 62, ty: 70, wait: 2, frame: 0, dir: 1 };

    this.buildStatic();
    this.initChain();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.listenTouches(canvas);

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
    // Sin energía no se levanta del rincón.
    if (this.mode === "life" && !this.offDuty) this.attend();
    this.lastInteraction = this.t;
  }

  // Cerraste el chat: deja de atenderte y vuelve a sus cosas
  // (si estaba respondiendo, termina de hablar primero; si trabaja en tu proyecto, sigue).
  setChatOpen(open) {
    if (this.chatOpen === open) return;
    this.chatOpen = open;
    if (!open && this.mode === "attend" && !this.thinking && this.speech.done) this.quip(["bueno…", "voy a lo mío…", "chao…"]);
  }

  // Uso del plan (0 a 1). Si sube, el próximo parpadeo llega antes.
  setUsage(u) {
    this.usage = clamp(Number(u) || 0, 0, 1);
    const [, max] = this.flickerGap();
    this.nextFlicker = Math.min(this.nextFlicker, this.t + max);
  }

  // Cada cuánto parpadea: [mínimo, máximo] en segundos. Normal: entre 30 s y 2 min;
  // desde la mitad del plan se acelera hasta cada pocos segundos cerca del límite.
  flickerGap() {
    const f = clamp((this.usage - 0.5) / 0.5, 0, 1);
    return [lerp(30, 3, f), lerp(120, 9, f)];
  }

  setOffDuty(off) {
    if (this.offDuty === off) return;
    this.offDuty = off;
    if (off && this.mode === "life") this.activityUntil = 0;
  }

  statusLabel() {
    if (this.toss) {
      const ph = this.toss.phase;
      if (ph === "down") return FALLS[this.toss.kind].label;
      return { held: "en tu mano", chain: "colgando de la cadena", air: "volando", soft: "aterrizando" }[ph] || "levantándose";
    }
    if (this.t < this.pettingUntil + 1.5) return "recibiendo cariño";
    if (this.t < this.hurtUntil) return "le dolió";
    if (this.mode === "work") return "trabajando en tu proyecto";
    if (this.mode === "attend") return this.thinking ? "pensando" : "conversando contigo";
    return this.ch.arrived ? ACTIVITIES[this.activity].label : "caminando por el sótano";
  }

  // Para el chat: lo que estaba haciendo y lo último que le hicieron.
  activityLabel() {
    let s = ACTIVITIES[this.activity]?.label || "en el rincón";
    const recent = (when) => this.t - when < 120;
    const last = Math.max(this.lastPet, this.lastHit, this.lastToss);
    if (!recent(last)) return s;
    if (last === this.lastToss) s += `; hace un momento te tomaron y te lanzaron por el aire${this.lastFall ? ` y ${FALLS[this.lastFall].label.replace("cayó", "caíste")}` : ""}, quedaste mareado`;
    else if (last === this.lastPet) s += "; hace un momento te hicieron cariño y te gustó mucho";
    else if (recent(this.lastHit)) s += "; hace un momento te dieron un golpecito y te dolió un poco (no guardas rencor)";
    return s;
  }

  pickActivity() {
    const lonely = this.t - this.lastInteraction > 15 * 60;
    const options = routine(this.hour(), this.offDuty, lonely);
    const pool = options.length > 1 ? options.filter(([a]) => a !== this.activity) : options;
    let r = Math.random() * pool.reduce((sum, [, w]) => sum + w, 0);
    for (const [name, w] of pool) if ((r -= w) <= 0) return name;
    return pool[0][0];
  }

  activityDuration(name) {
    return (this.t || 0) + (ACTIVITIES[name].sleep || name === "corner" ? 90 : 25 + Math.random() * 45);
  }

  // Modo código: se tira al piso a "trabajar" con sus crayones mientras Claude Code trabaja.
  startWorking() {
    this.mode = "work";
    this.thinking = false;
    this.speech = { full: "", shown: 0, active: false, done: false, hideAt: 0 };
    this.goTo("drawing");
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

  // Dice algo nuevo (por ejemplo, al regalar un dibujo), aunque ya haya terminado de hablar.
  speak(text) {
    this.speech = { full: text, shown: 0, active: true, done: true, hideAt: 0 };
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
    if (this.mode === "life" && ACTIVITIES[this.activity]?.sleep) {
      this.emote = { name: "bang", color: col("#ffd36b"), start: this.t, until: this.t + 1.2 };
    }
    this.mode = "attend";
    this.goTo("center");
  }

  goTo(name) {
    const ch = this.ch;
    if (ch.spot === name && (ch.arrived || ch.path.length)) return;
    const to = SPOTS[name];
    const path = [];
    const last = ch;
    if (Math.hypot(last.x - HUB.x, last.y - HUB.y) > 10 && Math.hypot(to.x - HUB.x, to.y - HUB.y) > 10) path.push(HUB);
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
    if (this.toss) {
      this.updateToss(dt);
    } else if (!ch.arrived) {
      if (ch.seat && ch.sitT > 0) {
        ch.sitT = Math.max(0, ch.sitT - dt * 4);
        if (ch.sitT === 0) ch.seat = null;
      } else {
        const target = ch.path[0];
        const dx = target.x - ch.x;
        const dy = target.y - ch.y;
        const dist = Math.hypot(dx, dy);
        const step = 20 * dt; // pasitos cortos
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
          if (ch.frameT > 0.15) {
            ch.frameT = 0;
            ch.frame = (ch.frame + 1) % 4;
          }
        }
      }
    } else if (ch.seat) {
      ch.sitT = Math.min(1, ch.sitT + dt * 4);
    }

    // Su rutina: cuando termina una actividad, elige otra.
    if (this.mode === "life" && !this.toss && ch.arrived && t > this.activityUntil) {
      this.activity = this.pickActivity();
      this.activityUntil = this.activityDuration(this.activity);
      this.goTo(ACTIVITIES[this.activity].spot);
    }
    const speaking = this.speech.shown < this.speech.full.length;
    if (this.mode === "attend" && !this.thinking && !speaking && this.speech.done && (!this.chatOpen || t - this.lastInteraction > 30)) {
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
      const cps = backlog > 220 ? 90 : backlog > 120 ? 55 : 30;
      sp.shown = Math.min(sp.full.length, sp.shown + cps * dt);
      sp.hideAt = 0;
    } else if (sp.active && sp.done && !sp.hideAt) {
      sp.hideAt = t + clamp(sp.full.length / 22, 3, 9);
    }
    if (sp.hideAt && t > sp.hideAt) sp.active = false;

    if (t > ch.nextBlink) {
      ch.blink = 0.16;
      ch.nextBlink = t + 2.5 + Math.random() * 3.5;
    }
    ch.blink = Math.max(0, ch.blink - dt);
    if (!ch.moving && Math.random() < dt * 0.3) ch.look = this.mode === "attend" ? 0 : Math.floor(Math.random() * 3) - 1;

    // Lo que pasa en cada actividad
    const doing = this.mode === "life" && !this.toss && ch.arrived && (!ch.seat || ch.sitT > 0.9) ? this.activity : null;
    if (doing === "wall" && t > this.nextIdea) {
      this.idea = IDEA_NAMES[Math.floor(Math.random() * IDEA_NAMES.length)];
      this.nextIdea = t + 4 + Math.random() * 3;
    }
    if (doing === "sleep" && Math.random() < dt * 0.6) this.spawn("z", this.head.x - 6, this.head.y);
    if (doing === "pipes" && Math.random() < dt * 1.2) {
      const [px, py] = proj(1.5, 76, 30 + Math.random() * 20);
      this.spawn("sound", px + 2, py);
    }
    if ((doing === "draw" || this.mode === "work") && ch.arrived && Math.random() < dt * 0.8) this.spawn("spark", this.head.x + 11, this.head.y + 16); // en la punta del crayón
    // Polvo flotando en la luz de la bombilla (no si está apagada)
    if (!this.offDuty && t > this.nextDust) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 14;
      const [dx, dy] = proj(BULB.x + Math.cos(a) * r, BULB.y + Math.sin(a) * r, 8 + Math.random() * 40);
      this.spawn("dust", dx, dy);
      this.nextDust = t + (doing === "dust" ? 0.08 : 0.22);
    }

    this.updateRoach(dt, doing);
    this.updateFlicker(doing);
    // la cadena: dos pasos de física por cuadro para que no tiemble
    this.stepChain(dt / 2);
    this.stepChain(dt / 2);

    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
  }

  // Parpadeo de la bombilla: una racha corta de apagones y bajones, y vuelve.
  updateFlicker(doing) {
    const t = this.t;
    if (this.flicker && t > this.flicker.end) this.flicker = null;
    if (this.flicker || t < this.nextFlicker) return;
    const [gmin, gmax] = this.flickerGap();
    this.nextFlicker = t + gmin + Math.random() * (gmax - gmin);
    if (this.offDuty) return;
    const f = clamp((this.usage - 0.5) / 0.5, 0, 1); // cerca del límite: rachas más largas y más apagones
    const steps = [];
    let at = t;
    const n = 3 + Math.floor(Math.random() * (5 + f * 5));
    for (let i = 0; i < n; i++) {
      const off = Math.random() < 0.5;
      steps.push({ from: at, to: at + 0.04 + Math.random() * 0.09, level: off ? 0 : 0.25 + Math.random() * 0.4 });
      at = steps[steps.length - 1].to + 0.04 + Math.random() * (i === 0 ? 0.25 : 0.12);
    }
    // a veces se apaga un poquito más largo antes de volver
    if (Math.random() < 0.35 + f * 0.4) steps.push({ from: at, to: at + 0.3 + Math.random() * 0.3, level: 0 }), (at += 0.7);
    this.flicker = { steps, end: at };
    // si está despierto, mira la bombilla con curiosidad
    if (doing !== "sleep" && !this.toss && Math.random() < 0.6 - f * 0.4) this.emote = { name: "q", color: col("#ffd36b"), start: t + 0.3, until: t + 1.8 };
  }

  // Qué tan prendida está la bombilla ahora (1 = normal, 0 = apagada).
  lightLevel() {
    if (this.offDuty) return 0;
    const f = this.flicker;
    if (!f) return 1;
    const step = f.steps.find((s) => this.t >= s.from && this.t < s.to);
    return step ? step.level : 1;
  }

  // La cucaracha camina despacio por el piso; si él juega con ella, se queda cerca.
  updateRoach(dt, doing) {
    const r = this.roach;
    r.frame += dt * 10;
    if (r.wait > 0) {
      r.wait -= dt;
      return;
    }
    const near = doing === "roach";
    const dx = r.tx - r.x;
    const dy = r.ty - r.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.5) {
      r.wait = near ? 0.6 + Math.random() : 1 + Math.random() * 4;
      if (near) {
        const a = Math.random() * Math.PI * 2;
        r.tx = SPOTS.roach.x + 4 + Math.cos(a) * 4;
        r.ty = SPOTS.roach.y + 5 + Math.sin(a) * 3;
      } else {
        r.tx = 20 + Math.random() * 70;
        r.ty = 26 + Math.random() * 64;
      }
      return;
    }
    const step = Math.min(dist, (near ? 3 : 5) * dt);
    r.x += (dx / dist) * step;
    r.y += (dy / dist) * step;
    r.dir = dx - dy < 0 ? -1 : 1;
  }

  spawn(type, x, y) {
    const p = { type, x, y, life: 0, vx: 0, vy: 0, max: 1, seed: Math.random() * 10 };
    if (type === "heart") Object.assign(p, { vx: (Math.random() - 0.5) * 10, vy: -14 - Math.random() * 6, max: 1.6 });
    if (type === "dust") Object.assign(p, { vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, max: 3.5 });
    if (type === "z") Object.assign(p, { vx: -3 - Math.random() * 3, vy: -8, max: 2 });
    if (type === "sound") Object.assign(p, { vx: 6, vy: -2, max: 1.2 });
    if (type === "puff") Object.assign(p, { vx: (Math.random() - 0.5) * 30, vy: -4 - Math.random() * 6, max: 0.4 });
    if (type === "star") {
      const a = Math.random() * Math.PI * 2;
      Object.assign(p, { vx: Math.cos(a) * 30, vy: Math.sin(a) * 22 - 8, max: 0.45 });
    }
    if (type === "spark") Object.assign(p, { vx: (Math.random() - 0.5) * 10, vy: -6, max: 0.6 });
    this.particles.push(p);
    return p;
  }

  // Coordenadas de la pantalla → píxeles de la escena (sirve también con zoom).
  toLow(cx, cy) {
    const rect = this.canvas.getBoundingClientRect();
    return [((cx - rect.left) / rect.width) * LW, ((cy - rect.top) / rect.height) * LH];
  }

  hitTest(cx, cy, pad = 0) {
    const [x, y] = this.toLow(cx, cy);
    const h = this.head;
    return Math.abs(x - h.x) < 14 + pad && y > h.y - 4 - pad && y < h.foot + 3 + pad;
  }

  listenTouches(canvas) {
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const multi = this.touches.size > 0;
      const p = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: false, on: this.hitTest(e.clientX, e.clientY), multi, grabbed: false };
      this.touches.set(e.pointerId, p);
      if (multi) {
        // dos dedos = zoom: si lo tenías tomado, lo suelta
        for (const q of this.touches.values()) {
          q.multi = true;
          clearTimeout(q.timer);
          if (q.grabbed) (q.grabbed = false), this.release(true);
          if (q.chain) (q.chain = false), this.releaseChain();
        }
      } else if (!p.on && this.canGrabChain()) {
        // tocar la cadena: la tomas con el dedo y él queda colgando del tobillo
        const i = this.chainAt(e.clientX, e.clientY);
        if (i >= 0) (p.chain = true), this.grabChain(i, e.clientX, e.clientY);
      } else if (p.on) {
        // mantener presionado sin mover = tomarlo
        p.timer = setTimeout(() => {
          if (this.touches.get(e.pointerId) !== p || p.moved || p.multi) return;
          p.grabbed = true;
          this.grab(p.x, p.y);
        }, 380);
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      const p = this.touches.get(e.pointerId);
      if (!p || p.multi) return;
      const d = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      p.x = e.clientX;
      p.y = e.clientY;
      if (p.grabbed) return this.drag(e.clientX, e.clientY);
      if (p.chain) return this.dragChain(e.clientX, e.clientY);
      if (!p.moved && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 6) (p.moved = true), clearTimeout(p.timer);
      if (p.moved && p.on && this.hitTest(e.clientX, e.clientY, 4)) this.pet(d);
    });
    const lift = (e) => {
      const p = this.touches.get(e.pointerId);
      if (!p) return;
      this.touches.delete(e.pointerId);
      clearTimeout(p.timer);
      if (p.grabbed) return this.release(e.type !== "pointerup");
      if (p.chain) return this.releaseChain();
      if (e.type === "pointerup" && p.on && !p.moved && !p.multi && performance.now() - p.t0 < 350) this.hit(e.clientX, e.clientY);
    };
    canvas.addEventListener("pointerup", lift);
    canvas.addEventListener("pointercancel", lift);
    canvas.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && lift(e));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault()); // mantener presionado no abre menús
  }

  // ---------- Colgarlo de la cadena ----------

  canGrabChain() {
    return Boolean(this.chain) && (!this.toss || ["down", "soft", "shake"].includes(this.toss.phase));
  }

  // Qué eslabón está bajo el dedo (-1 si ninguno).
  chainAt(cx, cy) {
    if (!this.chain) return -1;
    const [x, y] = this.toLow(cx, cy);
    let best = -1;
    let bestD = 6;
    for (let i = 3; i < this.chain.length - 2; i++) {
      const q = this.chain[i];
      const [sx, sy] = proj(q.x, q.y, q.z);
      const d = Math.hypot(sx - x, sy - y);
      if (d < bestD) (bestD = d), (best = i);
    }
    return best;
  }

  grabChain(i, cx, cy) {
    const ch = this.ch;
    const q = this.chain[i];
    const seg = (CHAIN_LEN + 4) / CHAIN_LINKS;
    const P = this.ankleWorld();
    Object.assign(ch, { seat: null, sitT: 0, path: [], arrived: true, moving: false, view: "front", mirror: false });
    this.toss = {
      phase: "chain",
      gi0: i, // eslabón que tomaste
      gi: i, // hasta dónde has recogido: todo lo de entremedio queda en tu mano
      S: q.x + q.y,
      lenA: i * seg, // cadena entre el radiador y donde la tomaste
      lenB0: (CHAIN_LINKS - i) * seg, // cadena entre donde la tomaste y su tobillo
      lenB: (CHAIN_LINKS - i) * seg,
      grip: { x: q.x, y: q.y, z: q.z },
      p: { x: P.x, y: P.y, z: P.z },
      v: { x: 0, y: 0, z: 0 },
      said: false,
      ang: 0,
      squash: 0,
    };
    this.flinchUntil = 0;
    this.pettingUntil = 0;
    navigator.vibrate?.(10);
    this.dragChain(cx, cy);
    this.lastInteraction = this.t;
  }

  // El dedo mueve el eslabón: hacia los lados por el piso, y hacia arriba lo levanta.
  dragChain(cx, cy) {
    const ts = this.toss;
    if (!ts || ts.phase !== "chain") return;
    const [lx, ly] = this.toLow(cx, cy);
    const u = lx - OX;
    let S = ts.S;
    let z = S / 2 + OY - ly;
    if (z < 0) {
      z = 0;
      S = 2 * (ly - OY);
      ts.S = S;
    }
    let x = clamp((S + u) / 2, 1, 95);
    let y = clamp((S - u) / 2, 1, 95);
    z = Math.min(z, 70);
    // Si alejas la mano del radiador más de lo que mide ese pedazo, la cadena se desliza
    // entre tus dedos (tomas un eslabón más cerca de su tobillo) y tu mano la sigue llevando.
    // Solo cuando ya no queda cadena hacia él, no puedes alejarla más.
    const A = CHAIN_ANCHOR;
    const seg = (CHAIN_LEN + 4) / CHAIN_LINKS;
    const d = Math.hypot(x - A.x, y - A.y, z - A.z);
    const need = Math.min(CHAIN_LINKS - 3, Math.ceil(d / seg));
    if (need > ts.gi0) {
      ts.gi0 = need;
      ts.gi = Math.max(ts.gi, need);
      ts.lenA = need * seg;
      ts.lenB0 = (CHAIN_LINKS - need) * seg;
    }
    if (d > ts.lenA) {
      const k = ts.lenA / d;
      x = A.x + (x - A.x) * k;
      y = A.y + (y - A.y) * k;
      z = Math.max(0, A.z + (z - A.z) * k);
    }
    ts.grip = { x, y, z };
    this.lastInteraction = this.t;
  }

  releaseChain() {
    const ts = this.toss;
    if (!ts || ts.phase !== "chain") return;
    const ch = this.ch;
    const P = ts.p;
    // cae con la velocidad que traía del balanceo
    ch.x = P.x + 1.5;
    ch.y = P.y - 1;
    ch.z = Math.max(0, P.z - 26);
    this.toss = { phase: "air", vx: ts.v.x, vy: ts.v.y, vz: ts.v.z, ang: this.dispAng || Math.PI, spin: (Math.random() - 0.5) * 4, maxImpact: 0, squash: 0, said: true };
    this.lastToss = this.t;
  }

  // Colgando del tobillo: un péndulo con la cadena desde tu dedo.
  updateChainHang(dt) {
    const ts = this.toss;
    const ch = this.ch;
    const G = ts.grip;
    const P = ts.p;
    const v = ts.v;
    // al levantar la mano vas recogiendo cadena: él queda colgando más o menos a esta distancia
    const seg = (CHAIN_LEN + 4) / CHAIN_LINKS;
    const want = Math.min(ts.lenB0, Math.max(12, G.z - 30));
    const links = Math.max(3, Math.round(want / seg));
    ts.gi = CHAIN_LINKS - links;
    ts.lenB = links * seg;
    v.z -= GRAVITY * dt;
    v.x *= 0.996;
    v.y *= 0.996;
    v.z *= 0.996;
    P.x += v.x * dt;
    P.y += v.y * dt;
    P.z += v.z * dt;
    // la cadena solo tira (no empuja)
    const dx = P.x - G.x;
    const dy = P.y - G.y;
    const dz = P.z - G.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > ts.lenB) {
      const nx = dx / d;
      const ny = dy / d;
      const nz = dz / d;
      P.x = G.x + nx * ts.lenB;
      P.y = G.y + ny * ts.lenB;
      P.z = G.z + nz * ts.lenB;
      const out = v.x * nx + v.y * ny + v.z * nz;
      if (out > 0) (v.x -= nx * out), (v.y -= ny * out), (v.z -= nz * out);
    }
    // piso y paredes: si toca el piso se arrastra con roce
    if (P.z < 0.5) {
      P.z = 0.5;
      if (v.z < 0) v.z = 0;
      v.x *= 0.85;
      v.y *= 0.85;
    }
    for (const k of ["x", "y"]) if (P[k] < 4 || P[k] > 92) (P[k] = clamp(P[k], 4, 92)), (v[k] *= -0.3);
    ch.x = P.x + 1.5;
    ch.y = P.y - 1;
    ch.z = P.z;
    if (!ts.said && P.z > 20) {
      ts.said = true;
      this.quip(["¡eh! ¡mi pie!", "¡estoy al revés!", "¡wooo!"], true);
    }
  }

  // ---------- Tomarlo, arrastrarlo y lanzarlo ----------

  grab(cx, cy) {
    const ch = this.ch;
    const [lx, ly] = this.toLow(cx, cy);
    const z = this.toss ? ch.z : ch.seat ? ch.seat.z * ease(ch.sitT) : 0;
    const [fx, fy] = proj(ch.x, ch.y, z);
    const ang = this.toss ? clamp(wrapAngle(this.dispAng || 0), -1.4, 1.4) : 0;
    Object.assign(ch, { seat: null, sitT: 0, path: [], arrived: true, moving: false, view: "front", mirror: false, z });
    this.toss = {
      phase: "held",
      since: this.t,
      fx: lx,
      fy: ly,
      off0: [fx - lx, fy - ly],
      lift: 0,
      samples: [[performance.now(), lx, ly]],
      said: false,
      ang,
      av: 0,
      vfx: 0,
      pvx: 0,
      lastFx: lx,
      squash: 0,
    };
    this.flinchUntil = 0;
    this.pettingUntil = 0;
    navigator.vibrate?.(12);
    this.quip(["¡eh!", "¿a dónde vamos?", "¡uy, qué alto!"]);
    this.lastInteraction = this.t;
  }

  drag(cx, cy) {
    const ts = this.toss;
    if (!ts || ts.phase !== "held") return;
    const [lx, ly] = this.toLow(cx, cy);
    ts.fx = lx;
    ts.fy = ly;
    ts.samples.push([performance.now(), lx, ly]);
    if (ts.samples.length > 12) ts.samples.shift();
    this.lastInteraction = this.t;
  }

  // Al soltarlo, sale volando con la velocidad del dedo (si el dedo estaba quieto, solo cae).
  release(drop = false) {
    const ts = this.toss;
    if (!ts || ts.phase !== "held") return;
    const ch = this.ch;
    const now = performance.now();
    let vsx = 0;
    let vsy = 0;
    const recent = ts.samples.filter(([tm]) => now - tm < 120);
    if (!drop && recent.length >= 2 && now - recent[recent.length - 1][0] < 80) {
      const [t0, x0, y0] = recent[0];
      const [t1, x1, y1] = recent[recent.length - 1];
      const dts = Math.max(0.016, (t1 - t0) / 1000);
      vsx = (x1 - x0) / dts;
      vsy = (y1 - y0) / dts;
    }
    // desde ahora gira en torno a su panza: la dejamos donde se veía colgando
    const [px, py] = proj(ch.x, ch.y, ch.z);
    const cx = px - Math.sin(ts.ang) * 15;
    const cy = py - HANG + Math.cos(ts.ang) * 15;
    const u = cx - OX;
    const w = 2 * (cy + 13 - OY + ch.z);
    ch.x = (u + w) / 2;
    ch.y = (w - u) / 2;
    this.keepInRoom(ts);
    Object.assign(ts, { phase: "air", vx: 0, vy: 0, vz: 0, maxImpact: 0, spin: ts.av * 0.6 });
    const speed = Math.hypot(vsx, vsy);
    if (speed < 40) return;
    const k = Math.min(1, 320 / speed);
    vsx *= k;
    vsy *= k;
    // lo que el dedo sube se vuelve altura; el resto, avance por el piso
    const vz = Math.max(0, -vsy * 0.55) + 40;
    const along = vsy + vz;
    ts.vx = (vsx + 2 * along) / 2;
    ts.vy = (2 * along - vsx) / 2;
    ts.vz = vz;
    // da vueltas según el impulso (con un poco de azar para que cada caída sea distinta)
    ts.spin = clamp(-vsx * 0.035 + ts.av * 0.6 + (Math.random() - 0.5) * 6, -16, 16);
    this.lastToss = this.t;
    if (speed > 150) this.quip(["¡waaa!", "¡wiii!", "¡aaah!"], true);
  }

  updateToss(dt) {
    const ch = this.ch;
    const ts = this.toss;
    const t = this.t;
    ts.squash = Math.max(0, ts.squash - dt * 6);
    if (ts.phase === "chain") {
      this.updateChainHang(dt);
    } else if (ts.phase === "held") {
      ts.lift = Math.min(1, ts.lift + dt * 7);
      const e = ease(ts.lift);
      // al tomarlo, queda colgando de la cabeza bajo tu dedo
      const sx = ts.fx + lerp(ts.off0[0], 0, e);
      const sy = ts.fy + lerp(ts.off0[1], HANG + 3, e);
      const z = 10 * e;
      const u = sx - OX;
      const w = 2 * (sy - OY + z);
      ch.x = (u + w) / 2;
      ch.y = (w - u) / 2;
      ch.z = z;
      this.keepInRoom(ts);
      const taut = this.keepOnChain(ts);
      if (taut && !ts.said) {
        ts.said = true;
        this.quip(["la cadena no llega más…", "¡ay, la cadena!"], true);
      }
      // se balancea como péndulo cuando mueves el dedo
      const vf = (ts.fx - ts.lastFx) / Math.max(dt, 0.001);
      ts.lastFx = ts.fx;
      ts.vfx = lerp(ts.vfx, vf, 0.5);
      const acc = clamp((ts.vfx - ts.pvx) / Math.max(dt, 0.001), -4000, 4000);
      ts.pvx = ts.vfx;
      let torque = -(600 / HANG) * Math.sin(ts.ang) - 3.2 * ts.av + (acc / HANG) * 0.9;
      ts.taut = taut;
      ts.av = clamp(ts.av + torque * dt, -14, 14);
      ts.ang = clamp(ts.ang + ts.av * dt, -1.4, 1.4);
    } else if (ts.phase === "air") {
      ts.vz -= GRAVITY * dt;
      ch.x += ts.vx * dt;
      ch.y += ts.vy * dt;
      ch.z += ts.vz * dt;
      ts.ang += ts.spin * dt;
      this.keepInRoom(ts);
      this.keepOnChain(ts);
      if (ch.z <= 0) {
        ch.z = 0;
        const impact = -ts.vz;
        ts.maxImpact = Math.max(ts.maxImpact, impact);
        if (impact > 70) {
          // rebota (y gira menos)
          ts.vz = impact * 0.35;
          ts.vx *= 0.55;
          ts.vy *= 0.55;
          ts.spin *= 0.6;
          ts.squash = 1;
          this.puff();
        } else this.land();
      }
    } else if (t > ts.until) {
      if (ts.phase === "down") {
        ts.phase = "getup";
        ts.start = t;
        ts.until = t + 0.5;
      } else if (ts.phase === "getup") {
        ts.phase = "shake";
        ts.until = t + 0.4;
        this.puff();
      } else {
        // soft o shake: listo, vuelve a lo que estaba haciendo
        this.toss = null;
        ch.z = 0;
        const target = this.mode === "work" ? "drawing" : this.mode === "attend" ? "center" : ACTIVITIES[this.activity].spot;
        ch.spot = null;
        this.goTo(target);
      }
    }
  }

  // Cómo cae depende de cómo venía girando: de pie, de guata, de espalda o sentado.
  land() {
    const ts = this.toss;
    const t = this.t;
    ts.squash = 1;
    ts.landAt = t;
    if (ts.maxImpact < 120) {
      ts.phase = "soft";
      ts.until = t + 0.35;
      return;
    }
    const a = wrapAngle(ts.ang);
    let kind;
    if (Math.abs(a) < 0.7) kind = "trasero";
    else if (Math.abs(a) > 2.3) kind = Math.random() < 0.5 ? "guata" : "espalda";
    else kind = a > 0 ? "espalda" : "guata";
    ts.kind = kind;
    ts.side = a >= 0 ? 1 : -1; // hacia qué lado quedó la cabeza
    ts.from = a;
    ts.phase = "down";
    ts.until = t + 2.2;
    this.lastFall = kind;
    this.puff();
    navigator.vibrate?.(30);
    this.quip(FALLS[kind].lines, true);
  }

  keepInRoom(ts) {
    const ch = this.ch;
    for (const [k, v] of [["x", "vx"], ["y", "vy"]]) {
      const lo = 5;
      const hi = 91;
      if (ch[k] < lo || ch[k] > hi) {
        ch[k] = clamp(ch[k], lo, hi);
        if (ts.phase === "air" && Math.abs(ts[v]) > 20) {
          ts[v] = -ts[v] * 0.4; // choca con la pared y rebota
          this.puff();
        } else if (ts.phase === "air") ts[v] = 0;
      }
    }
    if (ch.z > 60) {
      ch.z = 60;
      if (ts.vz > 0) ts.vz = 0;
    }
  }

  // La cadena lo sujeta del tobillo: no puede alejarse del radiador más que su largo.
  keepOnChain(ts) {
    const ch = this.ch;
    // se mide desde el radiador hasta su tobillo: el tope es justo cuando la cadena queda recta
    const A = CHAIN_ANCHOR;
    const max = (CHAIN_LEN + 4) * 0.99;
    const dx = ch.x - 1.5 - A.x;
    const dy = ch.y + 1 - A.y;
    const dz = ch.z + 1 - A.z;
    const d = Math.hypot(dx, dy, dz);
    if (d <= max) return false;
    const k = max / d;
    ch.x = A.x + 1.5 + dx * k;
    ch.y = A.y - 1 + dy * k;
    ch.z = Math.max(0, A.z - 1 + dz * k);
    this.chainTautAt = this.t;
    if (ts.phase === "air") {
      const nx = dx / d;
      const ny = dy / d;
      const nz = dz / d;
      const out = ts.vx * nx + ts.vy * ny + ts.vz * nz;
      if (out > 0) {
        // el tirón de la cadena lo frena en seco y lo devuelve un poquito
        ts.vx -= nx * out * 1.3;
        ts.vy -= ny * out * 1.3;
        ts.vz -= nz * out * 1.3;
        if (out > 60) {
          this.chainYankAt = this.t;
          navigator.vibrate?.(20);
          if (!ts.said) (ts.said = true), this.quip(["¡uf! la cadena…", "¡ay! me tironeó"], true);
        }
      }
    }
    return true;
  }

  puff() {
    const [x, y] = proj(this.ch.x, this.ch.y, 0);
    for (let i = 0; i < 5; i++) this.spawn("puff", x, y);
  }

  // Frasecita corta si no está diciendo otra cosa (force: aunque ya haya dicho algo así hace poco).
  quip(lines, force = false) {
    // no interrumpe una respuesta del chat que todavía se está escribiendo
    const busy = this.thinking || !this.speech.done;
    if (busy || (!force && this.speech.active)) return;
    this.speak(lines[Math.floor(Math.random() * lines.length)]);
  }

  // Un toque rápido: se encoge, le salen estrellitas y le duele un rato.
  hit(cx, cy) {
    const t = this.t;
    const [x, y] = this.toLow(cx, cy);
    this.flinchUntil = t + 0.45;
    this.hurtUntil = t + 5;
    this.pettingUntil = 0;
    this.lastHit = t;
    this.petAcc = 0;
    if (this.moodUntil !== Infinity) {
      this.mood = "sad";
      this.moodUntil = t + 5;
    }
    for (let i = 0; i < 6; i++) this.spawn("star", x, y);
    if (this.mode === "life" && ACTIVITIES[this.activity]?.sleep) this.emote = { name: "bang", color: col("#ffd36b"), start: t, until: t + 1.2 };
    this.hits = this.hits.filter((h) => t - h < 12);
    this.hits.push(t);
    const busy = this.thinking || this.speech.shown < this.speech.full.length;
    if (this.hits.length >= 3 && this.mode !== "work") {
      // Muchos seguidos: se va a su rincón a abrazarse las rodillas.
      this.hits = [];
      this.mode = "life";
      this.thinking = false;
      this.activity = "corner";
      this.goTo("corner");
      if (!busy) this.speak("…me voy a mi rincón.");
    } else if (!busy) {
      this.speak(OUCH[Math.floor(Math.random() * OUCH.length)]);
    }
    this.lastInteraction = t;
  }

  // Arrastrar el dedo encima: corazones, ojitos felices y se acurruca.
  pet(dist) {
    const t = this.t;
    this.petAcc += dist;
    this.pettingUntil = t + 0.35;
    this.lastPet = t;
    this.hurtUntil = 0;
    if (this.moodUntil !== Infinity) {
      this.mood = "happy";
      this.moodUntil = t + 3;
    }
    if (t > this.nextPetHeart) {
      this.spawn("heart", this.head.x + (Math.random() - 0.5) * 12, this.head.y - 2);
      this.nextPetHeart = t + 0.3;
    }
    // Si estaba en el rincón triste, el cariño lo anima a salir (salvo que no quede energía).
    if (this.petAcc > 400 && this.mode === "life" && this.activity === "corner" && !this.offDuty) {
      this.petAcc = 0;
      this.activityUntil = 0;
    }
    this.lastInteraction = t;
  }

  hour() {
    const q = new URLSearchParams(location.search).get("hora");
    if (q !== null && q !== "" && Number(q) >= 0 && Number(q) < 24) return Number(q);
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  }

  // ---------- Pantalla ----------

  resize() {
    const parent = this.canvas.parentElement;
    const cs = getComputedStyle(parent);
    const pw = parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ph = parent.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    let s = Math.max(0.5, Math.min(pw / LW, ph / LH));
    if (s >= 2) s = Math.floor(s);
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${LW * s}px`;
    this.canvas.style.height = `${LH * s}px`;
    this.canvas.width = Math.round(LW * s * this.dpr);
    this.canvas.height = Math.round(LH * s * this.dpr);
    this.cssScale = s;
  }

  buildStatic() {
    // Grietas en las paredes: celdas (a, z) del plano de cada pared.
    const crack = (points) => {
      const set = new Set();
      for (let i = 0; i < points.length - 1; i++) {
        const [a0, z0] = points[i];
        const [a1, z1] = points[i + 1];
        const n = Math.ceil(Math.hypot(a1 - a0, z1 - z0) * 2);
        for (let k = 0; k <= n; k++) set.add(`${Math.round(lerp(a0, a1, k / n))},${Math.round(lerp(z0, z1, k / n))}`);
      }
      return set;
    };
    this.leftCrack = crack([[24, 70], [26, 62], [23, 55], [27, 47], [25, 40]]);
    this.rightCrack = crack([[58, 70], [55, 63], [59, 57], [56, 50]]);
    this.crayons = [
      [46, 72, "#e0483b", 0],
      [52, 79, "#3b82e0", 1],
      [60, 70, "#e9c33b", 0],
      [38, 77, "#47b35b", 1],
      [68, 62, "#a35bd1", 0],
      [27, 58, "#ff8a3d", 1],
    ];
  }

  // ---------- Dibujo ----------

  draw() {
    const b = this.buf;
    b.d.fill(BG);
    this.drawWalls(b);
    this.drawFloor(b);
    this.drawChain(b);

    const items = this.furnitureItems();
    items.push({ depth: this.roach.x + this.roach.y, draw: () => this.drawRoach(b) });
    items.push({ depth: this.ch.x + this.ch.y + 0.5, draw: () => this.drawCharacter(b) });
    items.sort((a, c) => a.depth - c.depth);
    for (const it of items) it.draw(b);

    this.applyLight(b);
    this.drawBulb(b);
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

  drawWalls(b) {
    // Concreto gris en bloques, con grietas, tuberías y una mancha de humedad.
    const wallFn = (base, crackSet) => {
      const block = col(base);
      const blockLight = col(shade(base, 0.08));
      const blockDark = col(shade(base, -0.12));
      const mortar = col(shade(base, -0.35));
      const crackC = col(shade(base, -0.5));
      const ao = col(shade(base, -0.25));
      return (a, z) => {
        if (z < 0) return 0;
        if (crackSet.has(`${Math.round(a)},${Math.round(z)}`)) return crackC;
        const row = Math.floor(z / 5);
        const off = row % 2 ? 5 : 0;
        if (z - row * 5 < 0.7 || (a + off) - Math.floor((a + off) / 10) * 10 < 0.7) return mortar;
        if (a < 2 || z < 2) return ao;
        const tone = hash(Math.floor((a + off) / 10), row);
        return tone > 0.7 ? blockLight : tone < 0.25 ? blockDark : block;
      };
    };
    const lw = wallFn("#2c2c2c", this.leftCrack);
    const rw = wallFn("#262626", this.rightCrack);
    const edge = col("#161616");
    const cap = col("#3a3a3a");
    fillX(b, 0, -4, 96, -6, 72, (X, y, z) => lw(y, z));
    fillY(b, 96, -4, 0, -6, 72, () => edge);
    fillTop(b, -4, -4, 0, 96, 72, () => cap);
    fillY(b, 0, 0, 96, -6, 72, (x, Y, z) => rw(x, z));
    fillX(b, 96, -4, 0, -6, 72, () => edge);
    fillTop(b, 0, -4, 96, 0, 72, () => cap);

    // Su "ventana": un rectángulo dibujado con tiza en la pared, con cruz al medio y repisa.
    // Las líneas tiemblan un poco (hecho a mano) y la tiza deja huecos y polvito.
    const chalk = col("#f6f3ea");
    const chalkDim = col("#c9c6bc");
    const dust = col("#55534e");
    fillY(b, 0, 28, 56, 14, 48, (x, Y, z, px, py) => {
      const l = 31 + Math.sin(z * 0.55) * 0.35;
      const r = 52 + Math.sin(z * 0.4 + 1) * 0.35;
      const bot = 19 + Math.sin(x * 0.5) * 0.3;
      const top = 45 + Math.sin(x * 0.35 + 2) * 0.4;
      const midX = 41.5 + Math.sin(z * 0.6) * 0.3;
      const midZ = 32 + Math.sin(x * 0.45 + 1) * 0.3;
      const inside = x > l - 0.6 && x < r + 0.6 && z > bot - 0.6 && z < top + 0.9; // la esquina de arriba se pasa un poquito
      const near = (v, at, w = 0.62) => Math.abs(v - at) < w;
      const line =
        (inside && (near(x, l) || near(x, r) || near(z, bot) || near(z, top))) ||
        (x > l && x < r && near(x, midX, 0.45) && z > bot && z < top) ||
        (z > bot && z < top && near(z, midZ, 0.45) && x > l && x < r) ||
        (near(z, bot - 1.6, 0.5) && x > l - 2 && x < r + 2); // la repisa
      const h = hash(px, py);
      if (line) return h < 0.07 ? 0 : h < 0.25 ? chalkDim : chalk; // huecos de la tiza
      // polvito de tiza bajo la repisa
      if (z < bot - 2 && z > bot - 6 && x > l && x < r && h > 0.93) return dust;
      return 0;
    });
    // Mancha de humedad
    fillX(b, 0, 52, 64, 0, 12, (X, y, z) => (Math.hypot((y - 58) / 6, z / 12) < 1 ? col("#232323") : 0));
  }

  drawFloor(b) {
    const base = col("#333333");
    const light = col("#383838");
    const seam = col("#2a2a2a");
    const stain = col("#2c2c2c");
    fillTop(b, 0, 0, 96, 96, 0, (x, y, z, px, py) => {
      let c = hash(px, py) > 0.92 ? light : base;
      if ((x % 32 < 0.6 && x > 1) || (y % 32 < 0.6 && y > 1)) c = seam;
      if (Math.hypot((x - 66) / 7, (y - 34) / 4) < 1 || Math.hypot((x - 24) / 5, (y - 44) / 3) < 1) c = stain;
      if (x < 2.5 || y < 2.5) c = tweak(c, -0.3);
      return c;
    });
    fillX(b, 96, 0, 96, -6, 0, () => col("#202020"));
    fillY(b, 96, 0, 96, -6, 0, () => col("#262626"));

    // Hojas en el piso: una con un dibujo de palitos y un sol, otra arrugada
    fillTop(b, 22, 70, 34, 79, 0.2, (x, y) => {
      const sx = x - 22;
      const sy = y - 70;
      if (Math.hypot(sx - 9, sy - 2.5) < 1.6) return col("#ffd84a");
      if ((Math.abs(sx - 4) < 0.5 && sy > 3 && sy < 7) || (Math.abs(sy - 5) < 0.5 && sx > 2.5 && sx < 5.5)) return col("#d9483b");
      if (Math.abs(sx - 7) < 0.5 && sy > 4 && sy < 7.5) return col("#3b82e0");
      return col("#e9e4d6");
    });
    fillTop(b, 70, 78, 80, 86, 0.2, (x, y, z, px, py) => (hash(px, py) > 0.8 ? col("#bdb8ab") : col("#dcd7c9")));
    // el pedacito de tiza con que la dibujó, en el piso bajo la ventana
    {
      const [tx, ty] = proj(36, 4, 0);
      b.set(tx, ty, col("#e4e1d8")), b.set(tx + 1, ty, col("#e4e1d8")), b.set(tx + 2, ty, col("#a9a69d"));
    }
    // crayones tirados
    for (const [x, y, c, along] of this.crayons) box(b, x, y, 0, along ? 1 : 3, along ? 3 : 1, 1, M(c));
    // la hoja donde dibuja (si está dibujando)
    if (this.ch.spot === "drawing" && this.ch.arrived) {
      fillTop(b, 36, 58, 45, 66, 0.2, (x, y, z, px, py) => (hash(px * 3, py) > 0.85 ? col(["#e0483b", "#3b82e0", "#47b35b"][px % 3]) : col("#eeeadf")));
    }
  }

  // La cadena, tirada en el piso desde el radiador hasta su tobillo, con holgura.
  // ---------- La cadena (física de eslabones) ----------
  // Va del radiador a su tobillo. Cada eslabón pesa: cae al piso, se arrastra con roce,
  // cuelga si lo levantas, se amontona si está floja y queda recta cuando se estira.

  // Dónde está su tobillo en el sótano (a partir de donde se dibujó).
  ankleWorld() {
    const ch = this.ch;
    if (!this.ankle) return { x: ch.x - 1.5, y: ch.y + 1, z: 1 };
    const [fx] = proj(ch.x, ch.y, 0);
    const u = this.ankle.x + 0.5 - fx;
    return { x: ch.x + u / 2, y: ch.y - u / 2, z: Math.max(0.5, (ch.x + ch.y) / 2 + OY - (this.ankle.y + 0.5)) };
  }

  initChain() {
    const A = CHAIN_ANCHOR;
    const E = this.ankleWorld();
    this.chain = [];
    for (let i = 0; i <= CHAIN_LINKS; i++) {
      const k = i / CHAIN_LINKS;
      const x = lerp(A.x, E.x, k);
      const y = lerp(A.y + 3, E.y, k);
      const z = lerp(A.z, E.z, k);
      this.chain.push({ x, y, z, px: x, py: y, pz: z });
    }
    for (let i = 0; i < 120; i++) this.stepChain(1 / 60); // que se acomode en el piso
  }

  stepChain(dt) {
    const pts = this.chain;
    const N = pts.length - 1;
    const seg = (CHAIN_LEN + 4) / N; // al llegar al límite queda justo estirada
    const g = 420 * dt * dt;
    // inercia y gravedad (en el piso, el roce la frena)
    for (let i = 1; i < N; i++) {
      const p = pts[i];
      const floor = p.z <= 0.05 ? 0.72 : 0.985;
      const vx = (p.x - p.px) * floor;
      const vy = (p.y - p.py) * floor;
      const vz = (p.z - p.pz) * 0.985;
      p.px = p.x;
      p.py = p.y;
      p.pz = p.z;
      p.x += vx;
      p.y += vy;
      p.z += vz - g;
    }
    const A = CHAIN_ANCHOR;
    const hang = this.toss?.phase === "chain" ? this.toss : null;
    const E = hang ? hang.p : this.ankleWorld();
    const BK = SPOTS.bucket;
    for (let it = 0; it < 20; it++) {
      Object.assign(pts[0], { x: A.x, y: A.y, z: A.z });
      Object.assign(pts[N], { x: E.x, y: E.y, z: E.z });
      if (hang) for (let i = hang.gi0; i <= hang.gi; i++) Object.assign(pts[i], hang.grip);
      // cada eslabón mantiene su largo
      for (let i = 0; i < N; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const held = (j) => hang && j >= hang.gi0 && j <= hang.gi;
        const wa = i === 0 || held(i) ? 0 : 1;
        const wb = i + 1 === N || held(i + 1) ? 0 : 1;
        if (!wa && !wb) continue;
        const k = (d - seg) / d / (wa + wb);
        a.x += dx * k * wa;
        a.y += dy * k * wa;
        a.z += dz * k * wa;
        b.x -= dx * k * wb;
        b.y -= dy * k * wb;
        b.z -= dz * k * wb;
      }
      // choca con el piso, las paredes y el balde
      for (let i = 1; i < N; i++) {
        const p = pts[i];
        if (hang && i >= hang.gi0 && i <= hang.gi) continue;
        if (p.z < 0) p.z = 0;
        p.x = clamp(p.x, 0.6, 95.5);
        p.y = clamp(p.y, 0.6, 95.5);
        if (p.z < BK.z + 0.5) {
          const bx = p.x - BK.x;
          const by = p.y - BK.y;
          const bd = Math.hypot(bx, by);
          if (bd < 6.6 && bd > 1e-6) (p.x = BK.x + (bx / bd) * 6.6), (p.y = BK.y + (by / bd) * 6.6);
        }
      }
    }
    // Cuando un tramo ya no da más, queda estirado en línea recta entre sus puntas.
    this.chainTaut = 0;
    if (hang) {
      this.straighten(0, hang.gi0, seg);
      this.straighten(hang.gi, N, seg);
    } else this.straighten(0, N, seg);
  }

  straighten(i0, i1, seg) {
    const pts = this.chain;
    const a = pts[i0];
    const b = pts[i1];
    const D = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const L = (i1 - i0) * seg;
    // empieza a enderezarse al 93% del largo y queda recta al 98,5%
    const k = clamp((D / L - 0.93) / 0.055, 0, 1);
    this.chainTaut = Math.max(this.chainTaut, k);
    if (k <= 0) return;
    for (let i = i0 + 1; i < i1; i++) {
      const f = (i - i0) / (i1 - i0);
      const p = pts[i];
      // lo que falta para estar recta: una comba chiquita que desaparece al estirarse del todo
      const sag = (1 - k) * 3 * Math.sin(Math.PI * f);
      const tx = lerp(a.x, b.x, f);
      const ty = lerp(a.y, b.y, f);
      const tz = Math.max(0, lerp(a.z, b.z, f) - sag);
      p.x = lerp(p.x, tx, k);
      p.y = lerp(p.y, ty, k);
      p.z = lerp(p.z, tz, k);
      // mientras más estirada, menos se mece
      p.px = lerp(p.px, p.x, k);
      p.py = lerp(p.py, p.y, k);
      p.pz = lerp(p.pz, p.z, k);
    }
  }

  drawChain(b) {
    if (!this.chain || !this.ankle) return;
    const pts = this.chain;
    const N = pts.length - 1;
    const taut = this.chainTaut > 0.8; // estirada al máximo: se ve más clara
    const yank = this.t - this.chainYankAt < 0.25;
    // sombrita en el piso bajo los eslabones que cuelgan
    for (const p of pts) if (p.z > 1.5) {
      const [sx, sy] = proj(p.x, p.y, 0);
      b.dim(sx, sy, 0.18);
    }
    const scr = pts.map((p) => proj(p.x, p.y, p.z));
    scr[N] = [this.ankle.x + 0.5, this.ankle.y + 0.5];
    const c1 = taut ? col("#a3abb6") : col("#7d8590");
    const c2 = col("#4d535b");
    let step = 0;
    for (let i = 0; i < N; i++) {
      let [x0, y0] = scr[i];
      let [x1, y1] = scr[i + 1];
      if (yank) (y0 += Math.sin(i * 1.7 + this.t * 90) * 0.6), (y1 += Math.sin((i + 1) * 1.7 + this.t * 90) * 0.6);
      const m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
      for (let k = 0; k < m; k++) b.set(lerp(x0, x1, k / m), lerp(y0, y1, k / m), step++ % 3 === 2 ? c2 : c1);
    }
  }

  furnitureItems() {
    const items = [];
    const add = (depth, draw) => items.push({ depth, draw });
    const iron = M("#4a4f55");
    const pipe = M("#5c636b", { rim: "#8a929b" });

    // Tuberías en la pared izquierda y arriba en la derecha
    add(2, (b) => {
      box(b, 0, 40, 58, 3, 52, 3, pipe);
      box(b, 0, 74, 0, 3, 3, 58, pipe);
      box(b, 0, 84, 0, 2.5, 2.5, 72, pipe);
      box(b, 0, 73.5, 56, 4, 4, 2, M("#454b52"));
      box(b, 0, 73.5, 20, 4, 4, 1.5, M("#454b52"));
      box(b, 6, 0, 64, 86, 3, 3, pipe);
      box(b, 88, 0, 0, 2.5, 2.5, 64, pipe);
    });

    // Su rincón de tesoros: una piedrita, un tornillo y un crayón roto, en fila
    add(14, (b) => {
      const [sx, sy] = proj(7, 9, 1);
      ellipse(b, sx, sy, 2.4, 1.6, col("#1c1c1c"));
      ellipse(b, sx, sy, 1.8, 1.1, col("#8d8a83"));
      b.set(sx - 1, sy - 1, col("#b5b1a8"));
      box(b, 10.5, 8, 0, 2.5, 0.8, 0.8, M("#8a5a3b"));
      box(b, 14.5, 8, 0, 1.5, 0.8, 0.8, M("#d9483b"));
      box(b, 16.5, 8.2, 0, 1, 0.8, 0.8, M("#d9483b"));
    });

    // Radiador viejo de hierro (ahí está enganchada la cadena)
    add(40, (b) => {
      box(b, 65, 1, 0, 2, 2, 3, iron);
      box(b, 82, 1, 0, 2, 2, 3, iron);
      box(b, 64, 0, 3, 21, 5, 20, {
        ...iron,
        leftFn: (x, Y, z) => (x - Math.floor(x / 3) * 3 < 1 ? col("#2f3338") : z > 22 ? col("#5d6369") : col("#4a4f55")),
        topFn: (x) => (x - Math.floor(x / 3) * 3 < 1 ? col("#3b4045") : col("#666c73")),
      });
      box(b, 84, 1, 18, 4, 2, 2, pipe);
    });

    // Balde volteado frente a su ventana de tiza
    add(SPOTS.bucket.x + SPOTS.bucket.y - 2, (b) => {
      const [cx, cy] = proj(SPOTS.bucket.x, SPOTS.bucket.y, 0);
      const H = SPOTS.bucket.z; // alto del balde: el duende se sienta arriba
      const rad = (k) => 6 - (k / H) * 1.7 + (k === 0 ? 0.5 : 0); // más angosto arriba (está dado vuelta)
      for (let k = 0; k <= H; k++) ellipse(b, cx, cy - k, rad(k) + 0.8, rad(k) * 0.5 + 0.6, col("#1c1c1c"));
      // metal galvanizado: brillo vertical a la izquierda, sombra a la derecha, borde grueso abajo y dos anillos
      for (let k = 0; k <= H; k++) {
        const r = rad(k);
        for (let x = -Math.ceil(r); x <= Math.ceil(r); x++) {
          let c = x < -r * 0.5 && x > -r * 0.85 ? "#dde2e6" : x < -r * 0.2 ? "#b1b7bd" : x > r * 0.45 ? "#646b72" : "#8d949b";
          if (k === 0) c = x < -r * 0.3 ? "#7d848b" : "#4f565d"; // borde de abajo
          else if (k === 1) c = "#3f454b";
          else if (k === 4 || k === H - 3) c = x < -r * 0.3 ? "#80878e" : "#565d64"; // anillos
          b.set(cx + x, cy - k, col(c));
        }
      }
      // fondo del balde (arriba, porque está dado vuelta)
      ellipse(b, cx, cy - H, rad(H) + 0.4, rad(H) * 0.5 + 0.3, col("#5a6168"));
      ellipse(b, cx, cy - H, rad(H) - 0.5, rad(H) * 0.5 - 0.2, col("#b9bfc5"));
      ellipse(b, cx + 0.6, cy - H + 0.2, 2, 0.8, col("#9aa1a8"));
      // asa de alambre caída sobre el piso, por delante
      for (const side of [-1, 1]) b.set(cx + side * 6, cy - 6, col("#3f454b")), b.set(cx + side * 6, cy - 7, col("#3f454b"));
      for (let i = 0; i <= 26; i++) {
        const a = (i / 26) * Math.PI;
        b.set(cx + Math.cos(a) * 6.6, cy - 6 + Math.sin(a) * 8, col(i < 9 ? "#c3c9cf" : "#7a8188"));
      }
    });
    return items;
  }

  drawRoach(b) {
    const r = this.roach;
    const [x, y] = proj(r.x, r.y, 0);
    const legs = Math.floor(r.frame) % 2;
    const body = col("#4a2a1a");
    const hi = col("#7a4a2c");
    const X = Math.round(x);
    const Y = Math.round(y);
    for (let i = -2; i <= 2; i++) b.set(X + i, Y - 1, body), b.set(X + i, Y - 2, i === 0 ? hi : body);
    b.set(X - 1, Y - 3, body), b.set(X, Y - 3, body), b.set(X + 1, Y - 3, body);
    for (const i of [-2, 0, 2]) b.set(X + i + (legs ? 1 : 0), Y, col("#2a1a10"));
    b.set(X + 3 * r.dir, Y - 2, body);
    b.set(X + 4 * r.dir, Y - 3, col("#2a1a10")), b.set(X + 5 * r.dir, Y - 4, col("#2a1a10"));
  }

  drawCharacter(b) {
    if (this.toss) return this.drawTossed(b);
    const ch = this.ch;
    const t = this.t;
    const seat = ch.seat && ch.sitT > 0.5 ? ch.seat : null;
    const toss = this.toss;
    const z = toss ? ch.z : ch.seat ? ch.seat.z * ease(ch.sitT) : 0;
    const speaking = this.speech.shown < this.speech.full.length;
    const mood = this.thinking ? "thinking" : this.mood;
    const act = this.mode === "life" && ch.arrived && !toss ? ACTIVITIES[this.activity] : null;
    let arm = "none";
    if (act?.arm && act.spot === ch.spot) arm = act.arm;
    else if (!seat && ch.arrived && this.mode === "attend") {
      if (t < this.wavingUntil) arm = "wave";
      else if (mood === "thinking") arm = "chin";
      else if (speaking) arm = "talk";
    }
    let mouth = 0;
    if (speaking) {
      const c = this.speech.full[Math.floor(this.speech.shown)] || " ";
      mouth = /[\p{L}\p{N}]/u.test(c) && Math.sin(t * 15) > -0.2 ? 1 : 0;
    }
    const [fx, fy] = proj(ch.x, ch.y, z);
    const asleep = Boolean(act?.sleep);
    const flinch = t < this.flinchUntil;
    const petting = t < this.pettingUntil;
    let face = asleep || act?.spot === "corner" ? "sad" : mood;
    if (petting) face = "happy";
    if (flinch) face = "hurt";

    let sprite;
    let mirror = false;
    if (seat?.pose === "prone") {
      sprite = buildProne({ blink: ch.blink > 0, t });
    } else {
      let pose = seat ? seat.pose : ch.moving ? "walk" : "stand";
      const frame = ch.frame;
      sprite = buildSprite({
        view: seat ? seat.view : ch.view,
        pose,
        frame,
        mood: face,
        blink: !flinch && !petting && (asleep || ch.blink > 0),
        mouth,
        arm,
        look: ch.moving ? 1 : ch.look,
        t,
        flip: ch.mirror,
      });
      mirror = ch.mirror;
    }
    // sombra
    const [sx, sy] = proj(ch.x, ch.y, 0);
    const sh = clamp(1 - z / 70, 0.45, 1); // más arriba, sombra más chica
    for (let y = -2; y <= 2; y++) for (let x = -6; x <= 6; x++) if ((x / (6.5 * sh)) ** 2 + (y / (2.4 * sh)) ** 2 <= 1) b.dim(sx + x, sy + y, 0.3 * sh);
    // un poquito de cabeza ladeada al escuchar los tubos
    let tilt = arm === "ear" ? -1 : 0;
    if (flinch) tilt += Math.floor(t * 30) % 2 ? 1 : -1; // se sacude del golpe
    else if (petting) tilt += Math.round(Math.sin(t * 6)); // se acurruca en tu mano
    blit(b, sprite, fx + tilt, fy, mirror);
    const x0 = Math.round(fx + tilt) - (mirror ? sprite.w - 1 - sprite.ax : sprite.ax);
    const y0 = Math.round(fy) - sprite.ay;
    this.ankle = { x: x0 + (mirror ? sprite.w - 1 - sprite.ankle.x : sprite.ankle.x), y: y0 + sprite.ankle.y };
    this.head = { x: Math.round(fx), y: y0 + 2, foot: Math.round(fy) };
  }

  // Tomado, volando, caído o levantándose: el sprite se gira y se estira.
  drawTossed(b) {
    const ch = this.ch;
    const ts = this.toss;
    const t = this.t;
    const [fx, fy] = proj(ch.x, ch.y, ch.z);
    const sq = ts.squash;
    let view = "front";
    let pose = "stand";
    let mood = "surprised";
    let frame = Math.floor(t * 12) % 4;
    let ang = 0;
    let sx = 1;
    let sy = 1;
    let pivY = 17; // centro de la panza
    let pivX = 14;
    let at = [fx, fy - 13];
    let wide = 1;
    if (ts.phase === "chain") {
      // cabeza abajo, colgando del tobillo, siguiendo la línea de la cadena
      pose = "dangle";
      frame = Math.floor(t * 3) % 2;
      const [px, py] = proj(ts.p.x, ts.p.y, ts.p.z);
      const [gx, gy] = proj(ts.grip.x, ts.grip.y, ts.grip.z);
      let dx = px - gx;
      let dy = py - gy;
      const len = Math.hypot(dx, dy);
      if (len < 2) (dx = 0), (dy = 1);
      else (dx /= len), (dy /= len);
      // si el cuerpo no cabe hasta el piso, queda tendido en el piso
      const room = proj(ts.p.x, ts.p.y, 0)[1] - py;
      if (dy * 26 > room) {
        dy = Math.max(0, room) / 26;
        dx = (dx >= 0 ? 1 : -1) * Math.sqrt(1 - dy * dy);
      }
      ang = Math.atan2(dx, -dy);
      pivX = 12.5; // su tobillo con el grillete
      pivY = 29.5;
      at = [px, py];
      wide = 1 + (1 - Math.min(1, room / 26)) * 0.7;
    } else if (ts.phase === "held") {
      pose = "dangle";
      ang = ts.ang;
      pivY = 2; // de la coronilla
      at = [fx, fy - HANG];
      const k = t - ts.since;
      const st = 0.22 * Math.cos(k * 22) * Math.exp(-k * 7); // estirón al levantarlo
      sy = 1 + st;
      sx = 1 - st * 0.5;
      if (ts.taut) {
        // la cadena no da más: el pie queda clavado donde termina la cadena
        // y el cuerpo se estira hacia tu dedo
        const [ax, ay] = proj(ch.x - 1.5, ch.y + 1, ch.z + 1);
        const dx = ts.fx - ax;
        const dy = ts.fy - ay;
        const len = Math.hypot(dx, dy) || 1;
        ang = Math.atan2(dx / len, -dy / len);
        ts.ang = ang;
        ts.av = 0;
        pivX = 12.5;
        pivY = 29.5;
        at = [ax + (Math.floor(t * 24) % 2 ? 0.5 : -0.5), ay]; // forcejea
        sy = clamp(len / 27, 1, 1.3);
        sx = 1 / Math.sqrt(sy);
      }
    } else if (ts.phase === "air") {
      pose = "flail";
      ang = ts.ang;
      if (t - this.chainYankAt < 0.4) mood = "hurt";
      sx = 1 + sq * 0.3;
      sy = 1 - sq * 0.3;
    } else if (ts.phase === "soft") {
      pose = "crouch";
      pivY = 30;
      at = [fx, fy];
      sx = 1 + sq * 0.2;
      sy = 1 - sq * 0.25;
    } else if (ts.phase === "shake") {
      mood = "hurt";
      pivY = 30;
      at = [fx + (Math.floor(t * 20) % 2 ? 1 : -1), fy]; // se sacude el polvo
    } else if (ts.kind === "trasero") {
      if (ts.phase === "down") {
        pose = "sit";
        mood = "dizzy";
        pivY = 25;
        at = [fx, fy];
        sx = 1 + sq * 0.3;
        sy = 1 - sq * 0.35;
      } else {
        const k = clamp((t - ts.start) / 0.5, 0, 1);
        mood = "hurt";
        pivY = 30;
        at = [fx, fy - Math.sin(k * Math.PI) * 4];
      }
    } else {
      // de guata (se ve su espalda) o de espalda (se le ve la cara mirando al techo)
      const lie = (ts.side * Math.PI) / 2;
      mood = "dizzy";
      if (ts.phase === "down") {
        view = ts.kind === "guata" ? "back" : "front";
        if (ts.kind === "guata") (pose = "walk"), (frame = Math.floor(t * 6) % 4); // patalea un poquito
        ang = lerp(ts.from, lie, ease(clamp((t - ts.landAt) / 0.12, 0, 1)));
        at = [fx, fy - 7];
        sx = 1 - sq * 0.35;
        sy = 1 + sq * 0.2;
        wide = 1.7;
      } else {
        const k = ease(clamp((t - ts.start) / 0.5, 0, 1));
        view = ts.kind === "guata" && k < 0.5 ? "back" : "front";
        mood = "hurt";
        ang = lerp(lie, 0, k);
        at = [fx, lerp(fy - 7, fy - 13, k) - Math.sin(k * Math.PI) * 3];
        wide = lerp(1.7, 1, k);
      }
    }
    // sombra (más chica si está alto, más larga si está acostado)
    const [shx, shy] = proj(ch.x, ch.y, 0);
    const sh = clamp(1 - ch.z / 70, 0.45, 1);
    for (let y = -2; y <= 2; y++) for (let x = -12; x <= 12; x++) if ((x / (6.5 * sh * wide)) ** 2 + (y / (2.4 * sh)) ** 2 <= 1) b.dim(shx + x, shy + y, 0.3 * sh);

    const sprite = buildSprite({ view, pose, frame, mood, t });
    const map = blitX(b, sprite, at[0], at[1], pivX, pivY, ang, sx, sy);
    this.dispAng = ang;
    const [ax, ay] = map(sprite.ankle.x + 0.5, sprite.ankle.y + 0.5);
    this.ankle = { x: Math.round(ax), y: Math.round(ay) };
    const [hx, hy] = map(14, 9);
    this.starAt = { x: hx, y: hy - (ts.phase === "down" && ts.kind !== "trasero" ? 4 : 9) };
    const [cx, cy] = map(14, 17);
    this.head = { x: Math.round(cx), y: Math.round(cy) - 14, foot: Math.round(cy) + 13 };
  }

  // La única luz: la bombilla pelada. Sin energía, se apaga.
  applyLight(b) {
    const level = this.lightLevel();
    const on = level > 0;
    const dark = lerp(0.84, 0.48, level);
    const [lx, ly] = proj(BULB.x, BULB.y, BULB.z);
    const flicker = level;
    const d = b.d;
    for (let y = 0; y < b.h; y++) {
      for (let x = 0; x < b.w; x++) {
        const i = y * b.w + x;
        const v = d[i];
        if (v === BG) continue;
        let r = (v & 255) * (1 - dark);
        let g = ((v >>> 8) & 255) * (1 - dark);
        let bl = ((v >>> 16) & 255) * (1 - dark * 0.9);
        if (on) {
          const dist = Math.hypot(x - lx, (y - ly - 26) * 0.9);
          if (dist < 96) {
            const f = (Math.floor((1 - dist / 96) ** 1.6 * 6 + bayer(x, y)) / 6) * flicker;
            r += (v & 255) * f * 1.1 + 40 * f;
            g += ((v >>> 8) & 255) * f * 1.0 + 30 * f;
            bl += ((v >>> 16) & 255) * f * 0.6 + 8 * f;
          }
        }
        d[i] = (0xff000000 | (Math.min(255, bl) << 16) | (Math.min(255, g) << 8) | Math.min(255, r)) >>> 0;
      }
    }
  }

  drawBulb(b) {
    const [cx, cy] = proj(BULB.x, BULB.y, 72);
    const [bx, by] = proj(BULB.x, BULB.y, BULB.z);
    for (let y = cy; y < by - 2; y++) b.set(bx, y, col("#151515"));
    const on = this.lightLevel() > 0.5;
    ellipse(b, bx, by, 2.6, 3, col("#151515"));
    ellipse(b, bx, by, 1.8, 2.2, col(on ? "#fff3b0" : "#5a5a52"));
    if (on) b.set(bx - 1, by - 1, col("#ffffff"));
    b.set(bx, by - 3, col("#6b6b6b"));
  }

  drawParticles(b) {
    for (const p of this.particles) {
      const k = p.life / p.max;
      const wob = Math.round(Math.sin(p.life * 5 + p.seed) * 1.5);
      if (p.type === "heart") glyph(b, "heart", p.x + wob - 2, p.y, col("#ff6b8a"), k < 0.7 ? col("#ffffff") : 0);
      else if (p.type === "z") glyph(b, "z", p.x + wob, p.y, col("#cfd6e6"));
      else if (p.type === "puff") {
        if (k < 0.8) b.set(p.x, p.y, col("#8f8f86")), b.set(p.x + 1, p.y, col("#6f6f68"));
      } else if (p.type === "star") {
        const c = k < 0.5 ? col("#ffffff") : col("#ffe066");
        b.set(p.x, p.y, c), b.set(p.x - 1, p.y, col("#ffe066")), b.set(p.x + 1, p.y, col("#ffe066")), b.set(p.x, p.y - 1, col("#ffe066")), b.set(p.x, p.y + 1, col("#ffe066"));
      } else if (p.type === "spark") b.set(p.x, p.y, col(["#e0483b", "#3b82e0", "#ffd84a"][Math.floor(p.seed) % 3]));
      else if (p.type === "sound") {
        if (k < 0.8) b.set(p.x, p.y, col("#9fc3ff")), b.set(p.x + 1, p.y - 1, col("#9fc3ff")), b.set(p.x + 1, p.y + 1, col("#9fc3ff"));
      } else if (p.type === "dust") {
        if (Math.sin(k * Math.PI) > 0.3) b.set(p.x, p.y, col("#fff1b8"));
      }
    }
  }

  drawEmote(b) {
    if (this.toss?.phase === "down" && this.starAt) {
      for (let i = 0; i < 3; i++) {
        const a = this.t * 6 + i * 2.1;
        const x = this.starAt.x + Math.cos(a) * 8;
        const y = this.starAt.y + Math.sin(a) * 2;
        b.set(x, y, col("#ffe066")), b.set(x - 1, y, col("#ffe066")), b.set(x + 1, y, col("#ffe066")), b.set(x, y - 1, col("#ffe066")), b.set(x, y + 1, col("#ffe066"));
      }
    }
    const e = this.emote;
    if (!e || this.t > e.until || this.t < e.start) return;
    const pop = this.t - e.start < 0.15 ? 2 : 0;
    glyph(b, e.name, this.head.x + 11, this.head.y - 8 - pop, e.color, col("#ffffff"));
  }

  // Burbujas de pensamiento: cuando piensa una respuesta, puntitos; mirando la pared, lo que imagina.
  drawThought(b) {
    const imagining = this.mode === "life" && this.ch.arrived && this.activity === "wall";
    if (!(this.thinking && this.ch.arrived) && !imagining) return;
    const x = this.head.x + 10;
    const y = this.head.y - 4;
    const o = col("#24181c");
    const w = col("#ffffff");
    ellipse(b, x, y + 2, 1.8, 1.8, o);
    ellipse(b, x, y + 2, 1, 1, w);
    ellipse(b, x + 4, y - 2, 2.6, 2.6, o);
    ellipse(b, x + 4, y - 2, 1.8, 1.8, w);
    ellipse(b, x + 14, y - 11, 10, 7, o);
    ellipse(b, x + 14, y - 11, 9, 6, w);
    if (imagining && !this.thinking) {
      const rows = IDEAS[this.idea];
      glyphRows(b, rows, x + 14 - Math.floor(rows[0].length / 2), y - 11 - Math.floor(rows.length / 2), col(IDEA_COLORS[this.idea]));
      return;
    }
    for (let i = 0; i < 3; i++) {
      const c = col(Math.sin(this.t * 5 - i * 0.9) > 0 ? "#24181c" : "#b9b2ad");
      b.set(x + 10 + i * 4, y - 11, c);
      b.set(x + 11 + i * 4, y - 11, c);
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
    ctx.fillStyle = ink;
    ctx.fillRect(bx + px, by, bw - 2 * px, bh);
    ctx.fillRect(bx, by + px, bw, bh - 2 * px);
    ctx.fillStyle = paper;
    ctx.fillRect(bx + 2 * px, by + px, bw - 4 * px, bh - 2 * px);
    ctx.fillRect(bx + px, by + 2 * px, bw - 2 * px, bh - 4 * px);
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

function glyphRows(b, rows, x, y, c) {
  rows.forEach((r, j) => [...r].forEach((ch, i) => ch === "x" && b.set(x + i, y + j, c)));
}

// ---------- Dibujos con crayones que te regala ----------
// Genera en un canvas un dibujo infantil en una hoja arrugada. tipo: nosotros | familia | cucaracha | afuera
export function makeDrawing(kind = "nosotros") {
  const W = 360;
  const H = 270;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  let seed = Math.floor(Math.random() * 1e6) + 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  // hoja arrugada
  g.fillStyle = "#f2eee2";
  g.beginPath();
  g.moveTo(8 + rnd() * 6, 10);
  g.lineTo(W - 10, 6 + rnd() * 8);
  g.lineTo(W - 6 - rnd() * 6, H - 12);
  g.lineTo(10, H - 6 - rnd() * 8);
  g.closePath();
  g.fill();
  g.strokeStyle = "rgba(120,110,90,0.25)";
  g.lineWidth = 1.5;
  for (let i = 0; i < 7; i++) {
    g.beginPath();
    g.moveTo(rnd() * W, rnd() * H);
    for (let k = 0; k < 3; k++) g.lineTo(rnd() * W, rnd() * H);
    g.stroke();
  }
  // trazo de crayón: líneas temblorosas y gruesas
  const crayon = (color, pts, width = 5, fill = false) => {
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineWidth = width;
    g.lineCap = "round";
    g.lineJoin = "round";
    for (let pass = 0; pass < 2; pass++) {
      g.globalAlpha = pass ? 0.55 : 0.9;
      g.beginPath();
      pts.forEach(([x, y], i) => {
        const jx = x + (rnd() - 0.5) * 3;
        const jy = y + (rnd() - 0.5) * 3;
        if (i) g.lineTo(jx, jy);
        else g.moveTo(jx, jy);
      });
      if (fill) g.fill();
      else g.stroke();
    }
    g.globalAlpha = 1;
  };
  const circle = (cx, cy, r, n = 14) => Array.from({ length: n + 1 }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2) * r, cy + Math.sin((i / n) * Math.PI * 2) * r]);
  const sun = (x, y) => {
    crayon("#f2c230", circle(x, y, 20), 4, true);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      crayon("#f2a830", [[x + Math.cos(a) * 26, y + Math.sin(a) * 26], [x + Math.cos(a) * 38, y + Math.sin(a) * 38]], 4);
    }
  };
  const stick = (x, y, h, color, head = "#d9483b") => {
    crayon(head, circle(x, y - h, h * 0.22), 4);
    crayon(color, [[x, y - h * 0.78], [x, y - h * 0.3]], 5);
    crayon(color, [[x - h * 0.28, y - h * 0.62], [x + h * 0.28, y - h * 0.62]], 4);
    crayon(color, [[x - h * 0.2, y], [x, y - h * 0.3], [x + h * 0.2, y]], 4);
  };
  const goblin = (x, y) => {
    crayon("#6f9a45", circle(x, y - 70, 24), 5, true);
    crayon("#6f9a45", [[x - 22, y - 74], [x - 48, y - 84], [x - 24, y - 64]], 4, true);
    crayon("#6f9a45", [[x + 22, y - 74], [x + 48, y - 84], [x + 24, y - 64]], 4, true);
    crayon("#1a1a1a", circle(x - 9, y - 72, 4), 4, true);
    crayon("#7d52a6", circle(x + 9, y - 71, 8), 4, true); // su ojo morado
    crayon("#1a1a1a", circle(x + 9, y - 72, 4), 4, true);
    crayon("#6f9a45", [[x, y - 46], [x, y - 18]], 6);
    crayon("#8b8b82", [[x - 8, y - 22], [x + 8, y - 22]], 6);
    crayon("#6f9a45", [[x - 8, y], [x, y - 18], [x + 8, y]], 5);
  };
  const grass = () => crayon("#47a04f", Array.from({ length: 24 }, (_, i) => [14 + i * 14, H - 26 - (i % 2) * 8]), 4);

  if (kind === "nosotros") {
    sun(W - 70, 60);
    grass();
    goblin(140, H - 40);
    stick(220, H - 40, 110, "#3b62c8", "#c98a6a");
    crayon("#e05a7a", [[156, H - 86], [200, H - 88]], 4); // de la mano
    crayon("#e05a7a", [[178, 40], [170, 32], [178, 26], [186, 32], [178, 40]], 4); // corazón
  } else if (kind === "familia") {
    sun(60, 54);
    grass();
    crayon("#c98a4a", [[240, H - 40], [240, H - 120], [300, H - 120], [300, H - 40]], 5);
    crayon("#d9483b", [[230, H - 118], [270, H - 160], [310, H - 118]], 5);
    stick(70, H - 40, 110, "#3b62c8");
    stick(120, H - 40, 100, "#a35bd1");
    goblin(175, H - 40);
  } else if (kind === "cucaracha") {
    crayon("#5a3420", circle(W / 2, H / 2 + 10, 60), 6, true);
    crayon("#7a4a2c", circle(W / 2, H / 2 - 54, 24), 6, true);
    for (const s of [-1, 1]) for (const k of [-30, 0, 30]) crayon("#3a2214", [[W / 2 + s * 56, H / 2 + 10 + k], [W / 2 + s * 90, H / 2 + k]], 5);
    crayon("#3a2214", [[W / 2 - 10, H / 2 - 74], [W / 2 - 34, H / 2 - 110]], 4);
    crayon("#3a2214", [[W / 2 + 10, H / 2 - 74], [W / 2 + 34, H / 2 - 110]], 4);
    crayon("#ffffff", circle(W / 2 - 9, H / 2 - 58, 5), 3, true);
    crayon("#ffffff", circle(W / 2 + 9, H / 2 - 58, 5), 3, true);
    crayon("#e05a7a", [[60, 60], [50, 50], [60, 42], [70, 50], [60, 60]], 4);
    crayon("#e05a7a", [[300, 70], [290, 60], [300, 52], [310, 60], [300, 70]], 4);
  } else {
    sun(W - 60, 56);
    grass();
    crayon("#7a4a2c", [[110, H - 30], [110, H - 120]], 10);
    crayon("#47a04f", circle(110, H - 150, 46), 6, true);
    crayon("#9fc3e6", [[30, 60], [60, 44], [90, 58], [120, 44], [140, 60]], 5);
    crayon("#333", [[210, 90], [222, 100], [234, 90]], 4);
    crayon("#333", [[250, 70], [262, 80], [274, 70]], 4);
    crayon("#3b62c8", [[180, H - 30], [196, H - 60], [212, H - 30]], 4);
  }
  return c.toDataURL("image/png");
}
