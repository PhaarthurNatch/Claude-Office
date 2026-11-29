// Arma la versión web (sin servidor ni Claude) en _site/: lo de web/ más la escena, los sonidos y los íconos.
// Se publica en GitHub Pages con .github/workflows/pages.yml
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, process.argv[2] || "_site");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, "web"), out, { recursive: true });
for (const f of ["scene.js", "voice.js", "style.css"]) cpSync(join(root, "public", f), join(out, f));
cpSync(join(root, "public", "icons"), join(out, "icons"), { recursive: true });
console.log(`Versión web lista en ${out}`);
