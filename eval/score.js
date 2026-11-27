// Compară linia de timp găsită cu adevărul din manifest. Același cod în Node (run_eval.mjs),
// în browser (eval/browser.html) și în exemplul din pagină.

const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
const ms = (x) => `${(x * 1000).toFixed(1)} ms`;

/**
 * man: { epoch0, hole, devices: [{name, stampAtEnd}], clips: [{id, device, trueStart, trueDur, fileTime, fileDur?, duplicateOf?}] }
 * res: rezultatul lui analyze()
 * Întoarce raportul (aceleași câmpuri ca eval/results-*.json) și, separat, cifrele brute.
 */
export function score(man, res) {
  const truth = new Map(man.clips.map((c) => [c.id, c]));
  const got = new Map(res.clips.map((c) => [c.id, c]));

  // linia de timp e relativă: o aliniem cu adevărul după mediana clipurilor sincronizate
  const abs = (c) => man.epoch0 + c.trueStart;
  // Fiecare grup legat prin sunet se aliniază separat: între grupurile despărțite de o pauză
  // în care n-a filmat nimeni, locul vine doar din ceasuri (măsurat separat, mai jos).
  const synced = res.clips.filter((c) => c.status === "sincronizat");
  const off = (c) => c.start - abs(truth.get(c.id));
  const groups = [...new Set(synced.map((c) => c.group))];
  const gShift = new Map(groups.map((g) => [g, med(synced.filter((c) => c.group === g).map(off))]));
  const shift = gShift.get(0);
  const err = (c) => Math.abs(off(c) - (c.status === "sincronizat" ? gShift.get(c.group) : shift));
  const betweenGroups = groups.filter((g) => g !== 0).map((g) => ms(Math.abs(gShift.get(g) - shift)));
  // Precizia se măsoară în interiorul grupului, dar și locul grupului întreg contează: un grup mutat cu
  // mai mult de 1 s față de grupul principal are toate clipurile puse greșit (altfel greșeala s-ar ascunde).
  const groupWrong = new Set(groups.filter((g) => Math.abs(gShift.get(g) - shift) > 1));

  // ce se putea sincroniza: clipuri cu cel puțin 4 s în comun cu un clip de pe alt aparat (nu dublură, nu dronă)
  const real = man.clips.filter((c) => !c.duplicateOf && c.device !== "drona");
  const couldSync = real.filter((a) => real.some((b) => b.device !== a.device &&
    Math.min(a.trueStart + a.trueDur, b.trueStart + b.trueDur) - Math.max(a.trueStart, b.trueStart) >= 4));

  const by = (st) => res.clips.filter((c) => c.status === st);
  const syncErr = synced.map(err);
  const wrongSynced = synced.filter((c) => err(c) > 0.1 || groupWrong.has(c.group));
  const clockErr = by("după ceasul aparatului").map(err);
  const wrongClock = by("după ceasul aparatului").filter((c) => err(c) > 1);

  // ceasurile aparatelor, față de referință (la aparatele care scriu ora la sfârșit, față de ora minus durata)
  const atEnd = new Set(man.devices.filter((d) => d.stampAtEnd).map((d) => d.name));
  const trueOff = {};
  for (const c of real) (trueOff[c.device] ||= []).push(abs(c) - c.fileTime + (atEnd.has(c.device) ? c.fileDur : 0));
  const devErr = Object.keys(res.offsets).filter((d) => d !== res.reference && trueOff[d]).map((d) =>
    ({ d, e: Math.abs(res.offsets[d] - res.offsets[res.reference] - (med(trueOff[d]) - med(trueOff[res.reference]))) }));

  // dublurile: o familie = clipul inițial și toate copiile lui (și copiile copiilor). Din fiecare familie
  // trebuie păstrat un singur clip, iar celelalte marcate „dublură” și puse la locul lor.
  const rootOf = (id) => { let c = truth.get(id); while (c.duplicateOf) c = truth.get(c.duplicateOf); return c.id; };
  const trueDup = man.clips.filter((c) => c.duplicateOf);
  const families = new Map();
  for (const c of trueDup) { const r = rootOf(c.id); if (!families.has(r)) families.set(r, [r]); families.get(r).push(c.id); }
  const foundDup = res.clips.filter((c) => c.status === "dublură");
  const dupOk = foundDup.filter((c) => rootOf(c.id) === rootOf(c.duplicateOf));
  const dupMissed = [...families.values()].reduce((s, f) => s + Math.max(0, f.filter((id) => got.get(id).status !== "dublură").length - 1), 0);
  const dupErr = dupOk.map((c) => { const o = got.get(c.duplicateOf); return Math.abs(off(c) - (o.group != null ? gShift.get(o.group) : shift)); });

  // golul: pauza în care n-a filmat nimeni trebuie găsită
  const [h0, h1] = man.hole.map((x) => x + man.epoch0 + shift);
  const holeFound = res.gaps.find((g) => g.start < h1 && g.end > h0);

  const footage = man.clips.reduce((s, c) => s + c.trueDur, 0);
  const report = {
    set: man.set, clipuri: man.clips.length, minuteFilmate: +(footage / 60).toFixed(1), aparate: new Set(man.clips.map((c) => c.device)).size,
    sincronizate: synced.length, dinCeLeSePuteau: `${couldSync.filter((c) => got.get(c.id).status === "sincronizat").length}/${couldSync.length}`,
    eroareMediana: ms(med(syncErr)), eroareP90: ms(pct(syncErr, 0.9)), eroareMax: ms(Math.max(...syncErr)),
    grupuri: groups.length, decalajIntreGrupuri: betweenGroups,
    puseGresitCuIncredere: wrongSynced.length + wrongClock.length,
    dupaCeasulAparatului: clockErr.length, eroareMedianaCeas: ms(med(clockErr)),
    nesigure: by("nesigur").map((c) => c.id),
    ceasuriAparate: Object.fromEntries(devErr.map(({ d, e }) => [d, ms(e)])),
    dubluri: `${dupOk.length} găsite corect din ${trueDup.length}, ${foundDup.length - dupOk.length} false, ${dupMissed} ratate`,
    eroareLoculDublurilor: dupErr.length ? `mediană ${ms(med(dupErr))}, maximă ${ms(Math.max(...dupErr))}` : "-",
    oraLaSfarsit: { adevarat: [...atEnd], gasit: res.stampAtEnd },
    pauzaGasita: holeFound ? `da (${(holeFound.end - holeFound.start).toFixed(0)} s, adevărat ${(man.hole[1] - man.hole[0]).toFixed(0)} s)` : "NU",
    goluri: res.gaps.map((g) => `${(g.start - man.epoch0 - shift).toFixed(0)}–${(g.end - man.epoch0 - shift).toFixed(0)} s`),
    detalii: {
      gresite: [...wrongSynced, ...wrongClock].map((c) => ({ id: c.id, status: c.status, eroare: ms(err(c)) })),
      ratate: couldSync.filter((c) => got.get(c.id).status !== "sincronizat").map((c) => ({ id: c.id, status: got.get(c.id).status })),
    },
  };
  const numbers = {
    synced: synced.length, couldSync: couldSync.length,
    syncedOfCould: couldSync.filter((c) => got.get(c.id).status === "sincronizat").length,
    wrong: wrongSynced.length + wrongClock.length, median: med(syncErr), p90: pct(syncErr, 0.9), max: Math.max(...syncErr),
    dupOk: dupOk.length, dupTotal: trueDup.length, dupFalse: foundDup.length - dupOk.length, dupMissed,
    holeFound: !!holeFound, atEndTrue: [...atEnd], atEndFound: res.stampAtEnd,
    deviceErr: Object.fromEntries(devErr.map(({ d, e }) => [d, e])),
    clipErr: Object.fromEntries(res.clips.filter((c) => c.status === "sincronizat" || c.status === "după ceasul aparatului" || c.status === "dublură")
      .map((c) => [c.id, c.status === "dublură" ? Math.abs(off(c) - shift) : err(c)])),
    shift,
  };
  return { report, numbers };
}
