// Setul de test cu adevărul știut: un concert real, „filmat” de mai multe aparate simulate.
//
// Fiecare aparat are ceasul lui greșit (secunde, ore sau fus orar), o derivă (ppm), o distanță
// față de scenă (sunetul ajunge mai târziu), alt microfon (filtre, compresie, ecou, zgomot)
// și alt fel de a filma. Câteva clipuri de pe telefoane sunt retrimise „pe WhatsApp”
// (recomprimate, tăiate la început, cu ora primirii). O dronă filmează doar vânt.
//
// node eval/make_dataset.mjs --set reglaj|final|nou [--seed N]
//
// „nou” e setul nevăzut făcut după recenzia codului, din alte piese, și mai greu: 44 de minute,
// un telefon care scrie ora la sfârșitul clipului, oameni care vorbesc lângă telefoane, telefoane
// cu volum automat, un recorder care nu prinde toată seara și o copie a unei copii pe WhatsApp.
// Sursele: eval/data/source/*.mp3 (vezi README). ffmpeg: variabila FFMPEG sau „ffmpeg” din PATH.

import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const FF = process.env.FFMPEG || "ffmpeg";
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const SET = arg("set", "reglaj");
const SEED = Number(arg("seed", { final: 2027, nou: 4242 }[SET] ?? 7));
const HARD = SET === "nou";
const SRC = "eval/data/source";
const OUT = join("eval/data", arg("out", SET));

// piese diferite pentru reglaj și pentru setul final
const TRACKS = {
  reglaj: [["d2t01"], ["d1t01"], ["d1t02"], ["d3t05", 0, 50]],
  final: [["d1t03"], ["d1t04"], ["d3t04"], ["d3t05", 50, 104], ["d3t06"]],
  nou: [["d1t06"], ["d1t07"], ["d1t08"], ["d2t04"]],
}[SET];

