// Ce leagă pagina de nucleu: aparatele după foldere, citirea fișierelor în paralel, analiza într-un worker.

import { SR } from "../src/features.js";
import { readMp4Meta } from "../src/mp4meta.js";

export const MEDIA = /\.(mp4|mov|m4v|m4a|3gp|wav|mp3|aac|ogg|opus|webm|mts|m2ts|mkv)$/i;

/** Fișierele dintr-un drag & drop, cu folderele lor (DataTransferItem.webkitGetAsEntry). */
export async function filesFromDrop(dt) {
  const out = [];
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ file, path: prefix + entry.name });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, prefix + entry.name + "/");
      }
    }
  };
  const entries = [...dt.items].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) for (const e of entries) await walk(e, "");
  else for (const f of dt.files) out.push({ file: f, path: f.name });
  return out.filter((x) => MEDIA.test(x.file.name) && !x.file.name.startsWith("."));
}

/** Fișierele dintr-un <input type=file> (cu sau fără webkitdirectory). */
export const filesFromInput = (input) => [...input.files]
  .map((f) => ({ file: f, path: f.webkitRelativePath || f.name }))
  .filter((x) => MEDIA.test(x.file.name) && !x.file.name.startsWith("."));

/**
 * Aparatul fiecărui fișier: folderul lui (câte un folder pentru fiecare telefon sau cameră).
 * Fișierele fără folder sunt grupate după forma numelui (IMG_…, VID_…, C0001, GX01…), care spune
 * de obicei ce aparat le-a făcut; două telefoane de același fel ar ieși însă un singur aparat.
 */
export function assignDevices(entries) {
  const parts = entries.map((e) => e.path.split("/").filter(Boolean));
  let k = 0; // câte foldere au toate în comun
  while (parts.every((p) => p.length > k + 1 && p[k] === parts[0][k])) k++;
  const subfolders = parts.some((p) => p.length > k + 1);
  let byName = false;
  const items = entries.map((e, i) => {
    const p = parts[i];
    let device;
    if (p.length > k + 1) device = p[k];
    else if (k > 0 && !subfolders) device = p[k - 1];
    else { device = nameShape(p[p.length - 1]); byName = true; }
    return { ...e, device, id: p.slice(Math.max(0, k)).join("/") };
  });
  return { items, byName };
}

function nameShape(name) {
  const base = name.replace(/\.[^.]+$/, "");
  const shape = base.replace(/\d+/g, "#").replace(/[ _-]+$/, "");
  return shape.length > 1 && shape !== "#" ? `${shape.replace(/#/g, "…")} (după nume)` : "fără folder";
}

function decodeWorkers() {
  const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
  return Array.from({ length: n }, () => new Worker(new URL("./decode-worker.js", import.meta.url), { type: "module" }));
}

/** Când WebCodecs nu știe formatul: browserul decodează tot fișierul, direct la 8 kHz. */
async function decodeOnMain(file) {
  const ctx = new OfflineAudioContext(1, 1, SR);
  const buf = await ctx.decodeAudioData(await file.arrayBuffer());
  const pcm = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) pcm[i] += d[i] / buf.numberOfChannels;
  }
  const meta = await readMp4Meta(async (o, l) => new Uint8Array(await file.slice(o, o + l).arrayBuffer()), file.size).catch(() => null);
  return { pcm, duration: pcm.length / SR, fileTime: meta?.creationTime ?? null, timeSource: meta?.source ?? null, media: { video: null }, viaBrowser: true };
}

/**
 * Citește toate fișierele: ora, durata, sunetul la 8 kHz. onProgress(fracție, fișiere gata).
 * Întoarce clipurile pentru analiză și, separat, ce nu s-a putut citi.
 */
export async function decodeAll(items, onProgress = () => {}) {
  const workers = decodeWorkers();
  const total = items.reduce((s, x) => s + x.file.size, 0) || 1;
  const frac = new Float64Array(items.length);
  let next = 0, done = 0;
  const report = () => onProgress(items.reduce((s, x, i) => s + x.file.size * frac[i], 0) / total, done);
  const out = new Array(items.length);
  await Promise.all(workers.map((w) => (async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) break;
      const r = await new Promise((resolve) => {
        w.onmessage = ({ data }) => {
          if (data.progress != null && !data.done && !data.error) { frac[i] = data.progress; report(); return; }
          resolve(data);
        };
        w.postMessage({ job: i, file: items[i].file });
      });
      out[i] = r.error && r.mainThread ? await decodeOnMain(items[i].file).catch((e) => ({ error: String(e?.message || e) })) : r;
      frac[i] = 1; done++; report();
    }
  })()));
  workers.forEach((w) => w.terminate());
  const clips = [], failed = [], info = new Map();
  items.forEach((it, i) => {
    const r = out[i];
    if (r.error) { failed.push({ id: it.id, why: r.error }); return; }
    if (r.noAudio || !r.pcm.length) { failed.push({ id: it.id, why: "fără sunet" }); return; }
    clips.push({ id: it.id, device: it.device, fileTime: r.fileTime, duration: r.pcm.length / SR, pcm: r.pcm, quality: it.file.size / Math.max(1, r.duration) });
    info.set(it.id, { file: it.file, path: it.path, timeSource: r.timeSource, media: r.media, viaBrowser: !!r.viaBrowser });
  });
  return { clips, failed, info };
}

/** Analiza în worker. Cu keep = true, sunetul rămâne și în pagină (copiat), pentru ascultare. */
export function analyzeInWorker(clips, { opts = {}, keep = false, onProgress = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./analyze-worker.js", import.meta.url), { type: "module" });
    w.onmessage = ({ data }) => {
      if (data.type === "progress") onProgress(data.stage, data.done, data.total);
      else if (data.type === "result") { w.terminate(); resolve(data.result); }
      else { w.terminate(); reject(new Error(data.error)); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "workerul a căzut")); };
    const msg = clips.map(({ id, device, fileTime, duration, pcm, quality }) => ({ id, device, fileTime, duration, pcm, quality }));
    w.postMessage({ clips: msg, opts }, keep ? [] : msg.map((c) => c.pcm.buffer));
  });
}
