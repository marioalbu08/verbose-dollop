// Teste rapide pentru nucleu: node --test tests
import assert from "node:assert/strict";
import test from "node:test";
import { SR, novelty } from "../src/features.js";
import { fft, xcorr } from "../src/fft.js";
import { coarseMatch, fineMatch, waveSimilarity } from "../src/match.js";
import { parseIsoSeconds, readMp4Meta } from "../src/mp4meta.js";
import { analyze } from "../src/pipeline.js";
import { solve } from "../src/solve.js";

function rng(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
}

/** „Muzică” de test: note scurte cu atac, la momente neregulate, plus zgomot. */
function fakeAudio(sec, seed) {
  const r = rng(seed), x = new Float32Array(Math.round(sec * SR));
  let t = 0;
  while (t < x.length) {
    const f = 150 + r() * 1500, len = Math.round(SR * (0.05 + r() * 0.3)), amp = 0.2 + r();
    for (let i = 0; i < len && t + i < x.length; i++) x[t + i] += amp * Math.exp(-i / (SR * 0.08)) * Math.sin((2 * Math.PI * f * i) / SR);
    t += Math.round(SR * (0.05 + r() * 0.4));
  }
  for (let i = 0; i < x.length; i++) x[i] += 0.02 * (r() - 0.5);
  return x;
}

/** Alt „microfon”: alt câștig, un filtru simplu, ecou și zgomot propriu. */
function otherMic(x, seed) {
  const r = rng(seed), y = new Float32Array(x.length);
  let lp = 0;
  for (let i = 0; i < x.length; i++) {
    lp = 0.7 * lp + 0.3 * x[i];
    const echo = i > 400 ? 0.3 * x[i - 400] : 0;
    y[i] = 0.5 * lp + echo + 0.05 * (r() - 0.5);
  }
  return y;
}

test("FFT-ul dă același rezultat ca DFT-ul direct", () => {
  const n = 16, r = rng(1), x = Array.from({ length: n }, () => r() - 0.5);
  const re = Float64Array.from(x), im = new Float64Array(n);
  fft(re, im);
  for (let k = 0; k < n; k++) {
    let sr = 0, si = 0;
    for (let t = 0; t < n; t++) { sr += x[t] * Math.cos((-2 * Math.PI * k * t) / n); si += x[t] * Math.sin((-2 * Math.PI * k * t) / n); }
    assert.ok(Math.abs(re[k] - sr) < 1e-9 && Math.abs(im[k] - si) < 1e-9);
  }
});

test("corelația găsește decalajul", () => {
  const r = rng(2), a = Float64Array.from({ length: 500 }, () => r() - 0.5);
  const b = a.slice(123, 400);
  const c = xcorr(a, b);
  let best = 0;
  for (let i = 1; i < c.length; i++) if (c[i] > c[best]) best = i;
  assert.equal(best - (b.length - 1), 123);
});

test("potrivirea grosieră și cea fină găsesc decalajul dintre două microfoane", () => {
  const x = fakeAudio(90, 3);
  const off = 23.4567; // b începe la 23,4567 s după a
  const a = { pcm: x.subarray(0, 60 * SR) }, b = { pcm: otherMic(x.subarray(Math.round(off * SR), Math.round(off * SR) + 50 * SR), 4) };
  a.feat = novelty(a.pcm); b.feat = novelty(b.pcm);
  const m = coarseMatch(a, b);
  assert.ok(Math.abs(m.lag - off) < 0.02, `grosier ${m.lag}`);
  assert.ok(m.sig > 10 && m.margin > 3, `semnificație ${m.sig}, marjă ${m.margin}`);
  const f = fineMatch(a.pcm, b.pcm, m.lag);
  assert.ok(Math.abs(f.lag - off) < 0.0015, `fin ${f.lag}`);
  assert.ok(waveSimilarity(a.pcm, b.pcm, f.lag) < 0.8, "alt microfon nu e dublură");
});

test("același sunet, fără suprapunere reală, nu dă o potrivire sigură", () => {
  const a = { pcm: fakeAudio(40, 5) }, b = { pcm: fakeAudio(40, 6) };
  a.feat = novelty(a.pcm); b.feat = novelty(b.pcm);
  const m = coarseMatch(a, b);
  assert.ok(!m || m.sig < 6 || m.margin < 2, `fals pozitiv: ${JSON.stringify(m)}`);
});

