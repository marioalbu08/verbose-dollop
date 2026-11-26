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
  if (!clips.length) return { clips: [], reference: null, offsets: {}, stampAtEnd: [], gaps: [], stats: { pairs: 0, candidates: 0, used: 0, seconds: 0 }, matches: [] };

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
    // perechile vin pe rânduri (i, j > i): după ultimul rând al lui i, spectrele lui nu mai trebuie
    if (p + 1 === pairs.length || pairs[p + 1][0] !== i) delete clips[i]._spec;
    if (p % 50 === 49) { onProgress("perechi", p + 1, pairs.length); await tick(); }
  }
  for (const c of clips) delete c._spec;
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
  // Un clip poate fi copiat mai departe (copia unei copii), deci strângem toate perechile de dubluri
  // în grupuri și păstrăm din fiecare grup un singur clip, cel mai bun; celelalte se pun față de el.
  const dupEdges = cands.filter((m) => m.sim >= o.dupSim &&
    m.coarse.overlap >= o.dupCover * Math.min(clips[m.a].duration, clips[m.b].duration) - 0.5);
  const up = clips.map((_, i) => i);
  const root = (i) => (up[i] === i ? i : (up[i] = root(up[i])));
  for (const m of dupEdges) up[root(m.a)] = root(m.b);
  const dupGroups = new Map();
  for (const m of dupEdges) for (const i of [m.a, m.b]) {
    if (!dupGroups.has(root(i))) dupGroups.set(root(i), new Set());
    dupGroups.get(root(i)).add(i);
  }
  const dupOf = new Map();
  for (const g of dupGroups.values()) {
    const best = [...g].reduce((x, y) => (better(x, y) ? x : y));
    // decalajul față de cel păstrat, din aproape în aproape (lag = începutul lui b − începutul lui a)
    const rel = new Map([[best, 0]]), queue = [best];
    while (queue.length) {
      const x = queue.shift();
      for (const m of dupEdges) {
        if (m.a === x && !rel.has(m.b)) { rel.set(m.b, rel.get(x) + m.lag); queue.push(m.b); }
        else if (m.b === x && !rel.has(m.a)) { rel.set(m.a, rel.get(x) - m.lag); queue.push(m.a); }
      }
    }
    for (const i of g) if (i !== best) dupOf.set(i, { of: best, lag: rel.get(i) });
  }

  // 4. ceasurile și locul clipurilor, fără dubluri. Un clip fără oră în fișier e tratat ca un aparat
  // separat: locul lui poate veni doar din sunet.
  const keep = clips.map((_, i) => i).filter((i) => !dupOf.has(i));
  const remap = new Map(keep.map((i, k) => [i, k]));
  const forSolve = (c) => (c.fileTime == null || !Number.isFinite(c.fileTime) ? { ...c, device: `${c.device}\u0000${c.id}`, fileTime: 0 } : c);
  const sol = solve(
    keep.map((i) => forSolve(clips[i])),
    cands.filter((m) => remap.has(m.a) && remap.has(m.b)).map((m) => ({ ...m, a: remap.get(m.a), b: remap.get(m.b) })),
    { reference: o.reference },
  );
  const out = clips.map((c, i) => {
    if (dupOf.has(i)) return null;
    const p = sol.placed[remap.get(i)];
    return { id: c.id, device: c.device, start: p.start, end: p.start + c.duration, status: p.status, group: p.group,
      links: p.links, byAudioOnly: p.byAudioOnly };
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
    offsets: Object.fromEntries(Object.entries(sol.offsets).filter(([d]) => !d.includes("\u0000"))),
    stampAtEnd: sol.stampAtEnd.filter((d) => !d.includes("\u0000")),
    gaps,
    stats: { pairs: pairs.length, candidates: cands.length, used: sol.used.length, seconds: (Date.now() - t0) / 1000 },
    matches: cands,
  };
}
