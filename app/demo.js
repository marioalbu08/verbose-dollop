// Exemplul din pagină: un concert adevărat, „filmat” în browser de aparate simulate, cu adevărul știut.
// Ca eval/make_dataset.mjs, dar fără ffmpeg: fiecare aparat are ceasul lui greșit (secunde, ore sau
// fus orar), o derivă (ppm), o distanță față de scenă, alt ecou, altă egalizare și alt zgomot.
// Două clipuri de pe telefoane sunt retrimise „pe WhatsApp”: recomprimate, tăiate la început, cu ora primirii.

import { SR } from "../src/features.js";

export const CONCERT = {
  url: "demo/concert.mp3",
  credit: "United States Air Force Heritage of America Band: „The Stars and Stripes Forever” (Sousa) și „Lassus Trombone” (Fillmore)",
  license: "domeniu public (înregistrări ale guvernului SUA)",
  source: "https://www.music.af.mil/Multimedia/Music/Public-Domain-Music/",
};

function rng(seed) {
  let s = Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export async function loadConcert(url = CONCERT.url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`nu pot încărca ${url}`);
  const ctx = new OfflineAudioContext(1, 1, SR);
  return ctx.decodeAudioData(await res.arrayBuffer());
}

/** Zgomot roz (filtrul lui Paul Kellet) sau maro, cu amplitudinea dată. */
function noise(n, amp, color, rand) {
  const out = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, br = 0;
  for (let i = 0; i < n; i++) {
    const w = rand() * 2 - 1;
    if (color === "brown") { br = (br + 0.02 * w) / 1.02; out[i] = br * 3.5 * amp; continue; }
    b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
    out[i] = (b0 + b1 + b2 + w * 0.1848) * 0.11 * amp;
  }
  return out;
}

/** Cineva vorbește tare lângă telefon: zgomot în banda vocii, pe silabe, pe care nu-l aude alt aparat. */
function talk(n, amp, rand) {
  const x = noise(n, 1, "pink", rand), out = new Float32Array(n);
  let lp = 0, hp = 0, phase = rand() * 6, rate = 3 + 3 * rand();
  for (let i = 0; i < n; i++) {
    lp += 0.35 * (x[i] - lp);          // sub ~2,5 kHz
    hp = 0.97 * hp + lp;               // fără bas
    const v = lp - 0.03 * hp;
    phase += (2 * Math.PI * rate) / SR;
    if (rand() < 1 / SR) rate = 3 + 3 * rand();
    const env = Math.max(0, Math.sin(phase)) ** 2;
    out[i] = v * env * amp;
  }
  return out;
}

/** Ecoul sălii la locul aparatului: sunetul direct plus trei reflexii și o coadă difuză. */
function roomIR(close, rand) {
  const len = Math.round(0.35 * SR), ir = new Float32Array(len);
  ir[0] = 0.9;
  for (let k = 0; k < 3; k++) {
    const d = Math.round(((close ? 12 + 48 * rand() : 12 + 128 * rand()) / 1000) * SR);
    ir[d] += 0.8 * (close ? 0.08 + 0.12 * rand() : 0.2 + 0.25 * rand());
  }
  const tail = close ? 0.02 : 0.06;
  for (let i = Math.round(0.02 * SR); i < len; i++) ir[i] += tail * (rand() * 2 - 1) * Math.exp(-i / (0.08 * SR));
  return ir;
}

