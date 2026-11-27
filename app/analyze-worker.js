// Analiza (amprentele, perechile, ceasurile, locul clipurilor) din src/pipeline.js, în afara paginii.
import { analyze } from "../src/pipeline.js";

self.onmessage = async ({ data }) => {
  try {
    let last = 0;
    const res = await analyze(data.clips, data.opts || {}, (stage, done, total) => {
      const now = Date.now();
      if (now - last > 100 || done === total) { last = now; self.postMessage({ type: "progress", stage, done, total }); }
    });
    const { matches, ...rest } = res;
    self.postMessage({ type: "result", result: { ...rest, matchCount: matches.length } });
  } catch (e) {
    self.postMessage({ type: "error", error: String(e?.stack || e) });
  }
};
