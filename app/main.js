// Pagina: exemplul, filmările omului, linia de timp, redarea sincronă și exportul.

import { score } from "../eval/score.js";
import { SR } from "../src/features.js";
import { CONCERT, loadConcert, simulate } from "./demo.js";
import { toCsv, toXmeml } from "./export.js";
import { analyzeInWorker, assignDevices, decodeAll, filesFromDrop, filesFromInput } from "./run.js";
import { Timeline, clock } from "./timeline.js";

const $ = (id) => document.getElementById(id);
const show = (...ids) => { for (const s of ["start", "review", "progress", "result", "error"]) $(s).hidden = !ids.includes(s); };
const nf = (x, d = 1) => x.toLocaleString("ro-RO", { minimumFractionDigits: d, maximumFractionDigits: d });
const msf = (s) => `${nf(s * 1000, 1)} ms`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** Corecția unui ceas, pe înțeles: „+1 h 59 min 43,214 s”. */
function fmtOffset(x) {
  const sign = x < 0 ? "−" : "+", a = Math.abs(x);
  const h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60), s = a % 60;
  if (h) return `${sign}${h} h ${m} min ${nf(s, 3)} s`;
  if (m) return `${sign}${m} min ${nf(s, 3)} s`;
  return `${sign}${nf(s, 3)} s`;
}

$("credit").innerHTML = `Concertul din exemplu: ${escHtml(CONCERT.credit)}, <a href="${CONCERT.source}">${escHtml(CONCERT.license)}</a>.`;

// ---------- progres ----------
function progress(title, frac, text) {
  $("progTitle").textContent = title;
  $("progBar").style.width = `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%`;
  $("progText").textContent = text || "";
}
const STAGES = { amprente: ["Amprenta sunetului", 0.1], perechi: ["Compar fiecare pereche de clipuri", 0.75], fin: ["Potrivirea fină, la sfertul de milisecundă", 0.15] };
function analysisProgress(from, to) {
  return (stage, done, total) => {
    const [label] = STAGES[stage] || [stage];
    let before = 0;
    for (const [k, [, w]] of Object.entries(STAGES)) { if (k === stage) break; before += w; }
    const f = before + (STAGES[stage]?.[1] || 0) * (done / Math.max(1, total));
    progress("Sincronizez", from + (to - from) * f, `${label}: ${done} din ${total}`);
  };
}
function fail(e) {
  console.error(e);
  $("error").innerHTML = `<h2>Nu a mers</h2><p>${escHtml(e.message || e)}</p><button class="btn" type="button" id="errBack">De la capăt</button>`;
  show("error", "start");
  $("errBack").onclick = () => show("start");
}

// ---------- exemplul ----------
let concert = null, lastSeed = null;
async function runDemo(seed = (Math.random() * 1e9) >>> 0) {
  lastSeed = seed;
  show("progress");
  try {
    const t0 = performance.now();
    progress("Pregătesc exemplul", 0.02, "Încarc concertul");
    concert ||= await loadConcert();
    const { clips, manifest } = await simulate(concert, seed, (what, k, n) => progress("Pregătesc exemplul", 0.05 + 0.25 * (k / n), `Aparatele simulate: ${what}`));
    const tSim = (performance.now() - t0) / 1000;
    const t1 = performance.now();
    const res = await analyzeInWorker(clips, { keep: true, onProgress: analysisProgress(0.3, 1) });
    const tAn = (performance.now() - t1) / 1000;
    // telefoanele iau ora din rețea, deci ora afișată e cea a unui telefon
    render({ mode: "demo", raw: res, clips, manifest, times: { tSim, tAn }, display: "telefon-ana" });
  } catch (e) { fail(e); }
}
$("demoBtn").onclick = () => runDemo();
$("againBtn").onclick = () => runDemo();