/** Tot ce aude un aparat pe durata concertului, prin microfonul lui, la ritmul ceasului lui. */
async function renderDevice(event, dev, rand) {
  const e = dev.ppm * 1e-6;
  const n = Math.ceil((event.duration * (1 + e) + 1) * SR);
  const ctx = new OfflineAudioContext(1, n, SR);
  const src = ctx.createBufferSource();
  src.buffer = event;
  src.playbackRate.value = 1 / (1 + e);     // un ceas care merge repede înregistrează „mai încet”
  let node = src;
  const chain = (x) => { node.connect(x); node = x; };
  if (dev.kind === "phone") { const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 180; chain(f); }
  if (dev.kind === "action") { const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 350; chain(f); }
  for (let k = 0; k < 2; k++) {
    const f = ctx.createBiquadFilter();
    f.type = "peaking"; f.frequency.value = 200 + 3300 * rand(); f.Q.value = 1.2; f.gain.value = -7 + 14 * rand();
    chain(f);
  }
  const conv = ctx.createConvolver();
  conv.normalize = false;
  const ir = roomIR(dev.kind === "recorder" || dev.kind === "action", rand);
  const irBuf = ctx.createBuffer(1, ir.length, SR);
  irBuf.copyToChannel(ir, 0);
  conv.buffer = irBuf;
  chain(conv);
  if (dev.kind === "phone" || dev.kind === "action") {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = dev.kind === "phone" ? -26 : -20; c.ratio.value = dev.kind === "phone" ? 4 : 6;
    c.attack.value = 0.005; c.release.value = 0.2;
    chain(c);
  }
  const g = ctx.createGain();
  g.gain.value = 0.4 + 0.8 * rand();
  chain(g);
  node.connect(ctx.destination);
  src.start(dev.dist / 343);                 // sunetul ajunge mai târziu la aparatele departe de scenă
  const out = (await ctx.startRendering()).getChannelData(0);
  const [color, a0, a1] = { phone: ["pink", 0.01, 0.03], camera: ["pink", 0.005, 0.015], action: ["brown", 0.05, 0.09], recorder: ["pink", 0.001, 0.003] }[dev.kind];
  const nz = noise(out.length, a0 + (a1 - a0) * rand(), color, rand);
  for (let i = 0; i < out.length; i++) out[i] += nz[i];
  return out;
}

/** Reeșantionare cu resamplerul browserului (doar pe firul principal). */
async function rerate(x, from, to) {
  const ctx = new OfflineAudioContext(1, Math.ceil((x.length * to) / from), to);
  const b = ctx.createBuffer(1, x.length, from);
  b.copyToChannel(x, 0);
  const s = ctx.createBufferSource();
  s.buffer = b; s.connect(ctx.destination); s.start();
  return (await ctx.startRendering()).getChannelData(0);
}

/**
 * Recomprimare „ca pe WhatsApp”: Opus la 32 kb/s prin WebCodecs (WhatsApp folosește AAC; Chrome nu are
 * codor AAC peste tot, iar Opus la 32 kb/s strică unda cam cât AAC-ul de 32 kb/s din setul de test), apoi realiniat la eșantion.
 */
