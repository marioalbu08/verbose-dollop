// Calea din browser, pe setul de test: fișierele MP4 citite și decodate de pagină, nu de ffmpeg.
import { SR } from "../src/features.js";
import { analyzeInWorker, decodeAll } from "../app/run.js";
import { score } from "./score.js";

const set = new URLSearchParams(location.search).get("set") || "nou";
const base = `data/${set}/`;
const status = (s) => { document.getElementById("status").textContent = s; };

/** Decalajul (în eșantioane la 8 kHz, cu fracție) și diferența dintre sunetul din browser și cel din ffmpeg. */
function compare(a, b) {
  const n = Math.min(a.length, b.length, 20 * SR), L = 200;
  let best = 0, bv = -Infinity;
  const c = (lag) => { let s = 0; for (let i = L; i < n - L; i++) s += a[i] * b[i + lag]; return s; };
  for (let lag = -L; lag <= L; lag++) { const v = c(lag); if (v > bv) { bv = v; best = lag; } }
  const y0 = c(best - 1), y1 = bv, y2 = c(best + 1), den = y0 - 2 * y1 + y2;
  const frac = den < 0 ? (0.5 * (y0 - y2)) / den : 0;
  let e = 0, p = 0;
  for (let i = L; i < n - L; i++) { const d = a[i] - b[i + best]; e += d * d; p += b[i + best] * b[i + best]; }
  return { lagSamples: best + frac, lagMs: ((best + frac) / SR) * 1000, relDiffDb: 10 * Math.log10(e / p), lengthDiff: a.length - b.length };
}

async function main() {
  const man = await (await fetch(base + "manifest.json")).json();
  const t0 = performance.now();
  status(`Încarc ${man.clips.length} fișiere`);
  const items = [];
  for (const c of man.clips) {
    const blob = await (await fetch(base + c.file)).blob();
    items.push({ id: c.id, device: c.device, path: c.file, file: new File([blob], c.file.split("/").pop(), { type: "video/mp4" }) });
  }
  const tFetch = (performance.now() - t0) / 1000;
  const t1 = performance.now();
  const { clips, failed, info } = await decodeAll(items, (f, done) => status(`Decodez: ${done} din ${items.length}`));
  const tRead = (performance.now() - t1) / 1000;
  if (failed.length) throw new Error("necitite: " + JSON.stringify(failed));
  const wrongTime = clips.filter((c) => c.fileTime !== man.clips.find((x) => x.id === c.id).fileTime).map((c) => c.id);
  const viaBrowser = [...info].filter(([, x]) => x.viaBrowser).map(([id]) => id);

  // decodorul și resamplerul din browser față de ffmpeg, pe clipurile scrise de dump_pcm.mjs
  let decoder = null;
  const list = await fetch(base + "pcm/list.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (list) {
    const rows = [];
    for (const id of list) {
      const ref = new Float32Array(await (await fetch(`${base}pcm/${id.replace(/\//g, "__")}.f32`)).arrayBuffer());
      const mine = clips.find((c) => c.id === id).pcm;
      rows.push({ id, ...compare(mine, ref) });
    }
    const lags = rows.map((r) => r.lagMs), diffs = rows.map((r) => r.relDiffDb);
    decoder = {
      clipuri: rows.length,
      decalajMs: { min: +Math.min(...lags).toFixed(3), max: +Math.max(...lags).toFixed(3) },
      diferentaDb: { min: +Math.min(...diffs).toFixed(1), max: +Math.max(...diffs).toFixed(1) },
      lungimeEsantioane: { min: Math.min(...rows.map((r) => r.lengthDiff)), max: Math.max(...rows.map((r) => r.lengthDiff)) },
      pePrimul: rows.slice(0, 3),
    };
  }

  status("Analizez");
  const t2 = performance.now();
  const res = await analyzeInWorker(clips, { onProgress: (s, d, n) => status(`Analizez: ${s} ${d}/${n}`) });
  const tAn = (performance.now() - t2) / 1000;
  const { report } = score({ ...man, set }, res);
  const { detalii, ...rest } = report;
  const out = {
    ...rest,
    timp: `${tRead.toFixed(1)} s citire și decodare + ${tAn.toFixed(1)} s analiză (${res.stats.pairs} perechi, ${res.stats.candidates} candidați); încărcarea de pe server ${tFetch.toFixed(1)} s`,
    browser: navigator.userAgent, oraCititaGresit: wrongTime, decodatDeBrowserPeFirulPrincipal: viaBrowser.length,
    decodorFataDeFfmpeg: decoder, detalii,
  };
  window.__result = out;
  document.getElementById("out").textContent = JSON.stringify(out, null, 1);
  status("Gata");
}

main().catch((e) => { status("Eroare: " + (e.stack || e)); window.__result = { error: String(e.stack || e) }; });
