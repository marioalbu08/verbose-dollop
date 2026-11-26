// Desenează linia de timp a unui set (după analiză) în docs/timeline-light.svg și docs/timeline-dark.svg.
// node eval/timeline_svg.mjs --set nou

import { execFile } from "node:child_process";
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { SR } from "../src/features.js";
import { readMp4Meta } from "../src/mp4meta.js";
import { analyze } from "../src/pipeline.js";

const run = promisify(execFile);
const FF = process.env.FFMPEG || "ffmpeg";
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const SET = arg("set", "nou");
const DIR = join("eval/data", SET);
const man = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8"));

const THEMES = {
  light: { surface: "#ffffff", text: "#191919", muted: "#666666", grid: "#e6e6e6", band: "#f1f1f1",
    sync: "#257de0", clock: "#f47230", dup: "#00b894" },
  dark: { surface: "#191919", text: "#efefef", muted: "#9c9c9c", grid: "#2c2c2c", band: "#242424",
    sync: "#338ced", clock: "#e76624", dup: "#00a888" },
};
const ORDER = ["telefon-ana", "telefon-mihai", "telefon-oana", "camera-sony", "gopro", "recorder-zoom", "whatsapp", "whatsapp-grup", "drona"];
const SUBTITLE = {
  nou: "Setul de test nevăzut: 44 de minute dintr-un concert real, „filmate” de aparate cu ceasurile greșite cu secunde, ore sau un fus orar.",
  final: "Setul final de test: un concert real, „filmat” de aparate cu ceasurile greșite cu secunde, ore sau un fus orar.",
};

async function load() {
  const clips = [];
  for (const c of man.clips) {
    const p = join(DIR, c.file), fd = openSync(p, "r"), size = fstatSync(fd).size;
    const m = await readMp4Meta(async (o, l) => { const b = Buffer.alloc(l); readSync(fd, b, 0, l, o); return new Uint8Array(b); }, size);
    closeSync(fd);
    const { stdout } = await run(FF, ["-loglevel", "error", "-i", p, "-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "pipe:1"], { encoding: "buffer", maxBuffer: 1 << 30 });
    const pcm = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength));
    clips.push({ id: c.id, device: c.device, fileTime: m.creationTime, duration: pcm.length / SR, pcm, quality: size / m.duration });
  }
  return clips;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
function shift(sec) {
  const sign = sec < 0 ? "−" : "+", a = Math.abs(sec);
  if (a < 60) return `${sign}${a.toFixed(1).replace(".", ",")} s`;
  const r = Math.round(a), h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60), s = r % 60;
  return `${sign}${h ? `${h} h ` : ""}${m} min ${s} s`;
}