test("ceasurile: o potrivire falsă e aruncată, iar clipurile ajung la locul lor", () => {
  // aparatul A e corect, B o ia înainte cu 3600,25 s, C rămâne în urmă cu 42 s
  const truth = { A: 0, B: -3600.25, C: 42 };
  const clips = [];
  // ora din fișier are doar secunde întregi, ca în MP4
  const add = (device, start, duration) => clips.push({ device, duration, fileTime: Math.floor(start - truth[device] + 1000) - 1000, start });
  add("A", 0.3, 120); add("A", 200.7, 100); add("B", 30.2, 100); add("B", 220.9, 60); add("C", 90.6, 200); add("C", 400.1, 30);
  const m = (a, b) => ({ a, b, lag: clips[b].start - clips[a].start, sig: 12, fine: true });
  const matches = [m(0, 2), m(1, 3), m(0, 4), m(2, 4), m(1, 4)];
  matches.push({ a: 0, b: 3, lag: 5, sig: 11, fine: true }); // falsă
  const s = solve(clips, matches, { reference: "A" });
  // ceasurile: cel mult o jumătate de secundă, cât permite rotunjirea la secunde
  assert.ok(Math.abs(s.offsets.B - truth.B) < 0.6 && Math.abs(s.offsets.C - truth.C) < 0.6, JSON.stringify(s.offsets));
  for (let i = 0; i < clips.length; i++) {
    const want = i === 5 ? "după ceasul aparatului" : "sincronizat";
    assert.equal(s.placed[i].status, want, `clipul ${i}`);
    if (want === "sincronizat") {
      const rel = s.placed[i].start - s.placed[0].start, trueRel = clips[i].start - clips[0].start;
      assert.ok(Math.abs(rel - trueRel) < 0.01, `clipul ${i}: ${rel} față de ${trueRel}`);
    }
  }
  assert.ok(!s.used.some((u) => u.a === 0 && u.b === 3), "potrivirea falsă nu e folosită");
});

test("un aparat fără nicio potrivire rămâne „nesigur”", () => {
  const clips = [{ device: "A", fileTime: 0, duration: 60 }, { device: "B", fileTime: 10, duration: 60 }, { device: "Z", fileTime: 5, duration: 60 }];
  const s = solve(clips, [{ a: 0, b: 1, lag: 10, sig: 12, fine: true }], { reference: "A" });
  assert.equal(s.placed[2].status, "nesigur");
});

test("ora din MP4: mvhd și data iPhone-ului", async () => {
  const created = Date.UTC(2026, 10, 26, 17, 3, 12) / 1000;
  const mac = created - Date.UTC(1904, 0, 1) / 1000;
  const mvhd = new Uint8Array(8 + 100);
  const dv = new DataView(mvhd.buffer);
  dv.setUint32(0, mvhd.length); mvhd.set([109, 118, 104, 100], 4); // "mvhd"
  dv.setUint32(12, mac); dv.setUint32(20, 1000); dv.setUint32(24, 61500);
  const moov = new Uint8Array(8 + mvhd.length);
  new DataView(moov.buffer).setUint32(0, moov.length); moov.set([109, 111, 111, 118], 4); moov.set(mvhd, 8);
  const ftyp = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 2, 0]);
  const file = new Uint8Array([...ftyp, ...moov]);
  const meta = await readMp4Meta(async (o, l) => file.subarray(o, o + l), file.length);
  assert.equal(meta.creationTime, created);
  assert.equal(meta.duration, 61.5);
  assert.equal(parseIsoSeconds("2026-11-26T19:03:12+0200"), created);
  assert.equal(parseIsoSeconds("2026-11-26T17:03:12Z"), created);
});

// ——— Cazurile găsite la recenzia codului (26 nov.) ———

/**
 * O seară cu aparate care filmează pe bucăți. trueStart e ora adevărată; stamp(device, start, durată)
 * întoarce ora scrisă în fișier. Potrivirile vin din suprapunerile adevărate (≥ 4 s).
 */
function scene(stamp, { devices = ["A", "B", "C", "D"], length = 3000, seed = 9 } = {}) {
  const r = rng(seed), clips = [];
  for (const device of devices) {
    let t = r() * 20;
    while (t < length) {
      const duration = 20 + r() * 100;
      clips.push({ device, trueStart: t, duration, fileTime: Math.floor(stamp(device, t, duration)) });
      t += duration + 5 + r() * 60;
    }
  }
  const matches = [];
  for (let a = 0; a < clips.length; a++)
    for (let b = a + 1; b < clips.length; b++) {
      const A = clips[a], B = clips[b];
      const ov = Math.min(A.trueStart + A.duration, B.trueStart + B.duration) - Math.max(A.trueStart, B.trueStart);
      if (A.device !== B.device && ov >= 4) matches.push({ a, b, lag: B.trueStart - A.trueStart, sig: 12, fine: true, coarse: { margin: 5 } });
    }
  return { clips, matches };
}
const clockOf = { A: 0, B: -3600.4, C: 41.7, D: 7200.2 };
const relErr = (s, clips, i, j) => Math.abs((s.placed[i].start - s.placed[j].start) - (clips[i].trueStart - clips[j].trueStart));
// În grupul lui (legat prin sunet), un clip e la milisecunde; între grupuri, legătura vine doar din ceasuri.
function checkPlacement(s, clips, i) {
  const same = s.placed.findIndex((p) => p.group === s.placed[i].group);
  assert.ok(relErr(s, clips, i, same) < 0.01, `clipul ${i}: ${relErr(s, clips, i, same)} s în grupul lui`);
  assert.ok(relErr(s, clips, i, 0) < 0.6, `clipul ${i}: ${relErr(s, clips, i, 0)} s față de primul clip`);
}