// ---------- filmările omului ----------
let pending = null;
function review(entries) {
  if (!entries.length) { fail(new Error("N-am găsit fișiere video sau audio (MP4, MOV, M4A, WAV).")); return; }
  const { items, byName } = assignDevices(entries);
  pending = items;
  const by = new Map();
  for (const it of items) { const d = by.get(it.device) || { n: 0, bytes: 0 }; d.n++; d.bytes += it.file.size; by.set(it.device, d); }
  const gb = (b) => (b > 1e9 ? `${nf(b / 1e9, 1)} GB` : `${nf(b / 1e6, 0)} MB`);
  $("reviewList").innerHTML = `<div class="scroll"><table><thead><tr><th>Aparat (după folder)</th><th class="num">Clipuri</th><th class="num">Mărime</th></tr></thead><tbody>${
    [...by].map(([d, x]) => `<tr><td class="dev-name">${escHtml(d)}</td><td class="num">${x.n}</td><td class="num">${gb(x.bytes)}</td></tr>`).join("")
  }</tbody></table></div><p class="note">Fiecare folder e tratat ca un singur aparat, cu un singur ceas.</p>`;
  $("reviewWarn").hidden = !byName && by.size > 1;
  $("reviewWarn").textContent = byName
    ? "Unele fișiere nu sunt în foldere, așa că le-am grupat după forma numelui (IMG_…, VID_…, C0001…). Dacă au filmat două telefoane de același fel, pune clipurile fiecăruia în folderul lui și încearcă din nou."
    : "Toate fișierele par să fie de pe un singur aparat. Pentru sincronizare trebuie filmări de pe cel puțin două aparate, fiecare în folderul lui.";
  show("review");
}
$("backBtn").onclick = () => show("start");
$("goBtn").onclick = () => runFiles(pending);

async function runFiles(items) {
  show("progress");
  try {
    const t0 = performance.now();
    const { clips, failed, info } = await decodeAll(items, (f, done) => progress("Citesc sunetul", 0.45 * f, `${done} din ${items.length} fișiere`));
    const tRead = (performance.now() - t0) / 1000;
    if (clips.length < 2) throw new Error(`Am putut citi sunetul doar din ${clips.length} fișiere. ${failed.slice(0, 3).map((f) => `${f.id}: ${f.why}`).join("; ")}`);
    const t1 = performance.now();
    const res = await analyzeInWorker(clips, { onProgress: analysisProgress(0.45, 1) });
    const tAn = (performance.now() - t1) / 1000;
    const minutes = clips.reduce((s, c) => s + c.duration, 0) / 60;
    // ora afișată: a unui iPhone, dacă există (ia ora din rețea și o scrie cu fusul orar); altfel referința analizei
    const apple = new Map();
    for (const c of res.clips) if (info.get(c.id)?.timeSource === "apple" && res.offsets[c.device] != null) apple.set(c.device, (apple.get(c.device) || 0) + 1);
    const display = [...apple].sort((a, b) => b[1] - a[1])[0]?.[0] || res.reference;
    render({ mode: "files", raw: res, info, failed, minutes, times: { tRead, tAn }, display });
  } catch (e) { fail(e); }
}

const drop = $("drop");
for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("over"));
drop.addEventListener("drop", async (e) => { e.preventDefault(); try { review(await filesFromDrop(e.dataTransfer)); } catch (err) { fail(err); } });
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => e.preventDefault());
$("pickDir").onchange = (e) => review(filesFromInput(e.target));
$("pickFiles").onchange = (e) => review(filesFromInput(e.target));
$("newBtn").onclick = () => { stopPlayback(); show("start"); };

// ---------- rezultatul ----------
let tl = null, current = null;

/** Aceeași linie de timp, afișată după ceasul altui aparat: totul se mută cu corecția lui. */
function rebase(res, D) {
  if (!D || D === res.reference || res.offsets[D] == null) return res;
  const s = -res.offsets[D];
  return {
    ...res, reference: D,
    offsets: Object.fromEntries(Object.entries(res.offsets).map(([d, o]) => [d, o - res.offsets[D]])),
    clips: res.clips.map((c) => (c.status === "nesigur" ? c : { ...c, start: c.start + s, end: c.end + s })),
    gaps: res.gaps.map((g) => ({ start: g.start + s, end: g.end + s })),
  };
}

