// Tot drumul, de la sunetul clipurilor la linia de timp. Același cod în browser și în Node.

import { novelty } from "./features.js";
import { coarseMatch, fineMatch, waveSimilarity } from "./match.js";
import { solve } from "./solve.js";

export const DEFAULTS = {
  minSig: 6,        // semnificația minimă a unei potriviri grosiere
  minMargin: 2,     // cât trebuie să bată vârful al doilea cel mai bun decalaj
  dupSim: 0.95,     // asemănarea undei de la care două clipuri sunt același fișier
  dupCover: 0.9,    // dublura acoperă cel puțin 90% din clipul mai scurt
  minGap: 30,       // s: golurile mai scurte nu contează
};

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * clips: [{id, device, fileTime (s, epoch), duration (s), pcm (Float32Array, 8 kHz), quality?}]
 * onProgress(stage, done, total)
 */
export async function analyze(clips, opts = {}, onProgress = () => {}) {
  const o = { ...DEFAULTS, ...opts };
  const t0 = Date.now();

  for (let i = 0; i < clips.length; i++) {
    clips[i].feat ||= novelty(clips[i].pcm);
    onProgress("amprente", i + 1, clips.length);
    if (i % 4 === 3) await tick();
  }

  // 1. toate perechile de clipuri de pe aparate diferite, oricât de departe le-ar pune ceasurile
  const pairs = [];
  for (let i = 0; i < clips.length; i++)
    for (let j = i + 1; j < clips.length; j++)
      if (clips[i].device !== clips[j].device) pairs.push([i, j]);
  const cands = [];
  for (let p = 0; p < pairs.length; p++) {
    const [i, j] = pairs[p];
    const m = coarseMatch(clips[i], clips[j]);
    if (m && m.sig >= o.minSig && m.margin >= o.minMargin) cands.push({ a: i, b: j, coarse: m, lag: m.lag, sig: m.sig, fine: false });
    if (p % 50 === 49) { onProgress("perechi", p + 1, pairs.length); await tick(); }
  }
  onProgress("perechi", pairs.length, pairs.length);

  // 2. decalajul fin și asemănarea undei, doar pentru candidați
  for (let k = 0; k < cands.length; k++) {
    const m = cands[k], A = clips[m.a], B = clips[m.b];
    const f = fineMatch(A.pcm, B.pcm, m.coarse.lag);
    if (f && f.agree >= 0.75 && Math.abs(f.lag - m.coarse.lag) < 0.03) { m.lag = f.lag; m.fine = true; m.sharp = f.sharp; }
    m.sim = waveSimilarity(A.pcm, B.pcm, m.lag);
    onProgress("fin", k + 1, cands.length);
    if (k % 10 === 9) await tick();
  }

  // 3. dublurile: aceeași undă, aproape tot clipul mai scurt acoperit
  const better = (i, j) => {
    const qi = clips[i].quality ?? 0, qj = clips[j].quality ?? 0;
    return qi !== qj ? qi > qj : clips[i].duration >= clips[j].duration;
  };
  const dupOf = new Map(), origs = new Set();
  for (const m of [...cands].sort((x, y) => y.sim - x.sim)) {
    const shorter = Math.min(clips[m.a].duration, clips[m.b].duration);
    if (m.sim < o.dupSim || m.coarse.overlap < o.dupCover * shorter - 0.5) continue;
    const [orig, dup] = better(m.a, m.b) ? [m.a, m.b] : [m.b, m.a];
    // fără lanțuri: un original nu devine dublură, o dublură nu devine original
    if (dupOf.has(dup) || dupOf.has(orig) || origs.has(dup)) continue;
    dupOf.set(dup, { of: orig, lag: dup === m.b ? m.lag : -m.lag });
    origs.add(orig);
  }

  // 4. ceasurile și locul clipurilor, fără dubluri
  const keep = clips.map((_, i) => i).filter((i) => !dupOf.has(i));
  const remap = new Map(keep.map((i, k) => [i, k]));
  const sol = solve(
    keep.map((i) => clips[i]),
    cands.filter((m) => remap.has(m.a) && remap.has(m.b)).map((m) => ({ ...m, a: remap.get(m.a), b: remap.get(m.b) })),
    { reference: o.reference },
  );
  const out = clips.map((c, i) => {
    if (dupOf.has(i)) return null;
    const p = sol.placed[remap.get(i)];
    return { id: c.id, device: c.device, start: p.start, end: p.start + c.duration, status: p.status, group: p.group };
  });
  for (const [i, d] of dupOf) {
    const o2 = out[d.of];
    out[i] = { id: clips[i].id, device: clips[i].device, start: o2.start + d.lag, end: o2.start + d.lag + clips[i].duration,
      status: "dublură", duplicateOf: clips[d.of].id };
  }

  // 5. golurile: momentele în care n-a filmat niciun aparat legat de linia de timp
  const iv = out.filter((c) => c.status === "sincronizat" || c.status === "după ceasul aparatului")
    .map((c) => [c.start, c.end]).sort((x, y) => x[0] - y[0]);
  const gaps = [];
  let end = iv.length ? iv[0][1] : 0;
  for (const [s, e] of iv) {
    if (s - end >= o.minGap) gaps.push({ start: end, end: s });
    end = Math.max(end, e);
  }

  return {
    clips: out,
    reference: sol.reference,
    offsets: sol.offsets,
    gaps,
    stats: { pairs: pairs.length, candidates: cands.length, used: sol.used.length, seconds: (Date.now() - t0) / 1000 },
    matches: cands,
  };
}
