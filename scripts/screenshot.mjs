// Captura de pantalla para que Claude Code vea cómo se ve una página o un juego.
// Uso: screenshot <url | archivo.html> [--celular] [--esperar 2000] [--nombre algo.png]
import { mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const target = args.find((a, i) => !a.startsWith("--") && !["--esperar", "--nombre"].includes(args[i - 1]));
if (!target) {
  console.log("Uso: screenshot <url | archivo.html> [--celular] [--esperar ms] [--nombre captura.png]");
  process.exit(1);
}
const url = /^https?:\/\//.test(target) ? target : pathToFileURL(path.resolve(target)).href;
const outDir = process.env.OFFICE_SHOTS || path.resolve(".shots");
mkdirSync(outDir, { recursive: true });
const name = (value("--nombre", "") || `captura-${Date.now()}`).replace(/[^\w.-]/g, "_").replace(/\.png$/i, "") + ".png";
const file = path.join(outDir, name);
const mobile = flag("--celular");

const { chromium: pw } = await import("playwright-core");
async function launch() {
  // Chromium liviano pensado para servidores (como Render); si no funciona, el de Playwright instalado.
  try {
    const { default: chromium } = await import("@sparticuz/chromium");
    return await pw.launch({ executablePath: process.env.OFFICE_CHROMIUM || (await chromium.executablePath()), args: chromium.args, headless: true });
  } catch {
    return await pw.launch({ headless: true });
  }
}

const browser = await launch();
const errors = [];
try {
  const page = await browser.newPage(
    mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 800 } },
  );
  page.on("pageerror", (e) => errors.push(`Error: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`Consola: ${m.text()}`));
  await page.goto(url, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(Number(value("--esperar", 1500)));
  await page.screenshot({ path: file });
} finally {
  await browser.close();
}
console.log(`Captura guardada en ${file}`);
console.log(`Para verla, lee ese archivo. Para mostrársela a la persona, escribe en tu mensaje: [captura:${name}]`);
if (errors.length) console.log(`Errores en la página:\n${errors.slice(0, 10).join("\n")}`);