function render(state) {
  current = state;
  stopPlayback();
  state.res = rebase(state.raw, state.display);
  if (state.mode === "demo") state.numbers = score(state.manifest, state.res).numbers;
  const { res, mode } = state;
  const sel = $("refSel");
  sel.innerHTML = Object.keys(res.offsets).sort().map((d) => `<option${d === res.reference ? " selected" : ""}>${escHtml(d)}</option>`).join("");
  sel.onchange = () => render({ ...state, display: sel.value });
  show("result");
  $("againBtn").hidden = mode !== "demo";
  $("resTitle").textContent = mode === "demo" ? "Exemplul: rezultatul față de adevăr" : "Filmările tale, pe aceeași linie de timp";
  const by = (st) => res.clips.filter((c) => c.status === st);
  const devices = [...new Set(res.clips.map((c) => c.device))];
  const minutes = mode === "demo" ? state.manifest.clips.reduce((s, c) => s + c.trueDur, 0) / 60 : state.minutes;
  const nonDup = res.clips.filter((c) => c.status !== "dublură").length;
  const cards = [
    [`${by("sincronizat").length} <small>din ${nonDup}</small>`, "clipuri sincronizate după sunet"],
    [devices.length, `aparate, ${nf(minutes, 0)} minute de filmare`],
    [by("dublură").length, "dubluri găsite"],
    [res.gaps.length, res.gaps.length === 1 ? "moment în care n-a filmat nimeni" : "momente în care n-a filmat nimeni"],
    [`${nf(mode === "demo" ? state.times.tAn : state.times.tRead + state.times.tAn, 1)} s`, mode === "demo" ? "sincronizarea, în browser" : `citire ${nf(state.times.tRead, 0)} s + analiză ${nf(state.times.tAn, 0)} s`],
  ];
  $("stats").innerHTML = cards.map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join("");

  if (mode === "demo") renderTruth(state); else $("truth").hidden = true;

  // rândurile: referința, apoi aparatele după primul clip, copiile, iar la final ce n-a putut fi pus
  const first = (d) => Math.min(...res.clips.filter((c) => c.device === d && c.status !== "nesigur").map((c) => c.start));
  const onlyDup = (d) => res.clips.filter((c) => c.device === d).every((c) => c.status === "dublură");
  const onlyUnsure = (d) => res.clips.filter((c) => c.device === d).every((c) => c.status === "nesigur");
  const order = devices.sort((a, b) => {
    const ka = a === res.reference ? 0 : onlyUnsure(a) ? 3 : onlyDup(a) ? 2 : 1, kb = b === res.reference ? 0 : onlyUnsure(b) ? 3 : onlyDup(b) ? 2 : 1;
    return ka - kb || first(a) - first(b);
  });
  const sub = (d) => {
    if (d === res.reference) return "ceasul de referință";
    if (onlyUnsure(d)) return "nesigur: fără sunet comun";
    if (onlyDup(d)) return "doar copii";
    const o = res.offsets[d];
    return o == null ? "fără ceas comun" : `ceas ${fmtOffset(o)}`;
  };
  const rows = order.map((d) => ({ key: d, title: d, sub: sub(d) }));
  const errOf = (c) => state.numbers?.clipErr?.[c.id];
  tl = new Timeline($("timeline"), {
    rows, clips: res.clips, gaps: res.gaps,
    onPick: (t, clip) => pick(t, clip),
    tip: (c) => {
      const e = errOf(c);
      return `<b>${escHtml(c.id)}</b><br>${c.status}${c.byAudioOnly ? ", doar după sunet" : ""}${c.duplicateOf ? ` a lui ${escHtml(c.duplicateOf)}` : ""}<br>${clock(c.start, true)} – ${clock(c.end, true)} (${nf(c.end - c.start, 1)} s)${
        e != null ? `<br>față de locul adevărat: <b>${msf(e)}</b>` : ""}`;
    },
  });
  $("zIn").onclick = () => tl.zoom(0.5); $("zOut").onclick = () => tl.zoom(2); $("zFit").onclick = () => tl.fit();

  renderDevices(state, order);
  renderUnsure(state);
  renderExport(state);
  $("player").hidden = true;
}