async function recompress(pcm) {
  const lofi = () => { // fără WebCodecs: 8 biți µ-law și un trece-jos
    const y = new Float32Array(pcm.length); let lp = 0;
    for (let i = 0; i < pcm.length; i++) {
      lp += 0.6 * (pcm[i] - lp);
      const s = Math.sign(lp), m = Math.log1p(255 * Math.min(1, Math.abs(lp))) / Math.log1p(255);
      const q = Math.round(m * 127) / 127;
      y[i] = (s * (Math.expm1(q * Math.log1p(255)) / 255));
    }
    return y;
  };
  if (typeof AudioEncoder === "undefined" || typeof AudioDecoder === "undefined") return { pcm: lofi(), how: "µ-law, 8 biți" };
  try {
    const rate = 48000;
    const x = await rerate(pcm, SR, rate);
    const cfg = { codec: "opus", sampleRate: rate, numberOfChannels: 1, bitrate: 32000 };
    if (!(await AudioEncoder.isConfigSupported(cfg)).supported) return { pcm: lofi(), how: "µ-law, 8 biți" };
    const chunks = []; let decCfg = null, err = null;
    const enc = new AudioEncoder({ output: (c, meta) => { if (meta?.decoderConfig) decCfg = meta.decoderConfig; const b = new Uint8Array(c.byteLength); c.copyTo(b); chunks.push({ b, ts: c.timestamp, d: c.duration }); }, error: (e) => { err = e; } });
    enc.configure(cfg);
    const F = 4800;
    for (let i = 0; i < x.length; i += F) {
      const part = x.slice(i, i + F);
      enc.encode(new AudioData({ format: "f32", sampleRate: rate, numberOfFrames: part.length, numberOfChannels: 1, timestamp: Math.round((i / rate) * 1e6), data: part }));
    }
    await enc.flush(); enc.close();
    if (err || !decCfg) throw err || new Error("fără configurație");
    const parts = [];
    const dec = new AudioDecoder({ output: (ad) => { const p = new Float32Array(ad.numberOfFrames); ad.copyTo(p, { planeIndex: 0, format: "f32-planar" }); parts.push(p); ad.close(); }, error: (e) => { err = e; } });
    dec.configure(decCfg);
    for (const c of chunks) dec.decode(new EncodedAudioChunk({ type: "key", timestamp: c.ts, duration: c.d, data: c.b }));
    await dec.flush(); dec.close();
    if (err) throw err;
    const total = parts.reduce((s, p) => s + p.length, 0), y48 = new Float32Array(total);
    let o = 0; for (const p of parts) { y48.set(p, o); o += p.length; }
    // înapoi la 8 kHz, apoi realiniere la eșantion, în caz că decodorul lasă întârzierea codecului
    const y = await rerate(y48, rate, SR);
    let best = 0, bv = -Infinity;
    const win = Math.min(pcm.length, 4 * SR);
    for (let lag = 0; lag < 0.05 * SR; lag++) {
      let s = 0; for (let i = 0; i < win; i++) s += pcm[i] * (y[i + lag] ?? 0);
      if (s > bv) { bv = s; best = lag; }
    }
    const out = new Float32Array(pcm.length);
    out.set(y.subarray(best, best + pcm.length));
    return { pcm: out, how: "Opus, 32 kb/s" };
  } catch {
    return { pcm: lofi(), how: "µ-law, 8 biți" };
  }
}

/**
 * Filmează concertul cu aparatele simulate. Întoarce clipurile (cu sunetul la 8 kHz) și adevărul,
 * în aceeași formă ca manifest.json din eval/.
 */
