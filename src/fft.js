// FFT radix-2 iterativ, în loc. Același cod rulează în browser și în Node.

export const nextPow2 = (n) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));

const tables = new Map();
function twiddles(n) {
  let t = tables.get(n);
  if (!t) {
    t = { cos: new Float64Array(n / 2), sin: new Float64Array(n / 2) };
    for (let k = 0; k < n / 2; k++) {
      t.cos[k] = Math.cos((2 * Math.PI * k) / n);
      t.sin[k] = Math.sin((2 * Math.PI * k) / n);
    }
    tables.set(n, t);
  }
  return t;
}

/** Transformata Fourier pe (re, im), lungime putere a lui 2. inverse = true împarte la n. */
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const { cos, sin } = twiddles(n);
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = sign * sin[k * step];
        const a = i + k, b = a + half;
        const br = re[b] * wr - im[b] * wi;
        const bi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - br; im[b] = im[a] - bi;
        re[a] += br; im[a] += bi;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** Spectrul unui semnal real, completat cu zero până la n. */
export function spectrum(x, n) {
  const re = new Float64Array(n), im = new Float64Array(n);
  re.set(x.length > n ? x.subarray(0, n) : x);
  fft(re, im);
  return { re, im };
}

/**
 * Corelația c[k] = Σ a[n+k]·b[n], pentru k de la −(lb−1) la la−1.
 * Dacă b începe cu L eșantioane după a, vârful e la k = L.
 * Întoarce un Float64Array de lungime la+lb−1, cu k la indexul k+lb−1.
 * sa, sb: spectrele deja calculate (opțional), de lungime n.
 */
export function xcorr(a, b, sa, sb) {
  const la = a.length, lb = b.length;
  const n = sa ? sa.re.length : nextPow2(la + lb);
  const A = sa || spectrum(a, n), B = sb || spectrum(b, n);
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) { // A · conj(B)
    re[i] = A.re[i] * B.re[i] + A.im[i] * B.im[i];
    im[i] = A.im[i] * B.re[i] - A.re[i] * B.im[i];
  }
  fft(re, im, true);
  const out = new Float64Array(la + lb - 1);
  for (let k = -(lb - 1); k < la; k++) out[k + lb - 1] = re[(k + n) % n];
  return out;
}