function renderTruth({ numbers: n, manifest: m, res, times }) {
  const atEnd = m.devices.filter((d) => d.stampAtEnd).map((d) => d.name);
  const atEndOk = atEnd.every((d) => res.stampAtEnd.includes(d)) && res.stampAtEnd.every((d) => atEnd.includes(d));
  const drone = res.clips.filter((c) => c.device === "drona");
  const talk = m.clips.filter((c) => c.talk).length;
  const hole = m.hole[1] - m.hole[0];
  const ok = (b) => (b ? `<span class="ok">da</span>` : `<span class="bad">nu</span>`);
  $("truth").hidden = false;
  $("truth").innerHTML = `
    <h3>Față de adevăr</h3>
    <p class="verdict">Sincronizate <b>${n.syncedOfCould} din ${n.couldSync}</b> clipuri care aveau sunet comun cu alt aparat. Puse greșit: <b class="${n.wrong ? "bad" : "ok"}">${n.wrong}</b>.
    Eroarea față de locul adevărat: <b>${msf(n.median)}</b> mediană, <b>${msf(n.max)}</b> maximă (un cadru video are 33 ms).</p>
    <div class="scroll"><table><tbody>
      <tr><td>Dublurile de pe WhatsApp, recomprimate (${escHtml(m.recompress || "")}) și tăiate la început</td><td class="num">${n.dupOk} din ${n.dupTotal}${n.dupFalse ? `, ${n.dupFalse} false` : ""}</td></tr>
      <tr><td>Telefonul care scrie ora la sfârșitul clipului (${escHtml(atEnd.join(", "))}) recunoscut</td><td class="num">${ok(atEndOk)}</td></tr>
      <tr><td>Pauza de ${Math.round(hole)} s în care n-a filmat nimeni, găsită</td><td class="num">${ok(n.holeFound)}</td></tr>
      <tr><td>Drona, pe care se aude doar vântul: marcată „nesigur”, nu pusă greșit</td><td class="num">${ok(drone.every((c) => c.status === "nesigur"))}</td></tr>
      <tr><td>Clipuri în care cineva vorbește tare lângă telefon</td><td class="num">${talk}</td></tr>
    </tbody></table></div>
    <p class="note">Aparatele sunt simulate în browser: același concert, cu alt ceas greșit, altă distanță față de scenă, alt ecou, altă egalizare și alt zgomot pentru fiecare. Exemplul nr. ${m.seed}; „Alt exemplu” face un set nou. Simulat în ${nf(times.tSim, 1)} s.</p>`;
}

function renderDevices({ res, mode, numbers, manifest }, order) {
  const count = (d, st) => res.clips.filter((c) => c.device === d && (!st || c.status === st)).length;
  const trueRel = (d) => { // corecția adevărată față de referință, din manifest
    const real = manifest.clips.filter((c) => !c.duplicateOf && c.device !== "drona");
    const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
    const off = (dev) => med(real.filter((c) => c.device === dev).map((c) => manifest.epoch0 + c.trueStart - c.fileTime + (manifest.devices.find((x) => x.name === dev)?.stampAtEnd ? c.fileDur : 0)));
    return off(d) - off(res.reference);
  };
  const head = `<tr><th>Aparat</th><th class="num">Clipuri</th><th class="num">Sincronizate</th><th>Corecția ceasului, față de ${escHtml(res.reference)}</th>${mode === "demo" ? `<th>Adevărat</th><th class="num">Greșeala ceasului</th>` : ""}</tr>`;
  const body = order.map((d) => {
    const o = res.offsets[d];
    let corr = d === res.reference ? "referința" : o != null ? fmtOffset(o) : "—";
    if (res.stampAtEnd.includes(d)) corr += " (scrie ora la sfârșitul clipului)";
    let extra = "";
    if (mode === "demo") {
      const e = numbers.deviceErr[d];
      extra = o != null && d !== res.reference ? `<td>${fmtOffset(trueRel(d))}</td><td class="num">${e != null ? msf(e) : "—"}</td>` : "<td>—</td><td class=\"num\">—</td>";
    }
    return `<tr><td class="dev-name">${escHtml(d)}</td><td class="num">${count(d)}</td><td class="num">${count(d, "sincronizat")}</td><td>${corr}</td>${extra}</tr>`;
  }).join("");
  $("devices").innerHTML = `<div class="scroll"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>
    <p class="note">Ora adevărată a unui clip = ora din fișier + corecția aparatului. Precizia unui ceas e limitată la zecimi de secundă, fiindcă fișierele MP4 țin ora doar la secundă; locul clipurilor vine din sunet, la milisecundă.</p>`;
}