export async function simulate(event, seed, onProgress = () => {}) {
  const rand = rng(seed);
  const U = (a, b) => a + (b - a) * rand();
  const SIGN = () => (rand() < 0.5 ? -1 : 1);
  const expo = (mean) => -mean * Math.log(1 - rand());
  const D = event.duration;
  const today = new Date(); today.setHours(21, 0, 0, 0);
  const epoch0 = Math.floor(today.getTime() / 1000) + Math.round(U(0, 1800));

  const devices = [
    { name: "telefon-ana", kind: "phone", offset: U(-2, 2), ppm: U(-3, 3), dist: U(2, 10), dur: [8, 45], gap: 20 },
    { name: "telefon-mihai", kind: "phone", offset: U(-2, 2), ppm: U(-3, 3), dist: U(2, 10), dur: [8, 45], gap: 20, stampAtEnd: true },
    { name: "camera-foto", kind: "camera", offset: SIGN() * U(3600, 3 * 3600), ppm: U(-40, 40), dist: U(4, 12), dur: [20, 100], gap: 20 },
    { name: "gopro", kind: "action", offset: SIGN() * 7200 + U(-20, 20), ppm: U(-30, 30), dist: U(1, 6), dur: [40, 140], gap: 30 },
    { name: "recorder", kind: "recorder", offset: U(-90, 90), ppm: U(-20, 20), dist: U(1, 4), dur: [80, 200], gap: 25 },
  ];

  // o pauză în care nu filmează nimeni
  const hole = [U(0.42, 0.55) * D, 0];
  hole[1] = hole[0] + U(40, 60);

  const sched = [];
  for (const dev of devices) {
    let t = U(1, 20), n = 0;
    while (t < D - 5) {
      let s = t, e = Math.min(D - 1, t + U(...dev.dur));
      if (s < hole[1] && e > hole[0]) { if (s < hole[0] - 5) e = hole[0]; else { t = hole[1] + U(0, 8); continue; } }
      if (e - s >= 4) sched.push({ dev, id: `${dev.name}/${String(++n).padStart(3, "0")}`, trueStart: s, trueDur: e - s });
      t = e + expo(dev.gap);
    }
  }

  const clips = [], truth = [];
  for (let k = 0; k < devices.length; k++) {
    const dev = devices[k], e = dev.ppm * 1e-6;
    onProgress(`filmează ${dev.name}`, k, devices.length + 1);
    const track = await renderDevice(event, dev, rand);
    for (const c of sched.filter((x) => x.dev === dev)) {
      const a = Math.round(c.trueStart * (1 + e) * SR), len = Math.round(c.trueDur * (1 + e) * SR);
      const pcm = track.slice(a, a + len);
      if (dev.kind === "phone" && rand() < 0.35) { // cineva vorbește lângă telefon
        const tl = Math.round(U(3, 8) * SR), at = Math.round(U(0, Math.max(0, len - tl)));
        const v = talk(tl, U(0.15, 0.4), rand);
        for (let i = 0; i < tl && at + i < pcm.length; i++) pcm[at + i] += v[i];
        c.talk = true;
      }
      const rec = pcm.length / SR;
      let fileExact = epoch0 + c.trueStart + dev.offset + e * c.trueStart;
      if (dev.stampAtEnd) fileExact += rec;
      const fileTime = Math.floor(fileExact);   // MP4 ține ora doar la secundă
      clips.push({ id: c.id, device: dev.name, fileTime, duration: rec, pcm, quality: 1 });
      truth.push({ id: c.id, device: dev.name, trueStart: c.trueStart, trueDur: c.trueDur, fileTime, fileDur: rec, talk: !!c.talk });
    }
  }

  // WhatsApp: două clipuri de pe telefoane, recomprimate, tăiate la început, cu ora la care au fost primite
  onProgress("trimite pe WhatsApp", devices.length, devices.length + 1);
  const phones = truth.filter((c) => c.device.startsWith("telefon") && c.trueDur >= 12);
  let how = null;
  for (let i = 0; i < 2 && phones.length; i++) {
    const o = phones.splice(Math.floor(rand() * phones.length), 1)[0];
    const src = clips.find((c) => c.id === o.id);
    const trim = U(0, 1.5), id = `whatsapp/${String(i + 1).padStart(3, "0")}`;
    const r = await recompress(src.pcm.subarray(Math.round(trim * SR)));
    how = r.how;
    const fileTime = Math.floor(epoch0 + o.trueStart + U(300, 3600));
    clips.push({ id, device: "whatsapp", fileTime, duration: r.pcm.length / SR, pcm: r.pcm, quality: 0 });
    truth.push({ id, device: "whatsapp", duplicateOf: o.id, trueStart: o.trueStart + trim, trueDur: o.trueDur - trim, fileTime, fileDur: r.pcm.length / SR });
  }

  // drona: filmează, dar se aude doar vântul; nu se poate sincroniza după sunet
  for (let i = 0; i < 2; i++) {
    const s = U(10, D - 90), dur = U(30, 70), id = `drona/${String(i + 1).padStart(3, "0")}`;
    const pcm = noise(Math.round(dur * SR), 0.25, "brown", rand);
    const fileTime = Math.floor(epoch0 + s + 3 * 3600 + 17);
    clips.push({ id, device: "drona", fileTime, duration: dur, pcm, quality: 1 });
    truth.push({ id, device: "drona", trueStart: s, trueDur: dur, fileTime, fileDur: dur });
  }
  onProgress("gata", 1, 1);

  const manifest = {
    set: `exemplu-${seed}`, seed, duration: D, epoch0, hole,
    devices: [...devices.map(({ name, kind, offset, ppm, dist, stampAtEnd }) => ({ name, kind, offset, ppm, dist, stampAtEnd: !!stampAtEnd })),
      { name: "whatsapp", kind: "copii", offset: 0, ppm: 0, dist: 0, stampAtEnd: false },
      { name: "drona", kind: "drone", offset: 3 * 3600 + 17, ppm: 0, dist: 0, stampAtEnd: false }],
    clips: truth, recompress: how,
  };
  return { clips, manifest };
}
