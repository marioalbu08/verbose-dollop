// Din potrivirile dintre clipuri: corecția de ceas a fiecărui aparat, apoi locul fiecărui clip.
//
// Convenție: ora adevărată a unui clip = ora din fișier + corecția aparatului lui.
// O potrivire spune că b începe cu `lag` secunde după a, deci
//   (fb + oB) − (fa + oA) = lag   ⇒   oB − oA = lag − (fb − fa).
// Toate potrivirile dintre aceleași două aparate trebuie să dea aceeași diferență,
// cât timp ceasurile nu sar. De aici vine robustețea: o potrivire falsă nu se potrivește
// cu celelalte și e aruncată.

const TOL = 1.1;        // s: cât pot diferi potrivirile aceleiași perechi de aparate (două ore rotunjite la secundă, derivă)
const STRONG = 9;       // semnificația de la care o singură potrivire ajunge pentru o pereche

function weightedMedian(items) {
  const s = [...items].sort((a, b) => a.v - b.v);
  const total = s.reduce((t, x) => t + x.w, 0);
  let acc = 0;
  for (const x of s) { acc += x.w; if (acc >= total / 2) return x.v; }
  return s[s.length - 1].v;
}

/** Cel mai greu grup de valori apropiate (în TOL) și al doilea, ca greutate. */
function bestCluster(items) {
  const s = [...items].sort((a, b) => a.v - b.v);
  let best = null;
  for (let i = 0, j = 0, w = 0; i < s.length; i++) {
    w += s[i].w;
    while (s[i].v - s[j].v > TOL) w -= s[j++].w;
    if (!best || w > best.w) best = { w, from: j, to: i };
  }
  const inside = s.slice(best.from, best.to + 1);
  const outside = s.filter((x) => !inside.includes(x));
  const other = outside.length ? bestCluster(outside).w : 0;
  return { items: inside, w: best.w, other };
}

/**
 * Sistem simetric pozitiv: gradient conjugat precondiționat cu diagonala (Jacobi), fără matrice.
 * Diagonala contează: potrivirile cântăresc de zeci de mii de ori mai mult decât ceasul unui aparat.
 */
function cg(applyA, b, x0, diag, iters = 2000) {
  const n = b.length, x = Float64Array.from(x0);
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), Ap = new Float64Array(n);
  applyA(x, Ap);
  for (let i = 0; i < n; i++) { r[i] = b[i] - Ap[i]; z[i] = r[i] / diag[i]; p[i] = z[i]; }
  let rz = r.reduce((s, v, i) => s + v * z[i], 0);
  const stop = 1e-20 * b.reduce((s, v) => s + v * v, 0) + 1e-30;
  for (let it = 0; it < iters; it++) {
    if (r.reduce((s, v) => s + v * v, 0) < stop) break; // deja rezolvat (altfel 0/0)
    applyA(p, Ap);
    const pAp = p.reduce((s, v, i) => s + v * Ap[i], 0);
    if (!(pAp > 0)) break;
    const alpha = rz / pAp;
    for (let i = 0; i < n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * Ap[i]; }
    if (r.reduce((s, v) => s + v * v, 0) < stop) break;
    for (let i = 0; i < n; i++) z[i] = r[i] / diag[i];
    const rz2 = r.reduce((s, v, i) => s + v * z[i], 0);
    for (let i = 0; i < n; i++) p[i] = z[i] + (rz2 / rz) * p[i];
    rz = rz2;
  }
  return x;
}

/**
 * clips: [{device, fileTime, duration}], matches: [{a, b, lag, sig, fine}] (a, b = indici în clips).
 * Întoarce corecțiile aparatelor, locul și starea fiecărui clip.
 */