function renderUnsure({ res, failed = [] }) {
  const unsure = res.clips.filter((c) => c.status === "nesigur");
  const clockOnly = res.clips.filter((c) => c.status === "după ceasul aparatului");
  if (!unsure.length && !failed.length && !clockOnly.length) { $("unsure").hidden = true; return; }
  const li = (xs, f) => `<ul>${xs.slice(0, 40).map(f).join("")}${xs.length > 40 ? `<li>și încă ${xs.length - 40}</li>` : ""}</ul>`;
  $("unsure").hidden = false;
  $("unsure").innerHTML = `<h3>Ce n-am putut garanta</h3>
    ${clockOnly.length ? `<p>${plural(clockOnly.length, "clip pus", "clipuri puse")} doar după ceasul aparatului (corectat), fără o potrivire sigură după sunet:</p>${li(clockOnly, (c) => `<li>${escHtml(c.id)}</li>`)}` : ""}
    ${unsure.length ? `<p>${plural(unsure.length, "clip nesigur", "clipuri nesigure")}: n-au sunet comun cu restul (sau ceasul aparatului nu se leagă de ceilalți), deci nu sunt puse pe linia de timp:</p>${li(unsure, (c) => `<li>${escHtml(c.id)}</li>`)}` : ""}
    ${failed.length ? `<p>${plural(failed.length, "fișier necitit", "fișiere necitite")}:</p>${li(failed, (f) => `<li>${escHtml(f.id)}: ${escHtml(f.why)}</li>`)}` : ""}`;
}

function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function exportItems(state) {
  return state.res.clips.filter((c) => c.status === "sincronizat" || c.status === "după ceasul aparatului").map((c) => {
    const inf = state.info.get(c.id);
    return { ...c, file: { name: inf.file.name, rel: inf.path }, media: inf.media };
  });
}

