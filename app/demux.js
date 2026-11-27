// Pista de sunet dintr-un MP4 / MOV, citită direct din cutii, fără bibliotecă:
// codecul, tabelul de eșantioane (unde stă fiecare bucată de sunet în fișier) și edit list-ul.
// Mai citește, pentru export, mărimea și cadrele pe secundă ale pistei video.
//
// readAt(offset, length) → Promise<Uint8Array>, size = mărimea fișierului.

const type4 = (u, o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);

function* boxes(u, start, end) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let p = start;
  while (p + 8 <= end) {
    let len = dv.getUint32(p), hdr = 8;
    const type = type4(u, p + 4);
    if (len === 1) {
      if (p + 16 > end) return;
      len = Number(dv.getBigUint64(p + 8)); hdr = 16;
    } else if (len === 0) len = end - p;
    if (len < hdr || p + len > end) return;
    yield { type, at: p, start: p + hdr, end: p + len };
    p += len;
  }
}
const child = (u, box, type) => { for (const b of boxes(u, box.start, box.end)) if (b.type === type) return b; return null; };
const path = (u, box, ...types) => { let b = box; for (const t of types) { b = b && child(u, b, t); } return b; };

/** Caută o cutie oriunde în interiorul unei zone (de exemplu `esds` din `wave`, la QuickTime). */
function find(u, start, end, type, depth = 0) {
  if (depth > 4) return null;
  for (const b of boxes(u, start, end)) {
    if (b.type === type) return b;
    const inner = find(u, b.start, b.end, type, depth + 1);
    if (inner) return inner;
  }
  return null;
}

/** Lungimea în format „expandable” din descriptorii MPEG-4 (esds). */
function descLen(u, p) {
  let len = 0, n = 0;
  for (; n < 4; n++) { const b = u[p + n]; len = (len << 7) | (b & 0x7f); if (!(b & 0x80)) { n++; break; } }
  return { len, size: n };
}

/** Din `esds`: tipul codecului și AudioSpecificConfig (descrierea pentru decodor). */
function parseEsds(u, box) {
  let p = box.start + 4; // versiune și flaguri
  const end = box.end;
  let oti = null, dsi = null;
  while (p < end) {
    const tag = u[p], { len, size } = descLen(u, p + 1);
    const body = p + 1 + size;
    if (tag === 0x03) { // ES_Descriptor
      const flags = u[body + 2];
      p = body + 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x40 ? 1 + u[body + 3] : 0) + (flags & 0x20 ? 2 : 0);
      continue;
    }
    if (tag === 0x04) { oti = u[body]; p = body + 13; continue; } // DecoderConfigDescriptor
    if (tag === 0x05) { dsi = u.slice(body, body + len); break; } // DecoderSpecificInfo
    p = body + len;
  }
  return { oti, dsi };
}

function aacCodec(asc) {
  if (!asc || asc.length < 2) return "mp4a.40.2";
  let aot = asc[0] >> 3;
  if (aot === 31) aot = 32 + (((asc[0] & 7) << 3) | (asc[1] >> 5));
  return `mp4a.40.${aot}`;
}

function sampleTable(u, stbl) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const stsz = child(u, stbl, "stsz"), stz2 = child(u, stbl, "stz2");
  const stsc = child(u, stbl, "stsc"), stco = child(u, stbl, "stco"), co64 = child(u, stbl, "co64");
  const stts = child(u, stbl, "stts");
  if ((!stsz && !stz2) || !stsc || (!stco && !co64)) return null;

  let sizes, count;
  if (stsz) {
    const fixed = dv.getUint32(stsz.start + 4);
    count = dv.getUint32(stsz.start + 8);
    sizes = new Uint32Array(count);
    if (fixed) sizes.fill(fixed);
    else for (let i = 0; i < count; i++) sizes[i] = dv.getUint32(stsz.start + 12 + 4 * i);
  } else {
    const field = u[stz2.start + 7];
    count = dv.getUint32(stz2.start + 8);
    sizes = new Uint32Array(count);
    for (let i = 0; i < count; i++) {
      const o = stz2.start + 12;
      sizes[i] = field === 16 ? dv.getUint16(o + 2 * i) : field === 8 ? u[o + i] : (u[o + (i >> 1)] >> (i & 1 ? 0 : 4)) & 15;
    }
  }
  const nChunks = dv.getUint32((stco || co64).start + 4);
  const offsets = new Float64Array(nChunks);
  for (let i = 0; i < nChunks; i++) {
    offsets[i] = stco ? dv.getUint32(stco.start + 8 + 4 * i) : Number(dv.getBigUint64(co64.start + 8 + 8 * i));
  }
  const nsc = dv.getUint32(stsc.start + 4);
  const sc = [];
  for (let i = 0; i < nsc; i++) {
    const o = stsc.start + 8 + 12 * i;
    sc.push({ first: dv.getUint32(o), per: dv.getUint32(o + 4) });
  }
  // fiecare bucată (chunk) din fișier: de unde începe, câte eșantioane are și de la al câtelea
  const chunks = [];
  let s = 0;
  for (let k = 0; k < sc.length; k++) {
    const from = sc[k].first - 1, to = k + 1 < sc.length ? sc[k + 1].first - 1 : nChunks;
    for (let c = from; c < to && s < count; c++) {
      const n = Math.min(sc[k].per, count - s);
      chunks.push({ offset: offsets[c], first: s, n });
      s += n;
    }
  }
  const durations = [];
  if (stts) {
    const n = dv.getUint32(stts.start + 4);
    for (let i = 0; i < n; i++) durations.push([dv.getUint32(stts.start + 8 + 8 * i), dv.getUint32(stts.start + 12 + 8 * i)]);
  }
  return { sizes, count, chunks, durations };
}