// mulberry32, cu seed-ul amestecat întâi: seed-uri apropiate (7, 11, 12) dau șiruri cu totul diferite.
// (Până la recenzie era un generator congruențial fără amestec, iar primele numere ieșeau aproape la fel.)
let seed = Math.imul((SEED >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
const rand = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const U = (a, b) => a + (b - a) * rand();
const pick = (xs) => xs[Math.floor(rand() * xs.length)];
const expo = (mean) => -mean * Math.log(1 - rand());

const ff = (a) => run(FF, ["-y", "-hide_banner", "-loglevel", "error", ...a], { maxBuffer: 1 << 26 });

const SIGN = () => (rand() < 0.5 ? -1 : 1);
const DEVICES = [
  // telefoanele au ceasul din rețea: greșesc puțin
  { name: "telefon-ana", kind: "phone", offset: U(-2, 2), ppm: U(-3, 3), dist: U(2, 10), dur: [8, 90], gap: 45, color: "red" },
  { name: "telefon-mihai", kind: "phone", offset: U(-2, 2), ppm: U(-3, 3), dist: U(2, 10), dur: [8, 90], gap: 45, color: "blue" },
  { name: "telefon-oana", kind: "phone", offset: U(-2, 2), ppm: U(-3, 3), dist: U(3, 12), dur: [5, 40], gap: 110, color: "green" },
  // camera n-a fost setată niciodată; camera de acțiune e pe alt fus orar
  { name: "camera-sony", kind: "camera", offset: SIGN() * U(3600, 3 * 3600), ppm: U(-40, 40), dist: U(4, 12), dur: [20, 240], gap: 25, color: "yellow" },
  { name: "gopro", kind: "action", offset: SIGN() * 7200 + U(-20, 20), ppm: U(-30, 30), dist: U(1, 6), dur: [60, 400], gap: 60, color: "cyan" },
  // recorderul audio: dubluri lungi, doar sunet
  { name: "recorder-zoom", kind: "recorder", offset: U(-90, 90), ppm: U(-20, 20), dist: U(1, 4), dur: [300, 900], gap: 12, color: null },
];
// setul „nou”: un telefon scrie ora la sfârșitul clipului, recorderul pornește rar și pe bucăți
if (HARD) {
  DEVICES.find((d) => d.name === "telefon-oana").stampAtEnd = true;
  Object.assign(DEVICES.find((d) => d.kind === "recorder"), { dur: [120, 420], gap: 150 });
}
const CHAIN = {
  phone: (g) => `highpass=f=180,lowpass=f=7500,${HARD ? "dynaudnorm=f=150:g=15," : ""}acompressor=threshold=0.05:ratio=4:attack=5:release=200,volume=${g}`,
  camera: (g) => `lowpass=f=6000,volume=${g}`,
  action: (g) => `highpass=f=350,acompressor=threshold=0.1:ratio=6,volume=${g}`,
  recorder: (g) => `volume=${g}`,
};
// Fiecare aparat stă în alt loc din sală: alte ecouri și altă culoare a sunetului.
// Fără asta, două telefoane ar prinde aceeași undă și ar părea dubluri.
function room(dev) {
  const close = dev.kind === "recorder" || dev.kind === "action";
  const taps = Array.from({ length: 3 }, () => Math.round(U(12, close ? 60 : 140)));
  const dec = taps.map(() => U(close ? 0.08 : 0.2, close ? 0.2 : 0.45).toFixed(2));
  const eq = Array.from({ length: 2 }, () => `equalizer=f=${Math.round(U(200, 3500))}:t=q:w=1.2:g=${U(-7, 7).toFixed(1)}`);
  return `aecho=0.9:0.8:${taps.join("|")}:${dec.join("|")},${eq.join(",")}`;
}
const NOISE = { phone: ["pink", 0.01, 0.03], camera: ["pink", 0.005, 0.015], action: ["brown", 0.05, 0.09], recorder: ["white", 0.001, 0.003] };

const iso = (t) => new Date(t * 1000).toISOString().replace(/\.\d+Z$/, ".000000Z");

async function main() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  // 1. evenimentul: piesele lipite, mono, 24 kHz
  const inputs = [], parts = [];
  TRACKS.forEach(([t, from, to], i) => {
    inputs.push("-i", join(SRC, t + ".mp3"));
    parts.push(`[${i}:a]${from != null ? `atrim=${from}:${to},asetpts=N/SR/TB,` : ""}aresample=24000,pan=mono|c0=0.5*c0+0.5*c1[p${i}]`);
  });
  const event = join(OUT, "event.wav");
  await ff([...inputs, "-filter_complex", `${parts.join(";")};${TRACKS.map((_, i) => `[p${i}]`).join("")}concat=n=${TRACKS.length}:v=0:a=1[a]`, "-map", "[a]", "-ar", "24000", event]);
  const { stderr } = await run(FF, ["-hide_banner", "-i", event], { maxBuffer: 1 << 20 }).catch((e) => e);
  const [, hh, mm, ss] = stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const D = +hh * 3600 + +mm * 60 + +ss;
  const epoch0 = Date.UTC(2026, 10, 21, 20, 0, 0) / 1000 + Math.round(U(0, 3600));

  // 2. programul fiecărui aparat, cu o pauză în care nu filmează nimeni
  const hole = [U(0.35, 0.6) * D, 0];
  hole[1] = hole[0] + U(60, 90);
  const clips = [];
  for (const dev of DEVICES) {
    dev.room = room(dev);
    mkdirSync(join(OUT, dev.name), { recursive: true });
    let t = U(1, 30), n = 0;
    while (t < D - 5) {
      let s = t, e = Math.min(D - 1, t + U(...dev.dur));
      if (s < hole[1] && e > hole[0]) { if (s < hole[0] - 5) e = hole[0]; else { t = hole[1] + U(0, 10); continue; } }
      if (e - s >= 4) clips.push({ device: dev.name, dev, id: `${dev.name}/${String(++n).padStart(3, "0")}`, trueStart: s, trueDur: e - s });
      t = e + expo(dev.gap);
    }
  }

  // 3. fișierele: sunetul de la distanța aparatului, întins după derivă, prin microfonul lui
  const jobs = clips.map((c, k) => async () => {
    const { dev } = c, e = dev.ppm * 1e-6, delay = dev.dist / 343;
    const rec = c.trueDur * (1 + e);
    // ora din fișier: ora adevărată + greșeala ceasului + deriva acumulată de la începutul serii
    c.fileTimeExact = epoch0 + c.trueStart + dev.offset + e * c.trueStart;
    if (dev.stampAtEnd) c.fileTimeExact += rec; // ora scrisă când se oprește filmarea
    c.fileTime = Math.floor(c.fileTimeExact); // mvhd ține doar secunde întregi
    c.fileDur = rec;
    c.file = `${c.id}.mp4`;
    const [color, a0, a1] = NOISE[dev.kind];
    const g = U(0.4, 1.2).toFixed(3);
    const a = ["-ss", Math.max(0, c.trueStart - delay).toFixed(4), "-t", (c.trueDur + 0.3).toFixed(3), "-i", event,
      "-f", "lavfi", "-t", rec.toFixed(3), "-i", `anoisesrc=color=${color}:amplitude=${U(a0, a1).toFixed(4)}:sample_rate=48000:seed=${k + 1}`];
    const fc = `[0:a]asetrate=${(24000 / (1 + e)).toFixed(6)},aresample=48000,${dev.room},${CHAIN[dev.kind](g)},apad,atrim=0:${rec.toFixed(4)}[s];[s][1:a]amix=inputs=2:duration=first:normalize=0[a]`;
    if (dev.color) a.push("-f", "lavfi", "-t", rec.toFixed(3), "-i", `color=c=${dev.color}:s=128x72:r=5`);
    let graph = fc;
    if (HARD && dev.kind === "phone" && rand() < 0.4) {
      // cineva vorbește lângă telefon: tare, aproape de microfon, și n-o aude niciun alt aparat
      const len = U(3, 12), at = U(0, Math.max(0, c.trueDur - len)), from = U(0, 90);
      c.talk = { at: +at.toFixed(2), len: +len.toFixed(2) };
      a.push("-ss", from.toFixed(2), "-t", len.toFixed(2), "-i", join(SRC, "d3t05.mp3"));
      const ti = dev.color ? 3 : 2, ms = Math.round(at * 1000);
      graph = fc.replace(`${dev.room},`, `${dev.room}[r];[${ti}:a]aresample=48000,pan=mono|c0=0.5*c0+0.5*c1,volume=${U(1.5, 4).toFixed(2)},adelay=${ms}|${ms},apad[t];[r][t]amix=inputs=2:duration=first:normalize=0,`);
    }
    await ff([...a, "-filter_complex", graph, ...(dev.color ? ["-map", "2:v", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "40"] : []),
      "-map", "[a]", "-c:a", "aac", "-b:a", dev.kind === "recorder" ? "192k" : "128k", "-ar", "48000", "-ac", "1",
      "-metadata", `creation_time=${iso(c.fileTime)}`, "-t", rec.toFixed(3), join(OUT, c.file)]);
  });
  for (let i = 0; i < jobs.length; i += 6) await Promise.all(jobs.slice(i, i + 6).map((j) => j()));

  // 4. dublurile „de pe WhatsApp”: recomprimate, tăiate la început, cu ora primirii
  mkdirSync(join(OUT, "whatsapp"), { recursive: true });
  const phoneClips = clips.filter((c) => c.dev.kind === "phone" && c.trueDur >= 12);
  const dups = [];
  for (let i = 0; i < 6 && phoneClips.length; i++) {
    const o = phoneClips.splice(Math.floor(rand() * phoneClips.length), 1)[0];
    const trim = U(0, 1.5), id = `whatsapp/${String(i + 1).padStart(3, "0")}`;
    const d = { device: "whatsapp", id, file: `${id}.mp4`, duplicateOf: o.id, trueStart: o.trueStart + trim, trueDur: o.trueDur - trim };
    d.fileTime = Math.floor(epoch0 + o.trueStart + U(300, 7200));
    await ff(["-ss", trim.toFixed(3), "-i", join(OUT, o.file), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "45",
      "-c:a", "aac", "-b:a", "32k", "-ar", "16000", "-ac", "1", "-metadata", `creation_time=${iso(d.fileTime)}`, join(OUT, d.file)]);
    dups.push(d);
  }
  if (HARD && dups.length) {
    // copia unei copii: clipul primit pe WhatsApp, trimis mai departe în alt grup
    mkdirSync(join(OUT, "whatsapp-grup"), { recursive: true });
    const src = dups[0], trim = U(0, 1), id = "whatsapp-grup/001";
    const d = { device: "whatsapp-grup", id, file: `${id}.mp4`, duplicateOf: src.id, trueStart: src.trueStart + trim, trueDur: src.trueDur - trim,
      fileTime: src.fileTime + Math.round(U(600, 3600)) };
    await ff(["-ss", trim.toFixed(3), "-i", join(OUT, src.file), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "45",
      "-c:a", "aac", "-b:a", "24k", "-ar", "16000", "-ac", "1", "-metadata", `creation_time=${iso(d.fileTime)}`, join(OUT, d.file)]);
    dups.push(d);
  }

  // 5. drona: filmează, dar se aude doar vântul. Nu se poate sincroniza după sunet.
  mkdirSync(join(OUT, "drona"), { recursive: true });
  const drone = [];
  for (let i = 0; i < 3; i++) {
    const s = U(10, D - 120), dur = U(40, 100), id = `drona/${String(i + 1).padStart(3, "0")}`;
    const c = { device: "drona", id, file: `${id}.mp4`, trueStart: s, trueDur: dur, fileTime: Math.floor(epoch0 + s + 3 * 3600 + 17) };
    await ff(["-f", "lavfi", "-t", dur.toFixed(3), "-i", `anoisesrc=color=brown:amplitude=0.2:sample_rate=48000:seed=${900 + i}`,
      "-f", "lavfi", "-t", dur.toFixed(3), "-i", "color=c=gray:s=128x72:r=5", "-af", "lowpass=f=400",
      "-map", "1:v", "-map", "0:a", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "40", "-c:a", "aac", "-b:a", "96k",
      "-metadata", `creation_time=${iso(c.fileTime)}`, join(OUT, c.file)]);
    drone.push(c);
  }

  const manifest = {
    set: SET, seed: SEED, tracks: TRACKS, duration: D, epoch0, hole,
    devices: DEVICES.map(({ name, kind, offset, ppm, dist, stampAtEnd }) => ({ name, kind, offset, ppm, dist, stampAtEnd: !!stampAtEnd })),
    clips: [...clips.map(({ dev, ...c }) => c), ...dups, ...drone],
  };
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 1));
  const n = manifest.clips.length;
  console.log(`${SET}: ${(D / 60).toFixed(1)} min de concert, ${n} clipuri (${dups.length} dubluri, ${drone.length} de pe dronă), pauza fără nimeni: ${hole.map((x) => x.toFixed(0)).join("–")} s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
