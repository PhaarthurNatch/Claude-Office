// Escena en pixel art isométrico: el sótano del duende.
// Todo se dibuja pixel por pixel en un lienzo chico (232x216) y luego se agranda sin suavizado.

// El lienzo alcanza para todos los cuartos completos (sin esquinas cortadas), con la cocina a la derecha.
const LW = 496;
const LH = 400;
// Dónde queda el mundo en el lienzo (fijo: el acercamiento y el movimiento los hace el zoom de la app).
let OX = 200;
let OY = 222;
const UP = 72; // altura del piso de la despensa (arriba del sótano)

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
// tomando agua: 0–0.45 manos en el plato, 0.45–0.6 subiendo, 0.6–1 en la boca
const scoopPhase = (t) => (t * 0.6) % 1;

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
    this.mask = new Uint8Array(w * h); // 2 = pixel del cuarto de las escaleras
    this.tag = 0;
    this.skip = null; // cuartos de adelante: no se pinta encima de sus pixeles (sus paredes lo tapan)
    this.lowZ = -Infinity; // los detalles sueltos (sin altura conocida) se van cuando el corte baja de esto
    this.zref = null; // la fila de la pantalla donde está la altura 0 de lo que se dibuja (para cortarlo en altura)
  }
  set(x, y, c) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (c && x >= 0 && y >= 0 && x < this.w && y < this.h) {
      const i = y * this.w + x;
      if (this.skip && this.skip[this.mask[i]]) return;
      if (this.zref != null ? this.zref - y > ZCLIP + 0.5 : ZCLIP < this.lowZ) return;
      (this.d[i] = c), (this.mask[i] = this.tag);
    }
  }
  dim(x, y, f) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) {
      const i = y * this.w + x;
      if (this.skip && this.skip[this.mask[i]]) return;
      if (this.zref != null ? this.zref - y > ZCLIP + 0.5 : ZCLIP < this.lowZ) return;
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
// Altura máxima que se dibuja (al cambiar de piso, las paredes crecen o se achican como la pared del medio)
let ZCLIP = Infinity;
const capZ = (z) => Math.min(z, ZCLIP); // el borde de arriba de una pared cortada

function fillTop(b, x0, y0, x1, y1, z, fn) {
  if (z > ZCLIP) return;
  const [bx0, by0, bx1, by1] = bounds([proj(x0, y0, z), proj(x1, y0, z), proj(x1, y1, z), proj(x0, y1, z)], b);
  for (let py = by0; py <= by1; py++) {
    const s = 2 * (py + 0.5 - OY + z);
    for (let px = bx0; px <= bx1; px++) {
      const a = px + 0.5 - OX;
      const x = (a + s) / 2;
      const y = (s - a) / 2;
      if (x >= x0 && x < x1 && y >= y0 && y < y1) {
        const c = fn(x, y, z, px, py);
        if (c && z <= ZCLIP) (b.d[py * b.w + px] = c), (b.mask[py * b.w + px] = b.tag);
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
        if (c && z <= ZCLIP) (b.d[py * b.w + px] = c), (b.mask[py * b.w + px] = b.tag);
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
        if (c && z <= ZCLIP) (b.d[py * b.w + px] = c), (b.mask[py * b.w + px] = b.tag);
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
// y separados, cuerpo flaquito, un trapo gris de taparrabos, curitas y un collar negro con cadena.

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
  s: col("#9aa0a6"), // argolla del collar
  S: col("#5a6068"),
  k: col("#141414"), // collar negro
  K: col("#3a3a3a"),
  y: col("#ffd84a"), // crayón amarillo
  v: col("#6e4a8e"), // ojo morado
  V: col("#4b3066"),
};

// El ropero: colores de piel, poleras, gorros y trapos (la app arma el menú con esto)
export const OUTFIT_OPTIONS = {
  skin: [
    { id: "verde", label: "Verde", c: ["#789c54", "#5f7f42", "#93b86c"] },
    { id: "azul", label: "Azul", c: ["#5a8ac0", "#466c98", "#7aa8d8"] },
    { id: "morado", label: "Morado", c: ["#8a6ab0", "#6c5290", "#a88ad0"] },
    { id: "rojo", label: "Rojo", c: ["#c06a5a", "#9a5246", "#d88a7a"] },
    { id: "amarillo", label: "Amarillo", c: ["#c8b048", "#a08a36", "#e0cc6a"] },
    { id: "rosado", label: "Rosado", c: ["#d890a8", "#b07088", "#eab0c4"] },
    { id: "gris", label: "Gris", c: ["#8a9090", "#6c7272", "#a8aeae"] },
  ],
  shirt: [
    { id: "", label: "Sin polera" },
    { id: "roja", label: "Roja", c: ["#c94a3a", "#a03a2e"] },
    { id: "azul", label: "Azul", c: ["#3a7ac9", "#2e5e9e"] },
    { id: "amarilla", label: "Amarilla", c: ["#e0b445", "#b8902e"] },
    { id: "verde", label: "Verde", c: ["#4aa05a", "#3a7e46"] },
    { id: "rayas", label: "A rayas", c: ["#f0ece0", "#c94a3a"] },
    { id: "negra", label: "Negra", c: ["#2e2e2e", "#1c1c1c"] },
  ],
  hat: [
    { id: "", label: "Sin gorro" },
    { id: "lana", label: "Gorro de lana" },
    { id: "gorra", label: "Gorra" },
    { id: "corona", label: "Corona" },
    { id: "sombrero", label: "Sombrero de copa" },
    { id: "flor", label: "Flor" },
  ],
  pants: [
    { id: "gris", label: "Gris", c: ["#8b8b82", "#6c6c64"] },
    { id: "cafe", label: "Café", c: ["#7a5a3a", "#5a4028"] },
    { id: "azul", label: "Azul", c: ["#3a5a8a", "#2a4068"] },
    { id: "rojo", label: "Rojo", c: ["#a83a2e", "#7a2a20"] },
    { id: "negro", label: "Negro", c: ["#2e2e2e", "#1a1a1a"] },
  ],
};
const optionOf = (kind, id) => OUTFIT_OPTIONS[kind].find((o) => o.id === id);

// Cambia el color de su piel y de su trapo
function recolor(g, outfit) {
  if (!outfit) return;
  const skin = optionOf("skin", outfit.skin);
  const pants = optionOf("pants", outfit.pants);
  const map = new Map();
  if (skin && skin.id !== "verde") [PAL.g, PAL.G, PAL.L].forEach((c, i) => map.set(c, col(skin.c[i])));
  if (pants && pants.id !== "gris") [PAL.r, PAL.R].forEach((c, i) => map.set(c, col(pants.c[i])));
  if (!map.size) return;
  for (let i = 0; i < g.length; i++) {
    const c = map.get(g[i]);
    if (c) g[i] = c;
  }
}

// Ojo morado alrededor del ojo en (x, y0..y0+3): más oscuro abajo y hacia afuera.
// k: qué tan fresco está el moretón (1 = morado oscuro; al sanar pasa a amarillento y desaparece)
const bruiseCache = new Map();
function bruiseColors(k) {
  const q = Math.round(clamp(k, 0, 1) * 10);
  if (!bruiseCache.has(q)) {
    const f = q / 10;
    // morado → amarillo verdoso (sanando) → piel
    const mid = (a, b, c, d) => (f > 0.45 ? mixHex(b, a, (f - 0.45) / 0.55) : mixHex(c, b, f / 0.45));
    bruiseCache.set(q, [col(mid("#6e4a8e", "#8a8a3e", "#789c54")), col(mid("#4b3066", "#6e6c2e", "#5f7f42"))]);
  }
  return bruiseCache.get(q);
}
function bruise(put, x, y0, k = 1) {
  if (k < 0.04) return; // ya sanó
  const [v, V] = bruiseColors(k);
  for (let y = y0 - 1; y <= y0 + 4; y++) {
    for (let xx = x - 1; xx <= x + 3; xx++) {
      const corner = (xx === x - 1 || xx === x + 3) && (y === y0 - 1 || y === y0 + 4);
      if (corner) continue;
      put(xx, y, y >= y0 + 3 || xx === x + 3 ? V : v);
    }
  }
}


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
  const perch = pose === "perch"; // sentado en algo alto (caja, balde), con los pies colgando
  const sit = pose === "sit" || perch;
  const crouch = pose === "crouch" || pose === "kneel"; // kneel: arrodillado, inclinado hacia adelante
  const hug = pose === "hug";
  const dangle = pose === "dangle"; // colgando de tu dedo
  const flail = pose === "flail"; // brazos y piernas abiertos, volando
  const drop = pose === "kneel" ? 7 : crouch ? 4 : hug ? 6 : 0; // cuánto baja el cuerpo (arrodillado, inclinado hacia adelante)
  const special = dangle || flail || arm === "strapped"; // brazos que se dibujan aparte
  const bob = walk && frame % 2 === 1 ? -1 : 0;
  const P = (x, y, c) => {
    const X = x + SX;
    const Y = y + SY;
    if (c && X >= 0 && Y >= 0 && X < W && Y < H) g[Y * W + X] = c;
  };
  const lean = o.lean || 0; // se inclina hacia adelante (empujando)
  const U = (x, y, c) => P(x + lean, y + bob + drop + Math.abs(lean), c); // parte de arriba (baja si está agachado)
  // un brazo con su contorno oscuro (si pasa por delante de la cabeza o el cuerpo igual se distingue)
  const limb = (pts, c) => {
    const on = new Set(pts.map(([x, y]) => `${x},${y}`));
    for (const [x, y] of pts) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!on.has(`${x + dx},${y + dy}`)) U(x + dx, y + dy, PAL.o);
    for (const [x, y] of pts) U(x, y, c);
  };
  // una lata o un frasco en la mano (x, y: esquina de arriba)
  const foodPx = (x, y, it = { kind: "can", color: "#c94a3a", open: true }) => {
    const c = col(it.color);
    if (it.kind === "book") {
      // un libro abierto
      for (let dy = 1; dy < 4; dy++) for (let dx = -1; dx < 5; dx++) U(x + dx, y + dy, dx === 2 ? col("#8a7a62") : dy === 1 ? c : col("#f4f0e4"));
      return;
    }
    if (it.kind === "flower") {
      for (let dy = 2; dy < 7; dy++) U(x + 1, y + dy, col("#3e8a3a"));
      U(x + 1, y, col("#f2c230")), U(x, y, c), U(x + 2, y, c), U(x + 1, y - 1, c), U(x + 1, y + 1, c);
      return;
    }
    for (let dy = 0; dy < 5; dy++) for (let dx = 0; dx < 3; dx++) {
      let v;
      if (it.kind === "jar") {
        if (dy === 0) v = it.open ? (dx === 1 ? tweak(c, -0.3) : col("#b8c8cc")) : col("#c9a24a");
        else if (dy === 1) v = col("#b8c8cc");
        else v = dx === 0 ? tweak(c, 0.3) : c;
      } else {
        if (dy === 0) v = it.open ? (dx === 1 ? col("#2a2a2a") : col("#e4e8ec")) : dx === 0 ? col("#e4e8ec") : col("#b0b6bc");
        else if (dy === 1 || dy === 2) v = dx === 0 ? tweak(c, 0.25) : c;
        else if (dy === 4) continue;
        else v = dx === 0 ? col("#e4e8ec") : col("#9aa0a6");
      }
      U(x + dx, y + dy, v);
    }
  };

  // Piernas, flaquitas
  const sole = col("#b4cc8a"); // planta del pie (más clarita)
  const kneel = pose === "kneel";
  const swingPh = Math.sin(t * 5);
  if (sit && back) {
    // Sentado visto por detrás (en el balde): las nalgas, más anchas que la cintura, apoyadas
    // en el borde, y las rodillas asomando a los lados; las piernas cuelgan por delante
    // (se balancean: las rodillas se mueven un poquito de lado a lado).
    const sw = o.swing ? (swingPh > 0.3 ? 1 : swingPh < -0.3 ? -1 : 0) : 0;
    for (let y = 22; y <= 24; y++) for (let x = 8; x <= 17; x++) {
      if ((y === 24 && (x === 8 || x === 17)) || (x === 12 || x === 13 ? y >= 23 : false)) continue;
      P(x, y, x === 12 || x === 13 ? PAL.G : x < 12 ? PAL.g : PAL.G);
    }
    P(6 + sw, 22, PAL.g), P(7 + sw, 22, PAL.g), P(18 + sw, 22, PAL.G), P(19 + sw, 22, PAL.G); // rodillas a los lados
  } else if (perch) {
    // Sentado en el borde mirándote: las piernas cuelgan y se balancean
    // de lado a lado ("side") o hacia adelante y atrás ("fwd").
    const sole = col("#b4cc8a");
    if (o.swing === "fwd") {
      // una pierna adelante (se ve cortita y con la planta del pie) y la otra atrás (larga), alternando
      for (const [x, front, c] of [[10, swingPh > 0, PAL.g], [15, swingPh <= 0, PAL.G]]) {
        P(x, 22, c), P(x, 23, c);
        if (front) P(x, 24, c), P(x - 1, 25, sole), P(x, 25, sole), P(x + 1, 25, sole);
        else for (let y = 24; y <= 27; y++) P(x, y, c), y === 27 && P(x + 1, y, c);
      }
    } else {
      // las dos piernas juntas de un lado al otro
      const off = swingPh > 0.35 ? 1 : swingPh < -0.35 ? -1 : 0;
      for (const [x, c] of [[10, PAL.g], [15, PAL.G]]) {
        P(x, 22, c), P(x, 23, c);
        for (let y = 24; y <= 26; y++) P(x + off, y, c);
        P(x + off, 27, c), P(x + off + (off >= 0 ? 1 : -1), 27, c);
      }
    }
  } else if (sit) {
    // Sentado en el piso mirando hacia ti: piernas abiertas hacia adelante (en V)
    // y las plantas de los pies a la vista.
    for (const [x, y] of [[10, 22], [9, 23], [8, 24], [7, 25]]) P(x, y, PAL.g), P(x + 1, y, PAL.g);
    for (const [x, y] of [[15, 22], [16, 23], [17, 24], [18, 25]]) P(x, y, PAL.G), P(x - 1, y, PAL.G);
    for (const [x, y] of [[5, 25], [6, 25], [5, 26], [6, 26], [6, 27]]) P(x, y, sole);
    for (const [x, y] of [[19, 25], [20, 25], [19, 26], [20, 26], [19, 27]]) P(x, y, sole);
    P(4, 25, PAL.g), P(21, 25, PAL.G); // deditos
  } else if (kneel) {
    // Arrodillado: muslos hacia adelante y las rodillas en el suelo; los pies quedan atrás.
    for (const [x, y] of [[9, 27], [8, 28], [9, 28], [10, 28], [7, 29], [8, 29], [9, 29], [10, 29]]) P(x, y, PAL.g);
    for (const [x, y] of [[16, 27], [15, 28], [16, 28], [17, 28], [15, 29], [16, 29], [17, 29], [18, 29]]) P(x, y, PAL.G);
  } else if (crouch) {
    for (const [x, y] of [[10, 25], [9, 26], [16, 25], [17, 26], [10, 27], [11, 27], [15, 27], [16, 27], [10, 28], [11, 28], [15, 28], [16, 28]]) P(x, y, PAL.g);
  } else if (hug) {
    // Sentado abrazando las rodillas: el poto en el suelo y los pies juntos adelante.
    for (let x = 10; x <= 15; x++) P(x, 28, PAL.G);
    if (!back) {
      for (const [x, y] of [[8, 27], [9, 27], [10, 27], [8, 28], [9, 28]]) P(x, y, sole);
      for (const [x, y] of [[15, 27], [16, 27], [17, 27], [16, 28], [17, 28]]) P(x, y, sole);
      P(7, 28, PAL.g), P(18, 28, PAL.G); // deditos
    } else {
      // de espaldas se ve la espalda curvada y los talones asomando a los lados
      P(8, 28, PAL.G), P(17, 28, PAL.G);
    }
  } else if (dangle) {
    // piernas colgando, pataleando
    const k = frame % 2;
    for (let y = 24; y <= 26; y++) P(11, y, PAL.g), P(14, y, PAL.G);
    for (let y = 27; y <= 29; y++) P(11 - k, y, PAL.g), P(15 - k, y, PAL.G);
  } else if (flail) {
    // piernas abiertas
    const k = frame % 2;
    for (const [x, y] of [[11, 24], [10, 25], [9, 26], [8, 27 - k], [7, 27 - k]]) P(x, y, PAL.g);
    for (const [x, y] of [[14, 24], [15, 25], [16, 26], [17, 26 + k], [18, 26 + k]]) P(x, y, PAL.G);
  } else {
    const lUp = walk && frame === 0 ? 1 : 0;
    const rUp = walk && frame === 2 ? 1 : 0;
    for (let y = 24; y <= 27 - lUp; y++) P(11, y, PAL.g);
    for (let y = 24; y <= 27 - rUp; y++) P(14, y, PAL.G);
    P(10, 28 - lUp, PAL.g), P(11, 28 - lUp, PAL.g);
    P(14, 28 - rUp, PAL.G), P(15, 28 - rUp, PAL.G);
  }

  // Trapo gris de taparrabos (abrazando las rodillas de frente queda tapado por las piernas)
  if (!(hug && !back)) for (let x = 10; x <= 15; x++) {
    U(x, 21, PAL.r);
    U(x, 22, x === 15 ? PAL.R : PAL.r);
    if (x % 2 === 0 || x === 15) U(x, 23, PAL.R);
  }

  // Torso flaquito y brazos
  const shirt = optionOf("shirt", o.outfit?.shirt || "");
  if (shirt?.c) {
    // la polera
    const a = col(shirt.c[0]);
    const z = col(shirt.c[1]);
    const stripes = shirt.id === "rayas";
    for (let y = 15; y <= 20; y++) for (let x = 10; x <= 15; x++) U(x, y, stripes ? (y % 2 ? z : x === 15 ? tweak(a, -0.15) : a) : x === 15 || y === 20 ? z : a);
    U(12, 14, PAL.G), U(13, 14, PAL.G);
  } else {
    for (let y = 15; y <= 20; y++) for (let x = 10; x <= 15; x++) U(x, y, x === 15 || y === 20 ? PAL.G : PAL.g);
    U(12, 14, PAL.G), U(13, 14, PAL.G);
    if (!back) U(12, 18, PAL.G); // ombligo
  }
  const leftArm = () => {
    for (let y = 16; y <= 20; y++) U(9, y, PAL.g);
    U(8, 21, PAL.g);
  };
  const rightArm = () => {
    for (let y = 16; y <= 20; y++) U(16, y, PAL.G);
    U(17, 21, PAL.G);
    if (!back) U(16, 18, PAL.b); // curita en el brazo
  };
  if (hug && !back) {
    // dos rodillas redondas frente al pecho, con los brazos rodeándolas
    for (const cx of [10.5, 14.5]) {
      for (let y = 16; y <= 20; y++) for (let x = Math.floor(cx - 2); x <= Math.ceil(cx + 2); x++) {
        if (((x + 0.5 - cx) / 2.2) ** 2 + ((y + 0.5 - 18) / 2.4) ** 2 <= 1) U(x, y, y <= 16 || x + 0.5 < cx - 1 ? PAL.L : PAL.g);
      }
    }
    U(12, 17, PAL.G), U(12, 18, PAL.G), U(12, 19, PAL.G); // entre las rodillas
    for (let x = 8; x <= 17; x++) U(x, 19, x === 8 || x === 17 ? PAL.G : PAL.G); // brazos que las abrazan
    U(8, 18, PAL.g), U(17, 18, PAL.G);
  } else if (hug) {
    // de espaldas: la espalda curvada hacia adelante y los codos a los lados
    U(8, 17, PAL.g), U(8, 18, PAL.g), U(17, 17, PAL.G), U(17, 18, PAL.G);
  } else {
    // El brazo de siempre solo se dibuja si ese lado no está haciendo otra cosa
    // (así no queda una mano "de más" colgando del mismo lado).
    const busy = (!back && ["hold", "eat", "tryopen", "scoop"].includes(arm)) || arm === "push" || arm === "grab" || (back && arm === "scoop" && scoopPhase(t) >= 0.45); // las dos manos ocupadas
    if (!special && !busy && arm !== "ear" && (arm !== "reach" || back)) leftArm(); // izquierdo: oreja al tubo o mano arriba
    if (!special && (arm === "none" || arm === "ear" || back)) rightArm(); // derecho: saludar, hablar, pensar, cariño, espejo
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
  const hat = o.outfit?.hat;
  if (!hat || hat === "flor") U(12 + sway, -1, PAL.g), U(13, 0, PAL.g); // pelito
  if (hat === "lana") {
    for (let y = 0; y <= 2; y++) for (let x = 7; x <= 19; x++) U(x, y, x % 3 === 0 ? col("#a03a2e") : col("#c94a3a"));
    for (let x = 6; x <= 20; x++) U(x, 3, col("#e8e4d8"));
    U(12, -1, col("#f0ece0")), U(13, -1, col("#f0ece0")), U(12, -2, col("#f0ece0")), U(13, -2, col("#f0ece0"));
  } else if (hat === "gorra") {
    for (let y = 0; y <= 2; y++) for (let x = 7; x <= 19; x++) U(x, y, col("#3a7ac9"));
    for (let x = back ? 2 : 14; x <= (back ? 12 : 24); x++) U(x, 3, col("#2e5e9e"));
    U(13, -1, col("#e0b445"));
  } else if (hat === "corona") {
    for (let y = 0; y <= 2; y++) for (let x = 8; x <= 18; x++) U(x, y, y === 2 ? col("#b8902e") : col("#e0b445"));
    for (const x of [8, 10, 13, 16, 18]) U(x, -1, col("#e0b445"));
    U(13, -2, col("#e0b445")), U(13, 1, col("#c94a3a")), U(10, 1, col("#3a7ac9")), U(16, 1, col("#4aa05a"));
  } else if (hat === "sombrero") {
    for (let y = -2; y <= 2; y++) for (let x = 9; x <= 17; x++) U(x, y, y === 1 ? col("#a03a2e") : col("#1c1c1c"));
    for (let x = 6; x <= 20; x++) U(x, 3, col("#141414"));
  } else if (hat === "flor") {
    const fx = back ? 8 : 17;
    U(fx, 1, col("#f2c230")), U(fx - 1, 1, col("#e0483b")), U(fx + 1, 1, col("#e0483b")), U(fx, 0, col("#e0483b")), U(fx, 2, col("#e0483b"));
  }

  // Collar negro y grueso en el cuello, con la argolla donde se engancha la cadena (si está libre, no lo tiene)
  if (o.collar !== false) {
    for (let x = 8; x <= 17; x++) U(x, 14, x % 3 === 0 ? PAL.K : PAL.k), U(x, 15, PAL.k);
    U(12, 16, PAL.s), U(13, 16, PAL.S);
  }

  if (arm === "strapped") {
    // brazos abiertos a lo largo del radiador (siguiendo la pared en diagonal),
    // amarrados con correas negras en las muñecas
    const L = [[9, 16], [8, 15], [7, 15], [6, 14], [5, 14], [4, 13], [3, 13]];
    const R = [[16, 16], [17, 17], [18, 17], [19, 18], [20, 18], [21, 19], [22, 19]];
    for (const [x, y] of L) U(x, y, PAL.g);
    for (const [x, y] of R) U(x, y, PAL.G);
    for (const [x, y] of [[4, 12], [4, 13], [4, 14], [5, 13]]) U(x, y, PAL.k);
    for (const [x, y] of [[21, 18], [21, 19], [21, 20], [20, 19]]) U(x, y, PAL.k);
  }
  if (dangle || flail) {
    // brazos arriba (colgando) o abiertos (volando), moviéndose
    const w = frame % 2;
    const arms = dangle
      ? [[9, 15], [8, 14], [7, 13], [6, 12], [5, 11], [4, 10 - w]]
      : [[9, 16], [8, 16], [7, 15], [6, 15], [5, 14 - w], [4, 14 - w]];
    for (const [x, y] of arms) U(x, y, PAL.g), U(25 - x, y === arms[5][1] ? y - 1 + 2 * w : y, PAL.G);
  }

  if (back && arm === "push") {
    // de espaldas, empujando: los brazos asoman estirados hacia adelante
    limb([[15, 17], [16, 17], [17, 17], [18, 17], [19, 17]], PAL.g);
    limb([[16, 15], [17, 15], [18, 15], [19, 15], [20, 15]], PAL.G);
  }
  if (back && arm === "scoop" && scoopPhase(t) >= 0.45) {
    // de espaldas (en el lavaplatos): los codos suben, las manos a la cara
    limb([[9, 16], [8, 15], [8, 14], [9, 13]], PAL.g);
    limb([[16, 16], [17, 15], [17, 14], [16, 13]], PAL.G);
  }
  if (back && arm === "grab") {
    // de espaldas a la repisa: el brazo sube por el lado de la cabeza
    limb([[9, 16], [8, 15], [7, 14], [6, 13], [5, 12], [5, 11], [5, 10]], PAL.g);
    if (o.item) foodPx(4, 5, o.item);
  }
  if (!back) {
    // Brazos de acción delante del cuerpo (con contorno, para que se vean sobre la cabeza y la cara)
    if (arm === "wave") {
      const w = Math.sin(t * 14) > 0 ? 1 : 0;
      limb([[16, 15], [17, 14], [17, 13], [18 + w, 12]], PAL.G);
    } else if (arm === "talk") {
      const up = Math.sin(t * 3) > 0 ? 1 : 0;
      limb([[16, 16], [17, 16], [18, 15 - up], [19, 14 - up]], PAL.G);
    } else if (arm === "chin") {
      limb([[16, 16], [15, 15], [14, 14], [13, 13]], PAL.G);
    } else if (arm === "reach") {
      const w = Math.sin(t * 1.5) > 0 ? 1 : 0;
      limb([[9, 15], [8, 14], [8, 13], [7, 12], [7 - w, 11]], PAL.g);
      rightArm();
    } else if (arm === "eat") {
      // afirma la lata o el frasco con una mano y con la otra mete la mano y se la lleva a la boca
      const up = Math.sin(t * 2.5) > 0;
      limb([[9, 16], [8, 17], [8, 18], [8, 19]], PAL.g);
      if (up) limb([[16, 16], [16, 15], [15, 14], [14, 13]], PAL.G);
      else limb([[16, 17], [15, 17], [14, 17], [13, 16], [12, 16], [11, 16]], PAL.G);
      foodPx(9, 17, o.item);
    } else if (arm === "hold") {
      // la lleva con las dos manos delante de la panza
      limb([[9, 16], [9, 17], [10, 18]], PAL.g);
      limb([[16, 16], [16, 17], [15, 18]], PAL.G);
      foodPx(11, 16, o.item);
    } else if (arm === "tryopen") {
      // la tiene contra la boca, mordiéndola y girándola
      const sh = Math.sin(t * 20) > 0 ? 1 : 0;
      limb([[9, 16], [9, 15], [10 + sh, 14]], PAL.g);
      limb([[16, 16], [16, 15], [15 + sh, 14]], PAL.G);
      foodPx(11 + sh, 11, o.item);
    } else if (arm === "push") {
      // los dos brazos estirados hacia adelante, con las manos en la caja
      limb([[15, 17], [16, 17], [17, 17], [18, 17], [19, 17]], PAL.g);
      limb([[16, 15], [17, 15], [18, 15], [19, 15], [20, 15]], PAL.G);
    } else if (arm === "grab") {
      // estira el brazo hacia arriba (a la repisa); si ya lo tiene, lo trae en la mano
      limb([[9, 16], [8, 15], [8, 14], [7, 13], [7, 12], [6, 11]], PAL.g);
      rightArm();
      if (o.item) foodPx(4, 6, o.item);
    } else if (arm === "scoop") {
      // mete las manos juntas al plato y se las lleva a la boca
      const ph = scoopPhase(t);
      const water = col("#8fd0ff");
      if (ph < 0.45) {
        limb([[9, 16], [9, 17], [10, 18], [11, 19]], PAL.g);
        limb([[16, 16], [16, 17], [15, 18], [14, 19]], PAL.G);
        if (ph > 0.3) U(12, 19, water), U(13, 19, water);
      } else if (ph < 0.6) {
        limb([[9, 16], [10, 17], [11, 17]], PAL.g);
        limb([[16, 16], [15, 17], [14, 17]], PAL.G);
        U(12, 16, water), U(13, 16, water);
      } else {
        limb([[9, 16], [10, 15], [11, 14]], PAL.g);
        limb([[16, 16], [15, 15], [14, 14]], PAL.G);
        if (ph < 0.85) U(12, 14, water), U(13, 14, water);
        if (ph < 0.75 && Math.floor(t * 8) % 2) U(12 + (Math.floor(t * 3) % 2), 15 + (Math.floor(t * 8) % 3), water); // gotitas
      }
    }

    // Cara: ojos negros grandes y separados, boca chiquita
    const le = 8 + look;
    const re = 16 + look;
    // su ojo izquierdo (a la derecha de quien lo mira) está morado
    const hurt = flip ? le : re;
    bruise(U, hurt, 7, o.bruise ?? 1);
    const eyeAt = (x, up = 0) => {
      U(x + 1, 7 - up, PAL.e);
      for (let xx = x; xx <= x + 2; xx++) U(xx, 8 - up, PAL.e), U(xx, 9 - up, PAL.e);
      U(x + 1, 10 - up, PAL.e);
      U(x, 8 - up, PAL.w);
    };
    if (mood === "vr") {
      // lentes de realidad virtual: caja oscura sobre los ojos, con correa
      for (let x = 2; x <= 23; x++) U(x, 8, PAL.k);
      for (let y = 6; y <= 10; y++) for (let x = 6; x <= 19; x++) U(x, y, y === 6 || y === 10 || x === 6 || x === 19 ? PAL.k : col("#3d4149"));
      for (let x = 8; x <= 17; x++) U(x, 7, col("#5c6270"));
      U(12, 3, PAL.k), U(12, 4, PAL.k), U(12, 5, PAL.k), U(13, 3, PAL.k), U(13, 4, PAL.k), U(13, 5, PAL.k);
    } else if (mood === "cry") {
      // ojos apretados de pena y lagrimitas que caen
      for (const x of [le, re]) U(x, 9, PAL.e), U(x + 1, 8, PAL.e), U(x + 2, 9, PAL.e);
      const drip = Math.floor(t * 4) % 3;
      for (const x of [le + 1, re + 1]) U(x, 10, col("#8fd0ff")), U(x, 11 + drip, col("#8fd0ff"));
    } else if (mood === "dizzy") {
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
    if (mood === "sad" || mood === "cry") U(le - 1, 6, PAL.G), U(le, 5, PAL.G), U(re + 3, 6, PAL.G), U(re + 2, 5, PAL.G);

    let mouthPx;
    if (mood === "vr") mouthPx = [[11, 12, PAL.M], [12, 13, PAL.M], [13, 13, PAL.M], [14, 12, PAL.M]];
    else if (mood === "cry") mouthPx = [[11, 13, PAL.m], [12, 12, PAL.m], [13, 12, PAL.m], [14, 13, PAL.m]];
    else if (mood === "hurt" || mood === "dizzy") mouthPx = [[11, 13, PAL.m], [12, 12, PAL.m], [13, 13, PAL.m], [14, 12, PAL.m]];
    else if (mouth > 0.5) mouthPx = [[12, 12, PAL.M], [13, 12, PAL.M], [12, 13, PAL.M], [13, 13, PAL.M]];
    else if (mood === "happy") mouthPx = [[11, 12, PAL.m], [12, 13, PAL.m], [13, 13, PAL.m], [14, 12, PAL.m]];
    else if (mood === "sad") mouthPx = [[11, 13, PAL.m], [12, 12, PAL.m], [13, 12, PAL.m], [14, 13, PAL.m]];
    else if (mood === "surprised") mouthPx = [[12, 12, PAL.m], [13, 12, PAL.m], [12, 13, PAL.m], [13, 13, PAL.m]];
    else mouthPx = [[12, 13, PAL.m], [13, 13, PAL.m]];
    for (const [x, y, c] of mouthPx) U(x, y, c);

    if (arm === "mirror") {
      // espejito de mano dorado
      const gold = col("#e0b445");
      const goldD = col("#9a7420");
      if (o.mirrorAt === "us") {
        // te apunta a ti: tapa su cara y en el vidrio te ves tú
        for (let y = 2; y <= 15; y++) for (let x = 6; x <= 19; x++) {
          const d = ((x + 0.5 - 13) / 6.5) ** 2 + ((y + 0.5 - 8.5) / 6.8) ** 2;
          if (d > 1) continue;
          let c = d > 0.68 ? (x < 12 ? gold : goldD) : col("#c9dde4");
          if (d <= 0.68) {
            // tu silueta reflejada
            const head = ((x + 0.5 - 13) / 2.2) ** 2 + ((y + 0.5 - 7) / 2.4) ** 2 <= 1;
            const body = y >= 10 && Math.abs(x + 0.5 - 13) < 4.2 - (y - 10) * -0.3;
            if (head || body) c = col("#6d7f88");
            if (x === 9 && y === 5) c = col("#ffffff");
          }
          U(x, y, c);
        }
        // mango y la mano que lo afirma: brazo doblado hacia el centro y un puño bien marcado
        U(13, 16, goldD);
        U(16, 16, PAL.G), U(16, 17, PAL.G), U(15, 18, PAL.G);
        // contorno oscuro para que la mano se despegue del cuerpo
        for (let x = 10; x <= 15; x++) U(x, 16, x === 13 ? goldD : PAL.o), U(x, 20, x === 13 ? goldD : PAL.o);
        for (let y = 17; y <= 19; y++) U(10, y, PAL.o), U(15, y, PAL.o);
        for (let y = 17; y <= 19; y++) for (let x = 11; x <= 14; x++) U(x, y, y === 17 ? col("#b7d98c") : x === 11 ? PAL.g : PAL.L);
        U(12, 18, PAL.G), U(13, 18, PAL.G), U(12, 19, PAL.g), U(13, 19, PAL.g); // los dedos cerrados sobre el mango
        U(13, 21, goldD); // punta del mango asomando abajo
      } else {
        // se mira a sí mismo: el espejo de lado, se ve la tapa dorada de atrás
        for (let y = 5; y <= 14; y++) for (let x = 18; x <= 24; x++) {
          const d = ((x + 0.5 - 21) / 3.5) ** 2 + ((y + 0.5 - 9.5) / 4.8) ** 2;
          if (d <= 1) U(x, y, d > 0.55 ? goldD : gold);
        }
        U(20, 7, col("#fff3c0"));
        // mango y la mano que lo afirma
        U(21, 15, goldD);
        for (let y = 16; y <= 18; y++) for (let x = 19; x <= 22; x++) U(x, y, y === 16 ? PAL.L : x === 22 ? PAL.G : PAL.g);
        U(20, 17, PAL.o), U(21, 17, PAL.o); // dedos
        U(17, 18, PAL.G), U(18, 18, PAL.G); // brazo
        U(21, 19, goldD);
      }
    }
  } else if (arm === "ear") {
    // de espaldas, con la mano en el tubo y la cabeza ladeada
    limb([[9, 15], [8, 14], [7, 13], [6, 12], [5, 11]], PAL.g);
  }

  scorch(g, W, o.burn || 0);
  muddy(g, W, o.mud || 0);
  recolor(g, o.outfit);
  // Contorno automático
  const out = g.slice();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (g[i]) continue;
      if ((x > 0 && g[i - 1]) || (x < W - 1 && g[i + 1]) || (y > 0 && g[i - W]) || (y < H - 1 && g[i + W])) out[i] = PAL.o;
    }
  }
  // tie: la argolla del collar, donde llega la cadena
  return { g: out, w: W, h: H, ax: 13 + SX, ay: (sit ? 23 : 28) + SY, tie: { x: 12 + SX, y: 16 + SY + drop } };
}

// Boca abajo en el piso, dibujando con un crayón (de frente, la cabeza abajo y el cuerpo detrás).
// Embarrado del jardín: manchas cafés, más abajo que arriba.
function muddy(g, W, mud) {
  if (mud <= 0.03) return;
  const skin = new Set([PAL.g, PAL.G, PAL.L, PAL.r, PAL.R]);
  const dirt = [col("#5a3a1e"), col("#6e4a26"), col("#4a2e16")];
  for (let i = 0; i < g.length; i++) {
    if (!skin.has(g[i])) continue;
    const x = i % W;
    const y = (i / W) | 0;
    const k = mud * (0.25 + (y / 34) * 0.9);
    if (hash(x * 5 + 11, y * 9 + 7) < k * 0.55) g[i] = dirt[(x + y) % 3];
  }
}

// Tiznado por el microondas: la piel y el trapo se oscurecen y le quedan manchitas de hollín.
function scorch(g, W, burn) {
  if (burn <= 0.02) return;
  const skin = new Set([PAL.g, PAL.G, PAL.L, PAL.r, PAL.R]);
  const soot = col("#1c1a16");
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (!skin.has(c)) continue;
    const x = i % W;
    const y = (i / W) | 0;
    g[i] = hash(x * 7 + 3, y * 13 + 1) < burn * 0.42 ? soot : tweak(c, -0.62 * burn);
  }
}

function buildProne({ blink = false, t = 0, burn = 0, mud = 0, outfit = null, collar = true, bruise: bruiseK = 1 }) {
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
  // collar (asoma detrás de la cabeza)
  if (collar) P(16, 4, PAL.k), P(17, 4, PAL.k), P(18, 4, PAL.K), P(18, 5, PAL.k);
  // cabeza
  for (let py = 3; py <= 17; py++) for (let px = 2; px <= 22; px++) {
    const hx = (px + 0.5 - 12) / 8;
    const hy = (py + 0.5 - 10) / 6.4;
    if (hx * hx + hy * hy <= 1) P(px, py, py >= 14 ? PAL.G : PAL.g);
  }
  for (const [x, y] of [[2, 8], [1, 8], [0, 9], [1, 9], [22, 8], [23, 8], [24, 9], [23, 9]]) P(x, y, PAL.g);
  P(14, 5, PAL.b), P(15, 5, PAL.b), P(16, 5, PAL.b);
  // ojos mirando hacia abajo, al papel (el de la derecha, morado)
  bruise(P, 14, 9, bruiseK);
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
  scorch(g, W, burn);
  muddy(g, W, mud);
  recolor(g, outfit);
  const out = g.slice();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (g[i]) continue;
    if ((x > 0 && g[i - 1]) || (x < W - 1 && g[i + 1]) || (y > 0 && g[i - W]) || (y < H - 1 && g[i + W])) out[i] = PAL.o;
  }
  return { g: out, w: W, h: H, ax: 12, ay: 19, tie: { x: 17, y: 4 } };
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
// lo que imagina en el campo (con los lentes VR) y bajo el mar (con la cara en su platito de agua)
Object.assign(IDEAS, {
  flor: [".x.x.", "xxxxx", ".xxx.", "..x..", "..x.."],
  pasto: ["x..x..x", "x.xx.xx", "xxxxxxx"],
  campo: ["....xx..", "..xxxxx.", "xxxxxxxx", "x.x.x.x."],
  pez: ["..xx..x", ".xxxxxx", "xxxxx.x", ".xxxx.."],
  pulpo: [".xxx.", "xxxxx", "xxxxx", "x.x.x", ".x.x."],
  tortuga: ["..xxx..", ".xxxxxx", "xxxxxxx", ".x...x."],
  delfin: ["....x...", ".xxxxxx.", "xxxxxxxx", "....x..x"],
  buzo: ["xxxxxx.", "x.xx.xx", "xxxxxx.", "...x..."],
});
const IDEA_COLORS = {
  nube: "#e8ecf2", arbol: "#4f9a5c", pajaro: "#3b3b3b", sol: "#ffd84a", familia: "#d9483b", casa: "#c98a4a",
  flor: "#ff6fa0", pasto: "#59b04a", campo: "#b4be3e",
  pez: "#ffa01e", pulpo: "#e2553e", tortuga: "#3f9a5a", delfin: "#5e9bd6", buzo: "#f2c230",
};
const THOUGHTS = {
  wall: ["nube", "arbol", "pajaro", "sol", "familia", "casa"],
  nature: ["flor", "arbol", "pajaro", "sol", "pasto", "campo"],
  sea: ["pez", "pulpo", "tortuga", "delfin", "buzo"],
};
const IDEA_NAMES = THOUGHTS.wall;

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
  bed: { x: 84, y: 18, z: 0, pose: "curl" }, // su cama: su esquina del primer cuarto, junto al radiador
  drink: { x: 19, y: 31, z: 0, pose: "crouch", view: "front" }, // tomando agua de su plato
  dive: { x: 18, y: 30, z: 0, pose: "dive" }, // boca abajo con la cara en el plato
  mirror: { x: 62, y: 46, z: 0, pose: "stand", view: "front" },
  mourn: { x: 50, y: 56, z: 0, pose: "kneel", view: "front" }, // se mueve a donde quedó la cucaracha
  micro: { x: 15, y: 55, z: 0, pose: "stand", view: "back" }, // delante del microondas (adentro no se ve)
  vr: { x: 75, y: 8.5, z: 0, pose: "sit", view: "front" },
  center2: { x: 52, y: 142, z: 0, pose: "stand", view: "front" }, // en el cuarto de las escaleras
  inspect: { x: 50, y: 50, z: 0, pose: "crouch", view: "front" }, // donde tocaste el piso (se mueve)
  corner2: { x: 88, y: 110, z: 0, pose: "hug", view: "front" },
  pantryLook: { x: 52, y: 14, z: 0, level: 1, pose: "stand", view: "back" }, // mirando la comida en los estantes
  pantryEat: { x: 44, y: 54, z: 0, level: 1, pose: "sit", view: "front" }, // sentado comiendo
  center3: { x: 50, y: 66, z: 0, level: 1, pose: "stand", view: "front" },
  bedHere: { x: 50, y: 50, z: 0, pose: "curl" }, // dormir donde está (se mueve)
  drawHere: { x: 50, y: 50, z: 0, pose: "prone" }, // dibujar en el suelo del cuarto donde está (se mueve)
  fridge: { x: 107, y: 21, z: 0, level: 1, pose: "stand", view: "back" }, // abriendo el refri
  stool: { x: 134, y: 69, z: 14, level: 1, pose: "perch", view: "front" }, // en una banqueta de la isla
  stove: { x: 125, y: 16, z: 0, level: 1, pose: "stand", view: "back" }, // mirando la olla
  sink: { x: 152, y: 16, z: 0, level: 1, pose: "stand", view: "back" }, // lavándose la cara
  center4: { x: 150, y: 84, z: 0, level: 1, pose: "stand", view: "front" },
  // la sala
  center5: { x: 60, y: 172, z: 0, level: 1, pose: "stand", view: "front" },
  sofa: { x: 43, y: 150, z: 8, level: 1, pose: "perch", view: "front" }, // en el sillón, mirando la tele
  readSpot: { x: 43, y: 163, z: 8, level: 1, pose: "perch", view: "front" },
  armchair: { x: 70, y: 177, z: 7, level: 1, pose: "perch", view: "front" },
  vaseSpot: { x: 64, y: 166, z: 0, level: 1, pose: "stand", view: "back" }, // frente al florero de la mesa
  // el baño de abajo
  center6: { x: 150, y: 150, z: 0, level: 1, pose: "stand", view: "front" },
  toilet6: { x: 148, y: 104, z: 7, level: 1, pose: "perch", view: "front" },
  tub6: { x: 178, y: 104, z: 3, level: 1, pose: "sit", view: "front" },
  sink6: { x: 122, y: 112, z: 0, level: 1, pose: "stand", view: "back" },
  // el patio
  center7: { x: 230, y: 100, z: 0, level: 1, pose: "stand", view: "front" },
  flowers: { x: 224, y: 17, z: 0, level: 1, pose: "crouch", view: "back" },
  dig: { x: 226, y: 150, z: 0, level: 1, pose: "kneel", view: "front" },
  pond: { x: 246, y: 134, z: 0, level: 1, pose: "crouch", view: "front" },
  bench: { x: 236, y: 89, z: 7, level: 1, pose: "perch", view: "front" },
  grass: { x: 232, y: 112, z: 0, level: 1, pose: "prone" },
  treeSpot: { x: 254, y: 54, z: 0, level: 1, pose: "sit", view: "front" },
  // el segundo piso
  center8: { x: 50, y: 150, z: 0, level: 2, pose: "stand", view: "front" },
  pictures: { x: 13, y: 150, z: 0, level: 2, pose: "stand", view: "back", mirror: true },
  center9: { x: 50, y: 70, z: 0, level: 2, pose: "stand", view: "front" },
  bedJump: { x: 47, y: 25, z: 11, level: 2, pose: "stand", view: "front" },
  bedSleep: { x: 47, y: 22, z: 11, level: 2, pose: "curl" },
  wardrobe: { x: 19, y: 72, z: 0, level: 2, pose: "stand", view: "back", mirror: true },
  center10: { x: 130, y: 64, z: 0, level: 2, pose: "stand", view: "front" },
  tub10: { x: 161, y: 37, z: 3, level: 2, pose: "sit", view: "front" },
  vanity: { x: 123, y: 17, z: 0, level: 2, pose: "stand", view: "back" },
  toilet10: { x: 178, y: 8, z: 7, level: 2, pose: "perch", view: "front" },
  center11: { x: 140, y: 130, z: 0, level: 2, pose: "stand", view: "front" },
  toilet11: { x: 152, y: 104, z: 7, level: 2, pose: "perch", view: "front" },
  shower: { x: 181, y: 106, z: 1.5, level: 2, pose: "stand", view: "front" },
  sink11: { x: 124, y: 112, z: 0, level: 2, pose: "stand", view: "back" },
  center12: { x: 122, y: 180, z: 0, level: 2, pose: "stand", view: "front" },
  guestBed: { x: 151, y: 166, z: 11, level: 2, pose: "perch", view: "front" },
  guestSleep: { x: 151, y: 162, z: 11, level: 2, pose: "curl" },
  desk: { x: 181, y: 159, z: 7, level: 2, pose: "perch", view: "back" },
  corner3: { x: 88, y: 66, z: 0, level: 1, pose: "hug", view: "front" }, // rincón de la despensa (junto al saco)
  corner4: { x: 186, y: 20, z: 0, level: 1, pose: "hug", view: "front" }, // rincón de la cocina
  crateSit: { x: 87, y: 172, z: 8, pose: "perch", view: "front" }, // arriba de la caja de las latas
  cratePeek: { x: 82, y: 148, z: 0, pose: "stand", view: "back" }, // asomado a la caja de los trapos
  bucketFront: { x: 41, y: 16, z: 11, pose: "perch", view: "front" }, // en su balde, mirándote // rincón del cuarto de las escaleras
  bed2: { x: 72, y: 160, z: 0, pose: "curl" }, // donde duerme si está en el cuarto de las escaleras
  stairs: { x: 28, y: 184, z: 0, pose: "sit", view: "back" }, // sentado al pie de la escalera, mirando hacia arriba
};
const BOWL = { x: 23, y: 37 }; // plato de perro con agua
const SWITCH = { y: 55, z: 31 }; // interruptor de la luz, en la pared izquierda arriba del microondas
// El otro cuarto: el sótano sigue hacia abajo a la izquierda, con las escaleras para subir.
// Se comparte la pared y = 96, con una puerta al medio.
const ROOM2 = { x0: 0, x1: 96, y0: 96, y1: 192 }; // del mismo tamaño que el sótano
const DOOR = { x0: 44, x1: 56, h: 28 };
const DOOR_IN = { x: 50, y: 90, level: 0 }; // delante de la puerta, en su cuarto
const DOOR_OUT = { x: 50, y: 103, level: 0 }; // delante de la puerta, en el cuarto de las escaleras
const STAIR_LIGHT = { x: 9, y: 100, z: 80 }; // la luz de la despensa que baja por la escalera
const BULB3 = { x: 42, y: 57, z: UP + 50 }; // la bombilla de la despensa (corrida del centro, como la del sótano)
const BULB2 = { x: 42, y: 153, z: 50 }; // la bombilla del cuarto de las escaleras // luz que se cuela bajo la puerta de arriba de la escalera
// 1 = su sótano, 2 = el de las escaleras, 3 = la despensa (arriba del sótano, se llega por la escalera)
// 4 = la cocina (arriba del cuarto de las escaleras; se entra desde el descanso de la escalera)
// en qué cuarto está algo (la escalera del sótano es del cuarto de las escaleras; la que sube, de la sala)
const roomOf = (p) => {
  if (p.onStairs) return 2;
  if (p.onUp) return 5;
  const lv = p.level || 0;
  let best = null;
  let bd = Infinity;
  for (const id of ROOM_IDS) {
    const r = ROOMS[id];
    if (r.level !== lv) continue;
    if (p.x >= r.x0 && p.x < r.x1 && p.y >= r.y0 && p.y < r.y1) return id;
    const d = Math.hypot(Math.max(r.x0 - p.x, 0, p.x - r.x1), Math.max(r.y0 - p.y, 0, p.y - r.y1));
    if (d < bd) (bd = d), (best = id);
  }
  return best || 1;
};
// ¿está en el piso de arriba? (la despensa, la cocina o el descanso de la escalera)
const upstairs = (p) => floorOf(p) >= 1;
// Camino por la escalera (en el cuarto 2, pegada a la pared izquierda): pie, arriba y entrada a la despensa
const ST_APPROACH = { x: 24, y: 186, level: 0 };
const ST_FOOT = { x: 9, y: 189, stairs: true };
const ST_TOP = { x: 9, y: 104, stairs: true };
const ST_IN = { x: 9, y: 88, level: 1 };
const SHELF_Z = [12, 28, 44]; // las tres repisas de la despensa (alcanza la de abajo; la segunda subiéndose a la caja)
const BOX0 = { x: 1, y: 56, w: 10, d: 12, h: 7 }; // la caja de papas, pegada a la pared izquierda bajo las repisas
const SWITCH3 = { y: 88, z: UP + 30 }; // interruptor de la despensa, junto a la puerta
const CAN_COLORS = ["#c94a3a", "#3a7ac9", "#e0b445", "#4aa05a", "#c96a2a", "#8a4ac9"];
const JAR_COLORS = ["#c94a3a", "#e08a30", "#7a3a8a", "#d8c040", "#5a8a3a"];
const DOOR2 = { x0: 1, x1: 17, h: 30 };
// La cocina: del mismo tamaño que los otros cuartos, al lado de la despensa (a la derecha abajo),
// con su puerta en la pared que comparten (plano x = 99, el lado de la cocina).
const DOOR4 = { y0: 40, y1: 52, h: 30 };
const K_OUT = { x: 91, y: 46, level: 1 }; // en la despensa, frente a la puerta de la cocina
const K_IN = { x: 105, y: 46, level: 1 }; // recién entrando a la cocina
const LISTEN4_UP = { x: 103, y: 47, level: 1 }; // escuchando desde la cocina
const LISTEN4_P = { x: 90, y: 47, level: 1 }; // escuchando desde la despensa
const SWITCH2 = { x: 64, z: 30 }; // interruptor del cuarto de las escaleras (en la pared del medio)
const SWITCH4 = { y: 60, z: UP + 32 }; // el de la cocina, junto a su puerta
const BULB4 = { x: 140, y: 55, z: UP + 50 }; // la lámpara de la cocina, sobre la isla
const ISLAND = { x: 128, y: 40, w: 24, d: 22, h: 18 };
// Los huecos de las escaleras en el piso (la del sótano en la sala; la que sube, en el pasillo)
const HOLES = { 5: [{ x0: 0, x1: 20, y0: 104, y1: 189 }], 8: [{ x0: 26, x1: 90, y0: 97, y1: 115 }] };
// Los tres baños: la tina o la ducha, el lavamanos y el excusado
const BATHS = {
  6: { tub: { x: 166, y: 97, w: 25, d: 14 }, sink: { x: 116, y: 97, w: 12 }, toilet: { x: 144, y: 97 } },
  10: { tub: { x: 146, y: 30, w: 30, d: 15 }, sink: { x: 110, y: 1, w: 26 }, toilet: { x: 174, y: 1 } },
  11: { shower: { x: 172, y: 97 }, sink: { x: 118, y: 97, w: 12 }, toilet: { x: 148, y: 97 } },
};
const R_LEVEL_Z = (r) => ROOMS[r].level * UP;
// Lo que no se puede pisar al pasear (muebles grandes, el hueco de la escalera…)
const AVOID = {
  1: [{ x0: 0, x1: 12, y0: 46, y1: 64 }],
  2: [{ x0: 0, x1: 20, y0: 96, y1: 192 }, { x0: 68, x1: 96, y0: 100, y1: 140 }, { x0: 80, x1: 96, y0: 160, y1: 180 }],
  4: [{ x0: 96, x1: 192, y0: 0, y1: 14 }, { x0: 127, x1: 153, y0: 39, y1: 63 }, { x0: 168, x1: 188, y0: 70, y1: 90 }],
  5: [{ x0: 0, x1: 22, y0: 100, y1: 192 }, { x0: 24, x1: 96, y0: 96, y1: 118 }, { x0: 34, x1: 50, y0: 130, y1: 174 }, { x0: 54, x1: 72, y0: 142, y1: 164 }, { x0: 84, x1: 96, y0: 136, y1: 168 }, { x0: 54, x1: 80, y0: 180, y1: 192 }],
  6: [{ x0: 96, x1: 192, y0: 96, y1: 112 }],
  7: [{ x0: 208, x1: 216, y0: 66, y1: 74 }, { x0: 250, x1: 284, y0: 110, y1: 154 }, { x0: 255, x1: 270, y0: 32, y1: 48 }, { x0: 224, x1: 248, y0: 82, y1: 92 }, { x0: 192, x1: 288, y0: 0, y1: 12 }],
  8: [{ x0: 24, x1: 96, y0: 96, y1: 118 }, { x0: 0, x1: 12, y0: 138, y1: 168 }],
  9: [{ x0: 18, x1: 76, y0: 0, y1: 46 }, { x0: 0, x1: 13, y0: 54, y1: 86 }],
  10: [{ x0: 96, x1: 192, y0: 0, y1: 12 }, { x0: 144, x1: 178, y0: 28, y1: 47 }],
  11: [{ x0: 96, x1: 192, y0: 96, y1: 112 }, { x0: 170, x1: 192, y0: 96, y1: 118 }],
  12: [{ x0: 138, x1: 192, y0: 144, y1: 176 }],
};
const LISTEN2_UP = { x: 9, y: 86, level: 1 }; // escuchando desde la despensa, al lado de la puerta
const stairZ = (y) => clamp(((189 - y) / (189 - 104)) * UP, 0, UP);

// ---------- La casa entera ----------
// Pisos: 0 = el sótano, 1 = la planta baja (despensa, cocina, sala, baño y patio), 2 = el segundo piso.
const ROOMS = {
  1: { x0: 0, x1: 96, y0: 0, y1: 96, level: 0, name: "su sótano" },
  2: { x0: 0, x1: 96, y0: 96, y1: 192, level: 0, name: "el cuarto de la escalera" },
  3: { x0: 0, x1: 96, y0: 0, y1: 96, level: 1, name: "la despensa" },
  4: { x0: 96, x1: 192, y0: 0, y1: 96, level: 1, name: "la cocina" },
  5: { x0: 0, x1: 96, y0: 96, y1: 192, level: 1, name: "la sala" },
  6: { x0: 96, x1: 192, y0: 96, y1: 192, level: 1, name: "el baño" },
  7: { x0: 192, x1: 288, y0: 0, y1: 192, level: 1, name: "el patio", outdoor: true },
  8: { x0: 0, x1: 96, y0: 96, y1: 192, level: 2, name: "el pasillo" },
  9: { x0: 0, x1: 96, y0: 0, y1: 96, level: 2, name: "el dormitorio" },
  10: { x0: 96, x1: 192, y0: 0, y1: 96, level: 2, name: "el baño del dormitorio" },
  11: { x0: 96, x1: 192, y0: 96, y1: 144, level: 2, name: "el baño del pasillo" },
  12: { x0: 96, x1: 192, y0: 144, y1: 192, level: 2, name: "la pieza de visitas" },
};
const ROOM_IDS = Object.keys(ROOMS).map(Number);
const NEW_ROOMS = [5, 6, 7, 8, 9, 10, 11, 12]; // los que se dibujan con el dibujo general
// Los cuartos que están detrás de cada cuarto (comparten una pared con él): si miras uno de esos,
// las paredes y los muebles de este quedan cortados bajito para ver hacia atrás.
const BACKS = {};
for (const id of ROOM_IDS) {
  const r = ROOMS[id];
  BACKS[id] = ROOM_IDS.filter((o) => {
    const q = ROOMS[o];
    if (o === id || q.level !== r.level) return false;
    const touchX = q.x1 === r.x0 && q.y0 < r.y1 && q.y1 > r.y0;
    const touchY = q.y1 === r.y0 && q.x0 < r.x1 && q.x1 > r.x0;
    return touchX || touchY;
  });
}
// ¿El cuarto a está delante del cuarto b (mismo piso) y lo tapa en la pantalla?
const occludes = (a, b) => {
  const A = ROOMS[a];
  const B = ROOMS[b];
  if (a === b || !A || !B || A.level !== B.level) return false;
  if (!(A.x0 >= B.x1 || A.y0 >= B.y1)) return false;
  return Math.min(A.x1 - A.y0, B.x1 - B.y0) > Math.max(A.x0 - A.y1, B.x0 - B.y1); // se cruzan en la pantalla
};
const floorOf = (p) => clamp(Math.round(baseZ(p) / UP), 0, 2);
// La escalera que sube de la sala al segundo piso: contra la pared del fondo, de derecha a izquierda.
const UPST = { x0: 26, x1: 90, y0: 97, y1: 115 };
const upZ = (x) => clamp(((UPST.x1 - x) / (UPST.x1 - UPST.x0)) * UP, 0, UP);
// la altura de los pies: en la escalera del sótano, en la que sube, o el piso donde está
const baseZ = (p) => (p.onUp ? UP + upZ(p.x) : p.onStairs ? stairZ(p.y) : (p.level || 0) * UP);
const LIV_IN = { x: 9, y: 100, level: 1 }; // arriba de la escalera del sótano, ya en la sala
const UP_FOOT = { x: 95, y: 106, level: 1 };
const UP_LOW = { x: 90, y: 106, up: true };
const UP_TOP = { x: 26, y: 106, up: true };
const HALL_IN = { x: 20, y: 106, level: 2 };
// Puertas nuevas (las tres de antes se dibujan aparte): plano, posición, de dónde a dónde
const DOOR_DEFS = {
  5: { plane: "y", at: 104, a0: 1, a1: 19, level: 1, h: 30, color: "#5a3d26", name: "la puerta del sótano" },
  6: { plane: "x", at: 96, a0: 150, a1: 162, level: 1, h: 30, color: "#d9d2c0", name: "la puerta del baño" },
  7: { plane: "x", at: 192, a0: 40, a1: 52, level: 1, h: 30, color: "#6a8a5a", name: "la puerta del patio" },
  8: { plane: "y", at: 96, a0: 4, a1: 16, level: 2, h: 30, color: "#e6dfcf", name: "la puerta del dormitorio" },
  9: { plane: "x", at: 96, a0: 40, a1: 52, level: 2, h: 30, color: "#e6dfcf", name: "la puerta del baño del dormitorio" },
  10: { plane: "x", at: 96, a0: 114, a1: 126, level: 2, h: 30, color: "#e6dfcf", name: "la puerta del baño del pasillo" },
  11: { plane: "x", at: 96, a0: 162, a1: 174, level: 2, h: 30, color: "#e6dfcf", name: "la puerta de la pieza de visitas" },
};
// Cómo se pasa de un cuarto a otro: los puntos por donde camina (de a hacia b) y la puerta que tiene que estar abierta
const EDGES = [
  { a: 1, b: 2, door: 1, pts: [DOOR_IN, DOOR_OUT] },
  { a: 2, b: 5, door: 5, pts: [ST_APPROACH, ST_FOOT, ST_TOP, LIV_IN] },
  { a: 5, b: 3, door: 2, pts: [LIV_IN, ST_IN] },
  { a: 3, b: 4, door: 4, pts: [K_OUT, K_IN] },
  { a: 5, b: 6, door: 6, pts: [{ x: 89, y: 156, level: 1 }, { x: 103, y: 156, level: 1 }] },
  { a: 4, b: 7, door: 7, pts: [{ x: 185, y: 46, level: 1 }, { x: 199, y: 46, level: 1 }] },
  { a: 5, b: 8, door: null, pts: [UP_FOOT, UP_LOW, UP_TOP, HALL_IN] },
  { a: 8, b: 9, door: 8, pts: [{ x: 10, y: 103, level: 2 }, { x: 10, y: 89, level: 2 }] },
  { a: 9, b: 10, door: 9, pts: [{ x: 89, y: 46, level: 2 }, { x: 103, y: 46, level: 2 }] },
  { a: 8, b: 11, door: 10, pts: [{ x: 89, y: 120, level: 2 }, { x: 103, y: 120, level: 2 }] },
  { a: 8, b: 12, door: 11, pts: [{ x: 89, y: 168, level: 2 }, { x: 103, y: 168, level: 2 }] },
];
// Ampolletas de cada cuarto (el patio tiene el sol o la luna)
const BULBS = {
  5: { x: 52, y: 154, z: UP + 50 },
  6: { x: 150, y: 150, z: UP + 50 },
  8: { x: 56, y: 156, z: 2 * UP + 50 },
  9: { x: 44, y: 54, z: 2 * UP + 50 },
  10: { x: 140, y: 52, z: 2 * UP + 50 },
  11: { x: 146, y: 122, z: 2 * UP + 50 },
  12: { x: 140, y: 170, z: 2 * UP + 50 },
};
// Interruptores de los cuartos nuevos (en una de sus paredes del fondo)
const SWITCHES = {
  5: { plane: "y", at: 96, a: 20.5, z: UP + 30 },
  6: { plane: "y", at: 96, a: 110, z: UP + 30 },
  8: { plane: "x", at: 0, a: 130, z: 2 * UP + 30 },
  9: { plane: "x", at: 0, a: 84, z: 2 * UP + 30 },
  10: { plane: "y", at: 0, a: 108, z: 2 * UP + 30 },
  11: { plane: "y", at: 96, a: 106, z: 2 * UP + 30 },
  12: { plane: "y", at: 144, a: 108, z: 2 * UP + 30 },
  7: { plane: "x", at: 192, a: 58, z: UP + 30 },
};
const LAMPPOST = { x: 212, y: 70, h: 30 }; // el farol del patio (de noche)
// dónde gotean los tubos (uniones del tubo de la pared izquierda y el tubo de arriba a la derecha)
const DRIPS = [
  { x: 4.6, y: 75.5, z: 20 },
  { x: 4.6, y: 75.5, z: 56 },
  { x: 60, y: 3.2, z: 63.8 },
];
const PAPER = { y0: 14, y1: 42, z0: 20, z1: 40 }; // su dibujo grande pegado en la pared izquierda

// El dibujo de la pared: tú y él comiendo helado bajo el sol, con una casita. Hecho a mano, con plumón.
function makeWallArt(W, H) {
  const g = Array.from({ length: H }, () => Array(W).fill(null));
  const put = (c, r, color = "#1d1d1d") => {
    c = Math.round(c);
    r = Math.round(r);
    if (c >= 0 && r >= 0 && c < W && r < H) g[r][c] = color;
  };
  const line = (c0, r0, c1, r1, color) => {
    const n = Math.max(Math.abs(c1 - c0), Math.abs(r1 - r0), 1);
    for (let i = 0; i <= n; i++) put(c0 + ((c1 - c0) * i) / n, r0 + ((r1 - r0) * i) / n, color);
  };
  const ring = (cx, cy, r, color) => {
    for (let a = 0; a < 64; a++) put(cx + Math.cos((a / 64) * Math.PI * 2) * r, cy + Math.sin((a / 64) * Math.PI * 2) * r, color);
  };
  // sol en la esquina, con rayitos
  for (let a = 0; a <= 16; a++) put(Math.cos((a / 16) * Math.PI / 2) * 4.5, Math.sin((a / 16) * Math.PI / 2) * 4.5);
  for (const a of [0.25, 0.78, 1.3]) line(Math.cos(a) * 6, Math.sin(a) * 6, Math.cos(a) * 8, Math.sin(a) * 8);
  // tú: pelo parado, lentes, sonrisa y un helado en la mano
  ring(10, 8, 2.6);
  for (const c of [8, 10, 12]) line(c, 5.5, c + 0.5, 3.5);
  put(9, 8), put(11, 8), put(10, 8, "#5a5a5a");
  put(9, 10), put(10, 10.4), put(11, 10);
  line(10, 11, 10, 15);
  line(10, 15, 8, 18), line(10, 15, 13, 18);
  line(10, 12, 7, 11);
  put(6, 12, "#b07a3a"), put(6, 11, "#b07a3a"), put(6, 10, "#f39ab0"), put(7, 10, "#f39ab0");
  // él: orejas en punta, sonriendo, también con helado
  ring(19, 12, 2.2);
  line(17, 11, 15, 9), line(21, 11, 23, 9);
  put(18, 12), put(20, 12), put(19, 13.4);
  line(19, 14.5, 19, 16), line(19, 16, 18, 18), line(19, 16, 20.5, 18);
  line(19, 15, 21.5, 14);
  put(22, 14, "#b07a3a"), put(22, 13, "#f39ab0"), put(23, 13, "#f39ab0");
  // casita
  line(23, 9, 25, 7), line(25, 7, 27, 9);
  line(23, 9, 23, 12), line(27, 9, 27, 12), line(23, 12, 27, 12);
  put(25, 10);
  // el piso: una lomita
  line(0, 18, 7, 18), line(7, 18, 16, 18.4), line(16, 18.4, 27, 16);
  return g;
}
// mesita con el microondas, contra la pared izquierda
const TABLE = { x0: 0, x1: 11, y0: 46, y1: 64, h: 13 };
const MICRO = { x0: 0, x1: 10, y0: 47, y1: 63, z0: 13, z1: 23 };
const BULB = { x: 44, y: 55, z: 50 }; // un poco a la izquierda y más abajo, fuera de la línea de la esquina
const CHAIN_ANCHOR = { x: 70, y: 5, z: 4 };
const CHAIN_FLOOR = { x: 70, y: 8 }; // donde la cadena toca el piso junto al radiador
const CHAIN_LEN = 98; // más allá de esto la cadena se tensa y no lo deja avanzar
const GRAVITY = 330;
const CHAIN_LINKS = 30; // la cadena se simula como 30 eslabones con peso
const HANG = 28; // de la coronilla a los pies, colgando de tu dedo
const NECK = 13; // altura del collar sobre sus pies
const FALLS = {
  guata: { label: "cayó de guata", sound: "grunt" },
  espalda: { label: "cayó de espalda", sound: "dizzy" },
  trasero: { label: "cayó sentado", sound: "hurt" },
};

const ACTIVITIES = {
  wall: { spot: "bucket", label: "mirando por su ventana", thoughts: "wall" },
  roach: { spot: "roach", label: "con su cucaracha", arm: "pet" },
  draw: { spot: "drawing", label: "dibujando" },
  draw_here: { spot: "drawHere", label: "dibujando" },
  pipes: { spot: "pipe", label: "escuchando los tubos", arm: "ear" },
  treasures: { spot: "treasure", label: "ordenando sus cosas", arm: "pet" },
  dust: { spot: "light", label: "mirando el polvo flotar", arm: "reach" },
  corner: { spot: "corner", label: "en el rincón" },
  sleep: { spot: "bed", label: "durmiendo", sleep: true },
  drink: { spot: "drink", label: "tomando agüita", lap: true, arm: "scoop" },
  dive: { spot: "dive", label: "buceando en su platito", thoughts: "sea" },
  mirror: { spot: "mirror", label: "con su espejito", arm: "mirror" },
  mourn: { spot: "mourn", label: "llorando por su cucaracha", mood: "cry" },
  micro: { spot: "micro", label: "adentro del microondas", hidden: true, keep: true },
  stairs: { spot: "stairs", label: "mirando las escaleras", thoughts: "nature" },
  explore: { spot: "center2", label: "explorando el otro cuarto" },
  inspect: { spot: "inspect", label: "investigando un ruido" },
  corner2: { spot: "corner2", label: "en el rincón" },
  corner3: { spot: "corner3", label: "en el rincón" },
  corner4: { spot: "corner4", label: "en el rincón" },
  pantry_eat: { spot: "pantryEat", label: "comiendo de la alacena", arm: "eat" },
  pantry_look: { spot: "pantryLook", label: "mirando la comida" },
  explore3: { spot: "center3", label: "en la despensa" },
  explore4: { spot: "center4", label: "paseando por la cocina" },
  explore5: { spot: "center5", label: "paseando por la sala" },
  tv: { spot: "sofa", label: "viendo tele en el sillón", swing: true },
  read: { spot: "readSpot", label: "leyendo un libro en el sillón", arm: "hold", book: true },
  armchair: { spot: "armchair", label: "en el sillón chico", swing: true },
  bring_flower: { spot: "vaseSpot", label: "poniendo una flor en el florero", arm: "grab" },
  explore6: { spot: "center6", label: "en el baño" },
  toilet6: { spot: "toilet6", label: "en el baño", toilet: true, then: "wash6" },
  wash6: { spot: "sink6", label: "lavándose las manos", arm: "scoop" },
  mirror6: { spot: "sink6", label: "haciendo caras al espejo", arm: "wave" },
  bath6: { spot: "tub6", label: "bañándose en la tina", bath: true },
  explore7: { spot: "center7", label: "en el patio" },
  flowers: { spot: "flowers", label: "oliendo las flores" },
  dig: { spot: "dig", label: "escarbando en la huerta", dig: true, arm: "reach" },
  pond: { spot: "pond", label: "mirando los pececitos", thoughts: "sea" },
  bench: { spot: "bench", label: "sentado en la banca del jardín", swing: true },
  grass: { spot: "grass", label: "mirando las nubes en el pasto", thoughts: "nature" },
  tree: { spot: "treeSpot", label: "a la sombra del árbol", thoughts: "nature" },
  explore8: { spot: "center8", label: "en el pasillo" },
  pictures: { spot: "pictures", label: "mirando los cuadros" },
  explore9: { spot: "center9", label: "en el dormitorio" },
  bed_jump: { spot: "bedJump", label: "saltando en la cama", jump: true },
  wardrobe: { spot: "wardrobe", label: "mirando en el ropero", peek: true },
  dressing: { spot: "wardrobe", label: "cambiándose de ropa en el ropero", peek: true },
  sleep_bed: { spot: "bedSleep", label: "durmiendo en la cama grande", sleep: true },
  explore10: { spot: "center10", label: "en el baño del dormitorio" },
  tub10: { spot: "tub10", label: "en la tina grande", bath: true },
  vanity: { spot: "vanity", label: "mirándose al espejo" },
  toilet10: { spot: "toilet10", label: "en el baño", toilet: true, then: "wash10" },
  wash10: { spot: "vanity", label: "lavándose las manos", arm: "scoop" },
  explore11: { spot: "center11", label: "en el baño del pasillo" },
  toilet11: { spot: "toilet11", label: "en el baño", toilet: true, then: "wash11" },
  wash11: { spot: "sink11", label: "lavándose las manos", arm: "scoop" },
  shower: { spot: "shower", label: "en la ducha", bath: true },
  explore12: { spot: "center12", label: "en la pieza de visitas" },
  guest_bed: { spot: "guestBed", label: "sentado en la cama de visitas", swing: true },
  desk: { spot: "desk", label: "dibujando en el escritorio" },
  sleep_guest: { spot: "guestSleep", label: "durmiendo en la cama de visitas", sleep: true },
  fridge: { spot: "fridge", label: "mirando dentro del refri", peek: true },
  stool_swing: { spot: "stool", label: "en una banqueta balanceando los pies", swing: true },
  stove: { spot: "stove", label: "mirando la olla que hierve" },
  sink: { spot: "sink", label: "lavándose la cara", arm: "scoop" },
  sleep_here: { spot: "bedHere", label: "durmiendo", sleep: true },
  crate_sit: { spot: "crateSit", label: "sentado en una caja balanceando los pies", swing: true },
  peek: { spot: "cratePeek", label: "mirando dentro de las cajas", peek: true },
  bucket_swing: { spot: "bucketFront", label: "balanceando los pies en su balde", swing: true },
  sleep2: { spot: "bed2", label: "durmiendo", sleep: true },
  vr: { spot: "vr", label: "con lentes de realidad virtual", arm: "strapped", mood: "vr", thoughts: "nature", keep: true },
};

// Qué hace según la hora y cómo va todo. Sin energía (o tras mucho rato solo), al rincón.
function routine(hour, offDuty, lonely) {
  // de noche, cosas tranquilas (se duerme cuando la luz se apaga)
  if (hour >= 23 || hour < 7) return [["wall", 2], ["mirror", 1], ["bucket_swing", 1], ["draw", 1]];
  if (offDuty) return [["corner", 1]];
  const list = [["wall", 3], ["roach", 2], ["draw", 2], ["pipes", 1], ["treasures", 1], ["dust", 1], ["corner", 1], ["drink", 1.5], ["dive", 1], ["mirror", 1.5], ["bucket_swing", 1.5]];
  if (lonely) list.push(["corner", 1.5]);
  return list;
}

export class Scene {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.low = document.createElement("canvas");
    this.low.width = LW;
    this.low.height = LH;
    this.lowCtx = this.low.getContext("2d");
    this.buf = new Buf(LW, LH);
    this.t = 0;
    this.lastInteraction = 0;
    this.offDuty = Boolean(opts.offDuty); // sin energía desde el inicio: luz apagada y en su rincón
    this.chatOpen = true;
    this.nudge = { x: 0, y: 0, vx: 0, vy: 0 }; // empujoncito visual (golpes y caricias)
    this.push = null; // empujón de verdad por el piso (golpes)
    this.lamp = { ang: 0, av: 0 }; // la bombilla se mece si la tocas
    this.lamp2 = { ang: 0, av: 0 }; // la del cuarto de las escaleras
    this.lamp3 = { ang: 0, av: 0 }; // la de la despensa
    this.lampOnUntil = 0; // sin energía, el interruptor la prende un minuto
    this.lightSwitch = true; // el interruptor de la pared (encendido / apagado)
    this.lightSwitch3 = true; // el de la despensa
    this.outfit = { skin: "verde", shirt: "", hat: "", pants: "gris" }; // lo que tiene puesto (el ropero del dormitorio)
    this.box = { ...BOX0 }; // la caja de papas (se puede empujar)
    this.slots = this.makeSlots(); // cada lugar de las repisas: lleno o vacío
    this.loose = []; // latas y frascos sueltos por el piso
    this.meal = null; // ir a buscar comida, abrirla y comérsela
    this.bee = { x: 30, y: 60, z: 40, tx: 50, ty: 40, tz: 35, mode: "wander", nextTarget: 0, nextSting: 90 + Math.random() * 120, until: 0 };
    this.lastSting = -1e9;
    this.lastSquash = -1e9;
    this.lastNewRoach = -1e9;
    this.pendingMourn = 0;
    this.free = false; // si le abriste el candado: sin collar ni cadena
    this.doorOpen = false; // la puerta al cuarto de las escaleras
    this.door2Open = false; // la puerta de la despensa, arriba de la escalera
    this.door4Open = false; // la de la cocina, también en el descanso
    this.cam2 = 0; // arriba: 0 = mirando la despensa, 1 = la cocina
    this.lightSwitch2 = true; // interruptor del cuarto de las escaleras
    this.lightSwitch4 = true; // el de la cocina
    this.lamp4 = { ang: 0, av: 0 };
    this.autoOff = { 1: false, 2: false, 3: false, 4: false }; // la luz se apagó sola
    this.seenAt = { 1: 0, 2: 0, 3: 0, 4: 0 }; // cuándo estuvo él en cada cuarto
    this.litAt = { 1: 0, 2: 0, 3: 0, 4: 0 }; // cuándo se prendió la luz
    this.darkFor = 0;
    for (const id of NEW_ROOMS) (this.autoOff[id] = false), (this.seenAt[id] = 0), (this.litAt[id] = 0);
    this.lamps = { 1: this.lamp, 2: this.lamp2, 3: this.lamp3, 4: this.lamp4 };
    for (const id of NEW_ROOMS) this.lamps[id] = { ang: 0, av: 0 };
    this.doorsOpen = {}; // las puertas nuevas de la casa
    this.roomCam = Object.fromEntries(ROOM_IDS.map((r) => [r, 1])); // 0 = miras un cuarto de atrás: este se corta bajito
    this.camLevel = null; // qué piso se ve (con decimales mientras cambia)
    this.viewFloor = 0;
    this.cam = 0; // 0 = su cuarto, 1 = el cuarto de las escaleras
    this.camRoom = 1;
    this.zoomed = false; // la app avisa si hay zoom
    this.worldSize = [LW, LH];
    this.endGrip = null; // la punta con el collar abierto, cuando la llevas con el dedo
    this.gift = null; // va a dibujarte algo y te lo trae
    this.pendingAct = null; // un gesto que hace cuando llega a tu lado
    this.hopUntil = 0;
    this.danceUntil = 0;
    this.nodUntil = 0;
    this.shakeUntil = 0;
    this.bruise = 1; // el ojo morado: se le va pasando con el tiempo y vuelve si lo golpeas
    this.burn = 0; // qué tan tiznado está (0 a 1): sube en el microondas y se le pasa de a poco
    this.sleepVariant = null;
    // La bombilla parpadea de vez en cuando (cada medio minuto a un par de minutos).
    this.nextFlicker = 20 + Math.random() * 40;
    this.flicker = null;
    this.usage = 0; // cuánto del plan llevas usado (0 a 1): más cerca del límite, más parpadea
    // Toques: rápido = golpecito, arrastrando = cariño.
    this.touches = new Map();
    this.flinchUntil = 0;
    this.hurtUntil = 0;
    this.pettingUntil = -10; // (así al abrir no dice "recibiendo cariño")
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
    this.tie = null;
    this.idea = IDEA_NAMES[0];
    this.nextIdea = 0;
    this.nextDust = 0;
    // La cucaracha mascota
    this.roach = { x: 62, y: 70, tx: 62, ty: 70, wait: 2, frame: 0, dir: 1, path: [] };
    // Una rata que vive en el cuarto de las escaleras (y se cruza si la puerta está abierta)
    this.rat = { x: 70, y: 150, tx: 70, ty: 150, wait: 1, frame: 0, dir: 1, path: [], fleeUntil: 0 };

    this.buildStatic();
    this.wallArt = makeWallArt(28, 20);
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

  // Hace con el cuerpo lo que quiere decir (no lo escribe): saludar, saltar, bailar, sí, no…
  perform(act) {
    const t = this.t;
    switch (act) {
      case "wave":
      case "jump":
      case "dance":
        // primero se acerca a ti y ahí lo hace
        if (this.gift || this.toss) return;
        this.attend();
        this.pendingAct = act;
        break;
      case "nod":
        this.nodUntil = t + 1.4;
        break;
      case "shake":
        this.shakeUntil = t + 1.4;
        break;
      case "think":
        this.setMood("thinking");
        this.moodUntil = t + 3;
        break;
      case "hide":
        this.doActivity({ 1: "corner", 2: "corner2", 3: "corner3", 4: "corner4" }[roomOf(this.ch)]);
        break;
      case "sleep":
        this.doActivity(roomOf(this.ch) === 2 ? "sleep2" : "sleep");
        break;
      case "drink":
      case "mirror":
      case "roach":
        this.doActivity(act);
        break;
      case "window":
        this.doActivity("wall");
        break;
      default: // "draw" lo maneja la app (va a dibujar y te lo trae)
    }
  }

  doActivity(name) {
    if (this.toss || this.gift || ACTIVITIES[this.activity]?.keep) return;
    if (name === "roach" && this.roach.dead) return;
    this.mode = "life";
    this.thinking = false;
    this.activity = name;
    this.activityUntil = this.activityDuration(name);
    this.ch.spot = null;
    this.goTo(ACTIVITIES[name].spot);
    this.lastInteraction = this.t;
  }

  // Le pediste un dibujo: va a su papel, dibuja un rato y te lo trae.
  drawGift(onDone) {
    if (this.toss || ACTIVITIES[this.activity]?.keep) return setTimeout(onDone, 600);
    const ch = this.ch;
    // en su sótano usa su papel de siempre; en otro cuarto, se tira al suelo ahí mismo
    let spot = "drawing";
    if (roomOf(ch) !== 1 || ch.onStairs) {
      const p = ch.onStairs ? { x: 30, y: 178, level: 0 } : { x: ch.x, y: ch.y, level: ch.level || 0 };
      Object.assign(SPOTS.drawHere, p);
      spot = "drawHere";
    }
    this.gift = { phase: "go", onDone, until: 0, spot };
    this.mode = "life";
    this.thinking = false;
    this.activity = spot === "drawing" ? "draw" : "draw_here";
    this.activityUntil = Infinity;
    ch.spot = null;
    this.goTo(spot);
    this.lastInteraction = this.t;
  }

  updateGift() {
    const g = this.gift;
    const ch = this.ch;
    const t = this.t;
    if (!g || this.toss) return;
    if (g.phase === "go" && ch.spot === g.spot && ch.arrived && ch.seat && ch.sitT > 0.9) {
      g.phase = "drawing";
      g.until = t + 6;
    } else if (g.phase === "drawing" && t > g.until) {
      // termina y te lo lleva
      g.phase = "deliver";
      this.mode = "attend";
      this.goTo("center");
      g.deliver = ch.spot; // el centro del cuarto donde está
    } else if (g.phase === "deliver" && ch.spot === g.deliver && ch.arrived) {
      this.gift = null;
      this.lastInteraction = t;
      if (this.moodUntil !== Infinity) (this.mood = "happy"), (this.moodUntil = t + 5);
      this.wavingUntil = t + 1.6;
      for (let i = 0; i < 3; i++) this.spawn("heart", this.head.x + (Math.random() - 0.5) * 14, this.head.y - 4);
      this.quip("happy", true);
      g.onDone();
    } else if (this.mode === "work") {
      // si se pone a trabajar en tu proyecto, igual te lo da
      this.gift = null;
      g.onDone();
    }
  }

  // Cerraste el chat: deja de atenderte y vuelve a sus cosas
  // (si estaba respondiendo, termina de hablar primero; si trabaja en tu proyecto, sigue).
  setChatOpen(open) {
    if (this.chatOpen === open) return;
    this.chatOpen = open;
    if (!open && this.mode === "attend" && !this.thinking && this.speech.done) this.quip("sigh");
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
    if (this.gift) return this.gift.phase === "deliver" ? "trayéndote su dibujo" : "dibujando algo para ti";
    if (this.meal && this.mode === "life") return this.meal.label;
    if (this.t < this.danceUntil) return "bailando";
    if (this.t < this.hopUntil) return "saltando de alegría";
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
    if (this.free) s += "; ¡te abrieron el candado y el collar: estás libre, sin cadena!";
    if (roomOf(this.ch) === 2) s += "; estás en el otro cuarto del sótano, donde están las escaleras que suben";
    if (roomOf(this.ch) === 3) s += "; subiste la escalera: estás en la despensa, llena de latas y frascos de comida";
    if (this.t - this.lastSquash < 300) s += "; hace poco aplastaron a tu cucaracha mascota y estás muy triste";
    else if (this.t - this.lastNewRoach < 300) s += "; acaba de llegar una cucaracha nueva desde debajo del radiador y es tu nueva amiga";
    if (this.t - this.lastSting < 120) s += "; hace poquito te picó la abejita que vuela por el sótano";
    if (this.activity === "micro") s += "; te metieron en una caja con ventanita que zumba y calienta (un microondas); crees que es un ascensor";
    else if (this.burn > 0.2) s += "; estás tiznado y te sale humito después de estar en la caja con ventanita";
    if (this.activity === "vr") s += "; estás amarrado al radiador con unos lentes que te muestran flores, árboles, pajaritos, sol y pasto";
    if (last === this.lastToss) s += `; hace un momento te tomaron y te lanzaron por el aire${this.lastFall ? ` y ${FALLS[this.lastFall].label.replace("cayó", "caíste")}` : ""}, quedaste mareado`;
    else if (last === this.lastPet) s += "; hace un momento te hicieron cariño y te gustó mucho";
    else if (recent(this.lastHit)) s += "; hace un momento te dieron un golpecito y te dolió un poco (no guardas rencor)";
    return s;
  }

  // Qué hacer ahora: solo cosas del cuarto donde está (room: elegir para otro cuarto, al cambiarse).
  pickActivity(room = this.ch ? roomOf(this.ch) : 1, roomsAllowed = null) {
    const lonely = this.t - this.lastInteraction > 15 * 60;
    const night = (() => {
      const h = this.hour();
      return h >= 23 || h < 7;
    })();
    // sin su cucaracha (si la aplastaron) no puede jugar con ella
    let options = routine(this.hour(), this.offDuty, lonely).filter(([a]) => a !== "roach" || (!this.roach?.dead && (this.roach?.y ?? 0) <= 96));
    // las cosas de los otros cuartos (de noche no: duerme en su esquina del primer cuarto)
    const room2 = night ? [] : this.offDuty ? [["corner2", 1]] : [["explore", 1.5], ["corner2", 0.5], ["crate_sit", 1.5], ["peek", 1.5]];
    const room3 = night || this.offDuty ? [] : [["pantry_eat", 2], ["pantry_look", 1], ["explore3", 0.6]];
    const room4 = night || this.offDuty ? [] : [["fridge", 1.2], ["stool_swing", 1.5], ["stove", 1], ["sink", 1], ["explore4", 0.6]];
    const day = !night && !this.offDuty;
    const more = !day ? [] : [
      ["tv", 2], ["read", 1.2], ["armchair", 0.8], ["explore5", 0.5],
      ["mirror6", 0.8], ["bath6", 0.4], ["explore6", 0.3],
      ["flowers", 1.2], ["dig", 1], ["pond", 1], ["bench", 1], ["grass", 1], ["tree", 0.8], ["explore7", 0.6],
      ["pictures", 1], ["explore8", 0.6],
      ["bed_jump", 1.5], ["wardrobe", 1], ["explore9", 0.4],
      ["vanity", 1], ["tub10", 0.5], ["explore10", 0.3],
      ["shower", 0.5], ["explore11", 0.3],
      ["guest_bed", 1.2], ["desk", 1.2], ["explore12", 0.4],
    ];
    // encadenado, después de un tirón no lo vuelve a intentar por un rato
    const tryOut = this.free || this.t > (this.noRoom2Until || 0);
    let rooms = roomsAllowed || this.reachableRooms(room);
    if (room === 1 && !tryOut) rooms = [1]; // encadenado y recién tironeado: se queda
    options = options.concat(room2, room3, room4, more);
    if (night) rooms = [room]; // de noche no se va a otros cuartos
    // a oscuras se duerme
    if (this.ch && this.roomDark(roomOf(this.ch)) && this.mode === "life") return this.sleepActivity();
    options = options.filter(([a]) => rooms.includes(roomOf(SPOTS[ACTIVITIES[a].spot])));
    // reglas: embarrado, se baña; con ganas, va al baño (el más cerca); con hambre, a la despensa
    if (this.ch && this.mode === "life" && !night) {
      const can = (a) => rooms.includes(roomOf(SPOTS[ACTIVITIES[a].spot]));
      const nearest = (list) => list.filter(can).sort((a, b2) => (ROOMS[roomOf(SPOTS[ACTIVITIES[a].spot])].level === ROOMS[room].level ? 0 : 1) - (ROOMS[roomOf(SPOTS[ACTIVITIES[b2].spot])].level === ROOMS[room].level ? 0 : 1))[0];
      if ((this.mud || 0) > 0.5) {
        const a = nearest(["bath6", "shower", "tub10"]);
        if (a) return a;
      }
      if (this.t > (this.bladderAt ?? 420)) {
        const a = nearest(["toilet6", "toilet11", "toilet10"]);
        if (a) {
          this.bladderAt = this.t + 600 + Math.random() * 480;
          return a;
        }
      }
    }
    // le da hambre cada tanto: si puede llegar a la despensa, va a comer
    if (!night && this.t > (this.hungryAt ?? 240) && options.some(([a]) => a === "pantry_eat")) {
      this.hungryAt = this.t + 420 + Math.random() * 300;
      return "pantry_eat";
    }
    // primero elige a qué cuarto ir (cualquiera de los que alcanza; el suyo un poco más) y después qué hacer ahí
    const byRoom = {};
    for (const o of options) (byRoom[roomOf(SPOTS[ACTIVITIES[o[0]].spot])] ||= []).push(o);
    const avail = Object.keys(byRoom).map(Number);
    if (avail.length > 1) {
      const wts = avail.map((r) => (r === room ? 1.5 : 1));
      let rr = Math.random() * wts.reduce((a, b) => a + b, 0);
      let pick = avail[0];
      for (let i = 0; i < avail.length; i++) if ((rr -= wts[i]) <= 0) { pick = avail[i]; break; }
      options = byRoom[pick];
    }
    if (!options.length) options = [[{ 1: "corner", 2: "explore", 3: "explore3", 4: "explore4" }[room], 1]];
    const pool = options.length > 1 ? options.filter(([a]) => a !== this.activity) : options;
    let r = Math.random() * pool.reduce((sum, [, w]) => sum + w, 0);
    for (const [name, w] of pool) if ((r -= w) <= 0) return name;
    return pool[0][0];
  }

  activityDuration(name) {
    const t = this.t || 0;
    if (name === "micro") return Infinity; // hasta que toques el microondas
    if (name === "vr") return t + 150;
    if (name === "mourn") return t + 50;
    if (name === "inspect") return t + 6;
    if (name === "bring_flower") return t + 2.5;
    if (name === "dressing") return t + 2.5;
    if (ACTIVITIES[name].toilet) return t + 10 + Math.random() * 6;
    if (name.startsWith("wash")) return t + 6;
    if (ACTIVITIES[name].sleep) return Infinity; // duerme hasta que se prenda la luz
    return t + (name.startsWith("corner") ? 30 : 25 + Math.random() * 45);
  }

  // Modo código: se tira al piso a "trabajar" con sus crayones mientras Claude Code trabaja.
  startWorking() {
    if (this.placed) this.leavePlaced();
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
    // adentro del microondas o amarrado con los lentes, te habla desde ahí
    if (this.mode === "life" && ACTIVITIES[this.activity]?.keep) return;
    if (this.gift && this.gift.phase !== "deliver") return; // está dibujando para ti
    if (this.mode === "life" && ACTIVITIES[this.activity]?.sleep) {
      this.emote = { name: "bang", color: col("#ffd36b"), start: this.t, until: this.t + 1.2 };
      this.sfx("surprise");
    }
    this.mode = "attend";
    this.goTo("center");
  }

  // Sale del microondas o del radiador: elige otra cosa que hacer (nunca vuelve ahí por su cuenta).
  leavePlaced() {
    this.placed = null;
    if (ACTIVITIES[this.activity]?.keep) {
      this.activity = this.pickActivity();
      this.activityUntil = this.activityDuration(this.activity);
    }
  }

  // ¿Puede llegar a ese lugar? (pasar al otro cuarto requiere la puerta abierta, y para ir allá, estar libre)
  // Cuartos a los que puede llegar desde donde está (la escalera une el 2 con la despensa; la puerta, el 1 con el 2)
  // Cuartos unidos por puertas abiertas: sótano–escaleras (puerta 1) y escaleras–despensa (puerta 2)
  // ¿Está abierta esa puerta?
  doorIsOpen(id) {
    if (id == null) return true;
    if (id === 1) return this.doorOpen;
    if (id === 2) return this.door2Open;
    if (id === 4) return this.door4Open;
    return Boolean(this.doorsOpen?.[id]);
  }

  // Los cuartos a los que puede llegar (por puertas abiertas y escaleras)
  reachableRooms(from = this.ch ? roomOf(this.ch) : 1) {
    const seen = new Set([from]);
    const queue = [from];
    while (queue.length) {
      const r = queue.shift();
      for (const e of EDGES) {
        if (!this.doorIsOpen(e.door)) continue;
        const o = e.a === r ? e.b : e.b === r ? e.a : null;
        if (o != null && !seen.has(o)) seen.add(o), queue.push(o);
      }
    }
    return [...seen];
  }

  // Los puntos por donde camina para ir de un cuarto a otro (el camino más corto por puertas abiertas)
  route(from, to) {
    const ch = this.ch;
    const prevEdge = { [from]: null };
    const queue = [from];
    while (queue.length && !(to in prevEdge)) {
      const r = queue.shift();
      for (const e of EDGES) {
        if (!this.doorIsOpen(e.door)) continue;
        const o = e.a === r ? e.b : e.b === r ? e.a : null;
        if (o != null && !(o in prevEdge)) (prevEdge[o] = { e, from: r }), queue.push(o);
      }
    }
    const legs = [];
    for (let r = to; prevEdge[r]; r = prevEdge[r].from) {
      const { e, from: f } = prevEdge[r];
      legs.unshift(e.a === f ? e.pts : [...e.pts].reverse());
    }
    let path = legs.flat();
    // si está a medio camino en una escalera, sigue desde ahí
    if (ch?.onStairs) {
      const up = path.indexOf(ST_TOP);
      const down = path.indexOf(ST_APPROACH);
      if (up >= 0 && (down < 0 || up < down)) path = path.slice(up);
      else if (!path.length || path[0] !== ST_TOP) path = [ST_FOOT, ST_APPROACH, ...path.filter((q) => q !== ST_APPROACH && q !== ST_FOOT)];
      else path = path.slice(path.indexOf(ST_FOOT));
    } else if (ch?.onUp) {
      const up = path.indexOf(UP_TOP);
      const down = path.indexOf(UP_FOOT);
      if (up >= 0 && (down < 0 || up < down)) path = path.slice(up);
      else if (down >= 0) path = path.slice(path.indexOf(UP_LOW));
      else path = [UP_LOW, UP_FOOT, ...path];
    }
    return path;
  }

  canReach(name) {
    const ch = this.ch;
    if (!ch) return roomOf(SPOTS[name]) === 1;
    return this.reachableRooms().includes(roomOf(SPOTS[name])); // encadenado lo intenta, pero la cadena lo frena
  }

  goTo(name) {
    const ch = this.ch;
    // "venir a tu lado" es en el cuarto donde está
    const here = roomOf(ch) === 1 ? "center" : `center${roomOf(ch)}`;
    if (name === "center") name = here;
    // pasear: a un lugar cualquiera del cuarto (no al medio)
    const roam = /^center(\d+)$/.exec(name);
    if (roam && this.mode === "life") Object.assign(SPOTS[name], this.randomPoint(Number(roam[1])));
    if (!this.canReach(name)) name = here;
    // él nunca se mete solo al microondas ni se amarra solo al radiador
    if (ACTIVITIES[name]?.keep && this.placed !== name) {
      this.leavePlaced();
      name = this.mode === "life" ? ACTIVITIES[this.activity].spot : "center";
    }
    if (ch.spot === name && (ch.arrived || ch.path.length)) return;
    const to = SPOTS[name];
    const path = this.route(roomOf(ch), roomOf(to));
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
        if (!ch.path.length) ch.path.push({ x: ch.x, y: ch.y }); // sin camino: llega donde está
        const target = ch.path[0];
        // subiendo o bajando: en la escalera la altura sigue los peldaños; en la despensa, el piso de arriba
        if (target.up) (ch.level = 1), (ch.onUp = true), (ch.onStairs = false);
        else if (target.stairs) (ch.level = 0), (ch.onStairs = true), (ch.onUp = false);
        else if (target.level != null) (ch.level = target.level), (ch.onStairs = false), (ch.onUp = false);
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
            if (ch.spot === "bucket") this.env("clank", 0.7); // se sienta en el balde de lata
            if (ch.spot === "dive") this.env("splash"); // mete la cara al agua
            ch.view = spot.view || "front";
            ch.mirror = Boolean(spot.mirror);
            if (this.mode === "life") this.activityUntil = this.activityDuration(this.activity);
          }
        } else {
          ch.x += (dx / dist) * step;
          ch.y += (dy / dist) * step;
          ch.moving = true;
          if (!this.free && !ch.level) this.chainStop();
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

    if (ACTIVITIES[this.activity]?.keep && this.placed !== this.activity) this.leavePlaced();
    // Su rutina: cuando termina una actividad, elige otra.
    if (this.meal && (this.toss || this.mode !== "life" || this.activity !== "pantry_eat")) this.abortMeal();
    if (this.meal) this.updateMeal(dt);
    if (this.mode === "life" && !this.toss && !this.meal && ch.arrived && t > this.activityUntil) {
      if (this.placed) this.placed = null;
      const prev = this.activity;
      this.activity = this.pickActivity();
      // lo que viene después de algo: del excusado (tira la cadena) a lavarse las manos; de las flores, una al florero
      if (ACTIVITIES[prev]?.toilet) this.env("gurgle", 0.9);
      const then = ACTIVITIES[prev]?.then;
      if (then && this.canReach(ACTIVITIES[then].spot)) this.activity = then;
      if (prev === "flowers" && !this.carry && this.canReach("vaseSpot") && Math.random() < 0.5) {
        this.carry = { kind: "flower", color: ["#e0483b", "#f2c230", "#d88ad0", "#ffffff"][Math.floor(Math.random() * 4)] };
        this.activity = "bring_flower";
      }
      if (prev === "dressing" && this.pendingOutfit) this.putOn(this.pendingOutfit);
      if (prev === "bring_flower" && this.carry) {
        this.vaseFlowers = Math.min(5, (this.vaseFlowers || 0) + 1);
        this.carry = null;
        this.env("clink", 0.5);
        if (this.moodUntil !== Infinity) (this.mood = "happy"), (this.moodUntil = t + 4);
      }
      // comer: va a buscar algo de verdad (si no queda nada que alcance, solo mira la comida)
      if (this.activity === "pantry_eat" && !this.startMeal()) this.activity = "pantry_look";
      this.activityUntil = this.meal ? Infinity : this.activityDuration(this.activity);
      // cada noche duerme acurrucado de un lado distinto: de frente o de espaldas, cabeza a la pared o hacia adentro
      this.swingMode = Math.random() < 0.5 ? "side" : "fwd";
      this.sleepVariant = ACTIVITIES[this.activity].sleep ? { view: Math.random() < 0.5 ? "front" : "back", side: Math.random() < 0.5 ? 1 : -1 } : null;
      if (!this.meal) this.goTo(ACTIVITIES[this.activity].spot);
    }
    const speaking = this.speech.shown < this.speech.full.length;
    if (this.mode === "attend" && !this.gift && !this.thinking && !speaking && this.speech.done && (!this.chatOpen || t - this.lastInteraction > 30)) {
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
      const cps = backlog > 220 ? 90 : backlog > 120 ? 55 : 22;
      sp.shown = Math.min(sp.full.length, sp.shown + cps * dt);
      sp.hideAt = 0;
      const i = Math.floor(sp.shown);
      const c = sp.full[i] || "";
      if (!sp.gesture && (c === "(" || c === "*")) sp.gesture = c === "(" ? ")" : "*";
      if (sp.gesture) {
        // el gesto no se "dice": se salta (aunque todavía no haya llegado entero)
        const close = sp.full.indexOf(sp.gesture, c === "(" || c === "*" ? i + 1 : i);
        if (close < 0) sp.shown = sp.full.length;
        else (sp.shown = close + 1), (sp.gesture = null);
      } else if (!sp.quiet && /\p{L}/u.test(c) && t > (this.nextSyl || 0)) {
        this.voice?.syllable(this.mood);
        this.nextSyl = t + 0.13;
      }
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
    const dream = doing && ACTIVITIES[doing].thoughts;
    if (dream && (t > this.nextIdea || !THOUGHTS[dream].includes(this.idea))) {
      const set = THOUGHTS[dream];
      this.idea = set[Math.floor(Math.random() * set.length)];
      this.nextIdea = t + 4 + Math.random() * 3;
    }
    // burbujitas subiendo del plato mientras bucea
    if (doing === "dive" && Math.random() < dt * 2.5) {
      const [bx, by] = proj(BOWL.x, BOWL.y, 2);
      this.spawn("bubble", bx + (Math.random() - 0.5) * 6, by);
    }
    if (ACTIVITIES[doing]?.sleep && Math.random() < dt * 0.08) this.sfx("snore");
    if (doing === "drink" && Math.random() < dt * 0.25) this.sfx("lap");
    if (doing === "dive" && Math.random() < dt * 0.2) this.sfx("blub");
    if (doing === "mourn" && Math.random() < dt * 0.25) this.sfx("sob");
    if (ACTIVITIES[doing]?.sleep && Math.random() < dt * 0.6) this.spawn("z", (this.zAt || this.head).x - 2, (this.zAt || this.head).y);
    if (doing === "pipes" && Math.random() < dt * 1.2) {
      const [px, py] = proj(1.5, 76, 30 + Math.random() * 20);
      this.spawn("sound", px + 2, py);
    }
    // la casa: tele, tina, ducha, huerta, cama…
    const A = ACTIVITIES[doing];
    if (doing === "tv" && Math.random() < dt * 0.12) this.sfx(Math.random() < 0.6 ? "happy" : "curious");
    if (A?.bath) {
      this.mud = Math.max(0, (this.mud || 0) - dt / 10);
      this.burn = Math.max(0, this.burn - dt / 40);
      if (Math.random() < dt * 3) this.spawn("bubble", this.head.x + (Math.random() - 0.5) * 16, this.head.y + 14);
      if (Math.random() < dt * 0.3) this.env("splash", 0.4);
    }
    if (doing === "dig") {
      this.mud = Math.min(1, (this.mud || 0) + dt / 30);
      if (Math.random() < dt * 4) this.spawn("crumb", this.head.x + (Math.random() - 0.5) * 10, this.head.y + 20);
      if (Math.random() < dt * 0.4) this.env("scribble", 0.3);
    }
    if (doing === "bed_jump" && Math.abs(Math.sin(t * 5)) < 0.06 && t > (this.nextBoing || 0)) (this.nextBoing = t + 0.3), this.env("whoosh", 0.25);
    if (doing === "flowers" && Math.random() < dt * 0.3) this.spawn("heart", this.head.x, this.head.y);
    if (doing === "pond" && Math.random() < dt * 1.5) {
      const [px, py] = proj(262 + (Math.random() - 0.5) * 16, 132 + (Math.random() - 0.5) * 18, UP);
      this.spawn("bubble", px, py, 7);
    }
    // las flores del florero se marchitan de a poco
    if ((this.vaseFlowers || 0) > 0 && t > (this.wiltAt ??= t + 900)) (this.vaseFlowers -= 1), (this.wiltAt = t + 900);
    if ((doing === "draw" || doing === "draw_here" || doing === "desk" || this.mode === "work") && ch.arrived && Math.random() < dt * 0.8) this.spawn("spark", this.head.x + 11, this.head.y + 16); // en la punta del crayón
    // Polvo flotando en la luz de la bombilla (no si está apagada)
    if (t > this.nextDust) {
      // polvo flotando bajo cada bombilla prendida (la de la despensa, solo si la estás mirando)
      const bulbs = [];
      if (this.lightLevel(1) > 0 && this.viewFloor === 0) bulbs.push([BULB, 0, 1]);
      if (this.lightLevel(2) > 0 && this.viewFloor === 0) bulbs.push([BULB2, 0, 2]);
      // en los otros cuartos hay menos polvo
      for (const r of this.bulbRooms()) if (r > 2 && this.lightLevel(r) > 0 && Math.random() < 0.15) bulbs.push([{ 3: BULB3, 4: BULB4 }[r] || BULBS[r], ROOMS[r].level * UP, r]);
      for (const [B, z0, room] of bulbs) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * 14;
        const [dx, dy] = proj(B.x + Math.cos(a) * r, B.y + Math.sin(a) * r, z0 + 8 + Math.random() * 40);
        this.spawn("dust", dx, dy, room);
      }
      this.nextDust = t + (doing === "dust" ? 0.08 : 0.22);
    }

    this.updateRoach(dt, doing);
    this.updateRat(dt);
    this.updateFalling(dt);
    this.updateLights(dt);
    // cuando él cambia de cuarto, la app mueve la vista para allá
    const room = !ch.level && !ch.onStairs ? (ch.y > 106 ? 2 : 1) : roomOf(ch); // (asomarse por la puerta no cuenta)
    if (room !== this.camRoom) {
      this.camRoom = room;
      this.onRoomChange?.(room);
    }
    // ¿qué cuarto estás mirando? (el centro de la pantalla) — mirando el de las escaleras,
    // la pared entre los dos se ve entera; mirando su cuarto (o todo), queda cortada para ver adentro
    const look = this.lookingAt();
    // las paredes de adelante se cortan bajito si miras el cuarto de atrás (y se levantan al mirar otro)
    for (const r of ROOM_IDS) {
      const tgt = occludes(r, look) ? 0 : 1;
      this.roomCam[r] += (tgt - this.roomCam[r]) * (1 - Math.exp(-4 * dt));
    }
    this.cam = this.roomCam[2];
    this.cam2 = this.roomCam[4];
    // subir o bajar de piso con la cámara: igual de suave
    if (this.camTarget != null && this.camLevel != null) {
      this.camLevel += (this.camTarget - this.camLevel) * (1 - Math.exp(-4 * dt));
      if (Math.abs(this.camTarget - this.camLevel) < 0.005) this.camLevel = this.camTarget;
    }
    this.updateBee(dt, doing);
    this.updateGift();
    this.bruise = Math.max(0, this.bruise - dt / 600); // sana en unos 10 minutos
    // el gesto que te quería hacer, cuando ya llegó a tu lado
    if (this.pendingAct && this.mode === "attend" && ch.arrived && !this.toss) {
      const a = this.pendingAct;
      this.pendingAct = null;
      if (a === "wave") this.wavingUntil = t + 2;
      if (a === "jump") (this.hopUntil = t + 1.3), this.env("whoosh", 0.3);
      if (a === "dance") this.danceUntil = t + 3.5;
    }
    const inMicro = this.activity === "micro" && ch.spot === "micro" && this.mode === "life";
    this.burn = inMicro ? Math.min(1, this.burn + dt / 45) : Math.max(0, this.burn - dt / 120);
    const cooking = inMicro && this.burn < 1;
    this.voice?.loop("micro", cooking || Boolean(this.meal?.inMicro));
    if (inMicro && this.burn >= 1 && this.wasCooking) this.env("beep"), (this.nextBeep = t + 25); // ¡listo!
    if (inMicro && this.burn >= 1 && t > (this.nextBeep || 0)) this.env("beep"), (this.nextBeep = t + 25); // recuerda que está listo
    this.wasCooking = cooking;
    if (!inMicro && this.burn > 0.2 && this.head.x > -100 && Math.random() < dt * this.burn * 2.5) {
      this.spawn("smoke", this.head.x + (Math.random() - 0.5) * 12, this.head.y);
    }
    if (!inMicro && this.burn > 0.4 && !ACTIVITIES[doing]?.sleep && Math.random() < dt * 0.15) this.sfx("cough");
    // sonidos del sótano
    if (t > (this.nextPipe ?? 30)) {
      // los tubos suenan de vez en cuando… y gotean justo cuando suenan
      const gurgle = Math.random() < 0.6;
      this.env(gurgle ? "gurgle" : "knock", 0.55);
      const src = DRIPS[Math.floor(Math.random() * DRIPS.length)];
      const n = gurgle ? 2 + Math.floor(Math.random() * 2) : 1;
      for (let i = 0; i < n; i++) setTimeout(() => this.drip(src), 150 + i * (250 + Math.random() * 300));
      this.nextPipe = t + (doing === "pipes" ? 8 + Math.random() * 7 : 90 + Math.random() * 90);
    }
    if (t > (this.nextTick ?? 40)) this.env("tick", 0.6), (this.nextTick = t + 60 + Math.random() * 60);
    if (t > (this.nextBzz ?? 8)) {
      this.env("bzz", this.bee.mode === "attack" ? 1.1 : 0.5);
      this.nextBzz = t + (this.bee.mode === "attack" ? 1.5 : 12 + Math.random() * 13);
    }
    // (la cucaracha camina en silencio)
    if ((doing === "draw" || doing === "draw_here" || (this.mode === "work" && ch.arrived)) && t > (this.nextScribble || 0)) {
      this.env("scribble");
      this.nextScribble = t + 6 + Math.random() * 6;
    }
    if (doing === "vr" && Math.random() < dt * 0.15) this.env("chirp");
    if (doing === "mirror") {
      const phase = Math.floor(t / 5) % 2;
      if (phase === 1 && this.mirrorPhase === 0) this.env("ting");
      this.mirrorPhase = phase;
    }
    if (Math.abs(this.lamp.av) > 1.2 && t > (this.nextCreak || 0)) this.env("creak"), (this.nextCreak = t + 0.7);
    // la bombilla colgando: péndulo que se va frenando
    for (const l of Object.values(this.lamps)) {
      l.av += (-16 * Math.sin(l.ang) - 0.9 * l.av) * dt;
      l.ang += l.av * dt;
    }
    // empujoncito visual (resorte que vuelve a su lugar)
    const nd = this.nudge;
    nd.vx += (-70 * nd.x - 9 * nd.vx) * dt;
    nd.vy += (-70 * nd.y - 9 * nd.vy) * dt;
    nd.x = clamp(nd.x + nd.vx * dt, -4, 4);
    nd.y = clamp(nd.y + nd.vy * dt, -3, 3);
    // empujón por el piso tras un golpe: se desliza y después vuelve caminando a lo suyo
    if (this.push && !this.toss) {
      const pu = this.push;
      const RR = ROOMS[roomOf(ch)];
      const rb = [RR.x0 + 5, RR.x1 - 5, RR.y0 + 5, RR.y1 - 5];
      ch.x = clamp(ch.x + pu.vx * dt, rb[0], rb[1]);
      ch.y = clamp(ch.y + pu.vy * dt, rb[2], rb[3]);
      const k = Math.exp(-7 * dt);
      pu.vx *= k;
      pu.vy *= k;
      if (Math.hypot(pu.vx, pu.vy) < 1.5) {
        this.push = null;
        const back = this.mode === "work" ? "drawing" : this.mode === "attend" ? "center" : ACTIVITIES[this.activity].spot;
        const sp = SPOTS[back];
        if (ch.arrived && Math.hypot(ch.x - sp.x, ch.y - sp.y) > 1.5) (ch.spot = null), this.goTo(back);
      }
    }
    // llorar a su cucaracha (cuando esté libre para ir a verla)
    if (this.pendingMourn && t > this.pendingMourn && !this.toss && this.mode !== "work" && !ACTIVITIES[this.activity]?.keep) {
      this.pendingMourn = 0;
      const r = this.roach;
      if (r.dead) {
        SPOTS.mourn.x = clamp(r.x - 5, 6, 90);
        SPOTS.mourn.y = clamp(r.y - 5, 6, 90);
        this.mode = "life";
        this.thinking = false;
        this.activity = "mourn";
        this.activityUntil = Infinity; // al llegar, se queda un rato
        ch.spot = null;
        this.goTo("mourn");
        this.quip("cry", true);
      }
    }
    this.updateFlicker(doing);
    // la cadena: dos pasos de física por cuadro para que no tiemble
    this.stepChain(dt / 2);
    this.stepChain(dt / 2);

    for (const p of this.particles) {
      p.life += dt;
      if (p.hold > 0) {
        p.hold -= dt;
        continue;
      }
      if (p.grav) p.vy += p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      // la gota llega al piso: salpica en el charquito
      if (p.type === "drip" && p.y >= p.floorY) {
        p.life = p.max;
        for (let i = 0; i < 3; i++) this.spawn("splash", p.x, p.floorY, p.room || 1);
      }
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
  }

  // Parpadeo de la bombilla: una racha corta de apagones y bajones, y vuelve.
  updateFlicker(doing) {
    const t = this.t;
    if (this.flicker && t > this.flicker.end) this.flicker = null;
    for (const r of ROOM_IDS) if (r > 1 && this[`flicker${r}`] && t > this[`flicker${r}`].end) this[`flicker${r}`] = null;
    if (this.flicker || t < this.nextFlicker) return;
    const [gmin, gmax] = this.flickerGap();
    this.nextFlicker = t + gmin + Math.random() * (gmax - gmin);
    if (this.lightLevel(1) === 0) return; // apagada: no parpadea
    this.startFlicker(doing);
  }

  startFlicker(doing, short = false, room = 1) {
    const t = this.t;
    this.env("crackle");
    const f = clamp((this.usage - 0.5) / 0.5, 0, 1); // cerca del límite: rachas más largas y más apagones
    const steps = [];
    let at = t;
    const n = short ? 2 + Math.floor(Math.random() * 3) : 3 + Math.floor(Math.random() * (5 + f * 5));
    for (let i = 0; i < n; i++) {
      const off = Math.random() < 0.5;
      steps.push({ from: at, to: at + 0.04 + Math.random() * 0.09, level: off ? 0 : 0.25 + Math.random() * 0.4 });
      at = steps[steps.length - 1].to + 0.04 + Math.random() * (i === 0 ? 0.25 : 0.12);
    }
    // a veces se apaga un poquito más largo antes de volver
    if (!short && Math.random() < 0.35 + f * 0.4) steps.push({ from: at, to: at + 0.3 + Math.random() * 0.3, level: 0 }), (at += 0.7);
    const key = room === 1 ? "flicker" : `flicker${room}`;
    this[key] = { steps, end: at };
    if (roomOf(this.ch) !== room) return;
    // si está despierto, mira la bombilla con curiosidad
    if (!ACTIVITIES[doing]?.sleep && !this.toss && Math.random() < 0.25) this.sfx("curious");
    if (!ACTIVITIES[doing]?.sleep && !this.toss && Math.random() < 0.6 - f * 0.4) this.emote = { name: "q", color: col("#ffd36b"), start: t + 0.3, until: t + 1.8 };
  }

  // Qué tan prendida está la bombilla ahora (1 = normal, 0 = apagada).
  // room 1: el sótano (tiene el interruptor); los otros cuartos tienen su luz siempre prendida
  // ¿Está apagada la luz de ese cuarto? (interruptor, se apagó sola, o sin energía)
  roomDark(room) {
    if (ROOMS[room]?.outdoor) return this.isNight() && !this.switchOn(room);
    if (!this.switchOn(room) || this.autoOff?.[room]) return true;
    if (room === 1) return this.offDuty && this.t >= this.lampOnUntil;
    return Boolean(this.offDuty);
  }

  switchOn(room) {
    return (room === 1 ? this.lightSwitch : this[`lightSwitch${room}`]) !== false;
  }

  // Luces que se apagan solas: en los cuartos donde él no está, después de un rato;
  // y de noche también la suya (entonces se duerme). De día, al entrar, se prende.
  updateLights(dt) {
    const t = this.t;
    const ch = this.ch;
    const here = roomOf(ch);
    const night = this.isNight();
    if (night && this.nightSince == null) this.nightSince = t;
    if (!night) this.nightSince = null;
    this.seenAt[here] = t;
    for (const r of ROOM_IDS) {
      if (ROOMS[r].outdoor) continue;
      if (r === here) {
        if (!night && this.autoOff[r]) (this.autoOff[r] = false), (this.litAt[r] = t);
        else if (night && !this.autoOff[r] && this.switchOn(r) && t - Math.max(this.litAt[r], this.nightSince, this.lastInteraction) > 90) {
          this.autoOff[r] = true;
          this.env("tick", 0.5);
        }
      } else if (!this.autoOff[r] && t - this.seenAt[r] > 60) this.autoOff[r] = true;
    }
    // a oscuras se duerme (después de unos segundos); con luz, se despierta
    if (this.mode !== "life" || this.toss || this.meal || this.gift || ACTIVITIES[this.activity]?.keep) return void (this.darkFor = 0);
    const dark = this.roomDark(here);
    this.darkFor = dark ? this.darkFor + dt : 0;
    const sleeping = ACTIVITIES[this.activity]?.sleep;
    if (dark && !sleeping && this.darkFor > 5) {
      this.activity = this.sleepActivity();
      this.activityUntil = Infinity;
      this.sleepVariant = { view: Math.random() < 0.5 ? "front" : "back", side: Math.random() < 0.5 ? 1 : -1 };
      ch.spot = null;
      this.goTo(ACTIVITIES[this.activity].spot);
    } else if (!dark && sleeping) {
      // se prendió la luz: se despierta
      this.activityUntil = 0;
      this.emote = { name: "q", color: col("#ffd36b"), start: t, until: t + 1.4 };
    }
  }

  isNight() {
    const h = this.hour();
    return h >= 23 || h < 7;
  }

  // Dónde dormir: en su esquina si puede llegar y está a oscuras; si no, ahí mismo
  sleepActivity() {
    const ch = this.ch;
    const here = roomOf(ch);
    const reach = this.reachableRooms();
    // de noche, en la cama grande (o en la de visitas) si puede llegar y está a oscuras
    if (reach.includes(9) && this.roomDark(9) && (here === 9 || here === 8 || this.isNight())) return "sleep_bed";
    if (reach.includes(12) && this.roomDark(12) && (here === 12 || this.isNight())) return "sleep_guest";
    if (this.reachableRooms().includes(1) && this.roomDark(1) && (here === 1 || here === 2)) return "sleep";
    if (here === 2 && !ch.onStairs) return "sleep2";
    SPOTS.bedHere.x = ch.x;
    SPOTS.bedHere.y = ch.y;
    SPOTS.bedHere.level = ch.level || 0;
    return "sleep_here";
  }

  lightLevel(room = 1) {
    if (ROOMS[room]?.outdoor) return this.isNight() ? 0.25 : 1; // el patio: el sol o la luna
    if (this.autoOff?.[room]) return 0;
    if (room !== 1 && !this.switchOn(room)) return 0;
    if (room === 1) {
      if (!this.lightSwitch) return 0;
      if (this.offDuty && this.t >= this.lampOnUntil) return 0;
    } else if (this.offDuty) return 0;
    const f = room === 1 ? this.flicker : this[`flicker${room}`];
    if (!f) return 1;
    const step = f.steps.find((s) => this.t >= s.from && this.t < s.to);
    return step ? step.level : 1;
  }

  // Una gota que se forma en la unión del tubo y cae al piso.
  drip(src) {
    const [sx, sy] = proj(src.x, src.y, src.z);
    const [, fy] = proj(src.x, src.y, 0);
    // primero se va formando colgada del tubo; después cae
    this.particles.push({ type: "drip", room: 1, x: sx, y: sy, vx: 0, vy: 0, grav: 220, life: 0, max: 3.5, seed: Math.random() * 10, floorY: fy, hold: 0.5 });
  }

  // Una abejita que vuela por el sótano. De vez en cuando le pica.
  updateBee(dt, doing) {
    const t = this.t;
    const be = this.bee;
    const ch = this.ch;
    const hidden = ACTIVITIES[this.activity]?.hidden && ch.spot === this.activity;
    const canSting = !this.toss && !hidden && !ACTIVITIES[doing]?.sleep && this.head.x > -100 && roomOf(ch) === (be.y > 96 ? 2 : 1);
    if (be.mode === "wander" && t > be.nextSting && canSting) be.mode = "attack";
    if (be.mode === "attack" && !canSting) (be.mode = "wander"), (be.nextSting = t + 30);
    if (be.mode === "attack") {
      be.via = null;
      // vuela a su cabeza
      [be.tx, be.ty, be.tz] = [ch.x, ch.y, (ch.z || 0) + 22];
      if (Math.hypot(be.x - be.tx, be.y - be.ty, be.z - be.tz) < 3) {
        be.mode = "flee";
        be.until = t + 3;
        be.nextSting = t + 120 + Math.random() * 180;
        this.lastSting = t;
        this.flinchUntil = t + 0.45;
        this.hurtUntil = t + 4;
        if (this.moodUntil !== Infinity) (this.mood = "sad"), (this.moodUntil = t + 4);
        for (let i = 0; i < 4; i++) this.spawn("star", this.head.x + 3, this.head.y + 4);
        this.quip("hurt", true);
        [be.tx, be.ty, be.tz] = [clamp(ch.x + (Math.random() - 0.5) * 60, 8, 88), clamp(ch.y + (Math.random() - 0.5) * 60, 8, 88), 50];
      }
    } else if (t > be.nextTarget || (be.mode === "flee" && t > be.until)) {
      be.mode = "wander";
      be.nextTarget = t + 2 + Math.random() * 3;
      const here = be.y > 96 ? 2 : 1;
      const room = this.doorOpen && Math.random() < 0.2 ? 3 - here : here;
      if (room !== here) {
        // pasa por la puerta (bajito) y sigue al otro cuarto
        be.via = room === 2 ? [{ x: 50, y: 92, z: 14 }, { x: 50, y: 102, z: 14 }] : [{ x: 50, y: 102, z: 14 }, { x: 50, y: 92, z: 14 }];
        be.nextTarget = t + 8;
      }
      [be.tx, be.ty, be.tz] = room === 2 ? [24 + Math.random() * 64, 104 + Math.random() * 80, 14 + Math.random() * 40] : [8 + Math.random() * 80, 8 + Math.random() * 80, 14 + Math.random() * 40];
    }
    // si va cruzando la puerta, primero pasa por ella
    const goal = be.via?.length ? be.via[0] : { x: be.tx, y: be.ty, z: be.tz };
    if (be.via?.length && Math.hypot(be.x - goal.x, be.y - goal.y, be.z - goal.z) < 2) be.via.shift();
    const dx = goal.x - be.x;
    const dy = goal.y - be.y;
    const dz = goal.z - be.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const sp = (be.mode === "attack" ? 34 : 16) * dt;
    const wig = Math.sin(t * 9) * 0.6;
    be.x += (dx / d) * Math.min(sp, d) + wig * 0.3;
    be.y += (dy / d) * Math.min(sp, d) - wig * 0.3;
    be.z += (dz / d) * Math.min(sp, d) + Math.sin(t * 13) * 0.4;
  }

  beeAt(cx, cy) {
    const be = this.bee;
    const [x, y] = this.toLow(cx, cy);
    const [bx, by] = proj(be.x, be.y, be.z);
    return Math.hypot(x - bx, y - by) < 5;
  }

  shooBee() {
    const be = this.bee;
    this.env("bzz", 1.6);
    be.mode = "flee";
    be.until = this.t + 2;
    be.via = null;
    [be.tx, be.ty, be.tz] = [clamp(be.x + (Math.random() - 0.5) * 60, 8, 88), clamp(be.y + (Math.random() - 0.5) * 60, be.y > 96 ? 104 : 8, be.y > 96 ? 184 : 88), 55];
  }

  drawBee(b) {
    if (this.viewFloor !== 0) return; // mirando otro piso, los cuartos de abajo no se ven
    const be = this.bee;
    b.skip = this.skipFor(be.y > 96 ? 2 : 1); // en el primer cuarto, la pared la tapa
    if (this.lightLevel(be.y > 96 ? 2 : 1) <= 0) return void (b.skip = null); // a oscuras no se ve
    this.drawBeeAt(b, be);
    b.skip = null;
  }

  drawBeeAt(b, be) {
    const [x, y] = proj(be.x, be.y, be.z);
    const [sx, sy] = proj(be.x, be.y, 0);
    b.dim(sx, sy, 0.25);
    const X = Math.round(x);
    const Y = Math.round(y);
    b.set(X - 1, Y, col("#ffcc2a")), b.set(X, Y, col("#1a1a1a")), b.set(X + 1, Y, col("#ffcc2a"));
    const flap = Math.floor(this.t * 30) % 2;
    b.set(X - flap, Y - 1, col("#ffffff")), b.set(X + 1 - flap, Y - 1, col("#dfefff"));
  }

  // La cucaracha camina despacio por el piso; si él juega con ella, se queda cerca.
  // Para los animales: un punto al azar en un cuarto, y cómo llegar ahí (por la puerta si es el otro cuarto)
  animalTarget(a, room) {
    const t = room === 2 ? { x: 24 + Math.random() * 64, y: 104 + Math.random() * 80 } : { x: 14 + Math.random() * 74, y: 18 + Math.random() * 70 };
    const from = a.y > 96 ? 2 : 1;
    a.path = from === room ? [] : from === 1 ? [{ ...DOOR_IN }, { ...DOOR_OUT }] : [{ ...DOOR_OUT }, { ...DOOR_IN }];
    a.path.push(t);
    [a.tx, a.ty] = [a.path[0].x, a.path[0].y];
  }

  // Camina por su cuarto, a veces se queda quieta; con la puerta abierta, a veces se cruza al otro.
  moveAnimal(a, dt, speed, pause) {
    a.frame += dt * 10;
    if (a.wait > 0) return void (a.wait -= dt);
    const dx = a.tx - a.x;
    const dy = a.ty - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.5) {
      if (a.path.length > 1) {
        a.path.shift();
        [a.tx, a.ty] = [a.path[0].x, a.path[0].y];
        return;
      }
      a.wait = pause();
      const here = a.y > 96 ? 2 : 1;
      this.animalTarget(a, this.doorOpen && Math.random() < 0.2 ? 3 - here : here);
      return;
    }
    const step = Math.min(dist, speed * dt);
    a.x += (dx / dist) * step;
    a.y += (dy / dist) * step;
    a.dir = dx - dy < 0 ? -1 : 1;
  }

  ratZ() {
    const r = this.rat;
    return baseZ(r) + (r.climb || 0);
  }

  ratAt(cx, cy) {
    const r = this.rat;
    if (ROOMS[roomOf(r)].level !== this.viewFloor || this.behindWall(cx, cy, roomOf(r))) return false;
    const [x, y] = this.toLow(cx, cy);
    const [rx, ry] = proj(r.x, r.y, this.ratZ());
    return Math.hypot(x - rx, y - (ry - 1)) < 5;
  }

  // Camino de la rata de un cuarto a otro (por la puerta o por la escalera)
  ratRoute(from, to) {
    const R12 = [{ ...DOOR_IN, level: 0 }, { ...DOOR_OUT, level: 0 }];
    const R21 = [{ ...DOOR_OUT, level: 0 }, { ...DOOR_IN, level: 0 }];
    const R23 = [{ ...ST_APPROACH, level: 0 }, { ...ST_FOOT, level: 0, stairs: true }, { ...ST_TOP, level: 0, stairs: true }, { ...LIV_IN, level: 1 }, { ...ST_IN, level: 1 }];
    const R32 = [{ ...ST_IN, level: 1 }, { ...LIV_IN, level: 1 }, { ...ST_TOP, level: 0, stairs: true }, { ...ST_FOOT, level: 0, stairs: true }, { ...ST_APPROACH, level: 0 }];
    const legs = { "1,2": R12, "2,1": R21, "2,3": R23, "3,2": R32, "1,3": [...R12, ...R23], "3,1": [...R32, ...R21] };
    return from === to ? [] : legs[`${from},${to}`];
  }

  ratRoomPoint(room) {
    if (room === 2) return { x: 24 + Math.random() * 64, y: 104 + Math.random() * 80, level: 0 };
    return { x: 14 + Math.random() * 74, y: 18 + Math.random() * 70, level: room === 3 ? 1 : 0 };
  }

  // Avanza por su camino; true cuando llegó
  ratMove(dt, speed) {
    const r = this.rat;
    const p = r.path[0];
    if (!p) return true;
    if (p.level === 1) (r.level = 1), (r.onStairs = false);
    else if (p.stairs) (r.level = 0), (r.onStairs = true);
    else if (!r.onStairs || p.y > 180) (r.level = 0), (r.onStairs = false);
    const dx = p.x - r.x;
    const dy = p.y - r.y;
    const dist = Math.hypot(dx, dy);
    r.frame += dt * 10;
    if (dist < 0.5) {
      r.path.shift();
      if (!p.stairs && p.level === 0 && p.y > 180) r.onStairs = false;
      return !r.path.length;
    }
    const step = Math.min(dist, speed * dt);
    r.x += (dx / dist) * step;
    r.y += (dy / dist) * step;
    r.dir = dx - dy < 0 ? -1 : 1;
    return false;
  }

  // La tocas: chilla y se va a esconder detrás de algo (o detrás de él, si está cerca)
  scareRat() {
    const r = this.rat;
    this.env("squeak");
    if (r.carry) {
      // suelta lo que llevaba
      this.dropItem(r.carry, { x: r.x, y: r.y, level: r.level, onStairs: r.onStairs }, r.climb || 0);
      r.carry = null;
    }
    if (r.job?.sl && r.job.phase !== "hide") r.job.sl = null;
    const spot = this.ratHideSpot();
    r.job = { phase: "hide", by: spot.by };
    r.path = [spot];
    r.wait = 0;
    this.lastInteraction = this.t;
  }

  ratHideSpot() {
    const r = this.rat;
    const ch = this.ch;
    const room = roomOf(r);
    // él está cerca: se esconde detrás de él (del lado de la pared)
    if (roomOf(ch) === room && !this.toss && this.head.x > -100 && Math.hypot(ch.x - r.x, ch.y - r.y) < 32) {
      return { x: clamp(ch.x - 4, 4, 92), y: clamp(ch.y - 4, room === 2 ? 100 : 4, room === 2 ? 188 : 92), level: room === 3 ? 1 : 0, by: "goblin" };
    }
    const B = this.box;
    const spots = {
      1: [{ x: 37, y: 13 }, { x: 5, y: 55 }], // detrás del balde, bajo la mesita del microondas
      2: [{ x: 76, y: 101 }, { x: 72, y: 120 }, { x: 74, y: 131 }], // detrás de los barriles y las cajas
      3: [{ x: 81, y: 81 }, { x: B.x + B.w / 2 - 3, y: B.y + B.d / 2 - 3 }], // detrás del saco de harina o de la caja
    }[room];
    const s2 = spots[Math.floor(Math.random() * spots.length)];
    return { x: clamp(s2.x, 3, 93), y: s2.y, level: room === 3 ? 1 : 0 };
  }

  // Busca algo que comer: lo que hay en el piso, o (en la despensa) trepa a las repisas
  ratForage() {
    const r = this.rat;
    const room = roomOf(r);
    const floor = this.loose.filter((it) => roomOf(it) === room && !it.fz);
    const shelf = room === 3 ? this.slots.filter((sl) => sl.full) : [];
    if (!floor.length && !shelf.length) return false;
    if (floor.length && (!shelf.length || Math.random() < 0.5)) {
      const it = floor[Math.floor(Math.random() * floor.length)];
      r.job = { phase: "go", it };
      r.path = [{ x: clamp(it.x + 2, 3, 93), y: it.y + 1, level: it.level }];
    } else {
      const sl = shelf[Math.floor(Math.random() * shelf.length)];
      r.job = { phase: "go", sl };
      r.path = [sl.wall === "x" ? { x: 4.5, y: sl.a, level: 1 } : { x: sl.a, y: 4.5, level: 1 }];
    }
    return true;
  }

  ratDone() {
    const r = this.rat;
    r.job = null;
    r.climb = 0;
    r.path = [];
    r.wait = 1 + Math.random() * 2;
    r.nextForage = this.t + 25 + Math.random() * 35;
  }

  // Sin querer bota algo de al lado al piso
  ratKnock(sl) {
    const n = this.slots.find((q) => q.full && q !== sl && q.wall === sl.wall && q.level === sl.level && Math.abs(q.a - sl.a) < 5);
    if (!n) return;
    n.full = false;
    const at = n.wall === "x" ? { x: 8 + Math.random() * 5, y: n.a, level: 1 } : { x: n.a, y: 8 + Math.random() * 5, level: 1 };
    this.loose.push({ kind: n.kind, color: n.color, open: false, x: at.x, y: at.y, level: 1, fz: n.z + 4, vz: 10 });
    this.env("squeak", 0.5);
  }

  ratCrumbs(n = 1) {
    const r = this.rat;
    const [x, y] = proj(r.x, r.y, this.ratZ());
    for (let i = 0; i < n; i++) this.spawn("crumb", x + r.dir * 4, y - 2, roomOf(r));
  }

  updateRat(dt) {
    const r = this.rat;
    const t = this.t;
    if (r.job) return this.ratJob(dt);
    if (r.wait > 0) {
      r.wait -= dt;
      if (Math.random() < dt * 0.4) r.sniff = t + 0.4; // a veces olfatea quieta
      return;
    }
    if (!this.ratMove(dt, 12)) return;
    // llegó: se queda un rato y elige otro lugar (o busca comida, o se cambia de cuarto si la puerta está abierta)
    r.wait = 0.8 + Math.random() * 3;
    if (t > (r.nextForage || 15) && Math.random() < 0.5 && this.ratForage()) return void (r.wait = 0);
    const here = roomOf(r);
    const nb = [];
    if (this.doorOpen && here !== 3) nb.push(3 - here);
    if (this.door2Open && this.doorIsOpen(5) && here !== 1) nb.push(here === 2 ? 3 : 2); // por la sala
    const to = nb.length && Math.random() < 0.25 ? nb[Math.floor(Math.random() * nb.length)] : here;
    r.path = [...this.ratRoute(here, to), this.ratRoomPoint(to)];
  }

  ratJob(dt) {
    const r = this.rat;
    const j = r.job;
    const t = this.t;
    const has = () => (j.sl ? j.sl.full : this.loose.includes(j.it));
    if (Math.random() < dt * 0.6) r.sniff = t + 0.3;
    if (j.phase === "go") {
      if (!this.ratMove(dt, 14)) return;
      if (!has()) return this.ratDone(); // ya no está
      if (j.sl) j.phase = "up";
      else Object.assign(j, { phase: "nibble", until: t + 1.5 + Math.random() * 2 });
    } else if (j.phase === "up") {
      // trepa por la pared hasta la repisa
      r.climb = Math.min(j.sl.z + 1, (r.climb || 0) + 22 * dt);
      r.frame += dt * 14;
      if (r.climb >= j.sl.z + 1) {
        Object.assign(j, { phase: "nibble", until: t + 1.5 + Math.random() * 2 });
        if (Math.random() < 0.35) this.ratKnock(j.sl);
      }
    } else if (j.phase === "nibble") {
      if (!has()) return j.sl ? (j.phase = "down") : this.ratDone();
      if (Math.random() < dt * 3) this.ratCrumbs();
      if (t < j.until) return;
      if (Math.random() < 0.5) Object.assign(j, { phase: "eat", until: t + 4 + Math.random() * 3 }); // se lo come ahí mismo
      else {
        // se lo lleva
        const src = j.sl || j.it;
        r.carry = { kind: src.kind, color: src.color, open: false };
        if (j.sl) j.sl.full = false;
        else this.loose = this.loose.filter((q) => q !== j.it);
        this.env("clink", 0.3);
        j.phase = j.sl ? "down" : "run";
        if (!j.sl) r.path = [this.ratHideSpot()];
      }
    } else if (j.phase === "eat") {
      if (!has()) return j.sl ? (j.phase = "down") : this.ratDone();
      if (Math.random() < dt * 4) this.ratCrumbs();
      if (t > (r.nextMunch || 0)) (r.nextMunch = t + 1.4), this.env("munch", 0.25);
      if (t < j.until) return;
      if (j.sl) (j.sl.full = false), (j.phase = "down");
      else (this.loose = this.loose.filter((q) => q !== j.it)), this.ratDone();
    } else if (j.phase === "down") {
      r.climb = Math.max(0, (r.climb || 0) - 30 * dt);
      r.frame += dt * 14;
      if (r.climb > 0) return;
      if (!r.carry) return this.ratDone();
      j.phase = "run";
      const spot = this.ratHideSpot();
      r.path = [spot.by === "goblin" ? { x: 81, y: 81, level: 1 } : spot];
    } else if (j.phase === "run") {
      if (this.ratMove(dt, 20)) Object.assign(j, { phase: "hidden", until: t + 5 + Math.random() * 3, eating: true });
    } else if (j.phase === "hide") {
      // asustada: baja de un salto si estaba arriba y corre a esconderse
      if (r.climb > 0) return void (r.climb = Math.max(0, r.climb - 80 * dt));
      if (this.ratMove(dt, 32)) Object.assign(j, { phase: "hidden", until: t + 4 + Math.random() * 3 });
    } else if (j.phase === "hidden") {
      if (j.eating) {
        if (Math.random() < dt * 3) this.ratCrumbs();
        if (t > (r.nextMunch || 0)) (r.nextMunch = t + 1.4), this.env("munch", 0.2);
      }
      if (t > j.until) (r.carry = null), this.ratDone();
    }
  }

  drawRat(b) {
    b.zref = proj(this.rat.x, this.rat.y, 0)[1];
    try {
      return this.drawRatPx(b);
    } finally {
      b.zref = null;
    }
  }

  drawRatPx(b) {
    const r = this.rat;
    const z = this.ratZ();
    const [x, y] = proj(r.x, r.y, z);
    const X = Math.round(x);
    const Y = Math.round(y);
    if (r.climb > 0.5) {
      // trepando por la pared: de pie, con la cola colgando
      const [, fy] = proj(r.x, r.y, z - r.climb);
      for (let k = -2; k <= 2; k++) b.dim(X + k, fy, 0.25);
      const fur = col("#6a5a4e");
      const up = Math.floor(r.frame) % 2;
      for (let k = 1; k <= 6; k++) b.set(X, Y - k, fur), b.set(X + 1, Y - k, k > 1 && k < 6 ? col("#4a3e36") : fur);
      b.set(X - 1, Y - 6 + up, col("#4a3e36")), b.set(X + 2, Y - 5 - up, col("#4a3e36")); // patitas agarradas
      b.set(X, Y - 7, col("#d99a9a")), b.set(X + 1, Y - 8, col("#111111")); // oreja y ojo
      for (let k = 0; k <= 3; k++) b.set(X + (k > 1 ? 1 : 0), Y + k, col("#c99a8a")); // cola
      if (r.carry) b.set(X + 2, Y - 7, col(r.carry.color)), b.set(X + 2, Y - 8, col("#cfd4d8"));
      return;
    }
    const d = r.dir;
    const fur = col("#6a5a4e");
    const dark = col("#4a3e36");
    const run = Math.floor(r.frame) % 2;
    // cuerpo, cabeza, oreja, ojo, nariz y cola larga
    for (let i = -3; i <= 2; i++) b.set(X + i * d, Y - 1, fur), b.set(X + i * d, Y - 2, i > -3 && i < 2 ? dark : fur);
    b.set(X + 3 * d, Y - 1, fur), b.set(X + 4 * d, Y - 1, fur), b.set(X + 3 * d, Y - 2, fur);
    b.set(X + 2 * d, Y - 3, col("#d99a9a")); // oreja
    b.set(X + 4 * d, Y - 2, col("#111111")); // ojo
    b.set(X + 5 * d, Y - 1 - (this.t < (r.sniff || 0) && Math.floor(this.t * 20) % 2 ? 1 : 0), col("#d99a9a")); // nariz que olfatea
    for (let i = 4; i <= 8; i++) b.set(X - i * d, Y - 1 + (i > 6 ? 1 : 0), col("#c99a8a")); // cola
    b.set(X - 1 * d + (run ? 1 : 0), Y, dark), b.set(X + 2 * d - (run ? 1 : 0), Y, dark); // patitas
    if (r.carry) {
      // lo que se lleva, en la boca
      const c = col(r.carry.color);
      b.set(X + 6 * d, Y - 1, c), b.set(X + 6 * d, Y - 2, c), b.set(X + 7 * d, Y - 1, c), b.set(X + 7 * d, Y - 2, col("#cfd4d8"));
    }
  }

  roachAt(cx, cy) {
    const r = this.roach;
    if (r.dead) return false;
    const [x, y] = this.toLow(cx, cy);
    const [rx, ry] = proj(r.x, r.y, 0);
    return Math.hypot(x - rx, y - (ry - 1)) < 5;
  }

  squashRoach() {
    const t = this.t;
    const r = this.roach;
    r.dead = t;
    r.respawnAt = t + 150 + Math.random() * 90; // unos minutos después llega otra
    navigator.vibrate?.(25);
    this.sfx("squash");
    this.lastSquash = t;
    this.pendingMourn = t + 0.8; // la ve y va a llorarla
    this.lastInteraction = t;
  }

  updateRoach(dt, doing) {
    const r = this.roach;
    if (r.dead) {
      if (this.t < r.respawnAt) return;
      // sale una cucaracha nueva de debajo del radiador y se queda en su lugar
      Object.assign(r, { dead: null, x: 74, y: 3, tx: 68, ty: 22, wait: 0, frame: 0, dir: -1, path: [{ x: 68, y: 22 }] });
      this.lastNewRoach = this.t;
      if (this.mode === "life" && !ACTIVITIES[this.activity]?.sleep && !ACTIVITIES[this.activity]?.hidden) {
        this.emote = { name: "heart", color: col("#ff6b8a"), start: this.t, until: this.t + 2 };
        this.quip("happy");
      }
      return;
    }
    const near = doing === "roach" && r.y <= 96;
    if (!near) return this.moveAnimal(r, dt, 5, () => 1 + Math.random() * 4);
    r.frame += dt * 10;
    if (r.wait > 0) {
      r.wait -= dt;
      return;
    }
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

  spawn(type, x, y, room = this.ch ? roomOf(this.ch) : 1) {
    const p = { type, x, y, room, life: 0, vx: 0, vy: 0, max: 1, seed: Math.random() * 10 };
    if (type === "drip") Object.assign(p, { vy: 20, grav: 200, max: 0.25, floorY: y + 8, hold: 0 });
    if (type === "crumb") Object.assign(p, { vx: (Math.random() - 0.5) * 10, vy: -6 - Math.random() * 6, max: 0.6, grav: 90 });
    if (type === "heart") Object.assign(p, { vx: (Math.random() - 0.5) * 10, vy: -14 - Math.random() * 6, max: 1.6 });
    if (type === "dust") Object.assign(p, { vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, max: 3.5 });
    if (type === "z") Object.assign(p, { vx: -3 - Math.random() * 3, vy: -8, max: 2 });
    if (type === "sound") Object.assign(p, { vx: 6, vy: -2, max: 1.2 });
    if (type === "splash") Object.assign(p, { vx: (Math.random() - 0.5) * 18, vy: -10 - Math.random() * 8, max: 0.3, grav: 90 });
    if (type === "smoke") Object.assign(p, { vx: (Math.random() - 0.5) * 4, vy: -7, max: 1.6 });
    if (type === "spark2") Object.assign(p, { vx: (Math.random() - 0.5) * 50, vy: -20 - Math.random() * 25, max: 0.7, grav: 120 });
    if (type === "bubble") Object.assign(p, { vx: 0, vy: -10, max: 1.4 });
    if (type === "tear") Object.assign(p, { vx: (Math.random() - 0.5) * 6, vy: 14, max: 0.6 });
    if (type === "puff") Object.assign(p, { vx: (Math.random() - 0.5) * 30, vy: -4 - Math.random() * 6, max: 0.4 });
    if (type === "star") {
      const a = Math.random() * Math.PI * 2;
      Object.assign(p, { vx: Math.cos(a) * 30, vy: Math.sin(a) * 22 - 8, max: 0.45 });
    }
    if (type === "spark") Object.assign(p, { vx: (Math.random() - 0.5) * 10, vy: -6, max: 0.6 });
    this.particles.push(p);
    return p;
  }

  // Qué cuarto queda al centro de la pantalla.
  lookingAt() {
    // el centro de la zona donde está el dibujo (sin contar los márgenes de los botones)
    const par = this.canvas.parentElement;
    const st = par.getBoundingClientRect();
    const cs = getComputedStyle(par);
    const pl = parseFloat(cs.paddingLeft) || 0;
    const pt = parseFloat(cs.paddingTop) || 0;
    const cx = st.left + pl + (st.width - pl - (parseFloat(cs.paddingRight) || 0)) / 2;
    const cy = st.top + pt + (st.height - pt - (parseFloat(cs.paddingBottom) || 0)) / 2;
    const [lx, ly] = this.toLow(cx, cy);
    if (!this.zoomed) {
      // viendo todo: el piso donde está él; abajo, la pared del medio queda cortada
      const r = this.ch ? roomOf(this.ch) : 1;
      if (ROOMS[r].level >= 1) return r;
      const u = lx - OX;
      const w = 2 * (ly - OY + 20);
      return (w - u) / 2 > 100 ? 2 : 1;
    }
    // acercado: el cuarto cuyo centro está más cerca del centro de la pantalla
    let best = 1;
    let bd = Infinity;
    for (const r of ROOM_IDS) {
      const [rx, ry] = this.roomCenter(r);
      const d = Math.hypot(lx - rx, ly - ry);
      if (d < bd) (bd = d), (best = r);
    }
    return best;
  }

  // Centro de un cuarto en el lienzo (para que la app acerque la vista ahí).
  roomCenter(room) {
    const R = ROOMS[room] || ROOMS[1];
    return proj((R.x0 + R.x1) / 2, (R.y0 + R.y1) / 2, R.level * UP + 22);
  }

  // Un lugar cualquiera del cuarto (para pasear, no siempre al medio), lejos de los muebles grandes
  randomPoint(room) {
    const R = ROOMS[room] || ROOMS[1];
    const avoid = AVOID[room] || [];
    for (let k = 0; k < 30; k++) {
      const p = { x: R.x0 + 14 + Math.random() * (R.x1 - R.x0 - 26), y: R.y0 + 14 + Math.random() * (R.y1 - R.y0 - 26), level: R.level };
      if (avoid.some((q) => p.x > q.x0 - 4 && p.x < q.x1 + 4 && p.y > q.y0 - 4 && p.y < q.y1 + 6)) continue;
      return p;
    }
    return { x: (R.x0 + R.x1) / 2, y: R.y1 - 14, level: R.level };
  }


  // Altura del piso en un punto: la despensa arriba, los peldaños de la escalera o el piso de abajo.
  floorAt(x, y, level) {
    if (level) return level * UP;
    if (x < 19 && y > 96 && y < 104) return UP; // el descanso de arriba
    if (x < 19 && y >= 104 && y <= 189) return stairZ(y);
    return 0;
  }

  // Coordenadas de la pantalla → píxeles de la escena (sirve también con zoom).
  toLow(cx, cy) {
    const rect = this.canvas.getBoundingClientRect();
    return [((cx - rect.left) / rect.width) * LW, ((cy - rect.top) / rect.height) * LH];
  }

  // ¿Ahí hay una pared (o algo del cuarto de adelante) tapando lo del primer cuarto?
  behindWall(cx, cy, room) {
    const sk = this.skipFor(room);
    const [x, y] = this.toLow(cx, cy);
    const X = Math.floor(x);
    const Y = Math.floor(y);
    return X >= 0 && Y >= 0 && X < LW && Y < LH && Boolean(sk[this.buf.mask[Y * LW + X]]);
  }

  // Qué cuartos están delante de este (en el mismo piso): sus pixeles tapan lo de este cuarto
  skipFor(room) {
    this.skipCache ||= {};
    if (this.skipCache[room]) return this.skipCache[room];
    const R = ROOMS[room] || ROOMS[1];
    const sk = new Uint8Array(32);
    for (const o of ROOM_IDS) {
      const q = ROOMS[o];
      if (o === room || q.level !== R.level) continue;
      if (q.x0 >= R.x1 || q.y0 >= R.y1) sk[o === 1 ? 0 : o] = 1;
    }
    return (this.skipCache[room] = sk);
  }

  // Las ampolletas que se ven en un piso
  bulbRooms(f = this.viewFloor) {
    return ROOM_IDS.filter((r) => ROOMS[r].level === f && !ROOMS[r].outdoor);
  }

  hitTest(cx, cy, pad = 0) {
    if (ACTIVITIES[this.activity]?.hidden && this.ch.spot === this.activity && this.mode === "life") return false;
    if (this.behindWall(cx, cy, roomOf(this.ch))) return false;
    const [x, y] = this.toLow(cx, cy);
    const h = this.head;
    return Math.abs(x - h.x) < 14 + pad && y > h.y - 4 - pad && y < h.foot + 3 + pad;
  }

  // ¿Este dedo está tocando algo de la escena? (para que el zoom no mueva la vista mientras tanto)
  ownsPointer(id) {
    const p = this.touches.get(id);
    return Boolean(p && (p.on || p.chain || p.lamp || p.micro || p.roach || p.padlock || p.collarEnd || p.door || p.lightSw || p.rat || p.bee || p.food || p.wardrobe || p.grabbed));
  }

  listenTouches(canvas) {
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const multi = this.touches.size > 0;
      const cx = e.clientX;
      const cy = e.clientY;
      const low = this.viewFloor === 0; // mirando otro piso, lo del sótano no se ve ni se toca
      const lightSw = this.switchAt(cx, cy);
      const padlock = low && !lightSw && this.padlockAt(cx, cy);
      const lamp = !padlock && !lightSw && this.lampAt(cx, cy);
      const micro = low && !lamp && this.activity === "micro" && this.ch.spot === "micro" && this.microAt(...this.toLow(cx, cy));
      const collarEnd = low && !padlock && !lamp && !micro && this.collarAt(cx, cy);
      const food = !lamp && !lightSw && !micro && !collarEnd && this.foodAt(cx, cy);
      const on = !lamp && !micro && !collarEnd && !food?.loose && this.hitTest(cx, cy);
      const roach = low && !lamp && !micro && !on && !food && this.roachAt(cx, cy);
      const rat = low && !lamp && !micro && !on && !food && !roach && this.ratAt(cx, cy);
      const bee = !lamp && !micro && !on && !roach && !rat && this.beeAt(cx, cy);
      const door = !lamp && !micro && !on && !food && !roach && !rat && !bee && !padlock && !collarEnd && this.doorAt(cx, cy);
      const wardrobe = !lamp && !on && !door && !lightSw && this.wardrobeAt(cx, cy);
      const empty = !lamp && !micro && !on && !food && !roach && !rat && !bee && !padlock && !collarEnd && !door && !lightSw && !wardrobe && !(low && this.canGrabChain() && this.chainAt(cx, cy) >= 0);
      const p = { x: cx, y: cy, x0: cx, y0: cy, t0: performance.now(), moved: false, on: on && !padlock && !lightSw, lamp, micro, roach, padlock, collarEnd, door, lightSw, empty, rat, bee, wardrobe, food: on ? null : food, multi, grabbed: false };
      this.touches.set(e.pointerId, p);
      if (multi) {
        // dos dedos = zoom: si lo tenías tomado, lo suelta
        for (const q of this.touches.values()) {
          q.multi = true;
          clearTimeout(q.timer);
          if (q.grabbed) (q.grabbed = false), this.release(true);
          if (q.chain) (q.chain = false), this.releaseChain();
        }
      } else if (p.collarEnd) {
        this.dragCollar(cx, cy, true);
      } else if (p.lamp || p.micro || p.roach || p.padlock || p.door || p.lightSw || p.rat || p.bee || p.food || p.wardrobe) {
        // se resuelve al levantar el dedo
      } else if (!p.on && low && this.canGrabChain()) {
        // tocar la cadena: la tomas con el dedo y él queda colgando de la cadena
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
      if (p.collarEnd) return this.dragCollar(e.clientX, e.clientY);
      if (!p.moved && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 6) (p.moved = true), clearTimeout(p.timer);
      if (p.food) return p.moved && (p.food.box || p.food.loose) && this.dragFood(p, e.clientX, e.clientY); // la caja o una lata, con el dedo
      if (p.empty) return; // arrastrar en lo vacío mueve la vista (lo hace el zoom)
      if (p.moved && p.on && this.hitTest(e.clientX, e.clientY, 4)) this.pet(d, e.clientX - (p.px ?? e.clientX), e.clientY - (p.py ?? e.clientY));
      p.px = e.clientX;
      p.py = e.clientY;
    });
    const lift = (e) => {
      const p = this.touches.get(e.pointerId);
      if (!p) return;
      this.touches.delete(e.pointerId);
      clearTimeout(p.timer);
      if (p.grabbed) return this.release(e.type !== "pointerup");
      if (p.chain) return this.releaseChain();
      if (p.collarEnd) return (this.endGrip = null);
      const quick = e.type === "pointerup" && !p.moved && !p.multi && performance.now() - p.t0 < 350;
      if (p.food && p.moved && !p.multi) return this.dropFood(p, e.clientX, e.clientY);
      if (quick && p.food?.slot) return this.restock(p.food.slot);
      if (quick && p.food?.loose) return this.openLoose(p.food.loose);
      if (quick && p.lightSw) return this.flipSwitch(p.lightSw);
      if (quick && p.rat) return this.scareRat();
      if (quick && p.bee) return this.shooBee();
      if (quick && p.padlock) return this.unlock();
      if (quick && p.door) return this.toggleDoor(p.door);
      if (quick && p.wardrobe) {
        // se abre el ropero y la app muestra la ropa
        this.wardrobeOpenUntil = this.t + 1e9;
        this.env("creak", 1);
        return this.onWardrobe?.();
      }
      if (quick && p.lamp) return this.touchLamp(e.clientX, e.clientY, p.lamp);
      if (quick && p.micro) return this.exitMicro();
      if (quick && p.roach) return this.squashRoach();
      if (quick && p.on && this.activity === "vr" && this.ch.spot === "vr" && this.mode === "life") return this.freeVR();
      if (quick && p.on) this.hit(e.clientX, e.clientY);
      else if (quick && p.empty) this.tapFloor(e.clientX, e.clientY);
    };
    canvas.addEventListener("pointerup", lift);
    canvas.addEventListener("pointercancel", lift);
    canvas.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && lift(e));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault()); // mantener presionado no abre menús
  }

  // ---------- Colgarlo de la cadena ----------

  canGrabChain() {
    if (!this.chain || this.free) return false;
    if (this.mode === "life" && ACTIVITIES[this.activity]?.keep) return false; // en el microondas o amarrado
    return !this.toss || ["down", "soft", "shake"].includes(this.toss.phase);
  }

  // Qué eslabón está bajo el dedo (-1 si ninguno).
  chainAt(cx, cy) {
    if (!this.chain) return -1;
    const [x, y] = this.toLow(cx, cy);
    // cerca de cualquier tramo de la cadena (no solo de los eslabones): el más cercano
    const pts = this.chain.map((q) => proj(q.x, q.y, q.z));
    let best = -1;
    let bestD = 6;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      const L2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
      const k = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L2, 0, 1);
      const d = Math.hypot(ax + (bx - ax) * k - x, ay + (by - ay) * k - y);
      if (d < bestD) (bestD = d), (best = clamp(Math.round(i + k), 1, pts.length - 3));
    }
    return best;
  }


  grabChain(i, cx, cy) {
    const ch = this.ch;
    const q = this.chain[i];
    const seg = (CHAIN_LEN + 4) / CHAIN_LINKS;
    const P = this.tieWorld();
    Object.assign(ch, { seat: null, sitT: 0, path: [], arrived: true, moving: false, view: "front", mirror: false });
    this.toss = {
      phase: "chain",
      gi0: i, // eslabón que tomaste
      gi: i, // hasta dónde has recogido: todo lo de entremedio queda en tu mano
      S: q.x + q.y,
      lenA: i * seg, // cadena entre el radiador y donde la tomaste
      lenB0: (CHAIN_LINKS - i) * seg, // cadena entre donde la tomaste y su collar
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
    // entre tus dedos (tomas un eslabón más cerca de su collar) y tu mano la sigue llevando.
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
      ts.lenB = Math.min(ts.lenB, ts.lenB0);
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
    ch.x = P.x;
    ch.y = P.y;
    ch.z = Math.max(0, P.z - NECK);
    this.toss = { phase: "air", vx: ts.v.x, vy: ts.v.y, vz: ts.v.z, ang: this.dispAng || 0, spin: (Math.random() - 0.5) * 4, maxImpact: 0, squash: 0, said: true };
    this.lastToss = this.t;
  }

  // Colgando de la cadena (agarrado de ella con las dos manos): un péndulo desde tu dedo.
  updateChainHang(dt) {
    const ts = this.toss;
    const ch = this.ch;
    const G = ts.grip;
    const P = ts.p;
    const v = ts.v;
    // al levantar la mano vas recogiendo cadena: él queda colgando más o menos a esta distancia
    const seg = (CHAIN_LEN + 4) / CHAIN_LINKS;
    // La cadena entre tu mano y él: si te acercas, recoges lo que queda flojo (nunca de golpe);
    // si te alejas o subes la mano, lo jala.
    const now = Math.hypot(P.x - G.x, P.y - G.y, P.z - G.z);
    ts.lenB = Math.min(ts.lenB, ts.lenB0, Math.max(8, now));
    const links = clamp(Math.round(ts.lenB / seg), 2, CHAIN_LINKS - ts.gi0);
    ts.gi = CHAIN_LINKS - links;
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
    // piso y paredes: si toca el piso con los pies, lo arrastras
    if (P.z < NECK) {
      P.z = NECK;
      if (v.z < 0) v.z = 0;
      v.x *= 0.85;
      v.y *= 0.85;
    }
    for (const k of ["x", "y"]) if (P[k] < 4 || P[k] > 92) (P[k] = clamp(P[k], 4, 92)), (v[k] *= -0.3);
    ch.x = P.x;
    ch.y = P.y;
    ch.z = P.z - NECK;
    if (!ts.said && P.z > NECK + 6) {
      ts.said = true;
      this.quip("wee", true);
    }
  }

  // ---------- Tomarlo, arrastrarlo y lanzarlo ----------

  grab(cx, cy) {
    const ch = this.ch;
    // si lo sacas del radiador tomándolo, ya no vuelve ahí solo
    if (this.placed) this.leavePlaced();
    const [lx, ly] = this.toLow(cx, cy);
    const base = baseZ(ch) + (ch.boost || 0);
    const z = this.toss ? ch.z : base + (ch.seat ? ch.seat.z * ease(ch.sitT) : 0);
    const [fx, fy] = proj(ch.x, ch.y, z);
    const ang = this.toss ? clamp(wrapAngle(this.dispAng || 0), -1.4, 1.4) : 0;
    Object.assign(ch, { seat: null, sitT: 0, path: [], arrived: true, moving: false, view: "front", mirror: false, z });
    this.toss = {
      base, // la altura del piso donde estaba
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
    this.quip("surprise");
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

  // Rectángulo de un objeto en la pantalla (para saber si lo sueltas encima).
  boxScreen(x0, x1, y0, y1, z0, z1) {
    const pts = [];
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) pts.push(proj(x, y, z));
    return [Math.min(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[1]))];
  }

  microAt(lx, ly) {
    const [x0, x1, y0, y1] = this.boxScreen(MICRO.x0, MICRO.x1, MICRO.y0, MICRO.y1, MICRO.z0, MICRO.z1);
    return lx > x0 - 2 && lx < x1 + 2 && ly > y0 - 2 && ly < y1 + 2;
  }

  radiatorAt(lx, ly) {
    const [x0, x1, y0, y1] = this.boxScreen(62, 87, 0, 5, 0, 31);
    return lx > x0 && lx < x1 && ly > y0 && ly < y1;
  }

  // Lo dejas dentro del microondas (apagado): él cree que es un ascensor.
  enterMicro() {
    const ch = this.ch;
    this.burn = Math.min(1, this.burn + 0.12); // cada vez sale un poco más tostado
    this.env("clunk");
    this.nextBeep = 0;
    this.toss = null;
    this.mode = "life";
    this.activity = "micro";
    this.placed = "micro"; // solo tú lo puedes meter ahí
    this.activityUntil = Infinity;
    Object.assign(ch, { x: SPOTS.micro.x, y: SPOTS.micro.y, z: 0, spot: "micro", path: [], arrived: true, seat: null, moving: false });
    this.quip("curious", true);
    this.lastInteraction = this.t;
  }

  // Tocas el microondas: se abre la puerta y sale.
  exitMicro() {
    const ch = this.ch;
    this.placed = null;
    this.activity = this.pickActivity();
    this.activityUntil = this.activityDuration(this.activity);
    Object.assign(ch, { x: SPOTS.micro.x + 3, y: SPOTS.micro.y, spot: null, arrived: true, view: "front" });
    this.puff();
    this.goTo(ACTIVITIES[this.activity].spot);
    this.env("clunk");
    const [hx, hy] = proj(ch.x, ch.y, 24);
    for (let i = 0; i < Math.round(3 + this.burn * 8); i++) this.spawn("smoke", hx + (Math.random() - 0.5) * 10, hy);
    if (this.burn > 0.3) {
      // sale tiznado y mareado, tosiendo humito
      this.emote = { name: "q", color: col("#9a9a9a"), start: this.t, until: this.t + 2 };
      setTimeout(() => this.sfx("cough"), 500);
    } else this.quip("happy", true);
    this.lastInteraction = this.t;
  }

  // Ropa nueva desde el ropero: va al ropero del dormitorio a cambiarse (si puede llegar); si no, ahí mismo
  dress(outfit) {
    const clean = {};
    for (const k of ["skin", "shirt", "hat", "pants"]) clean[k] = optionOf(k, outfit?.[k] ?? "")?.id ?? this.outfit[k];
    this.lastInteraction = this.t;
    if (this.mode === "life" && !this.toss && !this.meal && !this.gift && !ACTIVITIES[this.activity]?.keep && this.canReach("wardrobe")) {
      this.pendingOutfit = clean;
      this.activity = "dressing";
      this.activityUntil = this.activityDuration("dressing");
      this.ch.spot = null;
      this.goTo("wardrobe");
      return;
    }
    this.putOn(clean);
  }

  putOn(outfit) {
    this.outfit = { ...outfit };
    this.pendingOutfit = null;
    this.puff();
    for (let i = 0; i < 4; i++) this.spawn("star", this.head.x + (Math.random() - 0.5) * 14, this.head.y + 6);
    if (this.moodUntil !== Infinity) (this.mood = "happy"), (this.moodUntil = this.t + 5);
    this.hopUntil = this.t + 1.3;
    this.quip("happy", true);
  }

  // ¿Tocaste el ropero del dormitorio?
  wardrobeAt(cx, cy) {
    if (this.viewFloor !== 2) return false;
    const [lx, ly] = this.toLow(cx, cy);
    const [x0, x1, y0, y1] = this.boxScreen(1, 11, 56, 84, 2 * UP, 2 * UP + 44);
    return lx > x0 && lx < x1 && ly > y0 && ly < y1 && !this.behindWall(cx, cy, 9);
  }

  // Lo que está haciendo y dónde (para guardarlo al cerrar la app)
  goblinState() {
    const ch = this.ch;
    return {
      x: Math.round(ch.x * 10) / 10,
      y: Math.round(ch.y * 10) / 10,
      level: ch.level || 0,
      onStairs: Boolean(ch.onStairs),
      onUp: Boolean(ch.onUp),
      activity: this.activity,
      placed: this.placed || null,
      mood: this.mood,
    };
  }

  // Al abrir la app otra vez: vuelve a estar donde estaba, haciendo lo mismo
  restoreGoblin(st) {
    const ch = this.ch;
    if (!st || !Number.isFinite(st.x) || !Number.isFinite(st.y)) return;
    if (st.placed === "micro") {
      Object.assign(this, { mode: "life", activity: "micro", placed: "micro", activityUntil: Infinity });
      Object.assign(ch, { x: SPOTS.micro.x, y: SPOTS.micro.y, z: 0, level: 0, onStairs: false, spot: "micro", path: [], arrived: true, seat: null, moving: false });
      return;
    }
    if (st.placed === "vr") {
      Object.assign(ch, { level: 0, onStairs: false });
      this.bindVR();
      return;
    }
    const level = clamp(st.level | 0, 0, 2);
    const onStairs = !level && Boolean(st.onStairs);
    const onUp = level === 1 && Boolean(st.onUp);
    Object.assign(ch, { x: clamp(st.x, 2, 286), y: clamp(st.y, 2, 190), z: 0, level, onStairs, onUp, path: [], arrived: true, seat: null, sitT: 0, spot: null, moving: false });
    if (["happy", "sad", "neutral"].includes(st.mood)) this.mood = st.mood;
    const a = ACTIVITIES[st.activity];
    if (!a || a.keep || st.activity === "pantry_eat" || st.activity === "inspect") return void (this.activityUntil = 0);
    this.mode = "life";
    this.activity = st.activity;
    this.activityUntil = this.activityDuration(st.activity);
    if (a.sleep) this.sleepVariant = { view: Math.random() < 0.5 ? "front" : "back", side: Math.random() < 0.5 ? 1 : -1 };
    if (st.activity === "sleep_here") Object.assign(SPOTS.bedHere, { x: ch.x, y: ch.y, level });
    this.goTo(a.spot);
  }

  // Lo dejas en el radiador: lo amarras con correas y le pones lentes de realidad virtual.
  bindVR() {
    const ch = this.ch;
    this.toss = null;
    this.mode = "life";
    this.activity = "vr";
    this.placed = "vr"; // solo tú lo puedes amarrar
    this.activityUntil = this.activityDuration("vr");
    Object.assign(ch, { x: SPOTS.vr.x, y: SPOTS.vr.y, z: 0, spot: "vr", path: [], arrived: true, seat: SPOTS.vr, sitT: 1, moving: false, view: "front", mirror: false });
    this.quip("wee", true);
    this.lastInteraction = this.t;
  }

  freeVR() {
    this.placed = null;
    this.activityUntil = 0; // vuelve a su rutina
    this.puff();
    this.quip("sigh", true);
    this.lastInteraction = this.t;
  }

  // Al soltarlo, sale volando con la velocidad del dedo (si el dedo estaba quieto, solo cae).
  release(drop = false) {
    const ts = this.toss;
    if (!ts || ts.phase !== "held") return;
    const ch = this.ch;
    // soltarlo encima del microondas o del radiador
    if (!drop && this.microAt(ts.fx, ts.fy)) return this.enterMicro();
    if (!drop && this.radiatorAt(ts.fx, ts.fy)) return this.bindVR();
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
    if (speed > 150) this.quip("wee", true), this.env("whoosh");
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
      const z = (ts.base || 0) + 10 * e;
      const u = sx - OX;
      const w = 2 * (sy - OY + z);
      ch.x = (u + w) / 2;
      ch.y = (w - u) / 2;
      ch.z = z;
      this.keepInRoom(ts);
      const taut = this.keepOnChain(ts);
      if (taut && !ts.said) {
        ts.said = true;
        this.quip("grunt", true);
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
      const floor = this.floorAt(ch.x, ch.y, ch.level);
      if (ch.z <= floor) {
        ch.z = floor;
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
          this.env("thud", Math.min(1.5, impact / 150));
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
        // soft o shake: listo. Lo sacaste de lo que hacía: deja eso y busca otra cosa para hacer
        this.toss = null;
        // quedó parado donde cayó: arriba, en la escalera (se acomoda al medio de los peldaños) o abajo
        const fl = this.floorAt(ch.x, ch.y, ch.level);
        ch.onStairs = !ch.level && fl > 0.5 && ch.y >= 104;
        if (!ch.level && fl > 0.5 && ch.y < 104) ch.level = 1; // en el descanso: ya está en la despensa
        if (ch.onStairs) ch.x = 9;
        ch.z = 0;
        if (this.mode === "life") {
          this.activity = this.pickActivity();
          this.activityUntil = this.activityDuration(this.activity);
        }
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
    this.env("thud", Math.min(1.5, ts.maxImpact / 150));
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
    this.quip(FALLS[kind].sound, true);
  }

  keepInRoom(ts) {
    const ch = this.ch;
    if (!ts.room) ts.room = roomOf(ch); // mientras lo tienes o vuela, no atraviesa la pared al otro cuarto
    const RR = ROOMS[ts.room];
    const R = { x: [RR.x0 + 5, RR.x1 - 5], y: [RR.y0 + 5, RR.y1 - 5] };
    if (ts.room === 4) R.x[0] = 103;
    if (ts.room >= 3) (ch.level = RR.level), (ch.onUp = false);
    for (const [k, v] of [["x", "vx"], ["y", "vy"]]) {
      const lo = R[k][0];
      const hi = R[k][1];
      if (ch[k] < lo || ch[k] > hi) {
        ch[k] = clamp(ch[k], lo, hi);
        if (ts.phase === "air" && Math.abs(ts[v]) > 20) {
          ts[v] = -ts[v] * 0.4; // choca con la pared y rebota
          this.puff();
          this.env("thud", 0.8);
        } else if (ts.phase === "air") ts[v] = 0;
      }
    }
    const ceil = RR.level * UP + 60;
    if (ch.z > ceil) {
      ch.z = ceil;
      if (ts.vz > 0) ts.vz = 0;
    }
  }

  // Caminando encadenado: si la cadena llega a su largo, lo frena en seco y lo tira hacia atrás.
  chainStop() {
    const ch = this.ch;
    const A = CHAIN_ANCHOR;
    const max = (CHAIN_LEN + 4) * 0.99;
    const dx = ch.x - A.x;
    const dy = ch.y - A.y;
    const dz = NECK - A.z;
    const d = Math.hypot(dx, dy, dz);
    if (d <= max) return;
    const k = Math.sqrt(Math.max(0, max * max - dz * dz)) / Math.hypot(dx, dy);
    ch.x = A.x + dx * k;
    ch.y = A.y + dy * k;
    const t = this.t;
    this.chainTautAt = t;
    this.chainYankAt = t;
    // el tirón: se sacude, retrocede y se rinde
    ch.path = [];
    ch.arrived = true;
    this.flinchUntil = t + 0.45;
    const len = Math.hypot(dx, dy) || 1;
    this.push = { vx: (-dx / len) * 45, vy: (-dy / len) * 45 };
    this.puff();
    this.quip("hurt", true);
    if (this.moodUntil !== Infinity) (this.mood = "sad"), (this.moodUntil = t + 6);
    this.noRoom2Until = t + 150; // por un rato no vuelve a intentarlo
    if (this.mode === "life") {
      // se rinde y vuelve a sus cosas de su cuarto (la cadena está enganchada allá)
      this.activity = this.pickActivity(1, [1]);
      this.activityUntil = this.activityDuration(this.activity);
    }
    navigator.vibrate?.(20);
  }

  // La cadena lo sujeta del collar: no puede alejarse del radiador más que su largo.
  keepOnChain(ts) {
    if (this.free) return false;
    const ch = this.ch;
    // se mide desde el radiador hasta su collar: el tope es justo cuando la cadena queda recta
    const A = CHAIN_ANCHOR;
    const max = (CHAIN_LEN + 4) * 0.99;
    const dx = ch.x - A.x;
    const dy = ch.y - A.y;
    const dz = ch.z + NECK - A.z;
    const d = Math.hypot(dx, dy, dz);
    if (d <= max) return false;
    const k = max / d;
    ch.x = A.x + dx * k;
    ch.y = A.y + dy * k;
    ch.z = Math.max(0, A.z - NECK + dz * k);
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
          if (!ts.said) (ts.said = true), this.quip("hurt", true);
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
  // No sabe hablar: reacciona con un ruidito (y abre la boquita un momento).
  quip(kind, force = false) {
    // no interrumpe una respuesta del chat que todavía está "diciendo"
    const busy = this.thinking || !this.speech.done;
    if (busy || (!force && this.speech.active && this.speech.shown < this.speech.full.length)) return;
    this.sfx(kind);
    this.speech = { full: "mmm", shown: 0, active: true, done: true, hideAt: 0, quiet: true };
  }

  sfx(kind) {
    this.voice?.play(kind);
  }

  // sonidos de las cosas del sótano
  env(kind, vol = 1) {
    this.voice?.fx(kind, vol);
  }

  // Un toque rápido: se encoge, le salen estrellitas y le duele un rato.
  hit(cx, cy) {
    const t = this.t;
    this.bruise = 1; // se le vuelve a poner morado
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
    // empujón: lo aleja del dedo
    {
      let dx = this.head.x - x;
      let dy = this.head.y + 12 - y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      this.nudge.vx += dx * 60;
      this.nudge.vy += dy * 30;
      if (!this.ch.seat && !this.toss) {
        const wx = (dx + 2 * dy) / 2;
        const wy = (2 * dy - dx) / 2;
        const wl = Math.hypot(wx, wy) || 1;
        this.push = { vx: (wx / wl) * 40, vy: (wy / wl) * 40 };
      }
    }
    if (this.mode === "life" && ACTIVITIES[this.activity]?.sleep) this.emote = { name: "bang", color: col("#ffd36b"), start: t, until: t + 1.2 };
    this.hits = this.hits.filter((h) => t - h < 12);
    this.hits.push(t);
    const busy = this.thinking || this.speech.shown < this.speech.full.length;
    if (this.hits.length >= 3 && this.mode !== "work") {
      // Muchos seguidos: se va a su rincón a abrazarse las rodillas.
      this.hits = [];
      this.mode = "life";
      this.thinking = false;
      this.activity = { 1: "corner", 2: "corner2", 3: "corner3", 4: "corner4" }[roomOf(this.ch)];
      this.activityUntil = this.activityDuration(this.activity);
      this.ch.spot = null;
      this.goTo(ACTIVITIES[this.activity].spot);
      this.quip("sad", true);
    } else if (!busy) {
      this.quip("hurt", true);
    }
    this.lastInteraction = t;
  }

  // Arrastrar el dedo encima: corazones, ojitos felices y se acurruca.
  pet(dist, dx = 0, dy = 0) {
    const t = this.t;
    this.petAcc += dist;
    // la caricia lo mueve un poquito para donde va tu dedo
    this.nudge.vx += clamp(dx, -20, 20) * 1.2;
    this.nudge.vy += clamp(dy, -20, 20) * 0.6;
    this.pettingUntil = t + 0.35;
    this.lastPet = t;
    this.hurtUntil = 0;
    if (this.moodUntil !== Infinity) {
      this.mood = "happy";
      this.moodUntil = t + 3;
    }
    if (t > (this.nextPurr || 0)) (this.nextPurr = t + 0.9), this.sfx("purr");
    if (t > this.nextPetHeart) {
      this.spawn("heart", this.head.x + (Math.random() - 0.5) * 12, this.head.y - 2);
      this.nextPetHeart = t + 0.3;
    }
    // Si estaba en el rincón triste, el cariño lo anima a salir (salvo que no quede energía).
    if (this.petAcc > 400 && this.mode === "life" && this.activity.startsWith("corner") && !this.offDuty) {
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
    b.mask.fill(0);
    b.tag = 0;
    const where = roomOf(this.ch);
    // se ve el piso del cuarto que miras; al cambiar, unos pisos se achican y otros crecen (como la pared del medio)
    const look = this.lookingAt();
    this.camTarget = ROOMS[look].level;
    if (this.camLevel == null) this.camLevel = this.camTarget;
    const k = this.camLevel;
    this.viewFloor = Math.round(k);
    this.showUpper = this.viewFloor === 1;
    this.makeWallFns();
    const clipFor = (f) => (Math.abs(k - f) < 0.001 ? Infinity : f < k ? f * UP + lerp(80, -1, clamp(k - f, 0, 1)) : f * UP + lerp(-1, 80, clamp(1 - (f - k), 0, 1)));
    const floors = [0, 1, 2].filter((f) => Math.abs(k - f) < 0.999);
    for (const f of floors) {
      ZCLIP = clipFor(f);
      b.lowZ = f * UP + 10;
      this.drawStorey(b, f, where);
    }
    ZCLIP = Infinity;
    b.lowZ = -Infinity;
    if (ROOMS[where].level !== this.viewFloor) this.head = { x: -999, y: -999, foot: -999 }; // está en un piso que no se ve

    this.applyLight(b);
    for (const f of floors) {
      ZCLIP = clipFor(f);
      for (const r of this.bulbRooms(f)) this.drawBulb(b, r);
    }
    ZCLIP = Infinity;
    this.finishFrame(b);
  }

  // Un piso entero, de atrás hacia adelante
  drawStorey(b, f, where) {
    if (f === 0) return this.drawLower(b, where);
    if (f === 1) {
      b.tag = 3;
      this.drawRoom3(b, where === 3);
      this.drawUpperFront(b, where);
      for (const r of [5, 6, 7]) this.drawRoomGeneric(b, r, where === r);
    } else for (const r of [9, 10, 8, 11, 12]) this.drawRoomGeneric(b, r, where === r);
    b.tag = 0;
  }

  // Los dos cuartos de abajo (su sótano y el de las escaleras)
  drawLower(b, where) {
    const inRoom2 = where === 2;
    this.drawWalls(b);
    this.drawFloor(b);
    b.tag = 2;
    this.drawRoom2Base(b); // la pared y el piso del cuarto de las escaleras
    b.tag = 0;
    this.drawChain(b);

    const items = this.furnitureItems();
    for (const it of this.loose) if (roomOf(it) === 1) items.push({ depth: it.x + it.y, draw: () => this.drawFood(b, it) });
    if (this.roach.y <= 96) items.push({ depth: this.roach.x + this.roach.y, draw: () => this.drawRoach(b) });
    if (roomOf(this.rat) === 1) items.push({ depth: this.rat.x + this.rat.y, draw: () => this.drawRat(b) });
    // buceando, su cabeza queda encima del plato (se dibuja después del plato)
    const diving = this.ch.seat?.pose === "dive" && this.ch.sitT > 0.5 && !this.toss;
    if (where === 1) items.push({ depth: diving ? BOWL.x + BOWL.y + 0.5 : this.ch.x + this.ch.y + 0.5, draw: () => this.drawCharacter(b) });
    items.sort((a, c) => a.depth - c.depth);
    for (const it of items) it.draw(b);

    // la pared entre los dos cuartos (con la puerta), y lo que hay en el cuarto de las escaleras
    b.tag = 2;
    this.drawSharedWall(b);
    this.drawRoom2(b, inRoom2);
    b.tag = 0;
  }

  finishFrame(b) {
    this.drawParticles(b);
    this.drawBee(b);
    b.skip = this.skipFor(roomOf(this.ch));
    this.drawEmote(b);
    this.drawThought(b);
    b.skip = null;

    this.lowCtx.putImageData(b.img, 0, 0);
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.low, 0, 0, this.canvas.width, this.canvas.height);
    // (no sabe hablar: no hay globos de diálogo)
  }

  // ---------- El cuarto de las escaleras ----------

  drawRoom2Base(b) {
    const R = ROOM2;
    const edge = col("#161616");
    const cap = col("#3a3a3a");
    // pared izquierda (sigue la del sótano)
    fillX(b, 0, R.y0, R.y1, -6, 72, (X, y, z) => this.wallLeft(y, z));
    fillY(b, R.y1, -4, 0, -6, 72, () => edge);
    fillTop(b, -4, R.y0, 0, R.y1, capZ(72), () => cap);
    // puerta chica arriba de la escalera, con luz que se cuela por debajo
    // piso
    const base = col("#333333");
    const light = col("#383838");
    const seam = col("#2a2a2a");
    const stain = col("#2c2c2c");
    const grime = col("#262624");
    fillTop(b, R.x0, R.y0, R.x1, R.y1, 0, (x, y, z, px, py) => {
      let c = hash(px, py) > 0.92 ? light : base;
      if ((x % 32 < 0.6 && x > 1) || (y % 32 < 0.6 && y > 97)) c = seam;
      // manchas, mugre y un charco viejo
      if (Math.hypot((x - 60) / 9, (y - 120) / 5) < 1 || Math.hypot((x - 34) / 6, (y - 168) / 4) < 1 || Math.hypot((x - 80) / 5, (y - 182) / 3) < 1) c = stain;
      if (hash(Math.floor(x / 3), Math.floor(y / 3)) > 0.93) c = grime;
      if (Math.hypot((x - 48) / 7, (y - 176) / 3.5) < 1) c = col("#1f2428");
      if (x < 2.5 || y < 98.5) c = tweak(c, -0.3);
      return c;
    });
    // basuritas: papeles, una botella tirada, aserrín
    fillTop(b, 30, 112, 37, 118, 0.2, (x, y, z, px, py) => (hash(px, py) > 0.75 ? col("#bdb8ab") : col("#d8d2c2")));
    fillTop(b, 64, 150, 69, 154, 0.2, () => col("#c9c4b4"));
    box(b, 72, 132, 0, 5, 1.6, 1.6, M("#2e6b3a"));
    for (let i = 0; i < 14; i++) {
      const [px, py] = proj(20 + hash(i, 5) * 70, 100 + hash(i, 9) * 88, 0);
      b.set(px, py, col(i % 3 ? "#5a4a3a" : "#8a7a60"));
    }
    fillX(b, R.x1, R.y0, R.y1, -6, 0, () => col("#202020"));
    fillY(b, R.y1, R.x0, R.x1, -6, 0, () => col("#262626"));
  }

  // La pared que comparten los cuartos. Vista desde su cuarto queda cortada (bajita, para ver adentro);
  // desde el cuarto de las escaleras se ve entera, con la puerta.
  drawSharedWall(b) {
    const H = lerp(7, 72, this.cam);
    const open = this.doorOpen;
    const D = DOOR;
    const S = SWITCH2;
    fillY(b, 96, 0, ROOM2.x1, -6, H, (x, Y, z) => {
      if (Math.abs(x - S.x) < 2.5 && Math.abs(z - S.z) < 3.5) {
        const onUp = this.lightSwitch2 !== false;
        if (Math.abs(x - S.x) < 1 && (onUp ? z > S.z - 0.5 && z < S.z + 2.4 : z < S.z + 0.5 && z > S.z - 2.4)) return col("#fbf8ee");
        if (Math.abs(x - S.x) < 1.2 && Math.abs(z - S.z) < 2.6) return col("#4c4a44");
        return Math.abs(x - S.x) > 2 || Math.abs(z - S.z) > 3 ? col("#8f8b80") : col("#d2cdbf");
      }
      if (x >= D.x0 && x < D.x1 && z >= 0 && z < D.h) {
        if (open) return 0; // por la puerta abierta se ve el otro cuarto
        // puerta de madera con tablas y una manija
        if (Math.abs(x - (D.x1 - 2)) < 0.7 && Math.abs(z - 13) < 0.8) return col("#c9a24a");
        return Math.floor(x) % 4 === 0 ? col("#3e2a1a") : z > D.h - 1.2 ? col("#2e1f13") : col("#5a3d26");
      }
      if ((Math.abs(x - D.x0) < 0.8 || Math.abs(x - D.x1) < 0.8) && z < D.h + 1) return col("#2c2c2c"); // marco
      if (x >= D.x0 && x < D.x1 && Math.abs(z - D.h - 0.4) < 0.8) return col("#2c2c2c");
      return this.wallRight(x, z);
    });
    fillTop(b, 0, 96, ROOM2.x1, 99, capZ(H), () => col("#3a3a3a"));
    fillX(b, ROOM2.x1, 96, 99, -6, H, () => col("#161616"));
  }

  // Escalera de madera junto a la pared, subiendo hacia atrás
  // Lo que hay en el cuarto de las escaleras, de atrás hacia adelante (él se ordena entre las cosas)
  drawRoom2(b, withCharacter) {
    const items = [];
    const add = (depth, draw) => items.push({ depth, draw });
    const pipe = M("#5c636b", { rim: "#8a929b" });
    // tubos por la pared izquierda: uno arriba a lo largo y uno que baja en la esquina de atrás, con una llave
    add(0, () => {
      box(b, 0, 97, 0, 3, 3, 66, pipe);
      box(b, 0, 96, 64, 3, 96, 3, pipe);
      box(b, 0, 150, 64, 4, 4, 3, M("#454b52"));
      // llave de paso del tubo: una manilla roja con rayos (pegada al tubo de la esquina)
      fillX(b, 3.6, 95, 102, 30, 38, (X, y, z) => {
        const d = Math.hypot(y - 98.5, z - 34);
        if (d < 0.7) return col("#c9c4b6");
        if (Math.abs(d - 2.6) < 0.55) return col("#b33a30");
        if (d < 2.6 && (Math.abs(y - 98.5) < 0.45 || Math.abs(z - 34) < 0.45)) return col("#7a1f1b");
        return 0;
      });
    });
    add(1, () => this.drawStairs(b));
    if (this.doorOpen) {
      // la puerta abierta, girada hacia este cuarto (en orden con él)
      const D = DOOR;
      const H = lerp(7, 72, this.cam);
      add(D.x0 + 96 + (D.x1 - D.x0) / 2, () => fillX(b, D.x0, 96, 96 + (D.x1 - D.x0), 0, Math.min(D.h, H), (X, y) => (Math.floor(y) % 4 === 0 ? col("#3e2a1a") : col("#6a4a2e"))));
    }
    // barriles junto a la pared de atrás
    for (const [x, y] of [[80, 104], [88, 112], [70, 106]]) add(x + y, () => this.drawBarrel(b, x, y));
    // cajas de madera con cosas
    add(78 + 126, () => this.drawCrate(b, 74, 122, 12, 10, 9, "botellas"));
    add(78 + 140, () => this.drawCrate(b, 76, 134, 12, 10, 8, "trapos"));
    add(80 + 128, () => this.drawCrate(b, 76, 124, 9, 8, 7, null, 9));
    add(84 + 170, () => this.drawCrate(b, 82, 166, 10, 12, 8, "latas"));
    if (this.roach.y > 96) add(this.roach.x + this.roach.y, () => this.drawRoach(b));
    if (roomOf(this.rat) === 2) add(this.rat.x + this.rat.y, () => this.drawRat(b));
    for (const it of this.loose) if (roomOf(it) === 2) add(it.x + it.y, () => this.drawFood(b, it));
    if (withCharacter) {
      const ch = this.ch;
      add(ch.x + ch.y + 0.5, () => this.drawCharacter(b));
    }
    items.sort((a, c) => a.depth - c.depth);
    for (const it of items) it.draw();
  }

  drawBarrel(b, x, y) {
    const [cx, cy] = proj(x, y, 0);
    const H = 15;
    const r = (k) => 5 + Math.sin((k / H) * Math.PI) * 0.8; // panzoncito al medio
    for (let k = 0; k <= H; k++) ellipse(b, cx, cy - k, r(k) + 0.8, r(k) * 0.5 + 0.6, col("#1c1c1c"));
    for (let k = 0; k <= H; k++) {
      const R = r(k);
      for (let dx = -Math.ceil(R); dx <= Math.ceil(R); dx++) {
        let c = dx < -R * 0.4 ? "#8a5d36" : dx > R * 0.4 ? "#4e3420" : "#6b4a2e";
        if (k === 2 || k === H - 2) c = dx < -R * 0.4 ? "#9aa0a6" : "#5a6068"; // aros de metal
        if (Math.abs(dx) % 3 === 0 && k !== 2 && k !== H - 2) c = "#3e2a1a"; // tablas
        b.set(cx + dx, cy - k, col(c));
      }
    }
    ellipse(b, cx, cy - H, r(H) + 0.3, r(H) * 0.5 + 0.2, col("#3e2a1a"));
    ellipse(b, cx, cy - H, r(H) - 0.6, r(H) * 0.5 - 0.3, col("#7a5534"));
  }

  drawCrate(b, x, y, w, d, h, stuff, z = 0) {
    b.zref = proj(x + w / 2, y + d / 2, 0)[1];
    this.drawCratePx(b, x, y, w, d, h, stuff, z);
    b.zref = null;
  }

  drawCratePx(b, x, y, w, d, h, stuff, z = 0) {
    const wood = M("#7a5a36", { rim: "#a07a4e" });
    box(b, x, y, z, w, d, h, {
      ...wood,
      rightFn: (X, yy, zz) => (Math.abs(zz - z - h / 2) < 0.6 || yy - y < 0.8 || y + d - yy < 0.8 ? col("#4a3420") : col("#6a4c2c")),
      leftFn: (xx, Y, zz) => (Math.abs(zz - z - h / 2) < 0.6 || xx - x < 0.8 || x + w - xx < 0.8 ? col("#4a3420") : col("#7a5a36")),
    });
    // lo que asoma arriba
    const [tx, ty] = proj(x + w / 2, y + d / 2, z + h);
    if (stuff === "botellas") {
      for (const [dx, c] of [[-3, "#2e6b3a"], [0, "#6b3a2e"], [3, "#2e4f6b"]]) for (let k = 1; k <= 4; k++) b.set(tx + dx, ty - k, col(k === 4 ? "#c9c4b6" : c));
    } else if (stuff === "trapos") {
      ellipse(b, tx, ty - 1, 4, 1.6, col("#8a7f6a"));
      ellipse(b, tx + 1, ty - 2, 2.5, 1, col("#a89a80"));
    } else if (stuff === "latas") {
      for (const dx of [-3, 1]) for (let k = 1; k <= 3; k++) b.set(tx + dx, ty - k, col("#9aa0a6")), b.set(tx + dx + 1, ty - k, col("#6a7078"));
    }
  }

  // Escalera de madera abierta: sube por la pared izquierda, termina antes de la pared
  // y por un descanso se llega a la despensa de arriba. Debajo hay cosas guardadas.
  drawStairs(b) {
    const wood = M("#5e4229", { rim: "#8a6a48" });
    const n = 12;
    const y0 = 104; // arriba
    const y1 = 189; // abajo
    const depth = (y1 - y0) / n;
    // lo guardado debajo de la escalera
    this.drawCrate(b, 3, 160, 10, 10, 7, "latas");
    this.drawCrate(b, 3, 146, 9, 9, 6, null);
    this.drawBarrel(b, 9, 132);
    // poste que sostiene el descanso de arriba
    box(b, 15, y0, 0, 2.5, 2.5, UP - 1.6, wood);
    // peldaños (solo la tabla de arriba)
    for (let k = n - 1; k >= 0; k--) box(b, 0, y1 - depth * (k + 1), (UP / n) * (k + 1) - 1.6, 18, depth, 1.6, wood);
    // la viga del costado que sostiene los peldaños
    fillX(b, 18, y0, y1, 0, UP + 1, (X, y, z) => {
      const top = stairZ(y);
      return z <= top && z > top - 4 ? (z > top - 1 ? col("#8a6a48") : col("#4a3420")) : 0;
    });
    // descanso arriba, que llega al piso de la despensa
    box(b, 0, 96, UP - 1.6, 18, y0 - 96, 1.6, wood);
  }

  // La cocina (a la derecha de la despensa) y la pared que comparten, con la puerta de la cocina.
  // Mirando la despensa, la pared y los muebles de la cocina quedan cortados bajito (como la pared del medio de abajo).
  drawUpperFront(b, where) {
    b.tag = 4;
    this.drawKitchen(b, where === 4, Math.min(ZCLIP, UP + lerp(7, 72, this.cam2)));
    b.tag = 0;
  }

  // Un cuarto nuevo de la casa: piso, paredes del fondo (con puertas e interruptor), muebles y él.
  // Si miras un cuarto que está detrás, las paredes y los muebles de este se cortan bajito.
  drawRoomGeneric(b, r, withChar) {
    const R = ROOMS[r];
    const z0 = R.level * UP;
    const outer = ZCLIP;
    const cut = Math.min(outer, z0 + lerp(7, 72, this.roomCam[r] ?? 1));
    b.tag = r;
    // huecos de escalera: oscuros
    for (const h of HOLES[r] || []) fillTop(b, h.x0, h.y0, h.x1, h.y1, z0 - 3, () => col("#0b0f12"));
    fillTop(b, R.x0, R.y0, R.x1, R.y1, z0, (x, y, zz, px, py) => this.floorColor(r, x, y, px, py));
    if (R.outdoor) {
      // el patio: la tierra llega hasta el suelo
      fillX(b, R.x1, R.y0, R.y1, 0, z0, (X, y, z) => (z > z0 - 3 ? col("#4a6a2e") : hash(Math.floor(y), Math.floor(z)) > 0.85 ? col("#4a3420") : col("#5e4128")));
      fillY(b, R.y1, R.x0, R.x1, 0, z0, (x, Y, z) => (z > z0 - 3 ? col("#3e5a26") : hash(Math.floor(x), Math.floor(z)) > 0.85 ? col("#3e2a18") : col("#523a22")));
    } else {
      fillX(b, R.x1, R.y0, R.y1, z0 - 6, z0, () => col("#202020"));
      fillY(b, R.y1, R.x0, R.x1, z0 - 6, z0, () => col("#262626"));
    }
    this.drawRoomWall(b, r, "x", cut, outer);
    this.drawRoomWall(b, r, "y", cut, outer);
    const items = [];
    const add = (depth, draw, solid = true) => items.push({ depth, draw, solid });
    this.doorLeaves(b, r, add);
    this.furnish(b, r, add);
    for (const it of this.loose) if (roomOf(it) === r) add(it.x + it.y, () => this.drawFood(b, it), false);
    if (roomOf(this.rat) === r) add(this.rat.x + this.rat.y, () => this.drawRat(b), false);
    if (withChar) add(this.ch.x + this.ch.y + 0.5, () => this.drawCharacter(b), false);
    items.sort((a, c) => a.depth - c.depth);
    for (const it of items) {
      ZCLIP = it.solid ? cut : outer;
      it.draw();
    }
    ZCLIP = outer;
  }

  // Las puertas que hay en una pared (las nuevas y la de la despensa)
  wallDoors(level, plane, at, a0, a1) {
    const list = Object.entries(DOOR_DEFS).map(([id, d]) => ({ id: Number(id), ...d }));
    list.push({ id: 2, plane: "y", at: 96, a0: DOOR2.x0, a1: DOOR2.x1, level: 1, h: DOOR2.h, color: "#5a3d26" });
    return list.filter((d) => d.level === level && d.plane === plane && d.at === at && d.a0 >= a0 && d.a1 <= a1).map((d) => ({ ...d, open: this.doorIsOpen(d.id) }));
  }

  drawRoomWall(b, r, plane, cut, outer) {
    const R = ROOMS[r];
    const z0 = R.level * UP;
    const at = plane === "x" ? R.x0 : R.y0;
    const a0 = plane === "x" ? R.y0 : R.x0;
    const a1 = plane === "x" ? R.y1 : R.x1;
    const shared = BACKS[r].some((o) => (plane === "x" ? ROOMS[o].x1 === at : ROOMS[o].y1 === at));
    const fence = R.outdoor && !shared; // la reja del patio
    const H = fence ? 14 : 72;
    const doors = this.wallDoors(R.level, plane, at, a0, a1);
    const S = SWITCHES[r] && SWITCHES[r].plane === plane && SWITCHES[r].at === at ? SWITCHES[r] : null;
    ZCLIP = shared ? cut : outer;
    const face = (a, z) => {
      for (const d of doors) {
        if (a >= d.a0 && a < d.a1 && z < z0 + d.h) {
          if (d.open) return 0;
          if (Math.abs(a - (d.a1 - 2)) < 0.7 && Math.abs(z - z0 - 13) < 0.8) return col("#c9a24a"); // manija
          return Math.floor(a) % 4 === 0 ? tweak(col(d.color), -0.18) : col(d.color);
        }
        if (((Math.abs(a - d.a0) < 0.8 || Math.abs(a - d.a1) < 0.8) && z < z0 + d.h + 1) || (a >= d.a0 && a < d.a1 && Math.abs(z - z0 - d.h - 0.4) < 0.8)) return col("#5a5246");
      }
      if (S && Math.abs(a - S.a) < 2.5 && Math.abs(z - S.z) < 3.5) {
        const onUp = this.switchOn(r);
        if (Math.abs(a - S.a) < 1 && (onUp ? z > S.z - 0.5 && z < S.z + 2.4 : z < S.z + 0.5 && z > S.z - 2.4)) return col("#fbf8ee");
        if (Math.abs(a - S.a) < 1.2 && Math.abs(z - S.z) < 2.6) return col("#4c4a44");
        return Math.abs(a - S.a) > 2 || Math.abs(z - S.z) > 3 ? col("#8f8b80") : col("#d2cdbf");
      }
      return fence ? this.fenceColor(a, z - z0) : this.roomWallColor(r, plane, a, z - z0);
    };
    if (plane === "x") fillX(b, at, a0, a1, z0, z0 + H, (X, y, z) => face(y, z));
    else fillY(b, at, a0, a1, z0, z0 + H, (x, Y, z) => face(x, z));
    const capC = col("#3a3a3a");
    const edge = col("#161616");
    if (fence) {
      if (plane === "x") fillTop(b, at - 1, a0, at, a1, capZ(z0 + H), () => col("#6a4a2e"));
      else fillTop(b, a0, at - 1, a1, at, capZ(z0 + H), () => col("#6a4a2e"));
    } else if (shared) {
      if (plane === "x") fillTop(b, at, a0, at + 3, a1, capZ(z0 + H), () => capC), fillY(b, a1, at, at + 3, z0, z0 + H, () => edge);
      else fillTop(b, a0, at, a1, at + 3, capZ(z0 + H), () => capC), fillX(b, a1, at, at + 3, z0, z0 + H, () => edge);
    } else if (plane === "x") fillTop(b, at - 4, a0, at, a1, capZ(z0 + H), () => capC), fillY(b, a1, at - 4, at, z0, z0 + H, () => edge);
    else fillTop(b, a0, at - 4, a1, at, capZ(z0 + H), () => capC), fillX(b, a1, at - 4, at, z0, z0 + H, () => edge);
    ZCLIP = outer;
  }

  // Puertas abiertas: la hoja girada hacia adentro de este cuarto (en orden con él)
  doorLeaves(b, r, add) {
    const R = ROOMS[r];
    const z0 = R.level * UP;
    for (const plane of ["x", "y"]) {
      const at = plane === "x" ? R.x0 : R.y0;
      for (const d of this.wallDoors(R.level, plane, at, plane === "x" ? R.y0 : R.x0, plane === "x" ? R.y1 : R.x1)) {
        if (!d.open || d.id === 2) continue;
        const w = d.a1 - d.a0;
        const c = col(d.color);
        const dk = tweak(c, -0.25);
        if (plane === "x") add(at + w / 2 + d.a1, () => fillY(b, d.a1 - 0.5, at, at + w, z0, z0 + d.h, (x) => (x > at + w - 1 ? dk : Math.floor(x) % 4 === 0 ? dk : c)));
        else add(d.a1 + at + w / 2, () => fillX(b, d.a1 - 0.5, at, at + w, z0, z0 + d.h, (X, y) => (y > at + w - 1 ? dk : Math.floor(y) % 4 === 0 ? dk : c)));
      }
    }
  }

  // El piso de cada cuarto
  floorColor(r, x, y, px, py) {
    for (const h of HOLES[r] || []) if (x >= h.x0 && x < h.x1 && y >= h.y0 && y < h.y1) return 0;
    const n = hash(px, py);
    const plank = (a, c1, c2, line) => (a % 6 < 0.5 ? col(line) : Math.floor(a / 6) % 2 ? col(c1) : col(c2));
    if (r === 5) {
      if (x > 30 && x < 82 && y > 128 && y < 178) {
        // la alfombra de la sala
        const bx = Math.min(x - 30, 82 - x, y - 128, 178 - y);
        if (bx < 2) return col("#c9a24a");
        if (bx < 4) return col("#6a2a2a");
        return (Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? col("#8a3a3a") : col("#7a3030");
      }
      return n > 0.96 ? col("#9a7a56") : plank(x, "#8a6a48", "#7e5f40", "#5a4028");
    }
    if (r === 6 || r === 11) {
      if (r === 6 && x > 160 && x < 186 && y > 116 && y < 128) return col("#5a8aa0"); // la alfombrita del baño
      const gx = x % 5;
      const gy = y % 5;
      if (gx < 0.4 || gy < 0.4) return col("#8a9294");
      return r === 11 && (Math.floor(x / 5) + Math.floor(y / 5)) % 2 ? col("#8fb0c8") : col("#d8dcd8");
    }
    if (r === 10) return (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? col("#e4e2dc") : n > 0.9 ? col("#c8c4bc") : col("#d4d0c8");
    if (r === 7) return this.grassColor(x, y, n);
    if (r === 8) {
      if (x > 24 && x < 84 && y > 124 && y < 184) return Math.abs(x - 54) > 27 ? col("#c9a24a") : col("#4a5a8a"); // la alfombra larga
      return plank(y, "#9a7a56", "#8e6e4c", "#6a4e34");
    }
    if (r === 9) {
      if (x > 20 && x < 76 && y > 44 && y < 84) return n > 0.9 ? col("#b8a6c8") : col("#a894bc"); // alfombra
      return n > 0.93 ? col("#a89878") : col("#b8a888");
    }
    if (r === 12) return plank(x, "#a88a64", "#9c7e5a", "#7a5e40");
    return col("#808080");
  }

  // El pasto del patio, con el camino de piedras, la huerta y la laguna
  grassColor(x, y, n) {
    // la laguna
    const pd = ((x - 266) / 15) ** 2 + ((y - 132) / 17) ** 2;
    if (pd < 1) return pd > 0.75 ? col("#2e5a80") : n > 0.93 ? col("#9ad0f0") : col("#3a7ab0");
    if (pd < 1.25) return col("#8a8274"); // piedritas del borde
    // la huerta (tierra con surcos)
    if (x > 206 && x < 248 && y > 128 && y < 170) return (Math.floor(y) % 6 < 2 ? col("#4a3020") : col("#6a4628"));
    // el camino de piedras desde la puerta
    for (let k = 0; k < 7; k++) {
      const sx = 202 + k * 7;
      const sy = 46 + k * 5;
      if ((x - sx) ** 2 + ((y - sy) * 1.2) ** 2 < 7) return n > 0.5 ? col("#a8a090") : col("#9a9282");
    }
    // la sombra del árbol
    const sh = ((x - 262) / 26) ** 2 + ((y - 44) / 22) ** 2 < 1;
    let c = n > 0.85 ? col("#5aa042") : n < 0.12 ? col("#467c33") : col("#4f8a3a");
    if (sh) c = tweak(c, -0.25);
    return c;
  }

  fenceColor(a, z) {
    if (z > 11) return col("#7a5a3a");
    if (z > 5 && z < 6.5) return col("#6a4a2e");
    return a % 4 < 0.6 ? 0 : Math.floor(a / 4) % 2 ? col("#9a7a56") : col("#8e6e4c");
  }

  // Las paredes de cada cuarto
  roomWallColor(r, plane, a, z) {
    if (z < 1.5) return col("#4a3a2a"); // zócalo
    if (r === 5) {
      if (z < 13) return z > 12 ? col("#8a6a48") : Math.floor(a) % 6 === 0 ? col("#5a3e28") : col("#6a4a2e"); // madera abajo
      return Math.floor(a / 3) % 2 ? col("#b49f76") : col("#a8946c"); // papel mural a rayas
    }
    if (r === 6 || r === 10 || r === 11) {
      if (z < 30) return (z % 4 < 0.45 || a % 4 < 0.45) ? col("#a9b2b4") : col("#dfe4e4"); // azulejos
      return r === 10 ? col("#b8a890") : col("#8fb4b8");
    }
    if (r === 7) {
      // la casa por fuera: tablas horizontales
      return z % 4 < 0.6 ? col("#8a7a5e") : Math.floor(z / 4) % 2 ? col("#c8b48e") : col("#bca882");
    }
    if (r === 8) {
      // cuadros colgados
      for (const [fa, fz] of [[118, 32], [150, 34], [176, 30]]) {
        if (plane === "x" && Math.abs(a - fa) < 7 && Math.abs(z - fz) < 6) {
          if (Math.abs(a - fa) > 5.5 || Math.abs(z - fz) > 4.5) return col("#8a6a3a");
          return z > fz ? (fa === 150 ? col("#7aa0d0") : col("#a8c8e8")) : fa === 118 ? col("#5a9a42") : col("#d88a4a");
        }
      }
      return col("#b5a98c");
    }
    if (r === 9) return Math.floor(a / 4) % 2 ? col("#7f95ad") : col("#8a9fb8");
    if (r === 12) return Math.floor(a / 4) % 2 ? col("#93a77f") : col("#9db08a");
    return col("#a0a0a0");
  }

  // Los muebles de cada cuarto nuevo
  furnish(b, r, add) {
    const t = this.t;
    const ch = this.ch;
    const act = this.mode === "life" && ch.arrived ? this.activity : null;
    const wood = M("#7a5a36", { rim: "#9a7a56" });
    const dark = M("#4a3420", { rim: "#6a4a2e" });
    const white = M("#d8d4c8", { rim: "#f0ece0" });
    const zr = (x, y) => (b.zref = proj(x, y, 0)[1]);
    if (r === 5) {
      const z0 = UP;
      // la escalera que sube al segundo piso (contra la pared del fondo)
      add(1, () => {
        const n = 12;
        const w = (UPST.x1 - UPST.x0) / n;
        for (let k = 0; k < n; k++) box(b, UPST.x1 - (k + 1) * w, UPST.y0, z0, w + 0.2, UPST.y1 - UPST.y0, (k + 1) * (UP / n), M(k % 2 ? "#7a5a36" : "#836240", { rim: "#a07a4e" }));
        // la baranda
        for (let k = 0; k <= n; k += 2) box(b, UPST.x1 - k * w - 0.5, UPST.y1 - 1, z0 + k * (UP / n), 1, 1, 14, M("#4a3420"));
      });
      // la baranda del hueco de la escalera del sótano
      add(20 + 150, () => {
        for (let y = 110; y <= 188; y += 6) box(b, 19.5, y - 0.5, z0, 1, 1, 13, M("#6a4a2e"));
        box(b, 19.3, 104, z0 + 13, 1.4, 85, 1.4, M("#7a5636", { rim: "#9a7656" }));
      });
      add(10 + 189, () => {
        for (let x = 2; x < 20; x += 6) box(b, x, 188.5, z0, 1, 1, 13, M("#6a4a2e"));
        box(b, 0, 188.3, z0 + 13, 20, 1.4, 1.4, M("#7a5636", { rim: "#9a7656" }));
      });
      // la puerta del sótano, arriba de la escalera
      const D = DOOR_DEFS[5];
      add(10 + 104, () => {
        fillY(b, 104, D.a0 - 1, D.a1 + 1, z0, z0 + D.h + 2, (x, Y, z) => {
          if (x < D.a0 || x >= D.a1 || z >= z0 + D.h) return col("#3a2a1a");
          if (this.doorIsOpen(5)) return 0;
          if (Math.abs(x - (D.a1 - 2)) < 0.7 && Math.abs(z - z0 - 13) < 0.8) return col("#c9a24a");
          return Math.floor(x) % 4 === 0 ? col("#3e2a1a") : col("#5a3d26");
        });
        if (this.doorIsOpen(5)) fillX(b, D.a1 - 0.5, 104, 122, z0, z0 + D.h, (X, y) => (Math.floor(y) % 4 === 0 ? col("#3e2a1a") : col("#6a4a2e")));
      });
      // el sillón mirando la tele
      add(42 + 152, () => {
        const f = M("#5a6e8a", { rim: "#7a8eaa" });
        box(b, 36, 132, z0, 12, 40, 8, f);
        box(b, 36, 132, z0 + 8, 3, 40, 9, f);
        box(b, 36, 132, z0 + 8, 12, 3, 4, f);
        box(b, 36, 169, z0 + 8, 12, 3, 4, f);
      });
      // la mesa de centro con un florero
      add(63 + 152, () => {
        box(b, 56, 144, z0, 14, 18, 7, wood);
        const [vx, vy] = proj(63, 153, z0 + 7);
        zr(63, 153);
        for (let k = 0; k < 4; k++) b.set(vx, vy - k, col("#3a6ab0")), b.set(vx + 1, vy - k, col("#2e5a96"));
        const colors = ["#e0483b", "#f2c230", "#d88ad0", "#ffffff", "#e8862a"];
        for (let i = 0; i < (this.vaseFlowers || 0); i++) {
          const fx = vx - 2 + i;
          b.set(fx, vy - 5 - (i % 2), col("#3e8a3a")), b.set(fx, vy - 6 - (i % 2), col(colors[i % 5]));
        }
        b.zref = null;
      });
      // la tele en su mueble (prendida si la está viendo)
      add(90 + 152, () => {
        box(b, 86, 138, z0, 8, 28, 9, dark);
        box(b, 88, 140, z0 + 9, 3, 24, 15, M("#1a1a1a"));
        const on = act === "tv";
        fillX(b, 87.95, 141.5, 162.5, z0 + 10, z0 + 23, (X, y, z) => {
          if (!on) return col("#101418");
          const k = Math.floor(t * 3 + Math.floor(y / 4) + Math.floor(z / 3)) % 5;
          return col(["#6a9ad0", "#8ab8e8", "#e8d07a", "#5aa042", "#a8c8e8"][k]);
        });
      });
      // el estante con libros
      add(66 + 186, () => {
        box(b, 56, 182, z0, 22, 8, 30, wood);
        for (let k = 0; k < 3; k++) fillY(b, 190.05, 57, 77, z0 + 2 + k * 9, z0 + 9 + k * 9, (x) => col(["#c94a3a", "#3a7ac9", "#e0b445", "#4aa05a", "#8a4ac9"][Math.floor(x * 0.7 + k) % 5]));
      });
      // el sillón chico
      add(70 + 178, () => {
        const f = M("#8a5a3a", { rim: "#aa7a5a" });
        box(b, 64, 172, z0, 12, 12, 7, f);
        box(b, 64, 182, z0 + 7, 12, 2.5, 9, f);
      });
      // una lámpara de pie y una planta
      add(26 + 124, () => {
        zr(26, 124);
        const [lx, ly] = proj(26, 124, z0);
        for (let k = 0; k < 26; k++) b.set(lx, ly - k, col("#2a2a2a"));
        ellipse(b, lx, ly - 28, 4, 3, col(this.lightLevel(5) > 0 ? "#f4e0a0" : "#8a7a5a"));
        b.zref = null;
      });
      add(88 + 184, () => this.drawPlant(b, 88, 184, z0));
    } else if (r === 6 || r === 10 || r === 11) {
      const z0 = R_LEVEL_Z(r);
      const bath = BATHS[r];
      // la tina (o la ducha)
      if (bath.tub) {
        const T = bath.tub;
        const inTub = act && ACTIVITIES[act]?.bath && ch.spot === ACTIVITIES[act].spot;
        add(T.x + T.w / 2 + T.y + T.d / 2 - 1, () => box(b, T.x, T.y, z0, T.w, T.d, 10, white));
        // el borde de adelante y el agua, después de él: queda metido en la tina
        add(T.x + T.w / 2 + T.y + T.d / 2 + 1.5, () => {
          fillTop(b, T.x + 1.5, T.y + 1.5, T.x + T.w - 1.5, T.y + T.d - 1.5, z0 + 7, (x, y, z, px, py) => (inTub && hash(px, py + Math.floor(t * 4)) > 0.7 ? col("#ffffff") : col("#7ab8d8")));
          fillX(b, T.x + T.w, T.y, T.y + T.d, z0, z0 + 10, () => col("#c8c4b8"));
          fillY(b, T.y + T.d, T.x, T.x + T.w, z0, z0 + 10, () => col("#e0dcd0"));
          fillTop(b, T.x, T.y + T.d - 1.5, T.x + T.w, T.y + T.d, z0 + 10, () => col("#f4f0e4"));
          fillTop(b, T.x + T.w - 1.5, T.y, T.x + T.w, T.y + T.d, z0 + 10, () => col("#f4f0e4"));
        });
      }
      if (bath.shower) {
        const S = bath.shower;
        add(S.x + 10 + S.y + 10, () => {
          box(b, S.x, S.y, z0, 19, 19, 1.5, white);
          const on = act === "shower" && ch.spot === "shower";
          const [hx, hy] = proj(S.x + 9, S.y + 2, z0 + 34);
          zr(S.x + 9, S.y + 2);
          ellipse(b, hx, hy, 2, 1, col("#b0b6bc"));
          if (on) for (let k = 0; k < 8; k++) b.set(hx - 2 + ((k * 3 + Math.floor(t * 20)) % 5), hy + 2 + ((k * 7 + Math.floor(t * 30)) % 22), col("#a8dcff"));
          b.zref = null;
          // la cortina
          fillY(b, S.y + 19, S.x, S.x + 19, z0 + 2, z0 + 32, (x, Y, z) => (on && x > S.x + 12 ? 0 : Math.floor(x) % 3 === 0 ? col("#7aa8c8") : col("#9ac4e0")));
        });
      }
      // el lavamanos con su espejo
      const K = bath.sink;
      add(K.x + 5 + K.y + 3, () => {
        box(b, K.x, K.y, z0, K.w, 7, 13, white);
        fillTop(b, K.x + 1.5, K.y + 1.5, K.x + K.w - 1.5, K.y + 6, z0 + 13.2, () => col("#9aa0a6"));
        fillY(b, K.y - 0.95, K.x + 1, K.x + K.w - 1, z0 + 22, z0 + 38, (x, Y, z) => (Math.abs(x - z * 0.4) % 9 < 1.2 ? col("#f4f8fa") : col("#b8c8d0")));
      });
      // el excusado
      const W = bath.toilet;
      add(W.x + 4 + W.y + 4, () => {
        box(b, W.x, W.y, z0 + 8, 8, 3, 9, white);
        box(b, W.x + 1, W.y + 3, z0, 6, 7, 7, white);
        fillTop(b, W.x + 1.8, W.y + 3.8, W.x + 6.2, W.y + 9.2, z0 + 7.1, () => col(act && ACTIVITIES[act]?.toilet ? "#e8e4d8" : "#7ab8d8"));
      });
      if (r === 10) add(186 + 86, () => this.drawPlant(b, 186, 86, z0));
    } else if (r === 7) {
      const z0 = UP;
      // las flores junto a la reja del fondo
      for (let i = 0; i < 14; i++) {
        const fx = 200 + i * 6 + (i % 2) * 2;
        const fy = 4 + (i % 3) * 2;
        add(fx + fy, () => {
          zr(fx, fy);
          const [px, py] = proj(fx, fy, z0);
          const c = col(["#e0483b", "#f2c230", "#d88ad0", "#ffffff", "#e8862a", "#8a4ac9"][i % 6]);
          for (let k = 1; k < 5; k++) b.set(px, py - k, col("#3e8a3a"));
          b.set(px, py - 6, col("#f2c230")), b.set(px - 1, py - 6, c), b.set(px + 1, py - 6, c), b.set(px, py - 7, c), b.set(px, py - 5, c);
          b.zref = null;
        });
      }
      // brotes en la huerta
      for (let i = 0; i < 12; i++) {
        const gx = 210 + (i % 6) * 6.5;
        const gy = 132 + Math.floor(i / 6) * 18 + 4;
        add(gx + gy, () => {
          zr(gx, gy);
          const [px, py] = proj(gx, gy, z0);
          b.set(px, py - 1, col("#3e8a3a")), b.set(px - 1, py - 2, col("#5aa042")), b.set(px + 1, py - 2, col("#5aa042")), b.set(px, py - 3, col("#6ab04a"));
          if (i % 3 === 0) b.set(px, py - 1, col("#e0483b")); // un tomate
          b.zref = null;
        });
      }
      // la banca
      add(236 + 87, () => {
        box(b, 226, 84, z0, 20, 6, 7, wood);
        box(b, 226, 84, z0 + 7, 20, 1.5, 7, wood);
      });
      // el árbol grande
      add(262 + 40, () => {
        box(b, 259, 37, z0, 6, 6, 34, M("#5a3e22", { rim: "#7a5a3a" }));
        zr(262, 40);
        const [cx, cy] = proj(262, 40, z0 + 44);
        for (const [dx, dy, rr, c] of [[0, 0, 18, "#3e7a2e"], [-8, 4, 12, "#467c33"], [9, 3, 12, "#3a6e28"], [-3, -8, 11, "#5a9a42"], [6, -6, 9, "#4f8a3a"]]) ellipse(b, cx + dx, cy + dy, rr, rr * 0.8, col(c));
        for (let k = 0; k < 7; k++) b.set(cx - 10 + ((k * 7) % 21), cy - 6 + ((k * 5) % 13), col("#e0483b")); // manzanas
        b.zref = null;
      });
      // el farol (prendido de noche si el interruptor está arriba)
      add(LAMPPOST.x + LAMPPOST.y, () => {
        box(b, LAMPPOST.x - 0.7, LAMPPOST.y - 0.7, z0, 1.4, 1.4, LAMPPOST.h, M("#2a2a2a"));
        zr(LAMPPOST.x, LAMPPOST.y);
        const [lx, ly] = proj(LAMPPOST.x, LAMPPOST.y, z0 + LAMPPOST.h);
        const lit = this.isNight() && this.switchOn(7);
        for (let dy = -4; dy <= 0; dy++) for (let dx = -2; dx <= 2; dx++) b.set(lx + dx, ly + dy, Math.abs(dx) === 2 || dy === -4 ? col("#1a1a1a") : col(lit ? "#fff3b0" : "#5a5a52"));
        b.zref = null;
      });
      // la reja de adelante (bajita)
      add(288 + 96 + 50, () => fillX(b, 288, 0, 192, z0, z0 + 12, (X, y, z) => this.fenceColor(y, z - z0)));
      add(240 + 192 + 50, () => fillY(b, 192, 192, 288, z0, z0 + 12, (x, Y, z) => this.fenceColor(x, z - z0)));
    } else if (r === 8) {
      const z0 = 2 * UP;
      // la baranda del hueco de la escalera
      add(58 + 116, () => {
        for (let x = 28; x <= 90; x += 6) box(b, x - 0.5, 115.5, z0, 1, 1, 13, M("#6a4a2e"));
        box(b, 26, 115.3, z0 + 13, 64, 1.4, 1.4, M("#7a5636", { rim: "#9a7656" }));
        box(b, 89.5, 97, z0, 1, 1, 13, M("#6a4a2e"));
        box(b, 89.3, 97, z0 + 13, 1.4, 19, 1.4, M("#7a5636", { rim: "#9a7656" }));
      });
      // una consola con flores
      add(6 + 153, () => {
        box(b, 1, 140, z0, 9, 26, 12, wood);
        const [vx, vy] = proj(5, 153, z0 + 12);
        zr(5, 153);
        for (let k = 0; k < 4; k++) b.set(vx, vy - k, col("#c94a3a"));
        b.set(vx - 1, vy - 5, col("#f2c230")), b.set(vx + 1, vy - 5, col("#d88ad0")), b.set(vx, vy - 6, col("#ffffff"));
        b.zref = null;
      });
      add(86 + 186, () => this.drawPlant(b, 86, 186, z0));
    } else if (r === 9) {
      const z0 = 2 * UP;
      // la cama grande
      add(47 + 22, () => {
        box(b, 30, 0.5, z0, 34, 2, 22, dark); // cabecera
        box(b, 30, 1, z0, 34, 44, 7, wood);
        box(b, 31, 2, z0 + 7, 32, 42, 4, M("#f0ece0", { rim: "#ffffff" }));
        box(b, 31, 16, z0 + 11, 32, 28, 1.5, M("#6a7fb0", { rim: "#8a9fd0" }));
        box(b, 34, 3, z0 + 11, 11, 8, 3, M("#ffffff"));
        box(b, 49, 3, z0 + 11, 11, 8, 3, M("#ffffff"));
      });
      // veladores con lámparas
      for (const nx of [20, 65]) {
        add(nx + 4 + 5, () => {
          box(b, nx, 1, z0, 9, 9, 10, wood);
          zr(nx + 4.5, 5);
          const [lx, ly] = proj(nx + 4.5, 5, z0 + 10);
          for (let k = 0; k < 4; k++) b.set(lx, ly - k, col("#c9a24a"));
          ellipse(b, lx, ly - 6, 3, 2, col(this.lightLevel(9) > 0 ? "#f4e0a0" : "#8a7a5a"));
          b.zref = null;
        });
      }
      // el ropero (abierto si está mirando adentro)
      add(6 + 70, () => {
        box(b, 1, 56, z0, 10, 28, 44, dark);
        const open = ((act === "wardrobe" || act === "dressing") && ch.spot === "wardrobe") || t < (this.wardrobeOpenUntil || 0);
        fillX(b, 11.05, 57, 83, z0 + 1, z0 + 43, (X, y, z) => {
          if (open && y > 70) return Math.floor(y) % 3 === 0 ? col("#c94a3a") : Math.floor(y) % 3 === 1 ? col("#3a7ac9") : col("#e0b445"); // la ropa
          if (Math.abs(y - 70) < 0.4) return col("#2a1a10");
          if (Math.abs(y - 68.5) < 0.5 && Math.abs(z - z0 - 22) < 2) return col("#c9a24a");
          return col("#5a3e28");
        });
      });
    } else if (r === 12) {
      const z0 = 2 * UP;
      // la cama de visitas
      add(151 + 160, () => {
        box(b, 140, 144.5, z0, 22, 2, 16, wood);
        box(b, 140, 145, z0, 22, 30, 7, wood);
        box(b, 141, 146, z0 + 7, 20, 28, 4, M("#f0ece0"));
        box(b, 141, 155, z0 + 11, 20, 19, 1.5, M("#5a8a5a", { rim: "#7aaa7a" }));
        box(b, 145, 147, z0 + 11, 12, 6, 3, M("#ffffff"));
      });
      // el escritorio con su silla y una lámpara
      add(181 + 152, () => {
        box(b, 172, 145, z0, 18, 8, 12, wood);
        box(b, 178, 156, z0, 6, 6, 7, dark);
        zr(186, 148);
        const [lx, ly] = proj(186, 148, z0 + 12);
        for (let k = 0; k < 4; k++) b.set(lx, ly - k, col("#2a2a2a"));
        ellipse(b, lx, ly - 5, 2.5, 1.5, col("#e0b445"));
        b.zref = null;
      });
    }
  }

  drawPlant(b, x, y, z0) {
    box(b, x - 3, y - 3, z0, 6, 6, 6, M("#a0522d", { rim: "#c0724d" }));
    b.zref = proj(x, y, 0)[1];
    const [px, py] = proj(x, y, z0 + 6);
    for (const [dx, dy] of [[0, -6], [-3, -4], [3, -4], [-2, -9], [2, -8], [0, -11]]) ellipse(b, px + dx, py + dy, 2.5, 2, col("#3e8a3a"));
    b.zref = null;
  }

  // Pared de la cocina: pintada, con azulejos blancos (tipo metro) detrás de los muebles
  kitchenWall(a, z, side) {
    const tiles = side === "y" && a > 112 && a < 176;
    if (tiles && z > 18 && z < 34) {
      const row = Math.floor((z - 18) / 2);
      const off = row % 2 ? 2 : 0;
      if ((z - 18) % 2 < 0.45 || (a + off) % 4 < 0.45) return col("#a09b8f");
      return col("#cdc8bc");
    }
    if (z < 1.5) return col("#8a7a62"); // zócalo
    return Math.floor(z) % 9 === 0 && hash(Math.floor(a), Math.floor(z)) > 0.6 ? col("#9d917a") : col("#a89c82");
  }

  // La cocina (estilo norteamericano), del tamaño de los otros cuartos: refri de acero, mesón blanco con
  // cubierta oscura, cocina con campana, lavaplatos, isla con banquetas, mesita y un reloj.
  drawKitchen(b, withCharacter, cut) {
    const outer = ZCLIP;
    const edge = col("#161616");
    const cap = col("#3a3a3a");
    // piso de baldosas
    fillTop(b, 99, 0, 192, 96, UP, (x, y) => {
      const gx = (x - 99) % 6;
      const gy = y % 6;
      if (gx < 0.4 || gy < 0.4) return col("#7a735f");
      return (Math.floor((x - 99) / 6) + Math.floor(y / 6)) % 2 ? col("#bdb59f") : col("#968e78");
    });
    fillX(b, 192, 0, 96, UP - 6, UP, () => col("#202020"));
    fillY(b, 96, 96, 192, UP - 6, UP, () => col("#262626"));
    // la pared del fondo (sigue la de la despensa)
    fillY(b, 0, 96, 192, UP, UP + 72, (x, Y, z) => this.kitchenWall(x, z - UP, "y"));
    fillTop(b, 96, -4, 192, 0, capZ(UP + 72), () => cap);
    fillX(b, 192, -4, 0, UP, UP + 72, () => edge);
    // la pared con la despensa (con la puerta y el interruptor): se corta mirando la despensa
    ZCLIP = cut;
    const K = DOOR4;
    const S4 = SWITCH4;
    fillX(b, 99, 0, 96, UP, UP + 72, (X, y, z) => {
      if (Math.abs(y - S4.y) < 2.5 && Math.abs(z - S4.z) < 3.5) {
        const onUp = this.lightSwitch4 !== false;
        if (Math.abs(y - S4.y) < 1 && (onUp ? z > S4.z - 0.5 && z < S4.z + 2.4 : z < S4.z + 0.5 && z > S4.z - 2.4)) return col("#fbf8ee");
        if (Math.abs(y - S4.y) < 1.2 && Math.abs(z - S4.z) < 2.6) return col("#4c4a44");
        return Math.abs(y - S4.y) > 2 || Math.abs(z - S4.z) > 3 ? col("#8f8b80") : col("#d2cdbf");
      }
      if (y >= K.y0 && y < K.y1 && z < UP + K.h) {
        if (this.door4Open) return 0;
        if (Math.abs(y - (K.y1 - 2)) < 0.7 && Math.abs(z - UP - 13) < 0.8) return col("#c9a24a");
        return Math.floor(y) % 4 === 0 ? col("#aaa190") : col("#c4bcab"); // puerta blanca de cocina
      }
      if (((Math.abs(y - K.y0) < 0.8 || Math.abs(y - K.y1) < 0.8) && z < UP + K.h + 1) || (y >= K.y0 && y < K.y1 && Math.abs(z - UP - K.h - 0.4) < 0.8)) return col("#8a8272");
      return this.kitchenWall(y, z - UP, "x");
    });
    fillTop(b, 96, 0, 99, 96, capZ(UP + 72), () => cap);
    fillY(b, 96, 96, 99, UP, UP + 72, () => edge);
    // la puerta abierta: girada hacia adentro de la cocina
    ZCLIP = outer;
    const items = [];
    const add = (depth, draw, solid = true) => items.push({ depth, draw, solid });
    const cab = M("#cfc8b6", { rim: "#e2dccc" }); // muebles blancos
    const counterTop = (x, y, w, d, z) => box(b, x, y, z, w, d, 1.5, M("#3a3d42", { rim: "#5a5e64" }));
    const wood = col("#6a4a2e");
    // la puerta abierta, girada hacia adentro de la cocina (en orden con él: si pasa por detrás, la hoja lo tapa)
    if (this.door4Open) add(99 + (K.y1 - K.y0) / 2 + K.y1, () => fillY(b, K.y1, 99, 99 + (K.y1 - K.y0), UP, UP + K.h, (x) => (x > 98 + (K.y1 - K.y0) ? col("#8a8272") : Math.floor(x) % 4 === 0 ? col("#aaa190") : col("#c4bcab"))));
    // el reloj (con la hora de verdad), sobre el lavaplatos
    add(0, () => {
      const [cx, cy] = proj(152, 0, UP + 50);
      b.zref = proj(152, 0, 0)[1];
      ellipse(b, cx, cy, 4, 4, col("#2a2a2a"));
      ellipse(b, cx, cy, 3.2, 3.2, col("#f4f0e4"));
      const d = new Date();
      const hA = (((d.getHours() % 12) + d.getMinutes() / 60) / 12) * Math.PI * 2;
      const mA = (d.getMinutes() / 60) * Math.PI * 2;
      for (let i = 0; i <= 2; i++) b.set(cx + Math.sin(mA) * i, cy - Math.cos(mA) * i, col("#1a1a1a"));
      for (let i = 0; i <= 1.5; i += 0.5) b.set(cx + Math.sin(hA) * i, cy - Math.cos(hA) * i, col("#a33"));
      b.zref = null;
    }, false);
    // el refri de acero (con un dibujo suyo pegado con imán)
    add(107 + 7, () => {
      const open = this.activity === "fridge" && this.ch.spot === "fridge" && this.ch.arrived && this.mode === "life";
      box(b, 100, 1, UP, 12, 13, 44, {
        ...M("#b9bec4", { rim: "#dfe3e7" }),
        leftFn: (x, Y, z) => {
          if (open && z - UP < 43) return x > 110.5 ? col("#8d9298") : z - UP > 2 && Math.floor(z - UP) % 10 === 0 ? col("#c9ced3") : col("#fffbe8"); // adentro, iluminado
          if (Math.abs(z - UP - 28) < 0.4) return col("#7d8288");
          if (Math.abs(x - 110) < 0.5 && ((z - UP > 30 && z - UP < 38) || (z - UP > 14 && z - UP < 24))) return col("#e9ecef");
          if (x > 102 && x < 107 && z - UP > 31 && z - UP < 37) return hash(Math.floor(x * 2), Math.floor(z * 2)) > 0.7 ? col("#d33") : col("#f4f0e4");
          return col("#b4b9bf");
        },
      });
      if (open) fillX(b, 112, 14, 25, UP, UP + 43, (X, y) => (y > 24 ? col("#7d8288") : col("#c9ced3"))); // la puerta abierta
    });
    // el mesón con la cocina y el lavaplatos, contra la pared del fondo
    add(144 + 1, () => {
      box(b, 113, 1, UP, 79, 10, 17, { ...cab, leftFn: (x, Y, z) => (Math.abs(x - 117) < 0.4 || Math.abs(x - 132) < 0.4 || Math.abs(x - 159) < 0.4 || Math.abs(x - 171) < 0.4 || z - UP < 1.2 ? col("#8f897a") : x > 159 && x < 171 && z - UP > 2 ? col("#a5a9ad") : col("#c9c2b0")) });
      counterTop(113, 1, 79, 10.5, UP + 17);
      // la cocina: horno negro con vidrio y cuatro platos
      fillY(b, 11.05, 117, 132, UP + 1, UP + 16, (x, Y, z) => {
        if (z - UP > 13.5) return col(Math.floor(x) % 3 ? "#2a2a2a" : "#c9c4b6"); // perillas
        if (x > 119 && x < 130 && z - UP > 4 && z - UP < 11) return col("#151b20");
        return col("#26292d");
      });
      fillTop(b, 117, 1, 132, 11, UP + 18.6, (x, y) => {
        for (const [bx, by] of [[120.5, 4], [128.5, 4], [120.5, 8.5], [128.5, 8.5]]) if (Math.abs(Math.hypot(x - bx, y - by) - 1.6) < 0.45) return col("#4a4d52");
        return col("#1c1e21");
      });
      // la olla que hierve
      const [px, py] = proj(124.5, 5, UP + 19);
      b.zref = proj(124.5, 5, 0)[1];
      for (let k = 0; k < 4; k++) for (let i = -3; i <= 3; i++) b.set(px + i, py - k, col(k === 3 ? "#b0b6bc" : i === -3 ? "#e0e4e8" : "#8d939a"));
      b.zref = null;
      // el lavaplatos con su llave
      fillTop(b, 146, 3, 158, 10, UP + 18.6, (x, y) => (x < 147 || x > 157 || y < 4 || y > 9 ? col("#9aa0a6") : col("#5c636b")));
      const [fx, fy] = proj(152, 2.5, UP + 19);
      b.zref = proj(152, 2.5, 0)[1];
      for (let k = 0; k < 5; k++) b.set(fx, fy - k, col("#c9ced3"));
      b.set(fx + 1, fy - 4, col("#c9ced3")), b.set(fx + 2, fy - 4, col("#c9ced3")), b.set(fx + 2, fy - 3, col("#c9ced3"));
      // tostadora y cafetera
      const [tx, ty] = proj(139, 5, UP + 18.5);
      for (let k = 0; k < 3; k++) for (let i = -2; i <= 2; i++) b.set(tx + i, ty - k, col(k === 2 && Math.abs(i) < 2 ? "#2a2a2a" : "#c0392b"));
      const [cx, cy] = proj(186, 4, UP + 18.5);
      for (let k = 0; k < 6; k++) for (let i = -1; i <= 1; i++) b.set(cx + i, cy - k, col(k < 2 ? "#3a2a1a" : "#1e1e1e"));
      b.zref = null;
      // campana y gabinetes de arriba
      box(b, 117, 1, UP + 38, 15, 7, 5, M("#b9bec4", { rim: "#dfe3e7" }));
      box(b, 121, 1, UP + 43, 7, 4, 11, M("#a9aeb4"));
      box(b, 134, 1, UP + 34, 10, 6, 16, cab);
      box(b, 160, 1, UP + 34, 32, 6, 16, cab);
    });
    // la isla con dos banquetas
    const I = ISLAND;
    add(I.x + I.w / 2 + I.y + I.d / 2, () => {
      box(b, I.x, I.y, UP, I.w, I.d, I.h - 1.5, M("#5d7a8c", { rim: "#7d9aac" }));
      box(b, I.x - 1, I.y - 1, UP + I.h - 1.5, I.w + 2, I.d + 2, 1.5, M("#b8ad94", { rim: "#cfc4aa" }));
      const [fx, fy] = proj(I.x + 10, I.y + 9, UP + I.h);
      b.zref = proj(I.x + 10, I.y + 9, 0)[1];
      ellipse(b, fx, fy - 1, 4, 1.6, col("#7a5a36"));
      for (const [dx, c] of [[-2, "#d33"], [0, "#f2c230"], [2, "#5aa03a"], [-1, "#e8862a"]]) b.set(fx + dx, fy - 2 - (dx === -1 ? 1 : 0), col(c));
      b.zref = null;
    });
    for (const sx of [134, 146]) {
      add(sx + 69, () => {
        box(b, sx - 0.5, 68.5, UP, 1, 1, 13, M("#2a2a2a"));
        box(b, sx - 3, 66, UP + 13, 6, 6, 1.5, M("#7a5a36", { rim: "#9a7a56" }));
      });
    }
    // una mesita en el rincón de adelante
    add(178 + 80, () => {
      box(b, 170, 72, UP, 16, 16, 15, { top: "#8a6a48", left: "#6a4a2e", right: "#4e3420", rightFn: (X, y, z) => (z - UP > 13.5 || (y > 73 && y < 87 && z - UP < 13) ? 0 : wood), leftFn: (x, Y, z) => (z - UP > 13.5 || (x > 171 && x < 185 && z - UP < 13) ? 0 : wood) });
    });
    for (const it of this.loose) if (roomOf(it) === 4) add(it.x + it.y, () => this.drawFood(b, it), false);
    if (roomOf(this.rat) === 4) add(this.rat.x + this.rat.y, () => this.drawRat(b), false);
    if (withCharacter) add(this.ch.x + this.ch.y + 0.5, () => this.drawCharacter(b), false);
    items.sort((a, c) => a.depth - c.depth);
    for (const it of items) {
      ZCLIP = it.solid ? cut : outer; // los muebles se cortan como la pared; él no
      it.draw();
    }
    ZCLIP = outer;
    // la olla echa vapor
    if (Math.random() < 0.04) {
      const [px, py] = proj(124.5, 5, UP + 23);
      this.spawn("smoke", px, py, 4);
    }
    if (this.activity === "sink" && this.ch.spot === "sink" && this.ch.arrived && Math.random() < 0.3) {
      const [fx, fy] = proj(154, 2.5, UP + 22);
      this.spawn("drip", fx, fy, 4);
    }
  }



  // ---------- La despensa (arriba del sótano) ----------
  drawRoom3(b, withCharacter) {
    const edge = col("#161616");
    const cap = col("#3a3a3a");
    // paredes (las mismas del sótano, que siguen hacia arriba) y su borde
    fillX(b, 0, -4, 96, UP, UP + 72, (X, y, z) => this.wallLeft(y, z - UP));
    fillY(b, 96, -4, 0, UP, UP + 72, () => edge);
    fillTop(b, -4, -4, 0, 96, capZ(UP + 72), () => cap);
    fillY(b, 0, 0, 96, UP, UP + 72, (x, Y, z) => this.wallRight(x, z - UP));
    fillX(b, 96, -4, 0, UP, UP + 72, () => edge);
    fillTop(b, 0, -4, 96, 0, capZ(UP + 72), () => cap);
    // piso de tablas
    fillTop(b, 0, 0, 96, 96, UP, (x, y, z, px, py) => {
      let c = Math.floor(x / 6) % 2 ? col("#5a3f28") : col("#634530");
      if (x % 6 < 0.6) c = col("#3e2a1a");
      if (hash(px, py) > 0.95) c = col("#704e34");
      if (x < 2.5 || y < 2.5) c = tweak(c, -0.3);
      return c;
    });
    fillX(b, 96, 0, 96, UP - 6, UP, () => col("#202020"));
    fillY(b, 96, 20, 96, UP - 6, UP, () => col("#262626")); // (donde llega la escalera queda abierto)
    const items = [];
    const add = (depth, draw) => items.push({ depth, draw });
    // estantes llenos de latas y frascos en las dos paredes
    add(0, () => {
      for (const z of SHELF_Z) this.drawShelf(b, "y", 8, 88, UP + z);
      for (const z of SHELF_Z) this.drawShelf(b, "x", 20, 80, UP + z);
      // interruptor de la despensa (palanquita arriba = prendida)
      fillX(b, 0, SWITCH3.y - 2.5, SWITCH3.y + 2.5, SWITCH3.z - 3.5, SWITCH3.z + 3.5, (X, y, z) => {
        const onUp = this.lightSwitch3;
        const lever = Math.abs(y - SWITCH3.y) < 1 && (onUp ? z > SWITCH3.z - 0.5 && z < SWITCH3.z + 2.4 : z < SWITCH3.z + 0.5 && z > SWITCH3.z - 2.4);
        if (lever) return col("#fbf8ee");
        if (Math.abs(y - SWITCH3.y) < 1.2 && Math.abs(z - SWITCH3.z) < 2.6) return col("#4c4a44");
        return Math.abs(y - SWITCH3.y) > 2 || Math.abs(z - SWITCH3.z) > 3 ? col("#8f8b80") : col("#d2cdbf");
      });
    });
    // la puerta abierta queda girada hacia adentro de la despensa
    if (this.door2Open) add(1, () => fillX(b, DOOR2.x0, 96 - (DOOR2.x1 - DOOR2.x0), 96, UP, UP + DOOR2.h, (X, y) => (y < 97 - (DOOR2.x1 - DOOR2.x0) ? col("#2a1a10") : Math.floor(y) % 4 === 0 ? col("#4e3420") : col("#7a5636"))));
    // un saco de harina y una caja de papas en el piso
    add(84 + 84, () => {
      const [cx, cy] = proj(84, 84, UP);
      b.zref = proj(84, 84, 0)[1];
      ellipse(b, cx, cy - 4, 6, 5, col("#1c1c1c"));
      ellipse(b, cx, cy - 4, 5.2, 4.4, col("#d8ccb0"));
      ellipse(b, cx - 1, cy - 8, 2.5, 1.2, col("#b8a888"));
      b.set(cx, cy - 4, col("#a33")), b.set(cx + 1, cy - 4, col("#a33"));
      b.zref = null;
    });
    const B = this.box;
    add(B.x + B.w / 2 + B.y + B.d / 2, () => {
      this.drawCrate(b, B.x, B.y, B.w, B.d, B.h, null, UP);
      const [cx, cy] = proj(B.x + B.w / 2, B.y + B.d / 2, UP + B.h);
      for (const [dx, dy] of [[-3, 0], [0, -1], [3, 0], [-1, 1], [2, 1]]) ellipse(b, cx + dx, cy + dy - 1, 1.4, 1, col("#a07a4a"));
    });
    for (const it of this.loose) if (roomOf(it) === 3) add(it.x + it.y, () => this.drawFood(b, it));
    if (roomOf(this.rat) === 3) add(this.rat.x + this.rat.y, () => this.drawRat(b));
    if (withCharacter) {
      const ch = this.ch;
      add(ch.x + ch.y + 0.5, () => this.drawCharacter(b));
    }
    items.sort((a, c) => a.depth - c.depth);
    for (const it of items) it.draw();
  }

  // Un estante pegado a la pared ("y": la de atrás a la derecha; "x": la izquierda) con latas y frascos
  drawShelf(b, wall, a0, a1, z) {
    const wood = M("#6b4a2e", { rim: "#8a6a48" });
    if (wall === "y") box(b, a0, 0, z - 1.5, a1 - a0, 7, 1.5, wood);
    else box(b, 0, a0, z - 1.5, 7, a1 - a0, 1.5, wood);
    for (const sl of this.slots) {
      if (sl.wall !== wall || UP + sl.z !== z) continue;
      const [X, Y] = this.slotScreen(sl);
      if (!sl.full) {
        // el lugar vacío: una marquita limpia en el polvo de la repisa
        for (let dx = -1; dx <= 1; dx++) b.set(X + dx, Y, col("#8a6a48"));
        continue;
      }
      b.zref = (sl.wall === "y" ? proj(sl.a, 3.5, 0) : proj(3.5, sl.a, 0))[1];
      this.drawFoodPx(b, X, Y, sl);
      b.zref = null;
    }
  }

  // Una lata (metal con etiqueta) o un frasco (vidrio con algo adentro y tapa), parado en X, Y
  drawFoodPx(b, X, Y, it) {
    const c = col(it.color);
    if (it.kind === "can") {
      for (let dy = 1; dy <= 4; dy++) for (let dx = -1; dx <= 1; dx++) {
        let v = dy === 2 || dy === 3 ? (dx === -1 ? tweak(c, 0.25) : c) : dx === -1 ? col("#e4e8ec") : col("#9aa0a6");
        if (dy === 4 && it.open) v = dx === 0 ? col("#2a2a2a") : col("#e4e8ec"); // abierta
        b.set(X + dx, Y - dy, v);
      }
      if (it.open) b.set(X + 2, Y - 5, col("#cfd4d8")), b.set(X + 1, Y - 5, col("#9aa0a6")); // la tapa levantada
    } else {
      for (let dy = 1; dy <= 5; dy++) for (let dx = -1; dx <= 1; dx++) {
        let v = dy === 5 ? col("#c9a24a") : dy <= 3 ? (dx === -1 ? tweak(c, 0.3) : c) : col("#b8c8cc");
        if (dy === 5 && it.open) v = dx === 0 ? tweak(c, -0.3) : col("#b8c8cc"); // sin tapa
        b.set(X + dx, Y - dy, v);
      }
    }
  }

  // Lo que hay suelto en el piso
  drawFood(b, it) {
    b.zref = proj(it.x, it.y, 0)[1];
    this.drawFoodAt(b, it);
    b.zref = null;
  }

  drawFoodAt(b, it) {
    const fl = this.floorAt(it.x, it.y, it.level);
    const [px, py] = proj(it.x, it.y, fl);
    const X = Math.round(px);
    const Y = Math.round(py);
    for (let dx = -2; dx <= 2; dx++) b.dim(X + dx, Y, 0.35);
    this.drawFoodPx(b, X, Y - Math.round(it.fz || 0), it);
  }

  // ---------- La comida de la despensa ----------
  makeSlots() {
    const slots = [];
    for (const [wall, a0, a1] of [["y", 8, 88], ["x", 20, 80]]) {
      SHELF_Z.forEach((z, level) => {
        const seed = (wall === "y" ? 0 : 3) + level;
        for (let a = a0 + 2, i = 0; a < a1 - 2; a += 4.5, i++) {
          const kind = hash(i + seed * 31, seed) > 0.45 ? "can" : "jar";
          const pal = kind === "can" ? CAN_COLORS : JAR_COLORS;
          slots.push({ wall, a, level, z, kind, color: pal[Math.floor(hash(i, seed + 7) * pal.length)], full: true });
        }
      });
    }
    return slots;
  }

  slotScreen(sl) {
    const [px, py] = sl.wall === "y" ? proj(sl.a, 3.5, UP + sl.z) : proj(3.5, sl.a, UP + sl.z);
    return [Math.round(px), Math.round(py)];
  }

  // ¿La caja tapa ese lugar de la repisa de abajo?
  boxBlocks(sl) {
    const B = this.box;
    if (sl.level !== 0) return false;
    if (sl.wall === "x") return B.x < 6 && sl.a > B.y - 1.5 && sl.a < B.y + B.d + 1.5;
    return B.y < 6 && sl.a > B.x - 1.5 && sl.a < B.x + B.w + 1.5;
  }

  // ¿La caja está justo debajo (para subirse y alcanzar la segunda repisa)?
  boxUnder(sl) {
    const B = this.box;
    if (sl.wall === "x") return B.x <= 2 && sl.a >= B.y + 1.5 && sl.a <= B.y + B.d - 1.5;
    return B.y <= 2 && sl.a >= B.x + 1.5 && sl.a <= B.x + B.w - 1.5;
  }

  boxSpotFor(sl) {
    const B = this.box;
    if (sl.wall === "x") return { x: 1, y: clamp(sl.a - B.d / 2, 1, 95 - B.d) };
    return { x: clamp(sl.a - B.w / 2, 1, 95 - B.w), y: 1 };
  }

  // Correr la caja a un lado para sacar lo que hay detrás
  boxAwayFrom(sl) {
    const B = this.box;
    const len = sl.wall === "x" ? B.d : B.w;
    let a = sl.a + 3;
    if (a + len > 94) a = sl.a - 3 - len;
    return sl.wall === "x" ? { x: B.x, y: clamp(a, 1, 95 - B.d) } : { x: clamp(a, 1, 95 - B.w), y: B.y };
  }

  boxTop(sl) {
    const B = this.box;
    if (sl.wall === "x") return { x: B.x + B.w * 0.55, y: clamp(sl.a, B.y + 2, B.y + B.d - 2), level: 1 };
    return { x: clamp(sl.a, B.x + 2, B.x + B.w - 2), y: B.y + B.d * 0.55, level: 1 };
  }

  boxFront(sl) {
    const B = this.box;
    const top = this.boxTop(sl);
    return sl.wall === "x" ? { x: B.x + B.w + 3, y: top.y, level: 1 } : { x: top.x, y: B.y + B.d + 3, level: 1 };
  }

  facing(sl) {
    return { view: "back", mirror: sl.wall === "x" };
  }

  // Tiene hambre: busca algo que alcance (o una lata que le abriste en el piso)
  startMeal() {
    const rooms = this.reachableRooms();
    const ok = (it) => rooms.includes(roomOf(it));
    const ready = this.loose.find((it) => ok(it) && (it.open || it.kind === "jar"));
    if (ready) return this.fetchLoose(ready), true;
    if (!rooms.includes(3)) return false;
    const cands = this.slots.filter((sl) => sl.full && sl.level < 2);
    if (!cands.length) return false;
    const sl = cands[Math.floor(Math.random() * cands.length)];
    this.meal = { slot: sl, label: "buscando comida" };
    this.reachSlot(sl);
    return true;
  }

  reachSlot(sl) {
    const m = this.meal;
    if (sl.level === 0 && this.boxBlocks(sl)) return this.pushBox(this.boxAwayFrom(sl), () => this.reachSlot(sl)); // primero corre la caja
    if (sl.level === 1 && !this.boxUnder(sl)) return this.pushBox(this.boxSpotFor(sl), () => this.reachSlot(sl)); // la pone debajo
    const f = this.facing(sl);
    if (sl.level === 1) {
      this.mealWalk({ ...this.boxFront(sl), ...f }, () => this.mealClimb(sl, true, () => this.takeSlot(sl, true)), "va a subirse a la caja");
    } else {
      const front = sl.wall === "x" ? { x: 10, y: sl.a } : { x: sl.a, y: 10 };
      this.mealWalk({ ...front, level: 1, ...f }, () => this.takeSlot(sl, false), sl.kind === "jar" ? "va por un frasco" : "va por una lata");
    }
    m.slot = sl;
  }

  mealWalk(pt, then, label) {
    const m = this.meal;
    SPOTS.meal = { x: pt.x, y: pt.y, z: 0, level: pt.level || 0, pose: pt.pose || "stand", view: pt.view || "front", mirror: pt.mirror };
    m.step = "walk";
    m.then = then;
    if (label) m.label = label;
    this.ch.spot = null;
    this.goTo("meal");
  }

  mealWait(sec, arm, then, label) {
    const m = this.meal;
    Object.assign(m, { step: "wait", until: this.t + sec, arm, then });
    if (label) m.label = label;
  }

  // Empuja la caja hasta "to" (él va detrás, con los brazos estirados)
  pushBox(to, then) {
    const m = this.meal;
    const B = this.box;
    const cx = B.x + B.w / 2;
    const cy = B.y + B.d / 2;
    let dx = to.x - B.x;
    let dy = to.y - B.y;
    const L = Math.hypot(dx, dy);
    if (L < 0.5) return then();
    dx /= L;
    dy /= L;
    const half = (Math.abs(dx) * B.w + Math.abs(dy) * B.d) / 2 + 3;
    m.push = { to, dx, dy, half, then };
    const P = { x: clamp(cx - dx * half, 3, 93), y: clamp(cy - dy * half, 3, 93), level: 1 };
    this.mealWalk({ ...P, view: dx + dy >= 0 ? "front" : "back", mirror: dx - dy < 0 }, () => {
      // si la caja se movió mientras llegaba, vuelve a ponerse detrás
      const B2 = this.box;
      if (Math.hypot(B2.x + B2.w / 2 - cx, B2.y + B2.d / 2 - cy) > 2) return this.pushBox(to, then);
      // primero apoya las manos en la caja y se afirma; después empuja
      this.mealWait(0.6, "push", () => Object.assign(m, { step: "push", arm: "push", lean: 1, label: "empujando la caja" }), "se afirma de la caja");
      m.lean = 1;
    }, "va a empujar la caja");
  }

  mealClimb(sl, up, then) {
    const m = this.meal;
    const top = this.boxTop(sl);
    const front = this.boxFront(sl);
    m.anim = { up, from: up ? front : top, to: up ? top : front, h: this.box.h, t0: this.t, dur: up ? 1.4 : 1.1, landed: false };
    Object.assign(m, { step: "climb", then, label: up ? "subiéndose a la caja" : "bajándose de la caja" });
    this.env("creak", 0.4);
  }

  // Lo saca de la repisa: el lugar queda vacío
  takeSlot(sl, onBox) {
    const m = this.meal;
    const ch = this.ch;
    Object.assign(ch, this.facing(sl));
    if (!sl.full) {
      // ya no estaba (lo sacaste tú): se queda mirando y se va
      this.emote = { name: "q", color: col("#ffd36b"), start: this.t, until: this.t + 1.6 };
      return this.mealWait(1.2, null, () => (onBox ? this.mealClimb(sl, false, () => this.endMeal()) : this.endMeal()));
    }
    this.mealWait(0.8, "grab", () => {
      if (!sl.full) return this.takeSlot(sl, onBox); // justo se lo llevaron
      sl.full = false;
      m.item = { kind: sl.kind, color: sl.color, open: false, from: sl };
      this.env("clink", 0.6);
      this.mealWait(0.5, "grab", () => this.mealWait(0.35, "hold", () => this.afterTake(sl, onBox)));
    }, sl.kind === "jar" ? "sacando un frasco" : "sacando una lata");
  }

  afterTake(sl, onBox) {
    const m = this.meal;
    const ch = this.ch;
    {
      const down = (f) => (onBox ? this.mealClimb(sl, false, f) : f());
      if (sl.kind === "can") {
        // una lata: no la puede abrir
        this.mealWait(3, "tryopen", () => {
          this.emote = { name: "q", color: col("#9a9a9a"), start: this.t, until: this.t + 1.6 };
          this.sfx("sad");
          if (Math.random() < 0.5) {
            // la deja donde estaba: la sube, la pone y baja la mano
            this.mealWait(0.6, "grab", () => {
              if (!sl.full) (sl.full = true), (sl.kind = m.item.kind), (sl.color = m.item.color);
              else this.dropItem(m.item, onBox ? this.boxFront(sl) : ch);
              m.item = null;
              this.env("clink", 0.5);
              this.mealWait(0.3, "grab", () => down(() => this.endMeal()));
            }, "dejando la lata en su lugar");
          } else {
            // la suelta y cae al piso
            this.dropItem(m.item, ch, 12 + (ch.boost || 0));
            m.item = null;
            this.mealWait(0.6, null, () => down(() => this.endMeal()), "suelta la lata");
          }
        }, "tratando de abrir la lata");
      } else {
        down(() => this.openJar());
      }
    }
  }

  openJar() {
    this.mealWait(1.2, "tryopen", () => {
      this.meal.item.open = true;
      this.env("ting", 0.6);
      // la tapa sale volando
      for (let i = 0; i < 3; i++) this.spawn("spark2", this.head.x, this.head.y + 12);
      this.mealWait(0.4, "hold", () => this.eatItem());
    }, "abriendo el frasco");
  }

  // Va a buscar algo que está en el piso
  fetchLoose(it) {
    if (!this.meal) this.meal = { label: "va por la lata" };
    const m = this.meal;
    m.follow = it;
    this.mealWalk({ x: clamp(it.x + 2, 3, 93), y: it.y + 2, level: it.level }, () => {
      if (!this.loose.includes(it)) return this.endMeal(); // ya no está
      if (Math.hypot(it.x + 2 - this.ch.x, it.y + 2 - this.ch.y) > 4) return this.fetchLoose(it); // la moviste: la sigue
      this.loose = this.loose.filter((q) => q !== it);
      m.follow = null;
      m.item = it;
      this.env("clink", 0.5);
      // se agacha a recogerla
      m.pose = "crouch";
      return this.mealWait(0.5, "hold", () => {
        m.pose = null;
        this.afterPickup(it);
      }, "recogiendo la lata");
    }, it.kind === "jar" ? "va por el frasco" : "va por la lata");
  }

  afterPickup(it) {
    const m = this.meal;
    {
      if (!it.open) {
        if (it.kind === "jar") return this.openJar();
        return this.mealWait(2.5, "tryopen", () => {
          this.dropItem(it, this.ch, 12);
          m.item = null;
          this.sfx("sad");
          this.endMeal();
        }, "tratando de abrir la lata");
      }
      // una lata abierta: se la come así o la calienta en su microondas
      if (it.kind === "can" && this.reachableRooms().includes(1) && Math.random() < 0.5) return this.heatItem();
      this.eatItem();
    }
  }

  heatItem() {
    const m = this.meal;
    this.mealWalk({ x: SPOTS.micro.x, y: SPOTS.micro.y, level: 0, view: "back", mirror: true }, () => {
      // abre, la mete, cierra… espera… pitido, abre y la saca
      this.env("clunk");
      this.mealWait(0.6, "grab", () => {
        m.inMicro = true;
        this.env("clunk");
        this.mealWait(7, null, () => {
          this.env("beep");
          this.mealWait(0.5, "grab", () => {
            m.inMicro = false;
            this.env("clunk");
            this.mealWait(0.5, "grab", () => this.mealWait(0.3, "hold", () => this.eatItem()));
          }, "sacando la lata del microondas");
        }, "calentando la lata en el microondas");
      }, "metiendo la lata al microondas");
    }, "lleva la lata al microondas");
  }

  // Cocina lo que sacó de la despensa: lo echa a la olla, revuelve, sale vapor, y se lo come
  cookItem() {
    const m = this.meal;
    m.cooked = true;
    this.mealWalk({ ...SPOTS.stove }, () => {
      this.mealWait(0.6, "grab", () => {
        m.inMicro = true; // ya no lo tiene en la mano: está en la olla
        this.env("splash", 0.5);
        this.mealWait(8, "push", () => {
          this.env("ding");
          this.mealWait(0.5, "grab", () => {
            m.inMicro = false;
            m.item.open = true;
            this.mealWait(0.3, "hold", () => this.eatItem());
          }, "sirviéndose");
        }, "cocinando en la olla");
      }, "echándolo a la olla");
    }, "lleva la comida a la cocina");
  }

  // Se la come: sentado o caminando, metiendo la mano y afirmándola con la otra
  eatItem() {
    const m = this.meal;
    const ch = this.ch;
    const done = () => {
      m.item = null;
      this.puff();
      this.sfx("happy");
      this.endMeal();
    };
    m.arm = null;
    // a veces lo cocina primero en la olla de la cocina
    if (!m.cooked && m.item?.open && this.reachableRooms().includes(4) && Math.random() < 0.45) return this.cookItem();
    // o se lo come en el sillón de la sala
    if (this.reachableRooms().includes(5) && Math.random() < 0.3) {
      return this.mealWalk({ ...SPOTS.sofa }, () => this.mealWait(12, "eat", done, "comiendo en el sillón"), "lleva la comida al sillón");
    }
    if (Math.random() < 0.5) {
      const spot = roomOf(ch) === 3 && Math.random() < 0.5 ? SPOTS.pantryEat : { x: ch.x, y: ch.y, level: ch.level || 0 };
      this.mealWalk({ x: spot.x, y: spot.y, level: spot.level, pose: "sit", view: "front" }, () => this.mealWait(12, "eat", done, "comiendo sentado"), "comiendo");
    } else {
      Object.assign(m, { step: "eatwalk", until: this.t + 14, then: done, arm: "eat", label: "comiendo mientras camina" });
      this.ch.arrived = true;
      this.ch.spot = null;
    }
  }

  updateMeal(dt) {
    const m = this.meal;
    const ch = this.ch;
    const t = this.t;
    const next = () => {
      const f = m.then;
      m.then = null;
      m.step = "idle";
      f?.();
    };
    if (m.step === "walk") {
      if (!ch.arrived) return;
      const S = SPOTS.meal;
      // no llegó (le cerraron la puerta, o no se puede llegar): lo deja
      if (ch.spot !== "meal" || Math.hypot(ch.x - S.x, ch.y - S.y) > 2 || (ch.level || 0) !== (S.level || 0)) return this.abortMeal();
      next();
    } else if (m.step === "wait") {
      if (m.arm === "tryopen" && t > (m.nextGrunt || 0)) (m.nextGrunt = t + 1), this.sfx("grunt");
      if (m.label === "cocinando en la olla") {
        if (Math.random() < dt * 4) {
          const [px, py] = proj(124.5, 5, UP + 24);
          this.spawn("smoke", px + (Math.random() - 0.5) * 4, py, 4);
        }
        if (t > (m.nextSizzle || 0)) (m.nextSizzle = t + 1.6), this.env("crackle", 0.4);
      }
      if (t >= m.until) next();
    } else if (m.step === "push") {
      const B = this.box;
      const P = m.push;
      const dx = P.to.x - B.x;
      const dy = P.to.y - B.y;
      const L = Math.hypot(dx, dy);
      // empuja a tirones: fuerza, avanza, toma aire
      const effort = Math.max(0, Math.sin(t * 5));
      const sp = (2 + 9 * effort) * dt;
      if (L <= sp) {
        B.x = P.to.x;
        B.y = P.to.y;
        m.arm = null;
        m.lean = 0;
        this.env("thud", 0.4);
        // se endereza y se sacude las manos
        return this.mealWait(0.4, null, () => P.then(), "se sacude las manos");
      }
      if (effort > 0.9 && Math.random() < dt * 8) {
        const [px, py] = proj(B.x + B.w / 2 - P.dx * B.w * 0.5, B.y + B.d / 2 - P.dy * B.d * 0.5, UP);
        this.spawn("puff", px, py, 3); // polvito donde la caja raspa el piso
      }
      B.x += (dx / L) * sp;
      B.y += (dy / L) * sp;
      ch.x = clamp(B.x + B.w / 2 - P.dx * P.half, 2, 94);
      ch.y = clamp(B.y + B.d / 2 - P.dy * P.half, 2, 94);
      ch.moving = true;
      ch.view = P.dx + P.dy >= 0 ? "front" : "back";
      ch.mirror = P.dx - P.dy < 0;
      ch.frameT += dt * (0.3 + effort);
      if (ch.frameT > 0.2) (ch.frameT = 0), (ch.frame = (ch.frame + 1) % 4);
      if (t > (m.nextScrape || 0)) (m.nextScrape = t + 0.9), this.env("creak", 0.25);
      if (t > (m.nextGrunt || 0)) (m.nextGrunt = t + 2.5 + Math.random() * 2), this.sfx("grunt");
    } else if (m.step === "climb") {
      const A = m.anim;
      const k = clamp((t - A.t0) / A.dur, 0, 1);
      const hold = m.item ? "hold" : null;
      const seg = (a, b2) => clamp((k - a) / (b2 - a), 0, 1);
      if (A.up) {
        // manos en el borde y se agacha → se impulsa (rodilla arriba) → arrodillado arriba → se para
        if (k < 0.25) Object.assign(m, { pose: "crouch", arm: "push", lean: 1 }), Object.assign(ch, A.from), (ch.boost = 0);
        else if (k < 0.6) {
          const q = ease(seg(0.25, 0.6));
          Object.assign(m, { pose: "kneel", arm: "push", lean: 1 });
          ch.x = lerp(A.from.x, A.to.x, q);
          ch.y = lerp(A.from.y, A.to.y, q);
          ch.boost = A.h * q + Math.sin(q * Math.PI) * 3;
        } else if (k < 0.85) {
          Object.assign(m, { pose: "kneel", arm: null, lean: 0 });
          Object.assign(ch, { x: A.to.x, y: A.to.y, boost: A.h });
          if (!A.landed) (A.landed = true), this.env("thud", 0.3);
        } else Object.assign(m, { pose: "crouch", arm: null, lean: 0 });
      } else {
        // se agacha en el borde → salta → cae agachado → se para
        if (k < 0.25) Object.assign(m, { pose: "crouch", arm: hold, lean: 0 }), (ch.boost = A.h);
        else if (k < 0.65) {
          const q = seg(0.25, 0.65);
          Object.assign(m, { pose: hold ? "stand" : "flail", arm: hold, lean: 0 });
          ch.x = lerp(A.from.x, A.to.x, q);
          ch.y = lerp(A.from.y, A.to.y, q);
          ch.boost = A.h * (1 - q) + Math.sin(q * Math.PI) * 5;
        } else {
          Object.assign(m, { pose: "crouch", arm: hold, lean: 0 });
          Object.assign(ch, { x: A.to.x, y: A.to.y, boost: 0 });
          if (!A.landed) (A.landed = true), this.env("thud", 0.5), this.spawn("puff", this.head.x, this.head.foot);
        }
      }
      if (k >= 1) {
        ch.boost = A.up ? A.h : 0;
        Object.assign(m, { pose: null, arm: null, lean: 0 });
        next();
      }
    } else if (m.step === "eatwalk") {
      if (t >= m.until) return next();
      if (ch.arrived) {
        // camina comiendo por el cuarto donde está
        const r = roomOf(ch);
        const y0 = r === 2 ? 108 : 14;
        SPOTS.meal = { x: 22 + Math.random() * 62, y: y0 + Math.random() * 70, z: 0, level: r === 3 ? 1 : 0, pose: "stand", view: "front" };
        ch.spot = null;
        this.goTo("meal");
      }
    }
  }

  endMeal() {
    this.meal = null;
    this.ch.boost = 0;
    if (this.activity === "pantry_eat") this.activityUntil = 0;
  }

  // Lo interrumpieron (lo tomaste, le hablaste, se cerró la puerta…): suelta lo que tenía
  abortMeal() {
    const m = this.meal;
    if (!m) return;
    const ch = this.ch;
    if (ch.boost && m.slot && !this.toss) Object.assign(ch, this.boxFront(m.slot));
    if (m.item) this.dropItem(m.item, m.inMicro ? { x: SPOTS.micro.x + 4, y: SPOTS.micro.y + 3, level: 0 } : ch, m.inMicro ? 0 : 12 + (ch.boost || 0));
    this.meal = null;
    ch.boost = 0;
    if (this.activity === "pantry_eat") this.activityUntil = 0;
  }

  dropItem(it, at, h = 0) {
    let p = { x: at.x + (Math.random() - 0.5) * 6, y: at.y + 2 + Math.random() * 3, level: at.level || 0 };
    if (at.onStairs) p = { x: 26 + Math.random() * 4, y: 182, level: 0 };
    if (at.onUp) p = { x: 60, y: 125, level: 1 };
    const RR = ROOMS[roomOf(p)];
    p.x = clamp(p.x, RR.x0 + 4, RR.x1 - 4);
    p.y = clamp(p.y, RR.y0 + 4, RR.y1 - 4);
    this.loose.push({ kind: it.kind, color: it.color, open: it.open, x: p.x, y: p.y, level: p.level, fz: h, vz: 0 });
    if (!h) this.env("clank", 0.4);
  }

  // Lo que se cae: baja, rebota un poquito y suena
  updateFalling(dt) {
    for (const it of this.loose) {
      if (!it.fz && !it.vz) continue;
      it.vz = (it.vz || 0) - 260 * dt;
      it.fz = (it.fz || 0) + it.vz * dt;
      if (it.fz <= 0) {
        it.fz = 0;
        if (it.vz < -45) (it.vz = -it.vz * 0.3), this.env("clank", 0.5);
        else it.vz = 0;
      }
    }
  }

  // ---------- Tocar la comida ----------
  floorPoint(cx, cy, z) {
    const [lx, ly] = this.toLow(cx, cy);
    const u = lx - OX;
    const w = 2 * (ly - OY + z);
    return [(w + u) / 2, (w - u) / 2];
  }

  foodAt(cx, cy) {
    const [lx, ly] = this.toLow(cx, cy);
    for (const it of this.loose) {
      if (ROOMS[roomOf(it)].level !== this.viewFloor) continue;
      const [px, py] = proj(it.x, it.y, this.floorAt(it.x, it.y, it.level));
      if (Math.abs(lx - px) < 4 && ly > py - 8 && ly < py + 3) return { loose: it };
    }
    if (this.viewFloor !== 1) return null;
    for (const sl of this.slots) {
      if (sl.full) continue;
      const [X, Y] = this.slotScreen(sl);
      if (Math.hypot(lx - X, ly - (Y - 2)) < 3.5) return { slot: sl };
    }
    const B = this.box;
    const [x0, x1, y0, y1] = this.boxScreen(B.x, B.x + B.w, B.y, B.y + B.d, UP, UP + B.h);
    if (lx > x0 && lx < x1 && ly > y0 && ly < y1) return { box: true };
    return null;
  }

  // Un toque en un lugar vacío de la repisa: le haces "restock"
  restock(sl) {
    sl.full = true;
    sl.kind = Math.random() < 0.5 ? "can" : "jar";
    const pal = sl.kind === "can" ? CAN_COLORS : JAR_COLORS;
    sl.color = pal[Math.floor(Math.random() * pal.length)];
    this.env("clink", 0.8);
    const [X, Y] = this.slotScreen(sl);
    this.spawn("puff", X, Y - 3);
    this.lastInteraction = this.t;
  }

  // Tocas una lata del piso: se abre (y él viene a comérsela)
  openLoose(it) {
    this.lastInteraction = this.t;
    if (it.open) return;
    it.open = true;
    this.env("clank", 0.7);
    const [px, py] = proj(it.x, it.y, this.floorAt(it.x, it.y, it.level));
    this.spawn("puff", px, py - 5);
    const ch = this.ch;
    if (this.mode !== "life" || this.toss || this.placed || this.meal || this.gift || ACTIVITIES[this.activity]?.keep) return;
    if (!this.reachableRooms().includes(roomOf(it))) return;
    this.emote = { name: "bang", color: col("#ffd36b"), start: this.t, until: this.t + 1.2 };
    this.sfx("curious");
    ch.seat = null;
    this.activity = "pantry_eat";
    this.activityUntil = Infinity;
    this.fetchLoose(it);
  }

  dragFood(p, cx, cy) {
    const f = p.food;
    if (f.box) {
      if (this.meal && (this.meal.step === "push" || this.meal.step === "climb" || this.ch.boost)) this.abortMeal();
      const B = this.box;
      const [x, y] = this.floorPoint(cx, cy, UP + B.h / 2);
      B.x = clamp(x - B.w / 2, 1, 95 - B.w);
      B.y = clamp(y - B.d / 2, 1, 95 - B.d);
      if (performance.now() > (p.scrape || 0)) (p.scrape = performance.now() + 700), this.env("creak", 0.2);
    } else if (f.loose) {
      const it = f.loose;
      const [x, y] = this.floorPoint(cx, cy, (it.level || 0) * UP + 2);
      const y0 = !it.level && it.y > 96 ? 100 : 4;
      it.x = clamp(x, 4, 92);
      it.y = clamp(y, y0, y0 + 88);
    }
  }

  // Sueltas una lata o un frasco: si es en un lugar vacío de la repisa, queda guardado ahí
  dropFood(p, cx, cy) {
    const it = p.food.loose;
    if (!it) return this.env("thud", 0.3);
    const [lx, ly] = this.toLow(cx, cy);
    if (this.viewFloor === 1) {
      let best = null;
      let bd = 7;
      for (const sl of this.slots) {
        if (sl.full) continue;
        const [X, Y] = this.slotScreen(sl);
        const d = Math.hypot(lx - X, ly - (Y - 2));
        if (d < bd) (bd = d), (best = sl);
      }
      if (best) {
        Object.assign(best, { full: true, kind: it.kind, color: it.color });
        this.loose = this.loose.filter((q) => q !== it);
        this.env("clink", 0.8);
        return;
      }
    }
    this.env("clank", 0.3);
  }

  // Concreto gris en bloques, con grietas (las paredes del sótano y de la despensa)
  makeWallFns() {
    if (this.wallLeft) return;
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
    this.wallLeft = wallFn("#2c2c2c", this.leftCrack);
    this.wallBack = wallFn("#262626", this.rightCrack);
    this.wallRight = wallFn("#2a2a2a", new Set());
  }

  drawWalls(b) {
    // Concreto gris en bloques, con grietas, tuberías y una mancha de humedad.
    this.makeWallFns();
    const lw = this.wallLeft;
    const rw = this.wallBack;
    const edge = col("#161616");
    const cap = col("#3a3a3a");
    fillX(b, 0, -4, 96, -6, 72, (X, y, z) => lw(y, z));
    fillY(b, 96, -4, 0, -6, 72, () => edge);
    fillTop(b, -4, -4, 0, 96, capZ(72), () => cap);
    fillY(b, 0, 0, 96, -6, 72, (x, Y, z) => rw(x, z));
    fillX(b, 96, -4, 0, -6, 72, () => edge);
    fillTop(b, 0, -4, 96, 0, capZ(72), () => cap);

    // Su "ventana": un rectángulo de tiza con doble línea en cada lado.
    // Las líneas tiemblan un poco (hecho a mano) y la tiza deja huecos y polvito.
    const chalk = col("#f6f3ea");
    const chalkDim = col("#c9c6bc");
    const dust = col("#55534e");
    fillY(b, 0, 28, 56, 14, 48, (x, Y, z, px, py) => {
      const wob = (v, k, p) => Math.sin(v * k + p) * 0.3;
      const near = (v, at) => Math.abs(v - at) < 0.55;
      // dos rectángulos, uno dentro del otro
      let line = false;
      for (const g of [0, 2.2]) {
        const l = 31 + g + wob(z, 0.55, g);
        const r = 52 - g + wob(z, 0.4, 1 + g);
        const bot = 19 + g + wob(x, 0.5, g);
        const top = 45 - g + wob(x, 0.35, 2 + g);
        const over = g ? 0 : 0.8; // la de afuera se pasa un poquito en las esquinas
        if ((near(x, l) || near(x, r)) && z > bot - over && z < top + over) line = true;
        if ((near(z, bot) || near(z, top)) && x > l - over && x < r + over) line = true;
      }
      const h = hash(px, py);
      if (line) return h < 0.07 ? 0 : h < 0.25 ? chalkDim : chalk; // huecos de la tiza
      // polvito de tiza abajo
      if (z < 17 && z > 13 && x > 31 && x < 52 && h > 0.93) return dust;
      return 0;
    });
    // Su dibujo grande pegado con cinta en la pared izquierda
    const art = this.wallArt;
    fillX(b, 0, PAPER.y0 - 0.8, PAPER.y1, PAPER.z0 - 0.8, PAPER.z1, (X, y, z, px, py) => {
      if (y < PAPER.y0 || z < PAPER.z0) return col("#1b1b1b"); // sombrita del papel
      const c = Math.floor(PAPER.y1 - y);
      const r = Math.floor(PAPER.z1 - z);
      const tape = (c <= 1 || c >= 26) && r <= 1;
      if (tape) return col("#cfc9b6");
      const ink = art[r]?.[c];
      if (ink) return col(ink);
      return hash(px, py) > 0.9 ? col("#dcd7c8") : col("#ebe7db");
    });
    // Interruptor de la luz (palanquita arriba = prendida)
    fillX(b, 0, SWITCH.y - 2.5, SWITCH.y + 2.5, SWITCH.z - 3.5, SWITCH.z + 3.5, (X, y, z) => {
      const onUp = this.lightSwitch && !(this.offDuty && this.t >= this.lampOnUntil);
      const lever = Math.abs(y - SWITCH.y) < 1 && (onUp ? z > SWITCH.z - 0.5 && z < SWITCH.z + 2.4 : z < SWITCH.z + 0.5 && z > SWITCH.z - 2.4);
      if (lever) return col("#fbf8ee");
      if (Math.abs(y - SWITCH.y) < 1.2 && Math.abs(z - SWITCH.z) < 2.6) return col("#4c4a44");
      return Math.abs(y - SWITCH.y) > 2 || Math.abs(z - SWITCH.z) > 3 ? col("#8f8b80") : col("#d2cdbf");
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
    // charquitos bajo las goteras
    for (const d of DRIPS) {
      const [px, py] = proj(d.x, d.y, 0);
      ellipse(b, px, py, 3.2, 1.3, col("#262a2e"));
      b.set(px - 1, py, col("#3a4148"));
    }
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

  // La cadena, tirada en el piso desde el radiador hasta su collar, con holgura.
  // ---------- La cadena (física de eslabones) ----------
  // Va del radiador a su collar. Cada eslabón pesa: cae al piso, se arrastra con roce,
  // cuelga si lo levantas, se amontona si está floja y queda recta cuando se estira.

  // Dónde está la argolla de su collar en el sótano (a partir de donde se dibujó).
  tieWorld() {
    const ch = this.ch;
    if (!this.tie) return { x: ch.x, y: ch.y, z: 14 };
    const [fx] = proj(ch.x, ch.y, 0);
    const u = this.tie.x + 0.5 - fx;
    return { x: ch.x + u / 2, y: ch.y - u / 2, z: Math.max(0.5, (ch.x + ch.y) / 2 + OY - (this.tie.y + 0.5)) };
  }

  initChain() {
    const A = CHAIN_ANCHOR;
    const E = this.tieWorld();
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
    let motion = 0;
    for (let i = 1; i < (this.free ? N + 1 : N); i++) {
      const p = pts[i];
      const floor = p.z <= 0.05 ? 0.72 : 0.985;
      const vx = (p.x - p.px) * floor;
      const vy = (p.y - p.py) * floor;
      const vz = (p.z - p.pz) * 0.985;
      motion = Math.max(motion, Math.hypot(vx, vy, vz));
      p.px = p.x;
      p.py = p.y;
      p.pz = p.z;
      p.x += vx;
      p.y += vy;
      p.z += vz - g;
    }
    this.chainMotion = motion;
    const A = CHAIN_ANCHOR;
    const hang = this.toss?.phase === "chain" ? this.toss : null;
    const E = hang ? hang.p : this.tieWorld();
    const BK = SPOTS.bucket;
    for (let it = 0; it < 20; it++) {
      Object.assign(pts[0], { x: A.x, y: A.y, z: A.z });
      if (!this.free) Object.assign(pts[N], { x: E.x, y: E.y, z: E.z });
      else if (this.endGrip) Object.assign(pts[N], this.endGrip);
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
        const wb = (i + 1 === N && (!this.free || this.endGrip)) || held(i + 1) ? 0 : 1;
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
      for (let i = 1; i <= N; i++) {
        const p = pts[i];
        if (i === N && (!this.free || this.endGrip)) continue;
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
    if (!this.chain || !this.tie) return;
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
    if (!this.free) scr[N] = [this.tie.x + 0.5, this.tie.y + 0.5];
    // cadena negra con brillitos en los eslabones (más claros si está estirada)
    const c1 = col(taut ? "#1e1e1e" : "#0b0b0b");
    const c2 = col(taut ? "#9a9a9a" : "#7a7a7a");
    let step = 0;
    for (let i = 0; i < N; i++) {
      let [x0, y0] = scr[i];
      let [x1, y1] = scr[i + 1];
      if (yank) (y0 += Math.sin(i * 1.7 + this.t * 90) * 0.6), (y1 += Math.sin((i + 1) * 1.7 + this.t * 90) * 0.6);
      const m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
      for (let k = 0; k < m; k++) {
        const x = lerp(x0, x1, k / m);
        const y = lerp(y0, y1, k / m);
        // dos pixeles de grueso: eslabón negro con brillito arriba cada tanto
        b.set(x, y + 1, c1);
        b.set(x, y, step++ % 3 === 2 ? c2 : c1);
      }
    }
    if (this.free) {
      // el collar abierto, tirado en el piso al final de la cadena
      const [cx, cy] = scr[N];
      const X = Math.round(cx);
      const Y = Math.round(cy);
      const k = col("#141414");
      const hi = col("#4a4a4a");
      for (const [dx, dy] of [[-3, 0], [-3, -1], [-2, -2], [-1, -2], [0, -2], [1, -2], [2, -1], [-2, 1], [-1, 1]]) b.set(X + dx, Y + dy, k);
      b.set(X - 1, Y - 2, hi), b.set(X + 3, Y, k), b.set(X + 3, Y + 1, k); // abierto de un lado
      b.set(X, Y + 1, col("#9aa0a6")); // la argolla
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
      box(b, 63, 1, 0, 2, 2, 3, iron);
      box(b, 84, 1, 0, 2, 2, 3, iron);
      box(b, 62, 0, 3, 25, 5, 28, {
        ...iron,
        leftFn: (x, Y, z) => (x - Math.floor(x / 3) * 3 < 1 ? col("#2f3338") : z > 29 ? col("#5d6369") : col("#4a4f55")),
        topFn: (x) => (x - Math.floor(x / 3) * 3 < 1 ? col("#3b4045") : col("#666c73")),
      });
      box(b, 86, 1, 26, 2, 2, 2, pipe);
    });

    // Plato de perro rojo con agua
    add(BOWL.x + BOWL.y, (b) => {
      const [cx, cy] = proj(BOWL.x, BOWL.y, 0);
      ellipse(b, cx, cy, 7.4, 3.9, col("#1c1c1c"));
      ellipse(b, cx, cy, 6.6, 3.3, col("#7e1f1b"));
      ellipse(b, cx, cy - 2, 6.4, 3.1, col("#1c1c1c"));
      ellipse(b, cx, cy - 2, 5.8, 2.7, col("#c0362e"));
      ellipse(b, cx, cy - 2, 4.4, 1.9, col("#3f6f92")); // agua
      const shine = Math.floor(this.t * 1.5) % 4;
      b.set(cx - 2 + shine * 0.5, cy - 3, col("#bfe3ff")), b.set(cx - 1 + shine * 0.5, cy - 3, col("#bfe3ff"));
    });

    // Mesita de madera contra la pared izquierda, con el microondas encima
    add(TABLE.x1 + TABLE.y0 - 6, (b) => {
      const wood = M("#6b4a2f");
      const T = TABLE;
      for (const [x, y] of [[T.x1 - 1.2, T.y0 + 0.4], [T.x1 - 1.2, T.y1 - 1.4]]) box(b, x, y, 0, 1, 1, T.h - 1.5, wood);
      box(b, 0, T.y0, T.h - 1.5, T.x1, T.y1 - T.y0, 1.5, M("#7a5436"));
      const m = MICRO;
      const inside = this.activity === "micro" && this.ch.spot === "micro" && this.mode === "life";
      box(b, m.x0, m.y0, m.z0, m.x1 - m.x0, m.y1 - m.y0, m.z1 - m.z0, {
        ...M("#c3c8ce"),
        rightFn: (X, y, z) => {
          // puerta con ventanita y el panel de botones
          if (y > m.y1 - 4.6) {
            if (y < m.y1 - 1 && z > m.z0 + 5.5 && z < m.z0 + 7.5) return col("#49e06a"); // la hora en verde
            if (y < m.y1 - 1 && z > m.z0 + 1.5 && z < m.z0 + 4.5 && Math.floor(y) % 2 === 0 && Math.floor(z) % 2 === 0) return col("#8c9198");
            return col("#2b2f33");
          }
          if (Math.abs(y - (m.y1 - 5.2)) < 0.5 && z > m.z0 + 2 && z < m.z1 - 2) return col("#8c9198"); // manija
          if (y > m.y0 + 1.4 && y < m.y1 - 6.2 && z > m.z0 + 1.8 && z < m.z1 - 1.8) return col(inside ? (this.burn >= 1 ? "#6e6440" : "#cdb86a") : "#1e2326"); // vidrio (se apaga al terminar)
          return col("#a9aeb5");
        },
      });
      if (inside) {
        // él adentro, asomado a la ventanita
        // el plato gira y él va de un lado al otro, cada vez más tiznado
        const [wx, wy] = proj(m.x1, (m.y0 + 1.4 + m.y1 - 6.2) / 2 + Math.sin(this.t * 1.3) * 1.5, (m.z0 + m.z1) / 2 - 0.5);
        const X = Math.round(wx);
        const Y = Math.round(wy) + 1;
        const skin = tweak(PAL.g, -0.62 * this.burn);
        ellipse(b, X, Y, 3.2, 2.4, skin);
        b.set(X - 4, Y - 1, skin), b.set(X + 4, Y - 1, skin);
        b.set(X - 1, Y, PAL.e), b.set(X + 1, Y, PAL.e);
        if (this.bruise > 0.04) b.set(X + 2, Y, bruiseColors(this.bruise)[0]);
        if (Math.floor(this.t * 0.7) % 4 === 0) b.set(X - 2, Y - 2, col("#ffffff")); // golpecito al vidrio
      }
    });

    // Candado donde la cadena se engancha al radiador
    add(41, (b) => {
      const [x, y] = proj(CHAIN_ANCHOR.x, CHAIN_ANCHOR.y, CHAIN_ANCHOR.z);
      const X = Math.round(x);
      const Y = Math.round(y);
      // candado dorado
      const dark = col("#7a5410");
      const body = col("#e0ad2e");
      const hi = col("#fff0a8");
      // arco de arriba (abierto: levantado y girado hacia un lado)
      const arc = col("#c9cdd2"); // el arco es de acero
      if (this.free) b.set(X - 1, Y - 2, arc), b.set(X - 1, Y - 3, arc), b.set(X - 1, Y - 4, arc), b.set(X - 2, Y - 5, arc), b.set(X - 3, Y - 5, col("#8a8f96")), b.set(X - 4, Y - 4, arc);
      else b.set(X - 1, Y - 1, arc), b.set(X - 1, Y - 2, arc), b.set(X, Y - 3, arc), b.set(X + 1, Y - 2, col("#8a8f96")), b.set(X + 1, Y - 1, arc);
      // cuerpo
      for (let dy = 0; dy <= 3; dy++) for (let dx = -2; dx <= 2; dx++) b.set(X + dx, Y + dy, Math.abs(dx) === 2 || dy === 3 ? dark : dx === -1 && dy === 0 ? hi : body);
      b.set(X, Y + 1, dark), b.set(X, Y + 2, dark); // ojo de la llave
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
    b.zref = proj(this.roach.x, this.roach.y, 0)[1];
    try {
      return this.drawRoachPx(b);
    } finally {
      b.zref = null;
    }
  }

  drawRoachPx(b) {
    const r = this.roach;
    const [x, y] = proj(r.x, r.y, 0);
    if (r.dead) {
      // aplastada: una manchita café con las patitas abiertas
      const X = Math.round(x);
      const Y = Math.round(y);
      for (let i = -3; i <= 3; i++) b.set(X + i, Y - 1, col(Math.abs(i) === 3 ? "#3a2416" : "#5a3420"));
      for (let i = -2; i <= 2; i++) b.set(X + i, Y - 2, col("#4a2a1a")), b.set(X + i, Y, col("#3a2416"));
      for (const [dx, dy] of [[-4, -3], [4, -3], [-4, 1], [4, 1], [-5, -1], [5, -1]]) b.set(X + dx, Y + dy, col("#2a1a10"));
      return;
    }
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
    b.zref = proj(this.ch.x, this.ch.y, 0)[1];
    try {
      return this.drawCharacterPx(b);
    } finally {
      b.zref = null;
    }
  }

  drawCharacterPx(b) {
    if (this.toss) return this.drawTossed(b);
    const ch = this.ch;
    const t = this.t;
    const seat = ch.seat && ch.sitT > 0.5 ? ch.seat : null;
    const toss = this.toss;
    const base = baseZ(ch) + (ch.boost || 0); // en su piso, en una escalera o subido en la caja
    const z = toss ? ch.z : base + (ch.seat ? ch.seat.z * ease(ch.sitT) : 0);
    const speaking = this.speech.shown < this.speech.full.length;
    const mood = this.thinking ? "thinking" : this.mood;
    const act = this.mode === "life" && ch.arrived && !toss ? ACTIVITIES[this.activity] : null;
    let arm = "none";
    const meal = this.meal;
    const atSpotEarly = Boolean(act && act.spot === ch.spot);
    if (meal && this.mode === "life") arm = meal.arm || (meal.item && !meal.inMicro ? "hold" : "none");
    else if (this.carry && !(atSpotEarly && act?.arm)) arm = "hold"; // lleva una flor
    else if (act?.arm && act.spot === ch.spot) arm = act.arm;
    else if (t < this.danceUntil && !seat) arm = Math.floor(t * 4) % 2 ? "wave" : "reach"; // bailando
    else if (!seat && ch.arrived && this.mode === "attend") {
      if (t < this.wavingUntil) arm = "wave";
      else if (mood === "thinking") arm = "chin";
      else if (speaking) arm = "talk";
    }
    let mouth = 0;
    this.zAt = null;
    if (speaking) {
      const c = this.speech.full[Math.floor(this.speech.shown)] || " ";
      mouth = /[\p{L}\p{N}]/u.test(c) && Math.sin(t * 15) > -0.2 ? 1 : 0;
    }
    const [fx, fy] = proj(ch.x, ch.y, z);
    const asleep = Boolean(act?.sleep);
    const flinch = t < this.flinchUntil;
    const petting = t < this.pettingUntil;
    const atSpot = Boolean(act && act.spot === ch.spot);
    let face = asleep || act?.spot?.startsWith("corner") ? "sad" : atSpot && act.mood ? act.mood : mood;
    if (petting) face = "happy";
    if (flinch) face = "hurt";
    this.thinkAt = null;
    // te empuja un poquito: golpes y caricias
    const nx = this.nudge.x;
    const ny = this.nudge.y;

    // adentro del microondas no se ve: la cadena entra por la puerta
    if (atSpot && act.hidden) {
      const [dx, dy] = proj(MICRO.x1, (MICRO.y0 + MICRO.y1) / 2, MICRO.z0 + 2);
      this.tie = { x: Math.round(dx), y: Math.round(dy) };
      // su globito de diálogo sale desde la ventanita
      const [wx, wy] = proj(MICRO.x1, (MICRO.y0 + MICRO.y1) / 2 - 3, MICRO.z1);
      this.head = { x: Math.round(wx), y: Math.round(wy), foot: Math.round(wy) + 10 };
      return;
    }

    // Acostado (durmiendo acurrucado de lado, o boca abajo con la cara en el plato): se dibuja girado
    if (seat && (seat.pose === "curl" || seat.pose === "dive")) {
      const [sx, sy] = proj(ch.x, ch.y, base);
      for (let y = -2; y <= 2; y++) for (let x = -12; x <= 12; x++) if ((x / 11) ** 2 + (y / 2.6) ** 2 <= 1) b.dim(sx + x, sy + y, 0.3);
      let sprite;
      let map;
      if (seat.pose === "curl") {
        // acurrucado abrazando las rodillas, tendido de lado; respira despacito
        const v = this.sleepVariant || { view: "front", side: 1 };
        sprite = buildSprite({ view: v.view, pose: "hug", mood: "neutral", blink: true, t, burn: this.burn, mud: this.mud, outfit: this.outfit, collar: !this.free, bruise: this.bruise });
        const breathe = 1 + Math.sin(t * 2) * 0.03;
        map = blitX(b, sprite, sx + nx, sy - 8 + ny, 14, 20, (v.side * Math.PI) / 2, breathe, 1);
      } else {
        // boca abajo con la cara metida en el plato, brazos abiertos como nadando
        const [bx, by] = proj(BOWL.x, BOWL.y, 0);
        sprite = buildSprite({ view: "back", pose: "flail", frame: Math.floor(t * 2) % 2, t, burn: this.burn, mud: this.mud, outfit: this.outfit, collar: !this.free, bruise: this.bruise });
        // tendido en el piso: el cuerpo se ve acortado hacia atrás
        map = blitX(b, sprite, bx + nx, by - 2 + ny, 14, 8, Math.PI + Math.sin(t * 1.5) * 0.05, 1, 0.6);
      }
      const [tx, ty] = map(sprite.tie.x + 0.5, sprite.tie.y + 0.5);
      this.tie = { x: Math.round(tx), y: Math.round(ty) };
      const [hx, hy] = map(14, 8);
      const [cx, cy] = map(14, 17);
      this.head = { x: Math.round(cx), y: Math.round(cy) - 12, foot: Math.round(cy) + 8 };
      this.zAt = { x: hx, y: hy - 4 }; // de dónde salen las zzz
      this.thinkAt = { x: Math.round(cx) - 4, y: Math.round(cy) - 14 };
      return;
    }

    if (arm === "eat") {
      mouth = Math.sin(t * 2.5) > 0 && Math.sin(t * 14) > 0 ? 1 : 0;
      if (Math.random() < 0.03) this.spawn("puff", fx + 3, fy - 10);
      if (t > (this.nextMunch || 0)) (this.nextMunch = t + 1.2 + Math.random()), this.env("munch");
    }
    // tomando agua: lengüetazos con la cabeza hacia el plato
    if (atSpot && act.lap) {
      // mete las manos al plato y se las lleva a la boca
      const ph = scoopPhase(t);
      mouth = ph > 0.6 && Math.sin(t * 9) > 0 ? 1 : 0;
      if (ph < 0.45 && Math.random() < 0.08) {
        const [bx, by] = proj(BOWL.x, BOWL.y, 2);
        this.spawn("bubble", bx + (Math.random() - 0.5) * 5, by);
      }
    }

    let sprite;
    let mirror = false;
    if (seat?.pose === "prone") {
      sprite = buildProne({ blink: ch.blink > 0, t, burn: this.burn, mud: this.mud, outfit: this.outfit, collar: !this.free, bruise: this.bruise });
    } else {
      let pose = seat ? seat.pose : ch.moving ? "walk" : "stand";
      if (meal?.pose && !seat && this.mode === "life") pose = meal.pose;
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
        mirrorAt: Math.floor(t / 5) % 2 ? "us" : "self", // a ratos te apunta con el espejo, a ratos se mira
        swing: seat && (act?.swing || this.activity === "wall") ? this.swingMode || "side" : null, // balancea los pies
        item: meal && !meal.inMicro ? meal.item : this.carry || (atSpot && act.book ? { kind: "book", color: "#3a7ac9" } : null),
        lean: meal && this.mode === "life" ? meal.lean || 0 : 0,
        burn: this.burn, mud: this.mud, outfit: this.outfit,
        collar: !this.free,
        bruise: this.bruise,
      });
      mirror = ch.mirror;
    }
    // amarrado al radiador: su sombra cae sobre el radiador detrás de él (se nota que está pegado)
    if (atSpot && this.activity === "vr") {
      const [rx, ry] = proj(ch.x, 5, 0);
      for (let y = -24; y <= 0; y++) for (let x = -12; x <= 14; x++) {
        const d = ((x - 1) / 12) ** 2 + ((y + 11) / 12) ** 2;
        if (d <= 1) b.dim(rx + x, ry + y + x * 0.5, 0.45 * (1 - d * 0.6));
      }
    }
    // sombra
    const [sx, sy] = proj(ch.x, ch.y, toss ? 0 : base);
    const sh = clamp(1 - z / 70, 0.45, 1); // más arriba, sombra más chica
    for (let y = -2; y <= 2; y++) for (let x = -6; x <= 6; x++) if ((x / (6.5 * sh)) ** 2 + (y / (2.4 * sh)) ** 2 <= 1) b.dim(sx + x, sy + y, 0.3 * sh);
    // un poquito de cabeza ladeada al escuchar los tubos
    let tilt = arm === "ear" ? -1 : 0;
    if (flinch) tilt += Math.floor(t * 30) % 2 ? 1 : -1; // se sacude del golpe
    let lift = 0;
    if (atSpot && act.peek) {
      // se pone de puntillas para asomarse a la caja, y a ratos mete la cabeza
      lift = Math.sin(t * 2) > 0 ? 1 : 0;
      if (Math.random() < 0.004) this.emote = { name: "bang", color: col("#ffd36b"), start: t, until: t + 1 }, this.sfx("curious");
    }
    if (t < this.hopUntil) lift = Math.round(Math.abs(Math.sin((this.hopUntil - t) * Math.PI * 1.6)) * 6); // saltitos de alegría
    if (atSpot && act.jump) lift = Math.round(Math.abs(Math.sin(t * 5)) * 9); // saltando en la cama
    if (t < this.danceUntil) (lift = Math.round(Math.abs(Math.sin(t * 8)) * 3)), (tilt += Math.floor(t * 4) % 2 ? 1 : -1);
    if (t < this.nodUntil) lift -= Math.sin(t * 16) > 0 ? 1 : 0; // dice que sí con la cabeza
    if (t < this.shakeUntil) tilt += Math.sin(t * 22) > 0 ? 1 : -1; // dice que no
    else if (petting) tilt += Math.round(Math.sin(t * 6)); // se acurruca en tu mano
    blit(b, sprite, fx + tilt + nx, fy + ny - lift, mirror);
    const x0 = Math.round(fx + tilt + nx) - (mirror ? sprite.w - 1 - sprite.ax : sprite.ax);
    const y0 = Math.round(fy + ny - lift) - sprite.ay;
    if (atSpot && act.mood === "cry" && Math.random() < 0.15) {
      // las lágrimas salen justo debajo de sus ojos
      const sp2 = SPOTS[this.activity];
      const drop = sp2.pose === "kneel" ? 5 : sp2.pose === "crouch" ? 4 : 0;
      const eye = Math.random() < 0.5 ? 8 : 16;
      const ex = mirror ? sprite.w - 1 - (1 + eye + ch.look + 1) : 1 + eye + ch.look + 1;
      this.spawn("tear", x0 + ex, y0 + 2 + 11 + drop);
    }
    if (arm === "strapped") {
      // correas negras desde cada muñeca hasta las aletas del radiador (hacia atrás, en diagonal)
      for (const [cx, cy] of [[x0 + 5, y0 + 14], [x0 + 22, y0 + 20]]) {
        for (let i = 1; i <= 4; i++) b.set(cx + i, cy - i * 0.5, col(i === 4 ? "#3a3a3a" : "#121212"));
      }
    }
    this.tie = { x: x0 + (mirror ? sprite.w - 1 - sprite.tie.x : sprite.tie.x), y: y0 + sprite.tie.y };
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
    let arm = "none";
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
      // agarrado de la cadena con las dos manos, colgando del collar bajo tu dedo
      pose = "dangle";
      frame = Math.floor(t * 3) % 2;
      const [px, py] = proj(ts.p.x, ts.p.y, ts.p.z);
      const [gx, gy] = proj(ts.grip.x, ts.grip.y, ts.grip.z);
      let dx = gx - px;
      let dy = gy - py;
      const len = Math.hypot(dx, dy);
      if (len < 2) (dx = 0), (dy = -1);
      else (dx /= len), (dy /= len);
      ang = Math.atan2(dx, -dy);
      // con los pies en el piso: lo arrastras; camina a tropezones inclinado hacia tu mano
      if (ts.p.z <= NECK + 0.5) {
        ang = clamp(ang, -0.5, 0.5);
        const moving = Math.hypot(ts.v.x, ts.v.y) > 4;
        pose = moving ? "walk" : "stand";
        frame = Math.floor(t * 10) % 4;
        arm = "reach";
      }
      pivX = 13.5; // la argolla del collar
      pivY = 18.5;
      at = [px, py];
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
        // la cadena no da más: el collar queda clavado donde termina la cadena
        // y el cuerpo se estira hacia tu dedo
        const [ax, ay] = proj(ch.x, ch.y, ch.z + NECK);
        const dx = ts.fx - ax;
        const dy = ts.fy - ay;
        const len = Math.hypot(dx, dy) || 1;
        ang = Math.atan2(dx / len, -dy / len);
        ts.ang = ang;
        ts.av = 0;
        pivX = 13.5;
        pivY = 18.5;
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
    const [shx, shy] = proj(ch.x, ch.y, this.floorAt(ch.x, ch.y, ch.level));
    const sh = clamp(1 - ch.z / 70, 0.45, 1);
    for (let y = -2; y <= 2; y++) for (let x = -12; x <= 12; x++) if ((x / (6.5 * sh * wide)) ** 2 + (y / (2.4 * sh)) ** 2 <= 1) b.dim(shx + x, shy + y, 0.3 * sh);

    const sprite = buildSprite({ view, pose, frame, mood, t, arm, burn: this.burn, mud: this.mud, outfit: this.outfit, collar: !this.free, bruise: this.bruise });
    const map = blitX(b, sprite, at[0], at[1], pivX, pivY, ang, sx, sy);
    this.dispAng = ang;
    const [ax, ay] = map(sprite.tie.x + 0.5, sprite.tie.y + 0.5);
    this.tie = { x: Math.round(ax), y: Math.round(ay) };
    const [hx, hy] = map(14, 9);
    this.starAt = { x: hx, y: hy - (ts.phase === "down" && ts.kind !== "trasero" ? 4 : 9) };
    const [cx, cy] = map(14, 17);
    this.head = { x: Math.round(cx), y: Math.round(cy) - 14, foot: Math.round(cy) + 13 };
  }

  // La única luz: la bombilla pelada. Sin energía, se apaga.
  applyLight(b) {
    const level = this.lightLevel(1);
    const on = level > 0;
    const [sx2, sy2] = proj(STAIR_LIGHT.x, STAIR_LIGHT.y, STAIR_LIGHT.z);
    const mask = b.mask;
    const dark = lerp(0.84, 0.48, level);
    const [lx, ly] = this.bulbScreen();
    const flicker = level;
    const d = b.d;
    // cada cuarto con su ampolleta; el patio con la luz del día (o la de la noche, azulada)
    const L = [];
    for (const r of ROOM_IDS) {
      if (r === 1) continue;
      const lv = this.lightLevel(r);
      const out = Boolean(ROOMS[r].outdoor);
      const [bx, by] = out ? [0, 0] : this.bulbScreen(r);
      L[r] = { lv, out, bx, by, dk: out ? lerp(0.66, 0.02, lv) : lerp(0.84, 0.48, lv) };
      if (out && this.isNight() && this.switchOn(r)) {
        // el farol del patio prendido
        [L[r].bx, L[r].by] = proj(LAMPPOST.x, LAMPPOST.y, UP + LAMPPOST.h);
        L[r].glow = 1;
      }
    }
    for (let y = 0; y < b.h; y++) {
      for (let x = 0; x < b.w; x++) {
        const i = y * b.w + x;
        const v = d[i];
        if (v === BG) continue;
        if (mask[i] >= 2) {
          const m = L[mask[i]] || L[2];
          let r2 = (v & 255) * (1 - m.dk);
          let g2 = ((v >>> 8) & 255) * (1 - m.dk * (m.out ? 0.9 : 1));
          let b2 = ((v >>> 16) & 255) * (1 - m.dk * (m.out ? 0.55 : 0.9));
          if ((m.lv > 0 && !m.out) || m.glow) {
            const dd = Math.hypot(x - m.bx, (y - m.by - 26) * 0.9);
            if (dd < 96) {
              const f = (Math.floor((1 - dd / 96) ** 1.6 * 6 + bayer(x, y)) / 6) * (m.glow || m.lv);
              r2 += (v & 255) * f * 1.1 + 40 * f;
              g2 += ((v >>> 8) & 255) * f * 1.0 + 30 * f;
              b2 += ((v >>> 16) & 255) * f * 0.6 + 8 * f;
            }
          }
          const dist2 = mask[i] !== 2 ? 999 : Math.hypot(x - sx2, (y - sy2 - 34) * 0.8);
          if (dist2 < 60) {
            const f = (Math.floor((1 - dist2 / 60) ** 1.5 * 5 + bayer(x, y)) / 5) * 0.6;
            r2 += (v & 255) * f * 0.9 + 34 * f;
            g2 += ((v >>> 8) & 255) * f * 0.75 + 22 * f;
            b2 += ((v >>> 16) & 255) * f * 0.4 + 4 * f;
          }
          d[i] = (0xff000000 | (Math.min(255, b2) << 16) | (Math.min(255, g2) << 8) | Math.min(255, r2)) >>> 0;
          continue;
        }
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

  // El interruptor de la luz, en la pared izquierda arriba del microondas.
  switchAt(cx, cy) {
    const [x, y] = this.toLow(cx, cy);
    const near = ([sx, sy]) => Math.hypot(x - sx, y - sy) < 8;
    for (const r of NEW_ROOMS) {
      const S = SWITCHES[r];
      if (!S || ROOMS[r].level !== this.viewFloor) continue;
      if (near(S.plane === "x" ? proj(S.at, S.a, S.z) : proj(S.a, S.at, S.z))) return r;
    }
    if (this.viewFloor === 2) return 0;
    if (this.viewFloor === 1) {
      if (this.cam2 > 0.5 && near(proj(99, SWITCH4.y, SWITCH4.z))) return 4;
      return this.cam2 < 0.5 && near(proj(0, SWITCH3.y, SWITCH3.z)) ? 3 : 0;
    }
    if (this.cam > 0.5 && near(proj(SWITCH2.x, 96, SWITCH2.z))) return 2;
    return near(proj(0, SWITCH.y, SWITCH.z)) ? 1 : 0;
  }

  // Apagar y prender la luz. Sin energía, prenderla dura solo un minuto.
  flipSwitch(which = 1) {
    const t = this.t;
    this.env("clunk", 0.3);
    this.voice?.fx("tick", 1);
    if (which !== 1) {
      // el de ese cuarto: solo esa luz
      const key = `lightSwitch${which}`;
      this[key] = this[key] === false;
      if (this[key]) (this.autoOff[which] = false), (this.litAt[which] = t);
      if (roomOf(this.ch) === which) this.quip(this[key] ? "surprise" : "sad", true);
      this.lastInteraction = t;
      return;
    }
    this.autoOff[1] = false;
    this.litAt[1] = t;
    if (this.offDuty) {
      // sin energía: la prende un minuto (o la apaga si ya estaba prendida)
      if (this.lightSwitch && t < this.lampOnUntil) this.lampOnUntil = 0;
      else (this.lightSwitch = true), (this.lampOnUntil = t + 60);
    } else this.lightSwitch = !this.lightSwitch;
    if (this.lightLevel() > 0) {
      this.startFlicker(null, true);
      this.emote = { name: "bang", color: col("#ffd36b"), start: t, until: t + 1.2 };
      this.quip("surprise", true);
    } else this.quip("sad", true);
    this.lastInteraction = t;
  }

  // Dónde está la bombilla en la pantalla (se mece colgando de su cable).
  bulbScreen(which = 1) {
    const B = { 1: BULB, 2: BULB2, 3: BULB3, 4: BULB4 }[which] || BULBS[which];
    const lamp = this.lamps[which];
    const top = ROOMS[which].level * UP + 72;
    const [cx, cy] = proj(B.x, B.y, top);
    const L = top - B.z;
    return [cx + Math.sin(lamp.ang) * L, cy + Math.cos(lamp.ang) * L];
  }

  padlockAt(cx, cy) {
    const [x, y] = this.toLow(cx, cy);
    const [px, py] = proj(CHAIN_ANCHOR.x, CHAIN_ANCHOR.y, CHAIN_ANCHOR.z);
    return Math.hypot(x - px, y - (py + 1)) < 5;
  }

  // Abres el candado: se abre también el collar y queda libre.
  unlock() {
    if (this.free) return;
    if (this.toss?.phase === "chain") this.releaseChain();
    this.free = true;
    this.env("clunk", 0.6);
    if (this.moodUntil !== Infinity) (this.mood = "happy"), (this.moodUntil = this.t + 6);
    this.emote = { name: "heart", color: col("#ff6b8a"), start: this.t, until: this.t + 2 };
    this.quip("happy", true);
    this.lastInteraction = this.t;
  }

  // ¿Qué puerta tocaste? (1: sótano–escaleras, 2: escalera–despensa; 0 si ninguna)
  doorAt(cx, cy) {
    const [lx, ly] = this.toLow(cx, cy);
    const inBox = ([x0, x1, y0, y1]) => lx > x0 - 2 && lx < x1 + 2 && ly > y0 - 2 && ly < y1 + 2;
    for (const [id, D] of Object.entries(DOOR_DEFS)) {
      if (D.level !== this.viewFloor) continue;
      const z0 = D.level * UP;
      const bx = D.plane === "y" ? this.boxScreen(D.a0, D.a1, D.at - 0.5, D.at + 0.5, z0, z0 + D.h) : this.boxScreen(D.at - 0.5, D.at + 0.5, D.a0, D.a1, z0, z0 + D.h);
      if (inBox(bx)) return Number(id);
    }
    if (this.viewFloor === 1 && inBox(this.boxScreen(98.5, 99.5, DOOR4.y0, DOOR4.y1, UP, UP + DOOR4.h))) return 4;
    if (this.viewFloor === 1 && inBox(this.boxScreen(DOOR2.x0, DOOR2.x1, 95, 97, UP, UP + DOOR2.h))) return 2;
    if (this.viewFloor === 0 && inBox(this.boxScreen(DOOR.x0, DOOR.x1, 95, 97, 0, DOOR.h))) return 1;
    return 0;
  }

  toggleDoor(which = 1) {
    const key = { 1: "doorOpen", 2: "door2Open", 4: "door4Open" }[which];
    const edge = EDGES.find((e) => e.door === which);
    const pair = [edge.a, edge.b];
    if (key) this[key] = !this[key];
    else this.doorsOpen[which] = !this.doorsOpen[which];
    const opened = this.doorIsOpen(which);
    this.env("clunk", 0.7);
    this.env("creak", 1.5);
    const ch = this.ch;
    if (opened && pair.includes(roomOf(ch)) && !this.meal && !this.toss && !ACTIVITIES[this.activity]?.keep && this.mode !== "work" && !this.gift && Math.random() < 0.4) {
      // ¡la puerta se abrió! deja lo que hacía y se va al otro cuarto, a hacer las cosas de allá
      // (encadenado lo intenta, pero la cadena lo frena en la puerta)
      this.emote = { name: "bang", color: col("#ffd36b"), start: this.t, until: this.t + 1.2 };
      this.quip("surprise", true);
      const other = pair[0] === roomOf(ch) ? pair[1] : pair[0];
      this.mode = "life";
      this.thinking = false;
      this.activity = this.pickActivity(other, [other]);
      this.activityUntil = this.activityDuration(this.activity);
      ch.spot = null;
      this.goTo(ACTIVITIES[this.activity].spot);
    } else if (!opened && !this.toss) {
      // si justo iba a pasar por esa puerta, se queda de este lado
      if (which === 1 && Math.abs(ch.x - 50) < 8 && Math.abs(ch.y - 96) < 8) ch.y = ch.y > 96 ? 101 : 91;
      const through = edge.pts.filter((q) => !EDGES.some((o) => o !== edge && o.pts.includes(q))); // los puntos de esa puerta
      if (ch.path.some((q) => through.includes(q))) (ch.path = []), (ch.arrived = true), (this.activityUntil = 0);
    }
    this.lastInteraction = this.t;
  }

  // Tocas el piso de un cuarto: suena un toc-toc, él se pregunta qué fue y va a investigar.
  tapFloor(cx, cy) {
    const t = this.t;
    const ch = this.ch;
    const [lx, ly] = this.toLow(cx, cy);
    // el punto del piso que tocaste, en el piso que se ve
    const fz = this.viewFloor * UP;
    const u = lx - OX;
    const w = 2 * (ly - OY + fz);
    const x = (w + u) / 2;
    const y = (w - u) / 2;
    const tapRoom = ROOM_IDS.find((r) => {
      const R = ROOMS[r];
      return R.level === this.viewFloor && x > R.x0 + 1 && x < R.x1 - 1 && y > R.y0 + 1 && y < R.y1 - 1;
    });
    if (!tapRoom) return;
    this.env("knock", 0.5);
    for (let i = 0; i < 3; i++) this.spawn("sound", lx - 2 + i * 2, ly - 1);
    this.spawn("puff", lx, ly);
    this.lastInteraction = t;
    // un ruido en su mismo cuarto no le llama la atención; solo los del cuarto de al lado
    // (al lado: el sótano con el de las escaleras, y el de las escaleras con la despensa)
    const here = roomOf(ch);
    const edge = EDGES.find((e) => (e.a === here && e.b === tapRoom) || (e.b === here && e.a === tapRoom));
    if (!edge) return; // solo los ruidos del cuarto de al lado
    // si no se puede mover (amarrado, en el microondas, en tu mano…), solo se pregunta qué fue
    this.emote = { name: "q", color: col("#ffd36b"), start: t, until: t + 1.6 };
    this.sfx("curious");
    if (this.toss || ACTIVITIES[this.activity]?.keep || this.mode === "work" || this.gift) return;
    const R = ROOMS[tapRoom];
    let target = { x: clamp(x, R.x0 + 6, R.x1 - 6), y: clamp(y, R.y0 + 6, R.y1 - 6), level: R.level };
    let label = "investigando un ruido";
    if (!this.doorIsOpen(edge.door)) {
      // la puerta está cerrada: se acerca a escuchar, de su lado
      const pts = edge.a === here ? edge.pts : [...edge.pts].reverse();
      const side = pts.find((q) => q.level != null && roomOf(q) === here) || pts[0];
      target = { ...side };
      label = "escuchando tras la puerta";
    }
    // si ya iba en camino a investigar, solo cambia hacia dónde va (no vuelve a empezar a caminar)
    const going = this.mode === "life" && this.activity === "inspect" && ch.spot === "inspect" && !ch.arrived && ch.path.length;
    SPOTS.inspect.x = target.x;
    SPOTS.inspect.y = target.y;
    SPOTS.inspect.level = target.level || 0;
    ACTIVITIES.inspect.label = label;
    if (going) return; // el camino termina en este mismo lugar (SPOTS.inspect), que ya se movió
    this.mode = "life";
    this.thinking = false;
    this.activity = "inspect";
    this.activityUntil = Infinity; // al llegar se queda mirando un ratito
    ch.spot = null;
    this.goTo("inspect");
  }

  // ¿El dedo está sobre la punta de la cadena con el collar abierto?
  collarAt(cx, cy) {
    if (!this.free || !this.chain) return false;
    const [x, y] = this.toLow(cx, cy);
    const e = this.chain[this.chain.length - 1];
    const [ex, ey] = proj(e.x, e.y, e.z);
    return Math.hypot(x - ex, y - ey) < 7;
  }

  // Llevas el collar abierto con el dedo (por el piso o levantándolo). Si llega a su cuello, se lo pones.
  dragCollar(cx, cy, start = false) {
    const [lx, ly] = this.toLow(cx, cy);
    const e = this.chain[this.chain.length - 1];
    if (start) this.collarS = e.x + e.y;
    const u = lx - OX;
    let S = this.collarS;
    let z = S / 2 + OY - ly;
    if (z < 0) (z = 0), (S = 2 * (ly - OY)), (this.collarS = S);
    let x = clamp((S + u) / 2, 1, 95);
    let y = clamp((S - u) / 2, 1, 95);
    z = Math.min(z, 70);
    // no llega más lejos que el largo de la cadena
    const A = CHAIN_ANCHOR;
    const max = CHAIN_LEN + 4;
    const d = Math.hypot(x - A.x, y - A.y, z - A.z);
    if (d > max) (x = A.x + ((x - A.x) * max) / d), (y = A.y + ((y - A.y) * max) / d), (z = Math.max(0, A.z + ((z - A.z) * max) / d));
    this.endGrip = { x, y, z };
    const [ex, ey] = proj(x, y, z);
    if (this.tie && this.head.x > -100 && Math.hypot(ex - this.tie.x, ey - this.tie.y) < 8) {
      this.endGrip = null;
      for (const p of this.touches.values()) p.collarEnd = false;
      this.reattach();
    }
    this.lastInteraction = this.t;
  }

  // Le pones el collar: el candado se cierra.
  reattach() {
    this.free = false;
    this.endGrip = null;
    this.env("clunk", 0.8);
    if (this.moodUntil !== Infinity) (this.mood = "sad"), (this.moodUntil = this.t + 5);
    this.quip("sad", true);
    this.lastInteraction = this.t;
  }

  // ¿Qué bombilla tocaste? (1 o 2; 0 si ninguna)
  lampAt(cx, cy) {
    const [x, y] = this.toLow(cx, cy);
    for (const w of this.bulbRooms()) {
      const [bx, by] = this.bulbScreen(w);
      if (Math.hypot(x - bx, y - by) < 7) return w;
    }
    return 0;
  }

  // Tocar la bombilla: se mece, saltan chispas y parpadea. Sin energía, se prende un minuto.
  touchLamp(cx, cy, which = 1) {
    const t = this.t;
    const [x] = this.toLow(cx, cy);
    const [bx, by] = this.bulbScreen(which);
    this.lamps[which].av += (x < bx ? 1 : -1) * (2.5 + Math.random());
    for (let i = 0; i < 7; i++) this.spawn("spark2", bx, by);
    this.sfx("zap");
    this.env("clink", 1.2); // el vidrio de la bombilla
    navigator.vibrate?.(8);
    if (this.lightLevel(which) > 0) this.startFlicker(null, true, which);
    this.lastInteraction = t;
  }

  drawBulb(b, which = 1) {
    const B = { 1: BULB, 2: BULB2, 3: BULB3, 4: BULB4 }[which] || BULBS[which];
    b.zref = proj(B.x, B.y, 0)[1];
    b.skip = this.skipFor(which); // la de un cuarto de atrás, detrás de la pared
    this.drawBulbPx(b, which, B);
    b.zref = null;
    b.skip = null;
  }

  drawBulbPx(b, which, B) {
    const [cx, cy] = proj(B.x, B.y, ROOMS[which].level * UP + 72);
    const [bx, by] = this.bulbScreen(which);
    const n = Math.ceil(Math.hypot(bx - cx, by - cy));
    for (let i = 0; i < n - 2; i++) b.set(lerp(cx, bx, i / n), lerp(cy, by, i / n), col("#151515"));
    const on = this.lightLevel(which) > 0.5;
    ellipse(b, bx, by, 2.6, 3, col("#151515"));
    ellipse(b, bx, by, 1.8, 2.2, col(on ? "#fff3b0" : "#5a5a52"));
    if (on) b.set(bx - 1, by - 1, col("#ffffff"));
    b.set(bx, by - 3, col("#6b6b6b"));
  }

  drawParticles(b) {
    for (const p of this.particles) {
      if ((ROOMS[p.room]?.level ?? 0) !== this.viewFloor) continue; // lo de los pisos que no se ven
      b.skip = this.skipFor(p.room); // lo de los cuartos de atrás queda detrás de la pared
      const k = p.life / p.max;
      const wob = Math.round(Math.sin(p.life * 5 + p.seed) * 1.5);
      if (p.type === "heart") glyph(b, "heart", p.x + wob - 2, p.y, col("#ff6b8a"), k < 0.7 ? col("#ffffff") : 0);
      else if (p.type === "z") glyph(b, "z", p.x + wob, p.y, col("#cfd6e6"));
      else if (p.type === "drip") {
        // gotita: se hincha colgando del tubo y cae alargada
        b.set(p.x, p.y, col("#d8f0ff"));
        if (p.hold <= 0.25) b.set(p.x, p.y + 1, col("#8fc8f0"));
        if (p.vy > 40) b.set(p.x, p.y - 1, col("#6a9cc0")), b.set(p.x, p.y - 2, col("#4c7590")); // estela al caer
      } else if (p.type === "splash") {
        b.set(p.x, p.y, col("#a8dcff"));
      } else if (p.type === "smoke") {
        const c = col(k < 0.4 ? "#8a8a86" : k < 0.75 ? "#6a6a66" : "#4e4e4b");
        b.set(p.x + wob, p.y, c);
        if (k > 0.3) b.set(p.x + wob + 1, p.y, c), b.set(p.x + wob, p.y - 1, c);
      } else if (p.type === "spark2") {
        b.set(p.x, p.y, col(k < 0.4 ? "#ffffff" : "#ffd36b"));
      } else if (p.type === "bubble") {
        b.set(p.x + wob, p.y, col("#cfeaff"));
        if (k < 0.5) b.set(p.x + wob + 1, p.y - 1, col("#ffffff"));
      } else if (p.type === "tear") {
        b.set(p.x, p.y, col("#8fd0ff"));
      } else if (p.type === "puff") {
        if (k < 0.8) b.set(p.x, p.y, col("#8f8f86")), b.set(p.x + 1, p.y, col("#6f6f68"));
      } else if (p.type === "star") {
        const c = k < 0.5 ? col("#ffffff") : col("#ffe066");
        b.set(p.x, p.y, c), b.set(p.x - 1, p.y, col("#ffe066")), b.set(p.x + 1, p.y, col("#ffe066")), b.set(p.x, p.y - 1, col("#ffe066")), b.set(p.x, p.y + 1, col("#ffe066"));
      } else if (p.type === "spark") b.set(p.x, p.y, col(["#e0483b", "#3b82e0", "#ffd84a"][Math.floor(p.seed) % 3]));
      else if (p.type === "sound") {
        if (k < 0.8) b.set(p.x, p.y, col("#9fc3ff")), b.set(p.x + 1, p.y - 1, col("#9fc3ff")), b.set(p.x + 1, p.y + 1, col("#9fc3ff"));
      } else if (p.type === "dust") {
        if (Math.sin(k * Math.PI) > 0.3) b.set(p.x, p.y, col("#fff1b8"));
      } else if (p.type === "crumb") b.set(p.x, p.y, col(p.seed > 5 ? "#a07a4a" : "#d8c040"));
    }
    b.skip = null;
  }

  drawEmote(b) {
    // cuando hace ruiditos, salen unas rayitas de sonido junto a su boca
    const sp = this.speech;
    if (sp.active && sp.shown < sp.full.length && this.head.x > -100) {
      const c = sp.full[Math.floor(sp.shown)] || "";
      if (/\p{L}/u.test(c) && Math.sin(this.t * 15) > -0.2) {
        const x = Math.round(this.head.x + 11);
        const y = Math.round(this.head.y + 9);
        const w = col("#f4f1e8");
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [2, -3], [3, -2], [4, -1], [4, 0], [4, 1], [3, 2], [2, 3]]) b.set(x + dx, y + dy, w);
      }
    }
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
    const dream = this.mode === "life" && this.ch.arrived && !this.toss ? ACTIVITIES[this.activity]?.thoughts : null;
    const imagining = Boolean(dream) && THOUGHTS[dream].includes(this.idea);
    if (!(this.thinking && this.ch.arrived) && !imagining) return;
    const at = this.thinkAt || this.head;
    const x = at.x + 10;
    const y = at.y - 4;
    const o = col("#24181c");
    // bajo el mar la nube es celeste; en el campo, verdecita
    const w = col(dream === "sea" && !this.thinking ? "#d6ecff" : dream === "nature" && !this.thinking ? "#eaf7dc" : "#ffffff");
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

}

function glyphRows(b, rows, x, y, c) {
  rows.forEach((r, j) => [...r].forEach((ch, i) => ch === "x" && b.set(x + i, y + j, c)));
}

// ---------- Dibujos con crayones que te regala ----------
// Genera en un canvas un dibujo infantil en una hoja arrugada. tipo: nosotros | familia | cucaracha | afuera
// seed: con la misma semilla sale el mismo dibujo (así la galería los puede volver a mostrar)
export function makeDrawing(kind = "nosotros", seed0 = Math.floor(Math.random() * 1e6)) {
  const W = 360;
  const H = 270;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  let seed = (seed0 % 2147483000) + 7;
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
