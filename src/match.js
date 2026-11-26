// Potrivirea a două clipuri după sunet.
//  1. grosier: corelația amprentelor (10 ms), pe toate decalajele posibile, oricât de greșite ar fi ceasurile;
//  2. fin: GCC-PHAT pe sunetul propriu-zis (0,125 ms), în jurul decalajului grosier;
//  3. asemănarea undei, ca să deosebim o dublură (același fișier, recomprimat) de două aparate diferite.

import { FEAT_RATE, SR } from "./features.js";
import { fft, nextPow2, spectrum, xcorr } from "./fft.js";

function prefixSq(x) {
  const p = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) p[i + 1] = p[i] + x[i] * x[i];
  return p;
}

/** Spectrul amprentei unui clip, păstrat pe clip pentru fiecare lungime de FFT (în float32: jumătate din memorie). */
export function cachedSpectrum(clip, n) {
  clip._spec ||= new Map();
  let s = clip._spec.get(n);
  if (!s) {
    const f = spectrum(clip.feat, n);
    s = { re: Float32Array.from(f.re), im: Float32Array.from(f.im) };
    clip._spec.set(n, s);
  }
  return s;
}

/**
 * Decalajul grosier dintre amprentele a două clipuri: cu cât începe b după a, în secunde.
 * Alegem decalajul cu cea mai mare semnificație: corelația normată pe suprapunere,
 * cântărită cu lungimea suprapunerii (o suprapunere scurtă poate corela din întâmplare).
 */
export function coarseMatch(ca, cb, { minOverlapSec = 4, exclSec = 0.15 } = {}) {
  const fa = ca.feat, fb = cb.feat, la = fa.length, lb = fb.length;
  const minOv = Math.round(minOverlapSec * FEAT_RATE);
  if (la < minOv || lb < minOv) return null;
  const n = nextPow2(la + lb);
  const c = xcorr(fa, fb, cachedSpectrum(ca, n), cachedSpectrum(cb, n));
  ca._psq ||= prefixSq(fa); cb._psq ||= prefixSq(fb);
  const Sa = ca._psq, Sb = cb._psq;
  const sig = new Float64Array(c.length).fill(-Infinity);
  const ncc = new Float64Array(c.length);
  let best = -1;
  for (let k = -(lb - 1); k < la; k++) {
    const a0 = Math.max(0, k), a1 = Math.min(la, lb + k);
    const ov = a1 - a0;
    if (ov < minOv) continue;
    const b0 = a0 - k, b1 = a1 - k;
    const ea = Sa[a1] - Sa[a0], eb = Sb[b1] - Sb[b0];
    const i = k + lb - 1;
    const r = c[i] / Math.sqrt(ea * eb + 1e-9);
    ncc[i] = r;
    // transformarea Fisher × √(cadre independente); amprenta e corelată pe ~4 cadre
    sig[i] = Math.atanh(Math.max(-0.999, Math.min(0.999, r))) * Math.sqrt(ov / 4);
    if (best < 0 || sig[i] > sig[best]) best = i;
  }
  if (best < 0) return null;
  const excl = Math.round(exclSec * FEAT_RATE);
  let second = -Infinity;
  for (let i = 0; i < sig.length; i++) if (Math.abs(i - best) > excl && sig[i] > second) second = sig[i];
  // vârful, interpolat parabolic între cadre
  let frac = 0;
  if (best > 0 && best < sig.length - 1 && Number.isFinite(sig[best - 1]) && Number.isFinite(sig[best + 1])) {
    const y0 = ncc[best - 1], y1 = ncc[best], y2 = ncc[best + 1], den = y0 - 2 * y1 + y2;
    if (den < 0) frac = Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den));
  }
  const k = best - (lb - 1);
  const a0 = Math.max(0, k), a1 = Math.min(la, lb + k);
  return {
    lag: (k + frac) / FEAT_RATE,
    ncc: ncc[best],
    sig: sig[best],
    margin: sig[best] - (Number.isFinite(second) ? second : 0),
    overlap: (a1 - a0) / FEAT_RATE,
  };
}

/**
 * Decalajul fin, cu GCC-PHAT pe sunet, în jurul decalajului grosier.
 * Măsurăm în câteva ferestre din suprapunere și luăm mediana; dacă ferestrele
 * nu sunt de acord, potrivirea fină nu e de încredere.
 */
export function fineMatch(pa, pb, coarseLag, { maxShiftMs = 40, nWin = 4, winPow = 15 } = {}) {
  const lagS = Math.round(coarseLag * SR);
  const a0 = Math.max(0, lagS), a1 = Math.min(pa.length, pb.length + lagS);
  const ov = a1 - a0;
  if (ov < SR * 2) return null;
  let W = 1 << winPow;
  while (W > ov) W >>= 1;
  const N = 2 * W, maxShift = Math.round((maxShiftMs / 1000) * SR);
  const lo = Math.floor((150 * N) / SR), hi = Math.floor((3800 * N) / SR);
  const deltas = [], peaks = [];
  for (let w = 0; w < nWin; w++) {
    const s = a0 + Math.floor(((ov - W) * (w + 0.5)) / nWin);
    const A = spectrum(pa.subarray(s, s + W), N), B = spectrum(pb.subarray(s - lagS, s - lagS + W), N);
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const f = Math.min(i, N - i);
      if (f < lo || f > hi) continue;
      const gr = A.re[i] * B.re[i] + A.im[i] * B.im[i];
      const gi = A.im[i] * B.re[i] - A.re[i] * B.im[i];
      const m = Math.pow(gr * gr + gi * gi, 0.375) + 1e-12; // PHAT parțial: |G|^0.75
      re[i] = gr / m; im[i] = gi / m;
    }
    fft(re, im, true);
    let bk = 0, bv = -Infinity, mean = 0;
    for (let k = -maxShift; k <= maxShift; k++) {
      const v = re[(k + N) % N];
      mean += Math.abs(v);
      if (v > bv) { bv = v; bk = k; }
    }
    mean /= 2 * maxShift + 1;
    const y0 = re[(bk - 1 + N) % N], y2 = re[(bk + 1 + N) % N], den = y0 - 2 * bv + y2;
    const frac = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
    deltas.push(bk + frac);
    peaks.push(bv / (mean + 1e-12));
  }
  const sorted = [...deltas].sort((x, y) => x - y);
  const med = sorted[sorted.length >> 1];
  const agree = deltas.filter((d) => Math.abs(d - med) <= SR * 0.002).length; // în 2 ms
  return {
    lag: (lagS + med) / SR,
    agree: agree / deltas.length,
    sharp: peaks.sort((x, y) => x - y)[peaks.length >> 1],
  };
}

/** Cât de asemănătoare e unda a două clipuri la decalajul dat (1 = identic). */
export function waveSimilarity(pa, pb, lag, maxSec = 60) {
  const lagS = Math.round(lag * SR);
  const a0 = Math.max(0, lagS), a1 = Math.min(pa.length, pb.length + lagS, a0 + maxSec * SR);
  if (a1 - a0 < SR) return 0;
  let best = 0;
  for (let d = -2; d <= 2; d++) {
    let ab = 0, aa = 0, bb = 0;
    for (let i = a0 + 2; i < a1 - 2; i++) {
      const x = pa[i], y = pb[i - lagS + d];
      ab += x * y; aa += x * x; bb += y * y;
    }
    best = Math.max(best, ab / Math.sqrt(aa * bb + 1e-12));
  }
  return best;
}
