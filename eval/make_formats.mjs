// Câte un fișier de 20 s în fiecare format pe care îl citește pagina, plus sunetul lor decodat de ffmpeg,
// ca eval/formate.html să compare decodarea din browser cu ffmpeg și ora citită din fișier.
// node eval/make_formats.mjs   (scrie în eval/data/formats/)

import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const FF = process.env.FFMPEG || "ffmpeg";
const D = "eval/data/formats", SRC = "demo/concert.mp3", CT = "2026-11-21T20:15:07.000000Z";
mkdirSync(join(D, "pcm"), { recursive: true });
const ff = (a) => run(FF, ["-y", "-hide_banner", "-loglevel", "error", ...a]);
const cut = ["-ss", "30", "-t", "20", "-i", SRC];
const video = (c, r) => ["-f", "lavfi", "-t", "20", "-i", `color=c=${c}:s=320x240:r=${r}`, "-map", "1:v", "-map", "0:a", "-c:v", "libx264", "-preset", "ultrafast"];
const time = ["-metadata", `creation_time=${CT}`];
const files = {
  "a_aac_stereo_44k.mp4": [...cut, ...video("blue", 30), "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2", ...time],
  "b_pcm16.mov": [...cut, ...video("red", 25), "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", ...time],
  "c_pcm24.mov": [...cut, ...video("green", 25), "-c:a", "pcm_s24le", "-ar", "48000", "-ac", "2", ...time],
  "d_aac_mono.m4a": [...cut, "-c:a", "aac", "-b:a", "96k", "-ar", "48000", "-ac", "1", ...time],
  // BWF: ora locală 22:15:07 a recorderului, ca număr de eșantioane de la miezul nopții
  "e_bwf.wav": [...cut, "-c:a", "pcm_s24le", "-ar", "48000", "-ac", "2", "-write_bext", "1", "-metadata", "origination_date=2026-11-21",
    "-metadata", "origination_time=22:15:07", "-metadata", `time_reference=${80107 * 48000}`],
  "f_mp3_in_mp4.mp4": [...cut, "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", "-ac", "2", "-f", "mp4", ...time],
  "g_opus_in_mp4.mp4": [...cut, "-c:a", "libopus", "-b:a", "64k", "-ar", "48000", "-ac", "2", "-f", "mp4", ...time],
  "h_plain.mp3": [...cut, "-c:a", "libmp3lame", "-b:a", "128k"],
};
for (const [name, args] of Object.entries(files)) {
  await ff([...args, join(D, name)]);
  await ff(["-i", join(D, name), "-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", join(D, "pcm", name + ".f32")]);
}
console.log(`${Object.keys(files).length} fișiere în ${D}`);
