// Arma el artifact de claude.ai: la misma versión web (Abuse Goblin), en una sola página.
// Uso: npm run build:artifact  →  artifact/abuse-goblin.html
import { readFileSync, writeFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const icon = `data:image/png;base64,${readFileSync(new URL("../public/icons/icon-192.png", import.meta.url)).toString("base64")}`;

// Cada módulo va en su propia función (así sus nombres no chocan) y devuelve lo que exporta.
const mod = (src, names) => `(() => {\n${src.replace(/^export (?=(async )?function|class|const|let)/gm, "")}\nreturn { ${names.join(", ")} };\n})()`;
const scene = mod(read("public/scene.js"), ["Scene", "makeDrawing", "buildSprite", "OUTFIT_OPTIONS", "renderAvatar"]);
const voice = mod(read("public/voice.js"), ["Voice"]);
const cloud = mod(read("web/cloud.js"), ["initCloud"]);
const app = read("web/app.js").replace(/^import .*$/gm, "");
const js = `const __scene = ${scene};\nconst __voice = ${voice};\nconst __cloud = ${cloud};\n{\nconst { Scene, makeDrawing, buildSprite, OUTFIT_OPTIONS } = __scene;\nconst { Voice } = __voice;\nconst { initCloud } = __cloud;\n${app}\n}\n`;

const css = (read("public/style.css") + "\n" + read("web/web.css")).replace(/url\("icons\/icon-192\.png"\)/g, `url("${icon}")`);
const index = read("web/index.html");
const body = index.slice(index.indexOf("<body>") + 6, index.indexOf('<script type="module"'));

const html = `<title>Abuse Goblin</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;800&family=Pixelify+Sans:wght@400;600;700&display=swap">
<style>
/* VOICE occasion: un juguete en pixel art, un duende que vive en su casa
   IDEA una casa isométrica de varios pisos flotando en la noche, como un juego de mano
   PICTURE la casa viva a pantalla completa, con el duende haciendo sus cosas
   COLOUR fondo #101a21, panel #16232d, acento #d97757 (una sola paleta de noche)
   TYPE Pixelify Sans para nombres y etiquetas + Nunito para el texto
   LAYOUT la escena llena la pantalla; botones arriba y abajo, en el laptop y en el celular */
${css}
</style>
${body}
<script type="module">
${js.replace(/<\/script/gi, "<\\/script")}
</script>
`;
writeFileSync(new URL("../artifact/abuse-goblin.html", import.meta.url), html);
console.log(`artifact/abuse-goblin.html listo (${(html.length / 1024).toFixed(0)} KB)`);