function renderExport(state) {
  const { res, mode } = state;
  if (mode === "demo") {
    $("exportBody").innerHTML = `<p>Pe filmările tale, aici iese secvența pentru <b>Premiere Pro</b> și <b>DaVinci Resolve</b> (XML în formatul Final Cut Pro 7, pe care îl deschid amândouă) și un tabel cu milisecundele. La exemplu nu există fișiere video, deci doar tabelul:</p>
      <button id="csvBtn" class="btn" type="button">Tabelul (.csv)</button>`;
    $("csvBtn").onclick = () => download("verbose-dollop-exemplu.csv", toCsv(res.clips, { offsets: res.offsets }), "text/csv");
    return;
  }
  const items = exportItems(state);
  const sample = items[0]?.file.rel || "telefon/clip.mp4";
  $("exportBody").innerHTML = `
    <p>O pistă pentru fiecare aparat, fiecare clip la locul găsit. Programele de montaj țin locul la cadru, deci acolo se rotunjește la cadrul cel mai apropiat; în tabel rămân milisecundele. Clipurile nesigure și dublurile nu intră în secvență.</p>
    <label class="field"><span>Unde sunt filmările pe disc (folderul care conține ce ai tras aici). Opțional.</span>
      <input id="basePath" type="text" placeholder="de exemplu D:\\Filmari\\Nunta sau /Users/ana/Filmari/Nunta" autocomplete="off" spellcheck="false"></label>
    <p class="note" id="pathHint"></p>
    <div class="row">
      <button id="xmlBtn" class="btn primary" type="button">Premiere Pro / DaVinci Resolve (.xml)</button>
      <button id="csvBtn" class="btn" type="button">Tabelul (.csv)</button>
    </div>
    <p class="note">În Premiere: File → Import și alegi fișierul .xml. În Resolve: File → Import → Timeline. Importul n-a fost încă încercat în cele două programe; structura fișierului e verificată doar cu OpenTimelineIO.</p>`;
  const hint = () => {
    const b = $("basePath").value.trim(), sep = b.includes("\\") ? "\\" : "/";
    $("pathHint").textContent = b
      ? `Fișierul ${sample} va fi căutat la ${b.replace(/[\\/]+$/, "")}${sep}${sample.split("/").join(sep)}.`
      : "Fără cale, programul de montaj te întreabă unde sunt fișierele: arăți unul, iar pe celelalte le caută în același fel.";
  };
  $("basePath").oninput = hint; hint();
  const name = `verbose-dollop ${clock(Math.min(...items.map((c) => c.start)))}`;
  $("xmlBtn").onclick = () => download("verbose-dollop.xml", toXmeml(items, { name, base: $("basePath").value }), "application/xml");
  $("csvBtn").onclick = () => download("verbose-dollop.csv", toCsv(res.clips, { offsets: res.offsets, info: state.info }), "text/csv");
}

// ---------- redarea: toate aparatele din momentul ales, împreună ----------
let audioCtx = null, playing = null, raf = 0;
const urls = new Map();

function stopPlayback() {
  cancelAnimationFrame(raf);
  if (playing?.sources) for (const s of playing.sources) try { s.stop(); } catch {}
  if (playing?.media) for (const m of playing.media) m.pause();
  playing = null;
  tl?.setPlayhead(null);
  const b = document.getElementById("playBtn");
  if (b) b.textContent = "Redă de aici";
}

function pick(t, clip) {
  stopPlayback();
  const { res, mode } = current;
  const here = res.clips.filter((c) => c.status !== "nesigur" && c.status !== "dublură" && c.start <= t && c.end > t + 0.2);
  const p = $("player");
  p.hidden = false;
  if (!here.length) {
    p.innerHTML = `<h3>${clock(t, true)}</h3><p>La ora asta n-a filmat niciun aparat.</p>`;
    return;
  }
  here.sort((a, b) => (a.device === res.reference ? -1 : b.device === res.reference ? 1 : a.device.localeCompare(b.device)));
  const list = `<ul>${here.map((c) => `<li><b>${escHtml(c.device)}</b>: ${escHtml(c.id)}, de la secunda ${nf(t - c.start, 2)} a clipului</li>`).join("")}</ul>`;
  if (mode === "demo") {
    p.innerHTML = `<h3>${clock(t, true)}: filmau ${plural(here.length, "aparat", "aparate")}</h3>${list}
      <p>Le redăm împreună, fiecare din alt difuzor (stânga, dreapta, mijloc). Dacă sincronizarea e bună, se aude o singură sursă; un decalaj de câteva zeci de milisecunde se aude ca ecou.</p>
      <div class="row"><button id="playBtn" class="btn primary" type="button">Redă de aici</button>
      <label><input id="breakSync" type="checkbox"> mută al doilea aparat cu 60 ms, ca să auzi diferența</label></div>`;
    $("playBtn").onclick = () => (playing ? stopPlayback() : playDemo(t, here.slice(0, 3)));
  } else {
    const shown = here.slice(0, 4);
    p.innerHTML = `<h3>${clock(t, true)}: filmau ${plural(here.length, "aparat", "aparate")}</h3>${list}
      <div class="grid">${shown.map((c, i) => `<figure><${current.info.get(c.id).media?.video ? "video" : "audio controls"} id="m${i}" playsinline preload="auto"></${current.info.get(c.id).media?.video ? "video" : "audio"}><figcaption><label><input type="radio" name="aud" value="${i}" ${i === 0 ? "checked" : ""}> sunetul de la ${escHtml(c.device)}</label></figcaption></figure>`).join("")}</div>
      <div class="row"><button id="playBtn" class="btn primary" type="button">Redă de aici</button><span class="note">Pornesc toate odată, fiecare de la locul lui.</span></div>`;
    const media = shown.map((c, i) => {
      const m = $(`m${i}`), f = current.info.get(c.id).file;
      if (!urls.has(c.id)) urls.set(c.id, URL.createObjectURL(f));
      m.src = urls.get(c.id);
      m.muted = i !== 0;
      m.currentTime = Math.max(0, t - c.start);
      return m;
    });
    for (const r of p.querySelectorAll("input[name=aud]")) r.onchange = () => media.forEach((m, i) => { m.muted = String(i) !== r.value; });
    $("playBtn").onclick = () => (playing ? stopPlayback() : playFiles(t, shown, media));
  }
}

