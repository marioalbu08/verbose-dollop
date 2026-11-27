// Reeșantionare pe bucăți, la 8 kHz mono, fără să ținem tot sunetul la rata lui inițială în memorie.
// Filtru trece-jos sinc cu fereastră Blackman-Harris, simetric: nu mută sunetul în timp.
// Coeficienții se calculează o singură dată pentru fiecare fază (raportul ratelor e o fracție M/L),
// iar fiecare eșantion de ieșire e un produs scalar.

const ZEROS = 10;        // treceri prin zero de fiecare parte, în perioade ale ratei de ieșire
const CUTOFF = 0.97;     // din frecvența Nyquist a ieșirii (ca ffmpeg)

const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };

/** Filtrul, cu t în perioade ale ratei de ieșire. */
function h(t) {
  const a = Math.abs(t);
  if (a >= ZEROS) return 0;
  const x = Math.PI * CUTOFF * a;
  const sinc = a === 0 ? 1 : Math.sin(x) / x;
  const r = 2 * Math.PI * (0.5 + (0.5 * t) / ZEROS);
  const w = 0.35875 - 0.48829 * Math.cos(r) + 0.14128 * Math.cos(2 * r) - 0.01168 * Math.cos(3 * r);
  return CUTOFF * sinc * w;
}

export class Resampler {
  constructor(inRate, outRate = 8000, expectedSeconds = 60) {
    const ir = Math.round(inRate), g = gcd(ir, outRate);
    this.M = ir / g; this.L = outRate / g;    // ieșirea n e la poziția n·M/L în intrare
    if (this.L > 4000) { this.L = 4000; this.M = Math.round((ir / outRate) * 4000); } // rate ciudate
    const down = Math.max(1, this.M / this.L);
    this.half = Math.ceil(ZEROS * down);
    const taps = 2 * this.half;
    // faza φ: poziția exactă e floor + φ/L; taps pentru j = floor − half + 1 … floor + half
    this.coef = Array.from({ length: this.L }, (_, ph) => {
      const frac = ph / this.L, c = new Float32Array(taps);
      for (let d = -this.half + 1, i = 0; d <= this.half; d++, i++) c[i] = h((d - frac) / down) / down;
      return c;
    });
    this.buf = new Float32Array(1 << 16);     // intrarea încă nefolosită
    this.base = 0;                            // indexul absolut al lui buf[0]
    this.len = 0;
    this.n = 0;                               // următorul eșantion de ieșire
    this.out = new Float32Array(Math.ceil(expectedSeconds * outRate) + outRate);
    this.outLen = 0;
  }

  push(x) {
    if (this.len + x.length > this.buf.length) {
      // păstrăm doar ce mai trebuie filtrului
      const need = Math.floor((this.n * this.M) / this.L) - this.half + 1 - this.base;
      const keepFrom = Math.max(0, Math.min(this.len, need));
      const keepLen = this.len - keepFrom;
      if (keepLen + x.length > this.buf.length) {
        let cap = this.buf.length;
        while (keepLen + x.length > cap) cap *= 2;
        const nb = new Float32Array(cap);
        nb.set(this.buf.subarray(keepFrom, this.len));
        this.buf = nb;
      } else this.buf.copyWithin(0, keepFrom, this.len);
      this.base += keepFrom;
      this.len = keepLen;
    }
    this.buf.set(x, this.len);
    this.len += x.length;
    this._run(false);
  }

  _run(final) {
    const { M, L, half, coef, buf, base } = this;
    const end = base + this.len, taps = 2 * half;
    let out = this.out, o = this.outLen, n = this.n;
    for (;;) {
      const num = n * M, p = Math.floor(num / L), ph = num - p * L;
      if (!final && p + half >= end) break;
      if (final && p >= end) break;
      if (o === out.length) { const b = new Float32Array(Math.ceil(out.length * 1.5)); b.set(out); out = b; }
      const c = coef[ph], j0 = p - half + 1;
      let s = 0;
      if (j0 >= base && j0 + taps <= end) {
        const off = j0 - base;
        for (let i = 0; i < taps; i++) s += buf[off + i] * c[i];
      } else {
        for (let i = 0; i < taps; i++) {
          const j = j0 + i;
          if (j >= base && j < end) s += buf[j - base] * c[i];
        }
      }
      out[o++] = s;
      n++;
    }
    this.out = out; this.outLen = o; this.n = n;
  }

  /** Termină: eșantioanele de la coadă, cu zerouri după capăt. */
  finish() {
    this._run(true);
    return this.out.subarray(0, this.outLen);
  }
}

/** Reeșantionează un semnal întreg. */
export function resample(x, inRate, outRate = 8000) {
  if (inRate === outRate) return Float32Array.from(x);
  const r = new Resampler(inRate, outRate, x.length / inRate);
  for (let i = 0; i < x.length; i += 1 << 15) r.push(x.subarray(i, i + (1 << 15)));
  return r.finish();
}
