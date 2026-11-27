// Exportul pentru montaj: XML FCP7 (xmeml, pe care îl deschid Premiere Pro și DaVinci Resolve) și un tabel CSV
// cu milisecundele. Câte o pistă pentru fiecare aparat, fiecare clip la locul găsit.
// Programele de montaj țin locul clipurilor la cadru, deci poziția se rotunjește la cadrul cel mai apropiat.

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Cadrele pe secundă ale secvenței: cea mai des întâlnită rată din clipuri, adusă la una standard. */
export function sequenceRate(fpsList) {
  const std = [[23.976, 24, true], [24, 24, false], [25, 25, false], [29.97, 30, true], [30, 30, false], [50, 50, false], [59.94, 60, true], [60, 60, false]];
  const votes = new Map();
  for (const f of fpsList) {
    if (!f) continue;
    const best = std.reduce((x, y) => (Math.abs(y[0] - f) < Math.abs(x[0] - f) ? y : x));
    if (Math.abs(best[0] - f) > 0.6) continue;
    votes.set(best, (votes.get(best) || 0) + 1);
  }
  const pick = [...votes].sort((x, y) => y[1] - x[1])[0]?.[0] || [29.97, 30, true];
  const [, timebase, ntsc] = pick;
  return { timebase, ntsc, fps: ntsc ? (timebase * 1000) / 1001 : timebase };
}

/** Calea fișierului ca URL, din folderul dat de om și calea relativă din browser. */
export function fileUrl(base, rel) {
  const parts = rel.split("/").map(encodeURIComponent).join("/");
  if (!base) return `file://localhost/${parts}`;
  let b = base.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const unc = b.startsWith("//");                       // \\NAS\video → file://NAS/video
  if (/^[A-Za-z]:/.test(b)) b = "/" + b;               // D:/Filmari → /D:/Filmari
  const enc = b.split("/").map((x, i) => (i === 1 && /^[A-Za-z]:$/.test(x) ? x : encodeURIComponent(x))).join("/");
  return unc ? `file:${enc}/${parts}` : `file://localhost${enc}/${parts}`;
}

/**
 * Clipurile de exportat, pe piste: câte o pistă pe aparat, sau mai multe dacă două clipuri se suprapun.
 * items: [{id, device, start, end, status, file: {name, rel}, media: {video, audioRate, audioChannels}}]
 */
function lanes(items) {
  const devices = [...new Set(items.map((c) => c.device))];
  const out = [];
  for (const d of devices) {
    const mine = items.filter((c) => c.device === d).sort((a, b) => a.start - b.start);
    const tracks = [];
    for (const c of mine) {
      let tr = tracks.find((t) => t.end <= c.start + 1e-6);
      if (!tr) { tr = { device: d, clips: [], end: -Infinity }; tracks.push(tr); }
      tr.clips.push(c); tr.end = c.end;
    }
    out.push(...tracks);
  }
  return out;
}

const rateXml = (r, ind) => `${ind}<rate>\n${ind}\t<timebase>${r.timebase}</timebase>\n${ind}\t<ntsc>${r.ntsc ? "TRUE" : "FALSE"}</ntsc>\n${ind}</rate>`;