test("un aparat care scrie ora la sfârșitul clipului e recunoscut și sincronizat", () => {
  const { clips, matches } = scene((d, t, dur) => 5e8 + t - clockOf[d] + (d === "B" ? dur : 0));
  const s = solve(clips, matches, { reference: "A" });
  assert.deepEqual(s.stampAtEnd, ["B"]);
  for (let i = 0; i < clips.length; i++) {
    assert.equal(s.placed[i].status, "sincronizat", `clipul ${i} (${clips[i].device})`);
    checkPlacement(s, clips, i);
  }
});

test("un ceas care sare la jumătatea serii: clipurile se pun după sunet, niciunul greșit", () => {
  const { clips, matches } = scene((d, t) => 5e8 + t - clockOf[d] + (d === "C" && t > 1500 ? 3600 : 0));
  const s = solve(clips, matches, { reference: "A" });
  const C = clips.map((c, i) => i).filter((i) => clips[i].device === "C");
  const ok = C.filter((i) => s.placed[i].status === "sincronizat");
  assert.ok(ok.length >= 0.8 * C.length, `${ok.length} din ${C.length}`);
  for (let i = 0; i < clips.length; i++) {
    const st = s.placed[i].status;
    if (st === "sincronizat") checkPlacement(s, clips, i);
    else assert.equal(st, "nesigur", `clipul ${i} n-are voie să rămână „pe ceas” la o oră greșită`);
  }
});

test("o strofă repetată: un clip scurt pe care toate aparatele îl aud și la repetiție nu e mutat acolo", () => {
  // Găsit cu exemplul din pagină (un marș cântat cu strofa de două ori): un clip de 8,5 s de la începutul piesei,
  // fără suprapunere de 4 s cu alt aparat la locul lui, se potrivea perfect cu repetiția de 14,85 s mai târziu.
  const { clips, matches } = scene((d, t) => 5e8 + t - clockOf[d]);
  const B = clips.map((c, i) => i).filter((i) => clips[i].device === "B");
  const i = B[3], c = clips[i], wrong = c.trueStart + 14.85;
  for (const m of matches) if (m.a === i || m.b === i) m.sig = 0; // potrivirile adevărate nu se găsesc
  const kept = matches.filter((m) => m.sig > 0);
  for (let j = 0; j < clips.length; j++) {
    const o = clips[j];
    if (o.device === "B" || Math.min(o.trueStart + o.duration, wrong + c.duration) - Math.max(o.trueStart, wrong) < 4) continue;
    kept.push(j < i ? { a: j, b: i, lag: wrong - o.trueStart, sig: 9.4, fine: true, coarse: { margin: 4.9 } }
      : { a: i, b: j, lag: o.trueStart - wrong, sig: 9.4, fine: true, coarse: { margin: 4.9 } });
  }
  assert.ok(kept.filter((m) => m.a === i || m.b === i).length >= 2, "scena are nevoie de cel puțin două aparate care aud repetiția");
  const s = solve(clips, kept, { reference: "A" });
  assert.notEqual(s.placed[i].status, "sincronizat");
  for (let k = 0; k < clips.length; k++) if (s.placed[k].status === "sincronizat") checkPlacement(s, clips, k);
});

test("o singură potrivire, decalată cu o bătaie și fără marjă clară, nu dă „sincronizat”", () => {
  const clips = [
    { device: "A", fileTime: 1000, duration: 600 },
    { device: "B", fileTime: 1100, duration: 60 }, { device: "B", fileTime: 1300, duration: 60 }, { device: "B", fileTime: 1450, duration: 30 },
  ];
  const matches = [
    { a: 0, b: 1, lag: 100, sig: 12, fine: true, coarse: { margin: 5 } }, { a: 0, b: 2, lag: 300, sig: 12, fine: true, coarse: { margin: 5 } },
    { a: 0, b: 3, lag: 450.5, sig: 7, fine: true, coarse: { margin: 1.2 } }, // adevărul e 450, la o bătaie distanță
  ];
  const s = solve(clips, matches, { reference: "A" });
  assert.equal(s.placed[3].status, "după ceasul aparatului");
  assert.ok(Math.abs(s.placed[3].start - s.placed[0].start - 450) < 0.6);
});

