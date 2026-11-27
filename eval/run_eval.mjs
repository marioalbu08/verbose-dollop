// Rulează analiza pe un set generat și o compară cu adevărul din manifest.json.
// node eval/run_eval.mjs --set reglaj|final|nou
// Comparația e în eval/score.js, aceeași ca în browser (eval/browser.html).

import { execFile } from "node:child_process";
import { closeSync, fstatSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { SR } from "../src/features.js";
import { readMp4Meta } from "../src/mp4meta.js";
import { analyze } from "../src/pipeline.js";
import { score } from "./score.js";

const run = promisify(execFile);
const FF = process.env.FFMPEG || "ffmpeg";
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const SET = arg("set", "reglaj");
const DIR = join("eval/data", SET);
const man = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8"));

async function meta(path) {
  const fd = openSync(path, "r"), size = fstatSync(fd).size;
  try {
    return { ...(await readMp4Meta(async (o, l) => { const b = Buffer.alloc(l); readSync(fd, b, 0, l, o); return new Uint8Array(b); }, size)), size };
  } finally { closeSync(fd); }
}

async function pcm(path) {
  const { stdout } = await run(FF, ["-hide_banner", "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "pipe:1"],
    { encoding: "buffer", maxBuffer: 1 << 30 });
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength));
}

async function main() {
  const t0 = Date.now();
  const clips = [];
  for (const c of man.clips) {
    const p = join(DIR, c.file), m = await meta(p);
    if (m.creationTime == null) throw new Error(`fără oră: ${c.file}`);
    if (m.creationTime !== c.fileTime) throw new Error(`ora citită greșit: ${c.file}: ${m.creationTime} față de ${c.fileTime}`);
    const audio = await pcm(p);
    clips.push({ id: c.id, device: c.device, fileTime: m.creationTime, duration: audio.length / SR, pcm: audio, quality: m.size / m.duration });
  }
  const tRead = (Date.now() - t0) / 1000;
  const res = await analyze(clips);
  const { report } = score({ ...man, set: SET }, res);
  const { detalii, ...rest } = report;
  const r = { ...rest, timp: `${tRead.toFixed(1)} s citire + ${res.stats.seconds.toFixed(1)} s analiză (${res.stats.pairs} perechi, ${res.stats.candidates} candidați)`, detalii };
  writeFileSync(join("eval", `results-${SET}.json`), JSON.stringify(r, null, 1));
  console.log(JSON.stringify(r, null, 1));
}

main().catch((e) => { console.error(e); process.exit(1); });
