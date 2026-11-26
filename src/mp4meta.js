// Ora de început și durata unui fișier MP4 / MOV, citite direct din cutiile (box-urile) lui.
// Citim doar ce trebuie: antetele de la nivelul de sus și cutia `moov`, nu tot fișierul.
//
// readAt(offset, length) → Promise<Uint8Array>, size = mărimea fișierului.

const MAC_EPOCH = Date.UTC(1904, 0, 1) / 1000; // secunde, negativ față de 1970

const type4 = (u, o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);

function* boxes(u, start = 0, end = u.length) {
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

/** Ora din „com.apple.quicktime.creationdate” (iPhone): ora locală cu fusul orar. */
function appleCreationDate(u, moov) {
  const meta = child(u, moov, "meta");
  if (!meta) return null;
  // QuickTime pune cutiile direct în `meta`; varianta ISO (Android, ffmpeg) are întâi 4 octeți de versiune și flaguri
  let keysBox = null, ilst = null;
  for (const skip of [0, 4]) {
    const inner = { start: meta.start + skip, end: meta.end };
    keysBox = child(u, inner, "keys"); ilst = child(u, inner, "ilst");
    if (keysBox && ilst) break;
  }
  if (!keysBox || !ilst) return null;
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const keys = [];
  let p = keysBox.start + 8; // versiune, flaguri, număr de chei
  while (p + 8 <= keysBox.end) {
    const len = dv.getUint32(p);
    if (len < 8 || p + len > keysBox.end) break; // cutie stricată: ne oprim, nu ciclăm la nesfârșit
    keys.push(new TextDecoder().decode(u.subarray(p + 8, p + len)));
    p += len;
  }
  const idx = keys.indexOf("com.apple.quicktime.creationdate");
  if (idx < 0) return null;
  for (const item of boxes(u, ilst.start, ilst.end)) {
    if (dv.getUint32(item.at + 4) !== idx + 1) continue; // „tipul” cutiei e numărul cheii
    const data = child(u, item, "data");
    if (data && data.end - data.start > 8) return new TextDecoder().decode(u.subarray(data.start + 8, data.end));
  }
  return null;
}

/** Parsează o dată ISO de tip „2026-11-26T19:03:12+0200” în secunde. */
export function parseIsoSeconds(s) {
  if (!s) return null;
  const m = s.trim().match(/^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(\.\d+)?(Z|[+-]\d\d:?\d\d)?$/);
  if (!m) return null;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 + (m[7] ? +m[7] : 0);
  if (m[8] && m[8] !== "Z") {
    const sign = m[8][0] === "-" ? -1 : 1, hh = +m[8].slice(1, 3), mm = +m[8].slice(-2);
    t -= sign * (hh * 3600 + mm * 60);
  }
  return t;
}

export async function readMp4Meta(readAt, size) {
  let pos = 0, moov = null;
  while (pos + 8 <= size) {
    const h = await readAt(pos, Math.min(16, size - pos));
    const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
    let len = dv.getUint32(0), hdr = 8;
    const type = type4(h, 4);
    if (len === 1) {
      if (h.length < 16) return null;
      len = Number(dv.getBigUint64(8)); hdr = 16;
    } else if (len === 0) len = size - pos;
    if (len < hdr) return null;
    if (type === "moov") { moov = await readAt(pos + hdr, len - hdr); break; }
    pos += len;
  }
  if (!moov) return null;
  const root = { start: 0, end: moov.length };
  const mvhd = child(moov, root, "mvhd");
  if (!mvhd) return null;
  const dv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const v = moov[mvhd.start];
  let created, scale, dur;
  if (v === 1) {
    created = Number(dv.getBigUint64(mvhd.start + 4));
    scale = dv.getUint32(mvhd.start + 20);
    dur = Number(dv.getBigUint64(mvhd.start + 24));
  } else {
    created = dv.getUint32(mvhd.start + 4);
    scale = dv.getUint32(mvhd.start + 12);
    dur = dv.getUint32(mvhd.start + 16);
  }
  let hasAudio = false;
  for (const trak of boxes(moov, root.start, root.end)) {
    if (trak.type !== "trak") continue;
    const mdia = child(moov, trak, "mdia"), hdlr = mdia && child(moov, mdia, "hdlr");
    if (hdlr && type4(moov, hdlr.start + 8) === "soun") hasAudio = true;
  }
  const apple = appleCreationDate(moov, root);
  const appleT = parseIsoSeconds(apple);
  return {
    // ora iPhone-ului, dacă există, e mai sigură decât cea din mvhd (care e des pusă greșit în UTC)
    creationTime: appleT ?? (created ? created + MAC_EPOCH : null),
    source: appleT != null ? "apple" : created ? "mvhd" : null,
    duration: scale ? dur / scale : null,
    hasAudio,
  };
}
