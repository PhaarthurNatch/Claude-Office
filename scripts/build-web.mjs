// Arma la versión web (sin servidor ni Claude) en _site/: lo de web/ más la escena, los sonidos y los íconos.
// Se publica en GitHub Pages con .github/workflows/pages.yml
// Si hay configuración de Firebase (para entrar con Google), queda en _site/firebase-config.json:
// viene de la variable FIREBASE_CONFIG o del archivo web/firebase-config.json.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, process.argv[2] || "_site");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, "web"), out, { recursive: true });
for (const f of ["scene.js", "voice.js", "style.css"]) cpSync(join(root, "public", f), join(out, f));
cpSync(join(root, "public", "icons"), join(out, "icons"), { recursive: true });

// La configuración de una app web de Firebase es pública (no es una contraseña): la protegen las reglas.
const raw = process.env.FIREBASE_CONFIG?.trim() || (existsSync(join(root, "web", "firebase-config.json")) ? readFileSync(join(root, "web", "firebase-config.json"), "utf8") : "");
if (raw) {
  // acepta JSON o el objeto tal cual lo muestra la consola de Firebase (const firebaseConfig = { apiKey: "…", … })
  const body = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
  const cfg = {};
  for (const m of body.matchAll(/["']?(\w+)["']?\s*:\s*["']([^"']*)["']/g)) cfg[m[1]] = m[2];
  if (cfg.apiKey && cfg.projectId) {
    writeFileSync(join(out, "firebase-config.json"), JSON.stringify(cfg, null, 2));
    console.log(`Firebase: proyecto ${cfg.projectId}`);
  } else console.warn("FIREBASE_CONFIG no tiene apiKey y projectId: se publica sin entrar con Google");
}
console.log(`Versión web lista en ${out}`);
