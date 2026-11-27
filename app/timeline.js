// Linia de timp: un rând pe aparat, pe ora adevărată. SVG desenat din nou la fiecare zoom sau mutare.
// Rotița cu Ctrl (sau ciupit pe ecran tactil) apropie, tragerea mută, clicul alege un moment.

const NS = "http://www.w3.org/2000/svg";
const AXIS = 30, ROW = 40, BAR = 22;
let LABEL = 168; // coloana cu aparatele: mai îngustă pe telefon

const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};

export const clock = (t, withMs = false) => {
  const d = new Date(t * 1000);
  const p = (x, n = 2) => String(x).padStart(n, "0");
  const s = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return withMs ? `${s},${p(d.getMilliseconds(), 3)}` : s;
};

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];

export class Timeline {
  /**
   * rows: [{key, title, sub}], clips: [{id, device, start, end, status, ...}], gaps: [{start, end}]
   * onPick(t, clip|null): clic pe linia de timp
   */
  constructor(host, { rows, clips, gaps, onPick, tip }) {
    this.host = host; this.rows = rows; this.clips = clips; this.gaps = gaps; this.onPick = onPick; this.tip = tip;
    const placed = clips.filter((c) => c.status !== "nesigur");
    const t0 = Math.min(...placed.map((c) => c.start)), t1 = Math.max(...placed.map((c) => c.end));
    const pad = Math.max(2, (t1 - t0) * 0.02);
    this.full = [t0 - pad, t1 + pad];
    this.view = [...this.full];
    this.cursor = null; this.playhead = null;
    host.innerHTML = "";
    this.svg = el("svg", { class: "tl", role: "img", "aria-label": "Linia de timp: un rând pe aparat" }, host);
    this.tipEl = document.createElement("div");
    this.tipEl.className = "tl-tip";
    this.tipEl.hidden = true;
    host.appendChild(this.tipEl);
    this._events();
    host._ro?.disconnect();
    host._ro = new ResizeObserver(() => this.draw());
    host._ro.observe(host);
    this.draw();
  }

  get width() {
    const w = Math.max(300, this.host.clientWidth);
    LABEL = Math.round(Math.max(96, Math.min(168, w * 0.3)));
    return w;
  }
  x(t) { const [a, b] = this.view; return LABEL + ((t - a) / (b - a)) * (this.width - LABEL - 8); }
  t(x) { const [a, b] = this.view; return a + ((x - LABEL) / (this.width - LABEL - 8)) * (b - a); }

  zoom(f, at) {
    const [a, b] = this.view, span = b - a;
    const c = at ?? (a + b) / 2;
    const ns = Math.min(this.full[1] - this.full[0], Math.max(0.5, span * f));
    let na = c - ((c - a) / span) * ns;
    na = Math.max(this.full[0], Math.min(this.full[1] - ns, na));
    this.view = [na, na + ns];
    this.draw();
  }
  fit() { this.view = [...this.full]; this.draw(); }
  pan(dt) {
    const span = this.view[1] - this.view[0];
    const na = Math.max(this.full[0], Math.min(this.full[1] - span, this.view[0] + dt));
    this.view = [na, na + span];
    this.draw();
  }
  setCursor(t) { this.cursor = t; this.draw(); }
  setPlayhead(t) {
    this.playhead = t;
    if (t != null && (t > this.view[1] || t < this.view[0])) {
      const span = this.view[1] - this.view[0];
      this.view = [Math.max(this.full[0], t - span * 0.1), 0]; this.view[1] = this.view[0] + span;
    }
    this.draw();
  }