/** Prima editare care contează: cât sunet e sărit la început (preroll-ul codecului) și cât se întârzie pista. */
function editList(u, trak, movieScale, mediaScale) {
  const elst = path(u, trak, "edts", "elst");
  if (!elst) return { skip: 0, delay: 0, length: null };
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const v = u[elst.start], n = dv.getUint32(elst.start + 4);
  let delay = 0, p = elst.start + 8;
  for (let i = 0; i < n; i++) {
    const dur = v === 1 ? Number(dv.getBigUint64(p)) : dv.getUint32(p);
    const mt = v === 1 ? Number(dv.getBigInt64(p + 8)) : dv.getInt32(p + 4);
    p += v === 1 ? 20 : 12;
    if (mt === -1) { delay += dur / movieScale; continue; } // editare goală: pista începe mai târziu
    return { skip: mt / mediaScale, delay, length: dur ? dur / movieScale : null };
  }
  return { skip: 0, delay, length: null };
}

function audioEntry(u, entry) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const s = entry.start; // după antetul cutiei: 6 octeți rezervați + data_reference_index
  const version = dv.getUint16(s + 8);
  let channels = dv.getUint16(s + 16), bits = dv.getUint16(s + 18);
  let rate = dv.getUint32(s + 24) / 65536;
  let childStart = s + 28, lpcmFlags = 0;
  if (version === 1) childStart = s + 44;
  if (version === 2) {
    rate = dv.getFloat64(s + 32);
    channels = dv.getUint32(s + 40);
    bits = dv.getUint32(s + 48);
    lpcmFlags = dv.getUint32(s + 52);
    childStart = s + 64;
  }
  const fmt = entry.type;
  const info = { format: fmt, channels, bits, rate, version };
  if (fmt === "mp4a" || fmt === "enca") {
    const esds = find(u, childStart, entry.end, "esds");
    if (!esds) return { ...info, kind: "unsupported" };
    const { oti, dsi } = parseEsds(u, esds);
    if (oti === 0x40 || oti === 0x66 || oti === 0x67 || oti === 0x68) return { ...info, kind: "webcodecs", codec: aacCodec(dsi), description: dsi };
    if (oti === 0x69 || oti === 0x6b) return { ...info, kind: "webcodecs", codec: "mp3" };
    return { ...info, kind: "unsupported" };
  }
  if (fmt === ".mp3") return { ...info, kind: "webcodecs", codec: "mp3" };
  if (fmt === "Opus") {
    const dops = find(u, childStart, entry.end, "dOps");
    // decodorul Opus din browser sare singur preroll-ul (pre-skip) scris în antet
    return { ...info, kind: "webcodecs", codec: "opus", rate: 48000, description: dops ? opusHead(u, dops) : undefined,
      preSkip: dops ? dv.getUint16(dops.start + 2) / 48000 : 0 };
  }
  if (fmt === "sowt" || fmt === "twos" || fmt === "lpcm" || fmt === "in24" || fmt === "in32" || fmt === "fl32" || fmt === "fl64" || fmt === "raw ") {
    let float = fmt === "fl32" || fmt === "fl64", big = fmt === "twos" || fmt === "in24" || fmt === "in32" || fmt === "fl32" || fmt === "fl64";
    if (fmt === "in24") bits = 24;
    if (fmt === "in32" || fmt === "fl32") bits = 32;
    if (fmt === "fl64") bits = 64;
    if (fmt === "raw ") { bits = 8; big = false; }
    if (fmt === "lpcm") { float = !!(lpcmFlags & 1); big = !!(lpcmFlags & 2); }
    if (fmt === "in24" || fmt === "in32") {
      const enda = find(u, childStart, entry.end, "enda");
      if (enda && dv.getUint16(enda.start) === 1) big = false;
    }
    return { ...info, kind: "pcm", bits, float, big, unsigned: fmt === "raw " };
  }
  return { ...info, kind: "unsupported" };
}