test("copia unei copii (WhatsApp mai departe): un singur clip păstrat, celelalte dubluri la locul lor", async () => {
  const x = fakeAudio(80, 21), r = rng(22);
  const copy = (src, trim, noise) => { const y = src.slice(Math.round(trim * SR)); for (let i = 0; i < y.length; i++) y[i] += noise * (r() - 0.5); return y; };
  const orig = x.subarray(0, 60 * SR), wa = copy(orig, 0.8, 0.004), wa2 = copy(wa, 0.5, 0.004);
  const cam = otherMic(x.subarray(5 * SR, 75 * SR), 23);
  const clips = [
    { id: "tel/1", device: "tel", fileTime: 1000, pcm: orig, quality: 3 },
    { id: "wa/1", device: "wa", fileTime: 4000, pcm: wa, quality: 2 },
    { id: "grup/1", device: "grup", fileTime: 9000, pcm: wa2, quality: 1 },
    { id: "cam/1", device: "cam", fileTime: 1005, pcm: cam, quality: 3 },
  ].map((c) => ({ ...c, duration: c.pcm.length / SR }));
  const res = await analyze(clips);
  const by = new Map(res.clips.map((c) => [c.id, c]));
  assert.equal(by.get("tel/1").status, "sincronizat");
  for (const [id, trim] of [["wa/1", 0.8], ["grup/1", 1.3]]) {
    assert.equal(by.get(id).status, "dublură", id);
    assert.equal(by.get(id).duplicateOf, "tel/1", id);
    assert.ok(Math.abs(by.get(id).start - by.get("tel/1").start - trim) < 0.005, `${id}: ${by.get(id).start - by.get("tel/1").start}`);
  }
});

test("analiza fără clipuri și un clip fără oră nu cad", async () => {
  assert.deepEqual((await analyze([])).clips, []);
  const x = fakeAudio(70, 31);
  const clips = [
    { id: "a", device: "a", fileTime: 1000, pcm: x.subarray(0, 60 * SR) },
    { id: "b", device: "b", fileTime: null, pcm: otherMic(x.subarray(10 * SR, 70 * SR), 32) },
  ].map((c) => ({ ...c, duration: c.pcm.length / SR }));
  const res = await analyze(clips);
  assert.ok(res.clips.every((c) => Number.isFinite(c.start)));
});

test("ora din MP4: meta în varianta ISO și o cutie `keys` stricată", async () => {
  const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const str = (t) => [...new TextEncoder().encode(t)];
  const box = (type, body) => [...be32(8 + body.length), ...str(type), ...body];
  const mvhd = box("mvhd", [0, 0, 0, 0, ...be32(3e9), ...be32(0), ...be32(1000), ...be32(5000), ...new Array(80).fill(0)]);
  const key = (k) => [...be32(8 + k.length), ...str("mdta"), ...str(k)];
  const item = (i, v) => [...be32(24 + v.length), ...be32(i), ...box("data", [0, 0, 0, 1, 0, 0, 0, 0, ...str(v)])];
  const hdlr = box("hdlr", [0, 0, 0, 0, 0, 0, 0, 0, ...str("mdta"), ...new Array(13).fill(0)]);
  const file = (metaBody) => new Uint8Array([0, 0, 0, 16, ...str("ftypqt  "), 0, 0, 2, 0, ...box("moov", [...mvhd, ...box("meta", metaBody)])]);
  const read = (f) => readMp4Meta(async (o, l) => f.subarray(o, o + l), f.length);
  const keys = box("keys", [0, 0, 0, 0, ...be32(1), ...key("com.apple.quicktime.creationdate")]);
  const ilst = box("ilst", item(1, "2026-11-26T19:03:12+0200"));
  const iso = await read(file([0, 0, 0, 0, ...hdlr, ...keys, ...ilst]));
  assert.equal(iso.source, "apple");
  assert.equal(iso.creationTime, Date.UTC(2026, 10, 26, 17, 3, 12) / 1000);
  // o cheie cu lungimea 0 ar fi ciclat la nesfârșit
  const broken = await read(file([...box("keys", [0, 0, 0, 0, ...be32(1), ...be32(0), ...str("mdta")]), ...ilst]));
  assert.equal(broken.source, "mvhd");
});