export function toXmeml(items, { name = "verbose-dollop", base = "" } = {}) {
  const rate = sequenceRate(items.map((c) => c.media?.video?.fps));
  const t0 = Math.min(...items.map((c) => c.start));
  const F = (sec) => Math.round(sec * rate.fps);
  const withVideo = items.filter((c) => c.media?.video);
  const W = withVideo[0]?.media.video.width || 1920, H = withVideo[0]?.media.video.height || 1080;
  const tracks = lanes(items);
  const fileIds = new Map(items.map((c, i) => [c.id, `file-${i + 1}`]));
  const written = new Set();
  let n = 0;
  const ids = new Map(); // clip → {v, a: [..]}
  for (const tr of tracks) for (const c of tr.clips) {
    const ch = Math.min(2, Math.max(1, c.media?.audioChannels || 1));
    ids.set(c.id, { v: c.media?.video ? `clipitem-${++n}` : null, a: Array.from({ length: ch }, () => `clipitem-${++n}`) });
  }
  const seqEnd = Math.max(...items.map((c) => F(c.end - t0)));

  const fileXml = (c, ind) => {
    const id = fileIds.get(c.id);
    if (written.has(id)) return `${ind}<file id="${id}"/>`;
    written.add(id);
    const dur = F(c.end - c.start), v = c.media?.video, ch = Math.max(1, c.media?.audioChannels || 1);
    return [
      `${ind}<file id="${id}">`,
      `${ind}\t<name>${esc(c.file.name)}</name>`,
      `${ind}\t<pathurl>${esc(fileUrl(base, c.file.rel))}</pathurl>`,
      rateXml(rate, ind + "\t"),
      `${ind}\t<duration>${dur}</duration>`,
      `${ind}\t<timecode>`, rateXml(rate, ind + "\t\t"), `${ind}\t\t<string>00:00:00:00</string>`, `${ind}\t\t<frame>0</frame>`, `${ind}\t\t<displayformat>NDF</displayformat>`, `${ind}\t</timecode>`,
      `${ind}\t<media>`,
      ...(v ? [`${ind}\t\t<video>`, `${ind}\t\t\t<samplecharacteristics>`, rateXml(rate, ind + "\t\t\t\t"), `${ind}\t\t\t\t<width>${v.width}</width>`, `${ind}\t\t\t\t<height>${v.height}</height>`,
        `${ind}\t\t\t\t<anamorphic>FALSE</anamorphic>`, `${ind}\t\t\t\t<pixelaspectratio>square</pixelaspectratio>`, `${ind}\t\t\t\t<fielddominance>none</fielddominance>`, `${ind}\t\t\t</samplecharacteristics>`, `${ind}\t\t</video>`] : []),
      `${ind}\t\t<audio>`, `${ind}\t\t\t<samplecharacteristics>`, `${ind}\t\t\t\t<depth>16</depth>`, `${ind}\t\t\t\t<samplerate>${c.media?.audioRate || 48000}</samplerate>`, `${ind}\t\t\t</samplecharacteristics>`,
      `${ind}\t\t\t<channelcount>${ch}</channelcount>`, `${ind}\t\t</audio>`,
      `${ind}\t</media>`,
      `${ind}</file>`,
    ].join("\n");
  };
  // pistele, așa cum se scriu: video (doar clipurile cu imagine), apoi câte o pistă de sunet pe canal
  const vTracks = tracks.map((tr) => tr.clips.filter((c) => c.media?.video)).filter((t) => t.length);
  const aTracks = [];
  for (const tr of tracks) for (let k = 0; k < 2; k++) {
    const cl = tr.clips.filter((c) => ids.get(c.id).a[k]);
    if (cl.length) aTracks.push({ k, clips: cl });
  }
  const pos = new Map(); // clipitem → unde stă
  vTracks.forEach((t, ti) => t.forEach((c, ci) => pos.set(ids.get(c.id).v, { type: "video", ti: ti + 1, ci: ci + 1 })));
  aTracks.forEach((t, ti) => t.clips.forEach((c, ci) => pos.set(ids.get(c.id).a[t.k], { type: "audio", ti: ti + 1, ci: ci + 1 })));
  const links = (c, ind) => {
    const my = ids.get(c.id);
    return [my.v, ...my.a].filter(Boolean).map((id) => {
      const p = pos.get(id);
      return `${ind}<link>\n${ind}\t<linkclipref>${id}</linkclipref>\n${ind}\t<mediatype>${p.type}</mediatype>\n${ind}\t<trackindex>${p.ti}</trackindex>\n${ind}\t<clipindex>${p.ci}</clipindex>${p.type === "audio" ? `\n${ind}\t<groupindex>1</groupindex>` : ""}\n${ind}</link>`;
    }).join("\n");
  };
  const clipItem = (c, id, ind, audioIndex) => {
    const start = F(c.start - t0), dur = F(c.end - c.start);
    return [
      `${ind}<clipitem id="${id}">`,
      `${ind}\t<masterclipid>masterclip-${fileIds.get(c.id).slice(5)}</masterclipid>`,
      `${ind}\t<name>${esc(c.file.name)}</name>`,
      `${ind}\t<enabled>TRUE</enabled>`,
      `${ind}\t<duration>${dur}</duration>`,
      rateXml(rate, ind + "\t"),
      `${ind}\t<start>${start}</start>`, `${ind}\t<end>${start + dur}</end>`, `${ind}\t<in>0</in>`, `${ind}\t<out>${dur}</out>`,
      fileXml(c, ind + "\t"),
      ...(audioIndex != null ? [`${ind}\t<sourcetrack>`, `${ind}\t\t<mediatype>audio</mediatype>`, `${ind}\t\t<trackindex>${audioIndex}</trackindex>`, `${ind}\t</sourcetrack>`] : []),
      links(c, ind + "\t"),
      `${ind}</clipitem>`,
    ].join("\n");
  };

  const I = "\t\t\t\t";
  const video = vTracks.map((t) =>
    `${I}<track>\n${t.map((c) => clipItem(c, ids.get(c.id).v, I + "\t")).join("\n")}\n${I}\t<enabled>TRUE</enabled>\n${I}\t<locked>FALSE</locked>\n${I}</track>`);
  const audio = aTracks.map((t) =>
    `${I}<track>\n${t.clips.map((c) => clipItem(c, ids.get(c.id).a[t.k], I + "\t", t.k + 1)).join("\n")}\n${I}\t<enabled>TRUE</enabled>\n${I}\t<locked>FALSE</locked>\n${I}</track>`);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE xmeml>`,
    `<xmeml version="4">`,
    `\t<sequence id="sequence-1">`,
    `\t\t<name>${esc(name)}</name>`,
    `\t\t<duration>${seqEnd}</duration>`,
    rateXml(rate, "\t\t"),
    `\t\t<media>`,
    `\t\t\t<video>`,
    `\t\t\t\t<format>`, `\t\t\t\t\t<samplecharacteristics>`, rateXml(rate, "\t\t\t\t\t\t"), `\t\t\t\t\t\t<width>${W}</width>`, `\t\t\t\t\t\t<height>${H}</height>`,
    `\t\t\t\t\t\t<anamorphic>FALSE</anamorphic>`, `\t\t\t\t\t\t<pixelaspectratio>square</pixelaspectratio>`, `\t\t\t\t\t\t<fielddominance>none</fielddominance>`, `\t\t\t\t\t</samplecharacteristics>`, `\t\t\t\t</format>`,
    ...video,
    `\t\t\t</video>`,
    `\t\t\t<audio>`,
    `\t\t\t\t<numOutputChannels>2</numOutputChannels>`,
    `\t\t\t\t<format>`, `\t\t\t\t\t<samplecharacteristics>`, `\t\t\t\t\t\t<depth>16</depth>`, `\t\t\t\t\t\t<samplerate>48000</samplerate>`, `\t\t\t\t\t</samplecharacteristics>`, `\t\t\t\t</format>`,
    ...audio,
    `\t\t\t</audio>`,
    `\t\t</media>`,
    `\t\t<timecode>`, rateXml(rate, "\t\t\t"), `\t\t\t<string>00:00:00:00</string>`, `\t\t\t<frame>0</frame>`, `\t\t\t<displayformat>NDF</displayformat>`, `\t\t</timecode>`,
    `\t</sequence>`,
    `</xmeml>`,
    "",
  ].join("\n");
}

/** Tabelul cu milisecundele: ce se pierde la rotunjirea pe cadre rămâne aici. */
export function toCsv(clips, { offsets = {}, reference, info } = {}) {
  const t0 = Math.min(...clips.filter((c) => c.status !== "nesigur").map((c) => c.start));
  const iso = (t) => new Date(t * 1000).toISOString();
  const rows = [["clip", "aparat", "stare", "inceput_utc", "inceput_s", "sfarsit_s", "corectia_aparatului_s", "dublura_a", "cale"]];
  for (const c of [...clips].sort((a, b) => a.start - b.start)) {
    const placed = c.status !== "nesigur";
    rows.push([c.id, c.device, c.status, placed ? iso(c.start) : "", placed ? (c.start - t0).toFixed(4) : "", placed ? (c.end - t0).toFixed(4) : "",
      offsets[c.device] != null ? (offsets[c.device]).toFixed(4) : "", c.duplicateOf || "", info?.get(c.id)?.path || ""]);
  }
  const q = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return rows.map((r) => r.map(q).join(",")).join("\n") + "\n";
}
