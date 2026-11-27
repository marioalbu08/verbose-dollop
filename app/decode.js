// Sunetul unui fișier, la 8 kHz mono, citit pe bucăți: doar pista de sunet, nu tot fișierul.
// MP4 / MOV / M4A: tabelul de eșantioane din demux.js, decodarea cu WebCodecs (AAC, MP3, Opus) sau direct (PCM).
// WAV: citit direct, cu ora din antetul BWF dacă există (recorderele audio o scriu).
// Rulează într-un Web Worker.

import { SR } from "../src/features.js";
import { readMp4Meta } from "../src/mp4meta.js";
import { readAudioTrack } from "./demux.js";
import { Resampler } from "./resample.js";

export class NeedsMainThread extends Error {}

const reader = (file) => async (o, l) => new Uint8Array(await file.slice(o, o + l).arrayBuffer());

/** Bucățile de sunet din fișier, grupate în citiri mari (puține apeluri, nu tot fișierul deodată). */
function readPlan(table, bytesOf) {
  const groups = [];
  let g = null;
  for (const c of table.chunks) {
    const size = bytesOf(c);
    if (g && c.offset >= g.end && c.offset - g.end < (256 << 10) && c.offset + size - g.start < (8 << 20)) {
      g.chunks.push(c); g.end = c.offset + size;
    } else {
      g = { start: c.offset, end: c.offset + size, chunks: [c] };
      groups.push(g);
    }
  }
  return groups;
}

function mixPlanes(ad, scratch) {
  const n = ad.numberOfFrames, ch = ad.numberOfChannels;
  const mono = new Float32Array(n);
  for (let c = 0; c < ch; c++) {
    if (scratch.length < n) scratch = new Float32Array(n);
    ad.copyTo(scratch, { planeIndex: c, format: "f32-planar" });
    for (let i = 0; i < n; i++) mono[i] += scratch[i] / ch;
  }
  return { mono, scratch };
}

async function decodeWebCodecs(file, a, duration, onProgress) {
  if (typeof AudioDecoder === "undefined") throw new NeedsMainThread("WebCodecs lipsește");
  const config = { codec: a.codec, sampleRate: Math.round(a.rate || a.timescale), numberOfChannels: a.channels || 2 };
  if (a.description) config.description = a.description;
  const sup = await AudioDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
  if (!sup.supported) throw new NeedsMainThread(`codec nesuportat: ${a.codec}`);

  const t = a.table;
  let rs = null, skip = null, keep = Infinity, err = null, scratch = new Float32Array(4096);
  const dec = new AudioDecoder({
    output: (ad) => {
      try {
        if (!rs) {
          rs = new Resampler(ad.sampleRate, SR, duration || 60);
          skip = Math.round(Math.max(0, a.edit.skip - (a.preSkip || 0)) * ad.sampleRate);
          if (a.edit.length) keep = Math.round(a.edit.length * ad.sampleRate);
        }
        let { mono, scratch: s } = mixPlanes(ad, scratch);
        scratch = s;
        if (skip > 0) { const d = Math.min(skip, mono.length); mono = mono.subarray(d); skip -= d; }
        if (keep < mono.length) mono = mono.subarray(0, Math.max(0, keep));
        keep -= mono.length;
        if (mono.length) rs.push(mono);
      } catch (e) { err = e; } finally { ad.close(); }
    },
    error: (e) => { err = e; },
  });
  dec.configure(config);

  // timpul fiecărui eșantion, din stts
  const dur = new Uint32Array(t.count);
  { let i = 0; for (const [c, d] of t.durations) for (let k = 0; k < c && i < t.count; k++) dur[i++] = d; while (i < t.count) dur[i++] = 1024; }
  const scale = 1e6 / a.timescale;
  let ts = 0, fed = 0;
  const bytesOf = (c) => { let s = 0; for (let i = c.first; i < c.first + c.n; i++) s += t.sizes[i]; return s; };
  const plan = readPlan(t, bytesOf);
  let next = plan.length ? file.slice(plan[0].start, plan[0].end).arrayBuffer() : null;
  for (let gi = 0; gi < plan.length; gi++) {
    const g = plan[gi], buf = new Uint8Array(await next);
    next = gi + 1 < plan.length ? file.slice(plan[gi + 1].start, plan[gi + 1].end).arrayBuffer() : null;
    for (const c of g.chunks) {
      let p = c.offset - g.start;
      for (let i = c.first; i < c.first + c.n; i++) {
        const size = t.sizes[i];
        if (p + size > buf.length) break; // fișier tăiat
        dec.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(ts * scale), duration: Math.round(dur[i] * scale), data: buf.subarray(p, p + size) }));
        ts += dur[i]; p += size; fed++;
        while (dec.decodeQueueSize > 48) await new Promise((r) => dec.addEventListener("dequeue", r, { once: true }));
        if (err) throw err;
      }
    }
    onProgress(fed / t.count);
  }
  await dec.flush();
  dec.close();
  if (err) throw err;
  if (!rs) throw new Error("decodorul n-a scos niciun sunet");
  return rs.finish();
}

