// Arma la versión para Claude (artifact de claude.ai): una sola página con la escena incluida.
// Uso: npm run build:artifact  →  artifact/claude-office.html
import { readFileSync, writeFileSync } from "node:fs";

const template = readFileSync(new URL("../artifact/template.html", import.meta.url), "utf8");
const scene = readFileSync(new URL("../public/scene.js", import.meta.url), "utf8");
if (!template.includes("/*__SCENE__*/")) throw new Error("Falta /*__SCENE__*/ en la plantilla");
const html = template.replace("/*__SCENE__*/", () => scene.replace(/<\/script/gi, "<\\/script"));
writeFileSync(new URL("../artifact/claude-office.html", import.meta.url), html);
console.log(`artifact/claude-office.html listo (${(html.length / 1024).toFixed(0)} KB)`);
