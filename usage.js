// Contador de uso del plan: suma los tokens que gasta Claude Code (chat y tareas de código)
// por día y por semana (de lunes a domingo, UTC), y guarda el último aviso de límites del plan.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

let file = "";
let data = { days: {}, rate: {} };

export function initUsage(dir) {
  file = path.join(dir, ".usage.json");
  try {
    if (existsSync(file)) data = { days: {}, rate: {}, ...JSON.parse(readFileSync(file, "utf8")) };
  } catch {}
}

function save() {
  if (!file) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data));
  } catch {}
}

const dayKey = (d) => d.toISOString().slice(0, 10);

export function recordUsage(usage) {
  if (!usage) return;
  const t = (usage.input_tokens || 0) + (usage.output_tokens || 0) + (usage.cache_creation_input_tokens || 0);
  if (!t) return;
  const k = dayKey(new Date());
  data.days[k] = (data.days[k] || 0) + t;
  const keep = Object.keys(data.days).sort().slice(-35);
  data.days = Object.fromEntries(keep.map((x) => [x, data.days[x]]));
  save();
}

export function recordRate(info) {
  if (!info || typeof info !== "object") return;
  data.rate[info.rateLimitType || "plan"] = {
    status: info.status,
    resetsAt: info.resetsAt,
    utilization: info.utilization,
    at: Date.now(),
  };
  save();
}

export function getUsage() {
  const now = new Date();
  const monday = new Date(now);
  monday.setUTCDate(now.getUTCDate() - ((now.getUTCDay() + 6) % 7));
  const from = dayKey(monday);
  const week = Object.entries(data.days).reduce((n, [k, v]) => (k >= from ? n + v : n), 0);
  return { today: data.days[dayKey(now)] || 0, week, rate: data.rate };
}