async function decodePcm(file, a, duration, onProgress) {
  const t = a.table, bps = a.bits / 8, frame = bps * a.channels;
  const rs = new Resampler(a.rate || a.timescale, SR, duration || 60);
  let skip = Math.round(a.edit.skip * (a.rate || a.timescale)), done = 0;
  const plan = readPlan(t, (c) => c.n * frame);
  for (const g of plan) {
    const buf = new Uint8Array(await file.slice(g.start, g.end).arrayBuffer());
    const dv = new DataView(buf.buffer);
    for (const c of g.chunks) {
      const p0 = c.offset - g.start, n = Math.min(c.n, Math.floor((buf.length - p0) / frame));
      const mono = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let ch = 0; ch < a.channels; ch++) {
          const o = p0 + i * frame + ch * bps, le = !a.big;
          let v;
          if (a.float) v = bps === 8 ? dv.getFloat64(o, le) : dv.getFloat32(o, le);
          else if (bps === 2) v = dv.getInt16(o, le) / 32768;
          else if (bps === 3) { const b0 = buf[o], b1 = buf[o + 1], b2 = buf[o + 2]; let x = le ? b0 | (b1 << 8) | (b2 << 16) : b2 | (b1 << 8) | (b0 << 16); if (x & 0x800000) x -= 0x1000000; v = x / 8388608; }
          else if (bps === 4) v = dv.getInt32(o, le) / 2147483648;
          else v = a.unsigned ? (buf[o] - 128) / 128 : ((buf[o] << 24) >> 24) / 128;
          s += v;
        }
        mono[i] = s / a.channels;
      }
      let m = mono;
      if (skip > 0) { const d = Math.min(skip, m.length); m = m.subarray(d); skip -= d; }
      if (m.length) rs.push(m);
      done += c.n;
    }
    onProgress(done / t.count);
  }
  return rs.finish();
}