function playDemo(t, here) {
  audioCtx ||= new AudioContext();
  audioCtx.resume();
  const at = audioCtx.currentTime + 0.15;
  const shiftSecond = $("breakSync").checked ? 0.06 : 0;
  const pans = here.length === 1 ? [0] : here.length === 2 ? [-0.9, 0.9] : [-0.9, 0.9, 0];
  const sources = here.map((c, i) => {
    const src = current.clips.find((x) => x.id === c.id);
    const off = t - c.start + (i === 1 ? shiftSecond : 0);
    const n = Math.max(0, Math.min(src.pcm.length - Math.round(off * SR), 20 * SR));
    const buf = audioCtx.createBuffer(1, Math.max(1, n), SR);
    buf.copyToChannel(src.pcm.subarray(Math.round(off * SR), Math.round(off * SR) + n), 0);
    // fiecare aparat la același volum
    let rms = 0; const d = buf.getChannelData(0); for (let k = 0; k < d.length; k++) rms += d[k] * d[k];
    rms = Math.sqrt(rms / Math.max(1, d.length)) || 1;
    const s = audioCtx.createBufferSource(); s.buffer = buf;
    const g = audioCtx.createGain(); g.gain.value = 0.12 / rms / Math.sqrt(here.length);
    const pan = audioCtx.createStereoPanner(); pan.pan.value = pans[i];
    s.connect(g).connect(pan).connect(audioCtx.destination);
    s.start(at);
    return s;
  });
  playing = { sources };
  $("playBtn").textContent = "Oprește";
  const tick = () => {
    if (!playing) return;
    const el = audioCtx.currentTime - at;
    if (el > 20) { stopPlayback(); return; }
    tl.setPlayhead(t + Math.max(0, el));
    raf = requestAnimationFrame(tick);
  };
  sources[0].onended = () => stopPlayback();
  tick();
}

async function playFiles(t, clips, media) {
  await Promise.all(media.map((m) => (m.readyState >= 2 && !m.seeking ? null : new Promise((r) => { m.addEventListener("seeked", r, { once: true }); m.addEventListener("loadeddata", r, { once: true }); }))));
  clips.forEach((c, i) => { media[i].currentTime = Math.max(0, t - c.start); });
  await Promise.all(media.map((m) => new Promise((r) => { if (!m.seeking) r(); else m.addEventListener("seeked", r, { once: true }); })));
  playing = { media };
  await Promise.all(media.map((m) => m.play().catch(() => {})));
  $("playBtn").textContent = "Oprește";
  const tick = () => {
    if (!playing) return;
    tl.setPlayhead(clips[0].start + media[0].currentTime);
    raf = requestAnimationFrame(tick);
  };
  tick();
}

// Pentru testele automate: aceeași cale ca la tragerea folderelor, cu fișiere date de test ({file, path}).
window.verboseDollop = { review };

if (typeof Worker === "undefined" || typeof OfflineAudioContext === "undefined") {
  fail(new Error("Browserul ăsta nu are Web Workers sau Web Audio. Încearcă Chrome, Edge, Firefox sau Safari, în versiunile de acum."));
}