export function solve(clips, matches, { reference } = {}) {
  // MP4 ține ora doar în secunde întregi: începutul real e undeva în secunda aceea, deci luăm mijlocul ei
  const ft0 = clips.map((c) => c.fileTime + (Number.isInteger(c.fileTime) ? 0.5 : 0));
  const devices = [...new Set(clips.map((c) => c.device))];

  // 0. Unele aparate (multe telefoane Android) scriu ora de la SFÂRȘITUL clipului. Pentru fiecare aparat
  // încercăm ambele variante și o păstrăm pe cea în care potrivirile lui cer aceeași corecție de ceas:
  // cu varianta greșită, corecțiile se împrăștie cu diferența dintre duratele clipurilor.
  const atEnd = new Set();
  const stamp = (i, end) => ft0[i] - (end ? clips[i].duration : 0);
  const support = (D, end) => {
    const per = new Map();
    for (const m of matches) {
      const A = clips[m.a].device, B = clips[m.b].device;
      if (A === B || (A !== D && B !== D)) continue;
      const fa = stamp(m.a, A === D ? end : atEnd.has(A)), fb = stamp(m.b, B === D ? end : atEnd.has(B));
      const d = m.lag - (fb - fa), other = A === D ? B : A;
      if (!per.has(other)) per.set(other, []);
      per.get(other).push({ v: A === D ? d : -d, w: m.sig });
    }
    let s = 0;
    for (const items of per.values()) s += bestCluster(items).w;
    return s;
  };
  for (let pass = 0; pass < 2; pass++)
    for (const D of devices) {
      const sEnd = support(D, true), sStart = support(D, false);
      if (sEnd > 1.5 * sStart + 1) atEnd.add(D); else atEnd.delete(D);
    }
  const ft = clips.map((c, i) => stamp(i, atEnd.has(c.device)));

  // 1. Pentru fiecare pereche de aparate: diferența de ceas pe care o susțin cele mai multe potriviri.
  const byPair = new Map();
  for (const m of matches) {
    let A = clips[m.a].device, B = clips[m.b].device;
    let d = m.lag - (ft[m.b] - ft[m.a]);
    if (A === B) continue;
    if (A > B) { [A, B] = [B, A]; d = -d; }
    const key = A + "\u0000" + B;
    if (!byPair.has(key)) byPair.set(key, { A, B, items: [] });
    byPair.get(key).items.push({ v: d, w: m.sig, m });
  }
  const edges = [];
  for (const { A, B, items } of byPair.values()) {
    const cl = bestCluster(items);
    const n = cl.items.length;
    const strongOne = n === 1 && cl.items[0].w >= STRONG;
    if ((n >= 2 || strongOne) && cl.w >= 2 * cl.other) {
      edges.push({ A, B, d: weightedMedian(cl.items), w: cl.w, n });
    }
  }

  // 2. Componentele legate; referința e aparatul cu cele mai multe minute din cea mai mare componentă.
  const adj = new Map(devices.map((d) => [d, []]));
  for (const e of edges) { adj.get(e.A).push(e); adj.get(e.B).push(e); }
  const minutes = new Map(devices.map((d) => [d, 0]));
  for (const c of clips) minutes.set(c.device, minutes.get(c.device) + c.duration);
  const comp = new Map();
  const comps = [];
  for (const d of devices) {
    if (comp.has(d)) continue;
    const members = [d];
    comp.set(d, comps.length);
    for (let i = 0; i < members.length; i++) {
      for (const e of adj.get(members[i])) {
        const o = e.A === members[i] ? e.B : e.A;
        if (!comp.has(o)) { comp.set(o, comps.length); members.push(o); }
      }
    }
    comps.push(members);
  }
  const size = (m) => m.reduce((s, d) => s + minutes.get(d), 0);
  // referința cerută contează doar dacă a rămas printre clipuri (poate avea doar dubluri)
  const refOk = reference != null && comp.has(reference);
  const main = refOk ? comps[comp.get(reference)] : comps.reduce((a, b) => (size(b) > size(a) ? b : a));
  const ref = refOk ? reference : main.reduce((a, b) => (minutes.get(b) > minutes.get(a) ? b : a));

  // 3. Corecțiile: întâi pe arborele cu cele mai sigure muchii, apoi cele mai mici pătrate pe muchiile care se potrivesc.
  const off = new Map([[ref, 0]]);
  const frontier = [...adj.get(ref)];
  while (frontier.length) {
    frontier.sort((x, y) => y.w - x.w);
    const e = frontier.shift();
    const known = off.has(e.A) ? e.A : e.B, other = known === e.A ? e.B : e.A;
    if (off.has(other)) continue;
    off.set(other, known === e.A ? off.get(e.A) + e.d : off.get(e.B) - e.d);
    frontier.push(...adj.get(other));
  }
  let good = edges.filter((e) => off.has(e.A) && off.has(e.B));
  for (let round = 0; round < 3; round++) {
    good = good.filter((e) => Math.abs(off.get(e.B) - off.get(e.A) - e.d) < TOL);
    const idx = new Map(main.filter((d) => d !== ref).map((d, i) => [d, i]));
    const n = idx.size;
    if (!n) break;
    const b = new Float64Array(n), x0 = new Float64Array(n);
    for (const [d, i] of idx) x0[i] = off.get(d);
    for (const e of good) {
      if (idx.has(e.B)) b[idx.get(e.B)] += e.w * e.d;
      if (idx.has(e.A)) b[idx.get(e.A)] -= e.w * e.d;
    }
    const diag = new Float64Array(n).fill(1e-9);
    for (const e of good) { if (idx.has(e.B)) diag[idx.get(e.B)] += e.w; if (idx.has(e.A)) diag[idx.get(e.A)] += e.w; }
    const x = cg((v, out) => {
      out.fill(0);
      for (const e of good) {
        const vb = idx.has(e.B) ? v[idx.get(e.B)] : 0, va = idx.has(e.A) ? v[idx.get(e.A)] : 0;
        if (idx.has(e.B)) out[idx.get(e.B)] += e.w * (vb - va);
        if (idx.has(e.A)) out[idx.get(e.A)] -= e.w * (vb - va);
      }
    }, b, x0, diag);
    for (const [d, i] of idx) off.set(d, x[i]);
  }

  // 4. Locul fiecărui clip: potrivirile fine care se potrivesc cu ceasurile, plus ceasul aparatului ca reper slab.
  const inMain = (c) => off.has(c.device);
  let used = matches.filter((m) => {
    const A = clips[m.a], B = clips[m.b];
    if (!inMain(A) || !inMain(B) || A.device === B.device) return false;
    const pred = ft[m.b] + off.get(B.device) - (ft[m.a] + off.get(A.device));
    return Math.abs(m.lag - pred) < TOL;
  });
  const n = clips.length;
  // calculăm față de o oră de bază: cu ore de 1,8 miliarde de secunde se pierd milisecundele
  const base = Math.min(...ft);
  const prior = clips.map((c, i) => (inMain(c) ? ft[i] + off.get(c.device) : ft[i]) - base);
  const W_PRIOR = 1 / 0.5 ** 2;
  const wOf = (m) => (m.fine ? 1 / 0.005 ** 2 : 1 / 0.02 ** 2);
  const wp = (i) => (inMain(clips[i]) ? W_PRIOR : 1);
  let T = Float64Array.from(prior);
  for (let round = 0; round < 4; round++) {
    const b = prior.map((p, i) => wp(i) * p);
    const diag = Float64Array.from(clips, (_, i) => wp(i));
    for (const m of used) { const w = wOf(m); b[m.b] += w * m.lag; b[m.a] -= w * m.lag; diag[m.a] += w; diag[m.b] += w; }
    T = cg((v, out) => {
      for (let i = 0; i < n; i++) out[i] = wp(i) * v[i];
      for (const m of used) { const w = wOf(m), r = v[m.b] - v[m.a]; out[m.b] += w * r; out[m.a] -= w * r; }
    }, b, T, diag);
    const before = used.length;
    used = used.filter((m) => Math.abs(T[m.b] - T[m.a] - m.lag) < (m.fine ? 0.04 : 0.08));
    if (used.length === before) break;
  }
  T = T.map((t) => t + base);
  if (globalThis.process?.env?.DBG_SOLVE) {
    console.error("referință", ref, "corecții", JSON.stringify(Object.fromEntries([...off].map(([k, v]) => [k, +v.toFixed(3)]))));
    console.error("muchii aparate", JSON.stringify(edges.map((e) => [e.A, e.B, +e.d.toFixed(3), e.n, +e.w.toFixed(1)])));
    for (const m of matches) {
      const A = clips[m.a], B = clips[m.b];
      if (!inMain(A) || !inMain(B)) continue;
      const pred = ft[m.b] + off.get(B.device) - (ft[m.a] + off.get(A.device));
      console.error(`${A.id} ${B.id} lag ${m.lag.toFixed(3)} pred ${pred.toFixed(3)} rez ${(m.lag - pred).toFixed(3)} fin ${m.fine} folosit ${used.includes(m)} resLS ${(T[m.b] - T[m.a] - m.lag).toFixed(4)}`);
    }
  }

  // „sincronizat” = legat prin potriviri de un grup de clipuri care nu se bate cap în cap cu altul.
  // O pauză în care n-a filmat nimeni rupe firul: grupurile de o parte și de alta sunt fiecare
  // sincronizate, iar între ele contează doar ceasurile. Dar un grup care se suprapune în timp
  // cu altul ar fi trebuit să se lege de el; nu putem garanta locul lui, deci rămâne pe ceas.
  const parent = clips.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const m of used) parent[find(m.a)] = find(m.b);
  const members = new Map();
  for (const m of used) for (const i of [m.a, m.b]) {
    const r = find(i);
    if (!members.has(r)) members.set(r, new Set());
    members.get(r).add(i);
  }
  const groups = [...members.values()].sort((x, y) => y.size - x.size);
  const synced = new Map(); // clip → numărul grupului
  const span = (g) => [...g].map((i) => [T[i], T[i] + clips[i].duration]);
  const accepted = [];
  for (const g of groups) {
    const mine = span(g);
    const clash = accepted.some((other) => other.some(([s2, e2]) => mine.some(([s1, e1]) => Math.min(e1, e2) - Math.max(s1, s2) >= 4)));
    if (clash) continue;
    for (const i of g) synced.set(i, accepted.length);
    accepted.push(mine);
  }
  if (globalThis.process?.env?.DBG_SOLVE) console.error("grupuri", groups.map((g) => g.size), "folosite", used.length, "sincronizate", synced.size);

  // Un clip legat de grup printr-o singură potrivire n-are cu ce să fie verificat: o potrivire decalată cu o
  // bătaie de ritm (0,5 s) ar trece de ceas. Îl numim sincronizat doar dacă potrivirea e confirmată fin și
  // fără ambiguitate (vârful bate clar orice alt decalaj); altfel rămâne la ora aparatului.
  const degree = new Map();
  for (const m of used) for (const i of [m.a, m.b]) degree.set(i, [...(degree.get(i) || []), m]);
  for (const [i, ms] of degree) {
    if (ms.length !== 1 || !synced.has(i)) continue;
    const m = ms[0];
    if (m.fine && ((m.coarse?.margin ?? 0) >= 3 || m.sig >= STRONG)) continue;
    synced.delete(i);
    T[i] = prior[i] + base;
  }

  // 5. Clipurile rămase fără grup, de obicei pentru că ceasul aparatului a sărit (baterie schimbată,
  // resincronizare) sau lipsește: le punem doar după sunet, dacă cel puțin două clipuri sincronizate
  // diferite le cer același loc. Două potriviri false care să cadă în același loc sunt foarte puțin probabile.
  const votesFor = (i) => {
    const votes = [];
    for (const m of matches) {
      if (m.a !== i && m.b !== i) continue;
      const j = m.a === i ? m.b : m.a;
      if (j === i || !synced.has(j)) continue;
      votes.push({ t: m.a === i ? T[j] - m.lag : T[j] + m.lag, w: wOf(m), sig: m.sig, j, g: synced.get(j) });
    }
    return votes;
  };
  // Dar o melodie care se repetă (o strofă cântată de două ori, o buclă) poate cere unui clip scurt un loc greșit
  // de la toate aparatele deodată: toate au auzit aceeași repetiție. Deci, dacă aparatul are ceasul cunoscut, locul
  // cerut de sunet trebuie să fie de acord cu ceasul, cu excepția cazului în care ceasul chiar a sărit: atunci și alt
  // clip al aceluiași aparat e mutat față de ceas cu aceeași diferență.
  const byAudio = new Set();
  const clockAt = (i) => prior[i] + base;
  for (let changed = true; changed;) {
    changed = false;
    const cand = new Map();
    for (let i = 0; i < n; i++) {
      if (synced.has(i)) continue;
      const votes = votesFor(i).sort((x, y) => x.t - y.t);
      let best = null;
      for (let s = 0; s < votes.length; s++) {
        const inside = votes.filter((v) => v.t >= votes[s].t && v.t - votes[s].t <= 0.04 && v.g === votes[s].g);
        const partners = new Set(inside.map((v) => v.j)).size;
        if (partners >= 2 && (!best || partners > best.partners)) best = { inside, partners };
      }
      if (!best) continue;
      const w = best.inside.reduce((s, v) => s + v.w, 0);
      cand.set(i, { t: best.inside.reduce((s, v) => s + v.w * v.t, 0) / w, g: best.inside[0].g });
    }
    const placedAt = (j) => (cand.has(j) ? cand.get(j).t : synced.has(j) ? T[j] : NaN);
    for (const [i, c] of cand) {
      if (inMain(clips[i])) {
        const dev = c.t - clockAt(i);
        const jumped = (j) => j !== i && clips[j].device === clips[i].device && Math.abs(placedAt(j) - clockAt(j) - dev) < TOL;
        if (Math.abs(dev) > TOL && !clips.some((_, j) => jumped(j))) continue;
      }
      T[i] = c.t;
      synced.set(i, c.g);
      byAudio.add(i);
      changed = true;
    }
  }

  // Un clip lăsat pe ceas, dar pe care sunetul îl cere puternic în altă parte, nu e pus pe ceas cu încredere.
  const contradicted = (i) => votesFor(i).some((v) => v.sig >= STRONG && Math.abs(v.t - T[i]) > TOL);

  const placed = clips.map((c, i) => ({
    start: T[i],
    status: synced.has(i) ? "sincronizat" : inMain(c) && !contradicted(i) ? "după ceasul aparatului" : "nesigur",
    group: synced.has(i) ? synced.get(i) : null,
    byAudioOnly: byAudio.has(i),
    links: used.filter((m) => m.a === i || m.b === i).length,
  }));
  return { reference: ref, offsets: Object.fromEntries(off), placed, edges: good, used, stampAtEnd: [...atEnd] };
}
