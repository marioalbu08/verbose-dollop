// Sunetul câtorva clipuri, decodat de ffmpeg exact ca în run_eval.mjs, ca browserul să-și compare decodorul cu el.
// node eval/dump_pcm.mjs --set nou [--per 3]
// Scrie eval/data/<set>/pcm/<id cu / înlocuit de __>.f32 (float32, 8 kHz, mono).

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { SR } from "../src/features.js";

const run = promisify(execFile);
const FF = process.env.FFMPEG || "ffmpeg";
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const SET = arg("set", "nou"), PER = Number(arg("per", 3));
const DIR = join("eval/data", SET);
const man = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8"));
mkdirSync(join(DIR, "pcm"), { recursive: true });

const pick = [];
for (const d of new Set(man.clips.map((c) => c.device))) pick.push(...man.clips.filter((c) => c.device === d).slice(0, PER));
for (const c of pick) {
  const { stdout } = await run(FF, ["-hide_banner", "-loglevel", "error", "-i", join(DIR, c.file), "-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "pipe:1"],
    { encoding: "buffer", maxBuffer: 1 << 30 });
  writeFileSync(join(DIR, "pcm", c.id.replace(/\//g, "__") + ".f32"), stdout);
}
writeFileSync(join(DIR, "pcm", "list.json"), JSON.stringify(pick.map((c) => c.id)));
console.log(`${pick.length} clipuri scrise în ${join(DIR, "pcm")}`);