function svg(res, t) {
  const W = 1000, L = 128, R = 196, TOP = 112, LANE = 28, BAR = 13;
  const lanes = ORDER.filter((d) => res.clips.some((c) => c.device === d));
  const H = TOP + lanes.length * LANE + 44;
  const placed = res.clips.filter((c) => c.status !== "nesigur");
  const t0 = Math.min(...placed.map((c) => c.start)), t1 = Math.max(...placed.map((c) => c.end));
  const span = t1 - t0, x = (s) => L + ((s - t0) / span) * (W - L - R);
  const color = { "sincronizat": t.sync, "după ceasul aparatului": t.clock, "dublură": t.dup };
  const n = (st) => res.clips.filter((c) => c.status === st).length;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">`);
  out.push(`<rect width="${W}" height="${H}" fill="${t.surface}"/>`);
  const syncd = res.clips.filter((c) => c.status === "sincronizat");
  out.push(`<text x="24" y="32" font-size="17" font-weight="600" fill="${t.text}">${syncd.length} de clipuri de pe ${new Set(syncd.map((c) => c.device)).size} aparate, puse pe aceeași linie de timp după sunet</text>`);
  out.push(`<text x="24" y="53" font-size="12.5" fill="${t.muted}">${esc(SUBTITLE[SET] ?? "")}</text>`);
  // legenda
  let lx = 24;
  for (const [st, label] of [["sincronizat", `sincronizat după sunet (${n("sincronizat")})`], ["după ceasul aparatului", `după ceasul aparatului (${n("după ceasul aparatului")})`], ["dublură", `dublură, păstrată o dată (${n("dublură")})`]]) {
    out.push(`<rect x="${lx}" y="70" width="14" height="10" rx="3" fill="${color[st]}"/>`);
    out.push(`<text x="${lx + 20}" y="79" font-size="12" fill="${t.text}">${esc(label)}</text>`);
    lx += 34 + label.length * 6.4;
  }
  // grila și axa
  const plotTop = TOP - 8, plotBot = TOP + lanes.length * LANE - 8;
  const step = span > 1800 ? 300 : 120;
  for (let s = 0; s <= span; s += step) {
    out.push(`<line x1="${x(t0 + s)}" x2="${x(t0 + s)}" y1="${plotTop}" y2="${plotBot}" stroke="${t.grid}" stroke-width="1"/>`);
    out.push(`<text x="${x(t0 + s)}" y="${plotBot + 18}" font-size="11" fill="${t.muted}" text-anchor="middle">${mmss(s)}</text>`);
  }
  out.push(`<text x="${W - R}" y="${plotBot + 34}" font-size="11" fill="${t.muted}" text-anchor="end">minute de la primul clip</text>`);
  for (const g of res.gaps) {
    out.push(`<rect x="${x(g.start)}" y="${plotTop}" width="${x(g.end) - x(g.start)}" height="${plotBot - plotTop}" fill="${t.band}"/>`);
    out.push(`<text x="${(x(g.start) + x(g.end)) / 2}" y="${plotTop - 6}" font-size="11" fill="${t.muted}" text-anchor="middle">${mmss(g.end - g.start)} fără nicio filmare</text>`);
  }
  // coloana cu ceasurile
  // corecțiile, arătate față de un telefon (ora din rețea e aproape corectă), nu față de reperul intern
  const shown = lanes.find((d) => d.startsWith("telefon") && d in res.offsets) ?? res.reference;
  out.push(`<text x="${W - R + 16}" y="${plotTop - 6}" font-size="11" fill="${t.muted}">corecția ceasului</text>`);
  lanes.forEach((d, i) => {
    const y = TOP + i * LANE;
    out.push(`<text x="${L - 12}" y="${y + 4}" font-size="12.5" fill="${t.text}" text-anchor="end">${esc(d)}</text>`);
    const atEnd = res.stampAtEnd.includes(d) ? " · ora la sfârșit" : "";
    const right = d === shown ? "reperul" : d in res.offsets && !d.startsWith("whatsapp") ? shift(res.offsets[d] - res.offsets[shown]) + atEnd : "";
    out.push(`<text x="${W - R + 16}" y="${y + 4}" font-size="12.5" fill="${t.text}">${esc(right)}</text>`);
    const mine = res.clips.filter((c) => c.device === d);
    if (mine.every((c) => c.status === "nesigur")) {
      out.push(`<text x="${L + 6}" y="${y + 4}" font-size="12" fill="${t.muted}">doar vânt, fără sunet comun: rămâne „nesigur” (${mine.length} clipuri)</text>`);
      return;
    }
    for (const c of mine) {
      if (c.status === "nesigur") continue;
      const x0 = x(c.start), w = Math.max(3, x(c.end) - x0);
      out.push(`<rect x="${x0.toFixed(1)}" y="${y - BAR / 2 - 4}" width="${w.toFixed(1)}" height="${BAR}" rx="3" fill="${color[c.status]}" stroke="${t.surface}" stroke-width="1"><title>${esc(c.id)}: ${esc(c.status)}</title></rect>`);
    }
  });
  out.push("</svg>");
  return out.join("\n");
}

const res = await analyze(await load());
mkdirSync("docs", { recursive: true });
for (const [name, t] of Object.entries(THEMES)) writeFileSync(join("docs", `timeline-${name}.svg`), svg(res, t));
console.log(`docs/timeline-light.svg și docs/timeline-dark.svg (${res.clips.length} clipuri, referința ${res.reference})`);
