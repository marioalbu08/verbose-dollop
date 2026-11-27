// Un fișier pe mesaj: ora, durata și sunetul la 8 kHz. Rulează câte unul pe nucleu, în paralel.
import { NeedsMainThread, decodeFile } from "./decode.js";

self.onmessage = async ({ data: { job, file } }) => {
  try {
    let last = 0;
    const r = await decodeFile(file, (f) => {
      const now = Date.now();
      if (now - last > 150) { last = now; self.postMessage({ job, progress: f }); }
    });
    self.postMessage({ job, done: true, ...r }, [r.pcm.buffer]);
  } catch (e) {
    self.postMessage({ job, error: String(e?.message || e), mainThread: e instanceof NeedsMainThread });
  }
};