/** dOps (MP4) → antetul OpusHead, cum îl vrea WebCodecs. */
function opusHead(u, b) {
  const body = u.subarray(b.start, b.end);
  const out = new Uint8Array(8 + body.length);
  out.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64]); // "OpusHead"
  out.set(body, 8);
  out[8] = 1; // versiunea OpusHead
  // dOps e big-endian, OpusHead e little-endian: pre-skip, rata, câștigul
  const dv = new DataView(out.buffer);
  const be = new DataView(body.buffer, body.byteOffset, body.byteLength);
  dv.setUint16(10, be.getUint16(2), true);
  dv.setUint32(12, be.getUint32(4), true);
  dv.setInt16(16, be.getInt16(8), true);
  return out;
}

function videoInfo(u, trak, mdhdScale, table) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const tkhd = child(u, trak, "tkhd");
  let width = 0, height = 0;
  if (tkhd) {
    const off = u[tkhd.start] === 1 ? 88 : 76;
    width = Math.round(dv.getUint32(tkhd.start + off) / 65536);
    height = Math.round(dv.getUint32(tkhd.start + off + 4) / 65536);
  }
  let fps = null;
  if (table && table.durations.length) {
    let n = 0, t = 0;
    for (const [c, d] of table.durations) { n += c; t += c * d; }
    if (t > 0) fps = (n * mdhdScale) / t;
  }
  return { width, height, fps };
}

/** Tot ce trebuie pentru decodare: codecul, tabelul de eșantioane și editările pistei de sunet. */
export async function readAudioTrack(readAt, size) {
  let pos = 0, moov = null, brand = null;
  while (pos + 8 <= size) {
    const h = await readAt(pos, Math.min(16, size - pos));
    const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
    let len = dv.getUint32(0), hdr = 8;
    const type = type4(h, 4);
    if (len === 1) { len = Number(dv.getBigUint64(8)); hdr = 16; } else if (len === 0) len = size - pos;
    if (len < hdr) return null;
    if (type === "ftyp") brand = type4(await readAt(pos + 8, 4), 0);
    if (type === "moov") { moov = await readAt(pos + hdr, len - hdr); break; }
    pos += len;
  }
  if (!moov) return null;
  const root = { start: 0, end: moov.length };
  const dv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const mvhd = child(moov, root, "mvhd");
  const movieScale = mvhd ? dv.getUint32(mvhd.start + (moov[mvhd.start] === 1 ? 20 : 12)) : 1000;
  let audio = null, video = null;
  for (const trak of boxes(moov, 0, moov.length)) {
    if (trak.type !== "trak") continue;
    const mdia = child(moov, trak, "mdia");
    const hdlr = mdia && child(moov, mdia, "hdlr"), mdhd = mdia && child(moov, mdia, "mdhd");
    if (!hdlr || !mdhd) continue;
    const handler = type4(moov, hdlr.start + 8);
    const scale = dv.getUint32(mdhd.start + (moov[mdhd.start] === 1 ? 20 : 12));
    const stbl = path(moov, mdia, "minf", "stbl");
    if (!stbl) continue;
    if (handler === "vide" && !video) video = videoInfo(moov, trak, scale, sampleTable(moov, stbl));
    if (handler !== "soun" || audio) continue;
    const stsd = child(moov, stbl, "stsd");
    const entry = stsd && boxes(moov, stsd.start + 8, stsd.end).next().value;
    if (!entry) continue;
    const table = sampleTable(moov, stbl);
    if (!table) continue;
    audio = { ...audioEntry(moov, entry), timescale: scale, table, edit: editList(moov, trak, movieScale, scale) };
  }
  return { brand, audio, video };
}
