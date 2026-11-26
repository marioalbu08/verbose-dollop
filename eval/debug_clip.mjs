// Pentru depanare: toate potrivirile unui clip, cu decalajul adevărat alături.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { SR } from "../src/features.js";
import { analyze } from "../src/pipeline.js";
const run = promisify(execFile), FF = process.env.FFMPEG || "ffmpeg";
const [set, ...ids] = process.argv.slice(2);
const DIR = join("eval/data", set), man = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8"));
const clips = [];
for (const c of man.clips) {
  const { stdout } = await run(FF, ["-loglevel", "error", "-i", join(DIR, c.file), "-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "pipe:1"], { encoding: "buffer", maxBuffer: 1 << 30 });
  const pcm = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength));
  clips.push({ id: c.id, device: c.device, fileTime: c.fileTime, duration: pcm.length / SR, pcm, t: c });
}
const res = await analyze(clips);
for (const m of res.matches) {
  const A = clips[m.a], B = clips[m.b];
  if (!ids.includes(A.id) && !ids.includes(B.id)) continue;
  const trueLag = B.t.trueStart - A.t.trueStart;
  console.log(`${A.id} -> ${B.id}  lag ${m.lag.toFixed(3)}  adevărat ${trueLag.toFixed(3)}  dif ${((m.lag - trueLag) * 1000).toFixed(0)} ms  sig ${m.sig.toFixed(1)} marjă ${m.coarse.margin.toFixed(1)} ncc ${m.coarse.ncc.toFixed(2)} fin ${m.fine} ov ${m.coarse.overlap.toFixed(1)}`);
}
for (const id of ids) console.log(id, JSON.stringify(res.clips.find((c) => c.id === id)), "adevărat", man.epoch0 + man.clips.find((c) => c.id === id).trueStart);
