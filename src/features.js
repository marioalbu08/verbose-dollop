// „Amprenta” sunetului unui clip: cât de brusc crește energia, pe benzi de frecvență,
// de 100 de ori pe secundă. Diferențele de log-energie nu depind de cât de tare
// înregistrează microfonul sau de egalizarea lui, deci două aparate diferite care
// aud același sunet dau aproape aceeași curbă.

import { fft } from "./fft.js";

export const SR = 8000;          // eșantioane pe secundă pentru analiză
export const FEAT_RATE = 100;    // cadre de amprentă pe secundă (10 ms)
const WIN = 256;                 // 32 ms
const HOP = SR / FEAT_RATE;      // 80 de eșantioane
const BANDS_HZ = [100, 200, 350, 550, 800, 1150, 1600, 2200, 3000, 3900];

const hann = Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));
const bandBins = BANDS_HZ.map((f) => Math.round((f * WIN) / SR));

/** Energia pe benzi, în log, pentru fiecare cadru: Float32Array[nFrames * nBands]. */
export function bandEnergies(pcm) {
  const nFrames = Math.max(0, Math.floor((pcm.length - WIN) / HOP) + 1);
  const nb = bandBins.length - 1;
  const out = new Float32Array(nFrames * nb);
  const re = new Float64Array(WIN), im = new Float64Array(WIN);
  let mean = 0;
  for (let t = 0; t < nFrames; t++) {
    const o = t * HOP;
    for (let i = 0; i < WIN; i++) { re[i] = pcm[o + i] * hann[i]; im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < nb; b++) {
      let e = 0;
      for (let k = bandBins[b]; k < bandBins[b + 1]; k++) e += re[k] * re[k] + im[k] * im[k];
      out[t * nb + b] = e;
      mean += e;
    }
  }
  // pragul de zgomot: liniștea nu trebuie să producă „atacuri” false
  const floor = 1e-4 * (mean / Math.max(1, out.length)) + 1e-12;
  for (let i = 0; i < out.length; i++) out[i] = Math.log(out[i] + floor);
  return { energies: out, nFrames, nBands: nb };
}

/** Amprenta: suma creșterilor de energie pe benzi, centrată local și normată. */
export function novelty(pcm) {
  const { energies, nFrames, nBands } = bandEnergies(pcm);
  const nov = new Float32Array(nFrames);
  for (let t = 1; t < nFrames; t++) {
    let s = 0;
    for (let b = 0; b < nBands; b++) {
      const d = energies[t * nBands + b] - energies[(t - 1) * nBands + b];
      if (d > 0) s += d;
    }
    nov[t] = s;
  }
  // scădem media pe o fereastră de 1 s, ca să rămână doar atacurile
  const half = FEAT_RATE >> 1;
  const pre = new Float64Array(nFrames + 1);
  for (let t = 0; t < nFrames; t++) pre[t + 1] = pre[t] + nov[t];
  const out = new Float32Array(nFrames);
  let sq = 0;
  for (let t = 0; t < nFrames; t++) {
    const a = Math.max(0, t - half), b = Math.min(nFrames, t + half + 1);
    out[t] = nov[t] - (pre[b] - pre[a]) / (b - a);
    sq += out[t] * out[t];
  }
  const norm = Math.sqrt(sq / Math.max(1, nFrames)) || 1;
  for (let t = 0; t < nFrames; t++) out[t] /= norm;
  return out;
}