/** Antetul unui WAV: formatul, unde sunt datele și ora din `bext` (BWF), dacă există. */
async function readWav(file) {
  const read = reader(file);
  const head = await read(0, 12);
  const tag = (u, o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
  if (tag(head, 0) !== "RIFF" || tag(head, 8) !== "WAVE") return null;
  let pos = 12, fmt = null, data = null, time = null;
  while (pos + 8 <= file.size) {
    const h = await read(pos, 8), dv = new DataView(h.buffer);
    const id = tag(h, 0), len = dv.getUint32(4, true);
    if (id === "fmt ") {
      const f = new DataView((await read(pos + 8, Math.min(len, 40))).buffer);
      let format = f.getUint16(0, true);
      if (format === 0xfffe && len >= 40) format = f.getUint16(24, true);
      fmt = { format, channels: f.getUint16(2, true), rate: f.getUint32(4, true), bits: f.getUint16(14, true) };
    } else if (id === "bext" && len >= 346) {
      const b = await read(pos + 8, 346), bd = new DataView(b.buffer);
      const s = new TextDecoder().decode(b.subarray(320, 338)).replace(/\0/g, "");
      const m = s.match(/^(\d{4})\D(\d\d)\D(\d\d)(\d\d)\D(\d\d)\D(\d\d)/);
      if (m) {
        const midnight = new Date(+m[1], +m[2] - 1, +m[3]).getTime() / 1000;
        const ref = Number(bd.getBigUint64(338, true));
        time = { midnight, clock: midnight + +m[4] * 3600 + +m[5] * 60 + +m[6], ref };
      }
    } else if (id === "data") {
      data = { offset: pos + 8, size: Math.min(len, file.size - pos - 8) };
      if (fmt && (time || pos > 1 << 20)) break;
    }
    pos += 8 + len + (len & 1);
  }
  if (!fmt || !data || (fmt.format !== 1 && fmt.format !== 3)) return null;
  let fileTime = null;
  if (time) fileTime = time.ref ? time.midnight + time.ref / fmt.rate : time.clock;
  return { fmt, data, fileTime };
}

async function decodeWav(file, w, onProgress) {
  const { fmt, data } = w, bps = fmt.bits / 8, frame = bps * fmt.channels;
  const rs = new Resampler(fmt.rate, SR, data.size / frame / fmt.rate);
  const block = frame * 262144;
  for (let o = 0; o < data.size; o += block) {
    const buf = new Uint8Array(await file.slice(data.offset + o, data.offset + Math.min(data.size, o + block)).arrayBuffer());
    const dv = new DataView(buf.buffer), n = Math.floor(buf.length / frame), mono = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let ch = 0; ch < fmt.channels; ch++) {
        const p = i * frame + ch * bps;
        if (fmt.format === 3) s += bps === 8 ? dv.getFloat64(p, true) : dv.getFloat32(p, true);
        else if (bps === 2) s += dv.getInt16(p, true) / 32768;
        else if (bps === 3) { let x = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16); if (x & 0x800000) x -= 0x1000000; s += x / 8388608; }
        else if (bps === 4) s += dv.getInt32(p, true) / 2147483648;
        else s += (buf[p] - 128) / 128;
      }
      mono[i] = s / fmt.channels;
    }
    rs.push(mono);
    onProgress(Math.min(1, (o + block) / data.size));
  }
  return { pcm: rs.finish(), duration: data.size / frame / fmt.rate };
}

/**
 * Tot ce trebuie despre un fișier: ora, durata, sunetul la 8 kHz și, pentru export, imaginea.
 * Aruncă NeedsMainThread când sunetul trebuie decodat de browser pe firul principal (decodeAudioData).
 */
export async function decodeFile(file, onProgress = () => {}) {
  const read = reader(file);
  const wav = /\.wav$/i.test(file.name) ? await readWav(file) : null;
  if (wav) {
    const { pcm, duration } = await decodeWav(file, wav, onProgress);
    return { pcm, duration, fileTime: wav.fileTime, timeSource: wav.fileTime != null ? "bwf" : null,
      media: { audioRate: wav.fmt.rate, audioChannels: wav.fmt.channels, video: null } };
  }
  const meta = await readMp4Meta(read, file.size).catch(() => null);
  const track = meta ? await readAudioTrack(read, file.size).catch(() => null) : null;
  if (!meta || !track) throw new NeedsMainThread("nu e MP4 / MOV");
  const a = track.audio;
  const media = { audioRate: a ? Math.round(a.rate || a.timescale) : null, audioChannels: a?.channels ?? null, video: track.video, brand: track.brand };
  if (!a) return { pcm: new Float32Array(0), duration: meta.duration ?? 0, fileTime: meta.creationTime, timeSource: meta.source, media, noAudio: true };
  if (a.kind === "unsupported") throw new NeedsMainThread(`codec nesuportat: ${a.format}`);
  let pcm = a.kind === "pcm" ? await decodePcm(file, a, meta.duration, onProgress) : await decodeWebCodecs(file, a, meta.duration, onProgress);
  // o editare goală la început: sunetul pornește după imagine, deci îl împingem la locul lui
  const pad = Math.round(a.edit.delay * SR);
  if (pad > 0) { const p = new Float32Array(pad + pcm.length); p.set(pcm, pad); pcm = p; }
  else pcm = pcm.slice(); // tăiem rezerva de la sfârșit, ca memoria să fie cât sunetul
  return { pcm, duration: pcm.length / SR, fileTime: meta.creationTime, timeSource: meta.source, media };
}