  _events() {
    const s = this.svg;
    s.addEventListener("wheel", (e) => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.002), this.t(e.offsetX)); }
      else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
        e.preventDefault();
        const d = e.shiftKey ? e.deltaY : e.deltaX;
        this.pan((d / (this.width - LABEL)) * (this.view[1] - this.view[0]));
      }
    }, { passive: false });
    const pts = new Map();
    let drag = null, moved = false, pinch = null;
    s.addEventListener("pointerdown", (e) => {
      s.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, e.offsetX);
      moved = false;
      if (pts.size === 1) drag = { x: e.offsetX, view: [...this.view] };
      if (pts.size === 2) { const [p, q] = [...pts.values()]; pinch = { d: Math.abs(p - q) || 1, view: [...this.view], c: this.t((p + q) / 2) }; drag = null; }
    });
    s.addEventListener("pointermove", (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, e.offsetX);
      if (pinch && pts.size === 2) {
        const [p, q] = [...pts.values()], d = Math.abs(p - q) || 1;
        this.view = [...pinch.view];
        this.zoom(pinch.d / d, pinch.c);
        moved = true;
        return;
      }
      if (drag) {
        const dx = e.offsetX - drag.x;
        if (Math.abs(dx) > 4) moved = true;
        if (moved) {
          const span = drag.view[1] - drag.view[0];
          const dt = (-dx / (this.width - LABEL - 8)) * span;
          const na = Math.max(this.full[0], Math.min(this.full[1] - span, drag.view[0] + dt));
          this.view = [na, na + span];
          this.draw();
        }
        return;
      }
      this._hover(e);
    });
    const end = (e) => {
      const wasDrag = drag && !moved && pts.size === 1;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (wasDrag && e.offsetX > LABEL) {
        const t = this.t(e.offsetX), row = Math.floor((e.offsetY - AXIS) / ROW);
        const key = this.rows[row]?.key;
        const clip = this.clips.find((c) => c.device === key && c.status !== "nesigur" && c.start <= t && c.end >= t) || null;
        this.setCursor(t);
        this.onPick?.(t, clip);
      }
      if (!pts.size) drag = null;
    };
    s.addEventListener("pointerup", end);
    s.addEventListener("pointercancel", end);
    s.addEventListener("pointerleave", () => { this.tipEl.hidden = true; });
  }

  _hover(e) {
    if (e.offsetX < LABEL || e.pointerType === "touch") { this.tipEl.hidden = true; return; }
    const t = this.t(e.offsetX), row = Math.floor((e.offsetY - AXIS) / ROW);
    const key = this.rows[row]?.key;
    const clip = this.clips.find((c) => c.device === key && c.status !== "nesigur" && c.start <= t && c.end >= t);
    if (!clip) { this.tipEl.hidden = true; return; }
    this.tipEl.innerHTML = this.tip ? this.tip(clip) : clip.id;
    this.tipEl.hidden = false;
    const w = this.host.clientWidth, tw = this.tipEl.offsetWidth;
    this.tipEl.style.left = `${Math.min(w - tw - 4, e.offsetX + 12)}px`;
    this.tipEl.style.top = `${e.offsetY + 14}px`;
  }

  draw() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this._draw(); });
  }

  _draw() {
    const s = this.svg, W = this.width, H = AXIS + this.rows.length * ROW + 6;
    s.setAttribute("viewBox", `0 0 ${W} ${H}`);
    s.setAttribute("width", W); s.setAttribute("height", H);
    s.textContent = "";
    const [a, b] = this.view;
    const plotW = W - LABEL - 8;

    // benzile rândurilor
    this.rows.forEach((r, i) => { if (i % 2 === 0) el("rect", { x: 0, y: AXIS + i * ROW, width: W, height: ROW, class: "tl-band" }, s); });

    // axa: pasul ales ca să încapă ~ o etichetă la 90 px
    const step = STEPS.find((x) => (x / (b - a)) * plotW >= 90) || 7200;
    const first = Math.ceil(a / step) * step;
    for (let t = first; t <= b; t += step) {
      const x = this.x(t);
      el("line", { x1: x, x2: x, y1: AXIS - 6, y2: H, class: "tl-grid" }, s);
      const lab = el("text", { x, y: AXIS - 11, class: "tl-axis", "text-anchor": "middle" }, s);
      lab.textContent = step < 1 ? clock(t, true).slice(3, 11) : clock(t);
    }

    // golurile: nimeni n-a filmat
    for (const g of this.gaps) {
      if (g.end < a || g.start > b) continue;
      const x0 = Math.max(LABEL, this.x(g.start)), x1 = Math.min(W - 8, this.x(g.end));
      el("rect", { x: x0, y: AXIS, width: Math.max(1, x1 - x0), height: H - AXIS, class: "tl-gap" }, s);
      if (x1 - x0 > 70) {
        const tx = el("text", { x: (x0 + x1) / 2, y: H - 10, class: "tl-gap-label", "text-anchor": "middle" }, s);
        tx.textContent = `nimeni n-a filmat · ${Math.round(g.end - g.start)} s`;
      }
    }

    // clipurile
    const clipG = el("g", {}, s);
    const rowOf = new Map(this.rows.map((r, i) => [r.key, i]));
    for (const c of this.clips) {
      if (c.status === "nesigur" || c.end < a || c.start > b) continue;
      const i = rowOf.get(c.device);
      if (i == null) continue;
      const x0 = Math.max(LABEL - 2, this.x(c.start)), x1 = Math.min(W, this.x(c.end));
      const cls = { sincronizat: "c-sync", "după ceasul aparatului": "c-clock", dublură: "c-dup" }[c.status] || "c-sync";
      el("rect", { x: x0, y: AXIS + i * ROW + (ROW - BAR) / 2, width: Math.max(1.5, x1 - x0), height: BAR, rx: 3, class: `tl-clip ${cls}${c.byAudioOnly ? " c-audio" : ""}` }, clipG);
      if (x1 - x0 > 46) {
        const tx = el("text", { x: x0 + 6, y: AXIS + i * ROW + ROW / 2 + 4, class: "tl-clip-label" }, clipG);
        tx.textContent = c.id.split("/").pop().replace(/\.[^.]+$/, "");
      }
    }

    // cursorul ales și capul de redare
    for (const [t, cls] of [[this.cursor, "tl-cursor"], [this.playhead, "tl-play"]]) {
      if (t == null || t < a || t > b) continue;
      el("line", { x1: this.x(t), x2: this.x(t), y1: AXIS - 4, y2: H, class: cls }, s);
    }

    // coloana cu aparatele, peste tot ce iese în stânga
    el("rect", { x: 0, y: 0, width: LABEL, height: H, class: "tl-labels" }, s);
    const cut = (txt, px) => { const n = Math.floor((LABEL - 16) / px); return txt.length > n ? txt.slice(0, n - 1) + "…" : txt; };
    this.rows.forEach((r, i) => {
      const y = AXIS + i * ROW;
      const t1 = el("text", { x: 10, y: y + 17, class: "tl-dev" }, s);
      t1.textContent = cut(r.title, 7.6);
      if (r.sub) { const t2 = el("text", { x: 10, y: y + 32, class: "tl-dev-sub" }, s); t2.textContent = cut(r.sub, 5.7); }
    });
    el("line", { x1: LABEL, x2: LABEL, y1: 0, y2: H, class: "tl-sep" }, s);
  }
}
