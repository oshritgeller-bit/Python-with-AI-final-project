/* Pseudom-TIFF: capture any rectangle of the page as a TIFF image.
 *
 * How it works (all in this file, no libraries, no network requests):
 *  1. The user draws a rectangle anywhere on the page (genome viewer, details panel,
 *     tables, legend...). It can be moved, resized with the handles, or typed in exactly.
 *  2. The page is copied (scripts and event handlers removed), styled with the page's own
 *     stylesheet, and drawn into an SVG <foreignObject>. That SVG is loaded as an <img>,
 *     which browsers never let run scripts, and painted onto a canvas.
 *  3. The pixels are written as a baseline TIFF (RGB, PackBits) by the small encoder
 *     below. The description goes into the TIFF ImageDescription and XMP tags, and can
 *     also be printed under the image.
 *  4. The file is handed to the browser's normal download, named <safe-name>.tif.
 *
 * Security: the description is only ever used as text (textContent, canvas text, escaped
 * XML), never as HTML. File names are reduced to letters, digits, "-", "_" and ".", and
 * always end in .tif. The page's Content-Security-Policy (index.html) only allows scripts
 * from this site. */
"use strict";

(() => {
  const MAX_PX = 16e6;              // canvas limit that every browser supports
  const MAX_DESC = 2000;
  const DPI = [96, 150, 300, 600];
  const ui = {};                    // DOM nodes of the capture UI
  const R = { x: 0, y: 0, w: 0, h: 0 };   // selection in page (document) pixels
  let active = false;
  let drag = null;

  const el = (tag, props = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else n.setAttribute(k, v);
    }
    kids.forEach((c) => n.append(c));
    return n;
  };
  const docW = () => document.documentElement.clientWidth;
  const docH = () => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);

  /* ---------------------------------------------------------------- UI */
  function build() {
    // UI lives under <html>, outside <body>, so it is never part of a capture
    const root = el("div", { id: "pt-root", "data-pt-ui": "1" });

    ui.btn = el("button", { id: "pt-button", type: "button", title: "Capture part of the page as a TIFF image", text: "Pseudom-TIFF" });
    ui.btn.addEventListener("click", () => (active ? stop() : start()));

    ui.overlay = el("div", { id: "pt-overlay", hidden: "" });
    ui.rect = el("div", { id: "pt-rect" });
    ui.size = el("span", { id: "pt-size" });
    ui.rect.append(ui.size);
    for (const d of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) ui.rect.append(el("i", { class: "pt-h pt-" + d, "data-dir": d }));
    ui.overlay.append(ui.rect);

    const num = (id, label) => {
      const inp = el("input", { id, type: "number", min: "0", step: "1", inputmode: "numeric" });
      inp.addEventListener("change", fromInputs);
      return el("label", { class: "pt-num" }, [label, inp]);
    };
    ui.panel = el("section", { id: "pt-panel", hidden: "", role: "dialog", "aria-label": "Pseudom-TIFF capture" });
    const head = el("header", { class: "pt-head" }, [el("b", { text: "Pseudom-TIFF capture" }), el("span", { class: "pt-grip", text: "drag to move ✥" })]);
    head.addEventListener("pointerdown", panelDrag);
    ui.desc = el("textarea", { id: "pt-desc", rows: "3", maxlength: String(MAX_DESC), placeholder: "Describe what is captured, e.g. lasR region, 3′ ends planktonic, 37 °C" });
    ui.caption = el("input", { id: "pt-caption", type: "checkbox", checked: "" });
    ui.dpi = el("select", { id: "pt-dpi" });
    DPI.forEach((d) => ui.dpi.append(el("option", { value: String(d), text: `${d} dpi${d === 300 ? " (print)" : ""}` })));
    ui.dpi.value = "300";
    ui.dpi.addEventListener("change", showSize);
    ui.name = el("input", { id: "pt-name", type: "text", maxlength: "80", spellcheck: "false" });
    ui.msg = el("p", { id: "pt-msg", "aria-live": "polite" });
    ui.preview = el("img", { id: "pt-preview", alt: "Preview of the capture", hidden: "" });

    const b = (text, fn, cls = "") => { const x = el("button", { type: "button", class: cls, text }); x.addEventListener("click", fn); return x; };
    ui.panel.append(
      head,
      el("p", { class: "pt-help", text: "Drag on the page to draw a rectangle. Drag inside it to move, drag the corners to resize, scroll to reach any part of the page. Esc closes." }),
      el("div", { class: "pt-row" }, [num("pt-x", "X"), num("pt-y", "Y"), num("pt-w", "Width"), num("pt-h", "Height")]),
      el("div", { class: "pt-row" }, [b("Visible window", () => setRect(scrollX, scrollY, innerWidth, innerHeight)), b("Whole page", () => setRect(0, 0, docW(), docH()))]),
      el("label", { class: "pt-block", for: "pt-desc", text: "Description (saved in the file)" }), ui.desc,
      el("label", { class: "pt-check" }, [ui.caption, " Also print the description under the image"]),
      el("div", { class: "pt-row" }, [el("label", { class: "pt-num" }, ["Resolution", ui.dpi]), el("label", { class: "pt-num pt-grow" }, ["File name", ui.name])]),
      el("div", { class: "pt-row" }, [b("Preview", () => run(false)), b("Save TIFF", () => run(true), "pt-primary"), b("Cancel", stop)]),
      ui.msg, ui.preview,
    );

    root.append(ui.overlay, ui.panel, ui.btn);
    document.documentElement.append(root);

    ui.overlay.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", (e) => { if (active && e.key === "Escape") stop(); });
    window.addEventListener("resize", () => { if (active) sizeOverlay(); });
  }

  function start() {
    active = true;
    ui.btn.classList.add("on");
    sizeOverlay();
    ui.overlay.hidden = false;
    ui.panel.hidden = false;
    ui.preview.hidden = true;
    msg("");
    const pos = (document.getElementById("pos")?.value || "").replace(/[^0-9-]/g, "");
    ui.name.value = safeName(`PA14_${pos || "capture"}`);
    // start with the genome viewer selected, the user changes it freely
    const v = document.getElementById("viewer")?.getBoundingClientRect();
    if (v && v.width) setRect(v.left + scrollX - 8, v.top + scrollY - 8, v.width + 16, v.height + 16);
    else setRect(scrollX + 40, scrollY + 80, 600, 400);
  }
  function stop() {
    active = false;
    drag = null;
    ui.btn.classList.remove("on");
    ui.overlay.hidden = true;
    ui.panel.hidden = true;
  }
  function sizeOverlay() {
    ui.overlay.style.width = docW() + "px";
    ui.overlay.style.height = docH() + "px";
  }

  /* --------------------------------------------------------- rectangle */
  function setRect(x, y, w, h) {
    const W = docW(), H = docH();
    x = Math.round(Math.min(Math.max(0, x), W - 10));
    y = Math.round(Math.min(Math.max(0, y), H - 10));
    R.x = x; R.y = y;
    R.w = Math.round(Math.max(10, Math.min(w, W - x)));
    R.h = Math.round(Math.max(10, Math.min(h, H - y)));
    Object.assign(ui.rect.style, { left: R.x + "px", top: R.y + "px", width: R.w + "px", height: R.h + "px" });
    for (const k of ["x", "y", "w", "h"]) {
      const inp = document.getElementById("pt-" + k);
      if (document.activeElement !== inp) inp.value = R[k];
    }
    showSize();
  }
  function fromInputs() {
    const v = (k) => Number(document.getElementById("pt-" + k).value) || 0;
    setRect(v("x"), v("y"), v("w"), v("h"));
  }
  function showSize() {
    const s = scale();
    const px = Math.round(R.w * s) + " × " + Math.round(R.h * s) + " px";
    ui.size.textContent = `${R.w} × ${R.h} on screen · ${px} in the file`;
  }
  const scale = () => Number(ui.dpi.value) / 96;

  function down(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    const p = { x: e.pageX, y: e.pageY };
    const dir = e.target.dataset?.dir;
    if (dir) drag = { mode: "resize", dir, p, r: { ...R } };
    else if (e.target === ui.rect || e.target === ui.size) drag = { mode: "move", p, r: { ...R } };
    else { drag = { mode: "new", p, r: { x: p.x, y: p.y, w: 0, h: 0 } }; setRect(p.x, p.y, 10, 10); }
    ui.overlay.setPointerCapture?.(e.pointerId);
  }
  function move(e) {
    if (!drag) return;
    const dx = e.pageX - drag.p.x, dy = e.pageY - drag.p.y, r = drag.r;
    if (drag.mode === "move") return setRect(r.x + dx, r.y + dy, r.w, r.h);
    if (drag.mode === "new") {
      return setRect(Math.min(r.x, e.pageX), Math.min(r.y, e.pageY), Math.abs(dx), Math.abs(dy));
    }
    let { x, y, w, h } = r;
    if (drag.dir.includes("e")) w = r.w + dx;
    if (drag.dir.includes("s")) h = r.h + dy;
    if (drag.dir.includes("w")) { x = Math.min(r.x + dx, r.x + r.w - 10); w = r.x + r.w - x; }
    if (drag.dir.includes("n")) { y = Math.min(r.y + dy, r.y + r.h - 10); h = r.y + r.h - y; }
    setRect(x, y, w, h);
  }
  function up() { drag = null; }

  function panelDrag(e) {
    if (e.button !== 0) return;
    const box = ui.panel.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
    const mv = (ev) => {
      ui.panel.style.left = Math.max(0, Math.min(innerWidth - 80, box.left + ev.clientX - sx)) + "px";
      ui.panel.style.top = Math.max(0, Math.min(innerHeight - 40, box.top + ev.clientY - sy)) + "px";
      ui.panel.style.right = "auto";
    };
    const done = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", done); };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", done);
  }

  /* ----------------------------------------------------------- capture */
  async function run(save) {
    const s = scale();
    const text = ui.desc.value.slice(0, MAX_DESC).trim();
    try {
      msg("Rendering…");
      let canvas;
      try {
        canvas = await renderPage(R, s);
        canvas.getContext("2d").getImageData(0, 0, 1, 1);   // throws if the browser blocked reading the pixels
      } catch (err) {
        if (err.name !== "SecurityError") throw err;
        canvas = await screenGrab(R, s);
      }
      if (ui.caption.checked && text) canvas = addCaption(canvas, text, s);
      if (canvas.width * canvas.height > MAX_PX) throw new Error("Image too large: choose a lower resolution or a smaller rectangle");
      ui.preview.src = canvas.toDataURL("image/png");
      ui.preview.hidden = false;
      if (!save) return msg(`Preview: ${canvas.width} × ${canvas.height} px. The TIFF will look like this.`);
      const tif = encodeTIFF(canvas, { description: text, dpi: Number(ui.dpi.value), document: `PA14 Transcriptome Browser ${location.hash || ""}`.trim() });
      download(new Blob([tif], { type: "image/tiff" }), safeName(ui.name.value) + ".tif");
      msg(`Saved ${safeName(ui.name.value)}.tif · ${canvas.width} × ${canvas.height} px · ${(tif.byteLength / 1048576).toFixed(1)} MB`);
    } catch (err) {
      msg("Could not capture: " + err.message, true);
    }
  }

  /* copy of <body>: no scripts, no handlers, form values and scroll positions kept */
  function cloneBody() {
    const src = document.body;
    const copy = src.cloneNode(true);
    const a = [src, ...src.querySelectorAll("*")], b = [copy, ...copy.querySelectorAll("*")];
    const shift = [];
    a.forEach((o, i) => {
      const c = b[i];
      if (o instanceof HTMLInputElement) {
        if (o.type === "checkbox" || o.type === "radio") o.checked ? c.setAttribute("checked", "") : c.removeAttribute("checked");
        else c.setAttribute("value", o.value);
      } else if (o instanceof HTMLTextAreaElement) c.textContent = o.value;
      else if (o instanceof HTMLSelectElement) {
        [...c.options].forEach((opt, j) => (j === o.selectedIndex ? opt.setAttribute("selected", "") : opt.removeAttribute("selected")));
      }
      if (o.scrollTop || o.scrollLeft) shift.push([c, o.scrollLeft, o.scrollTop]);
    });
    // scrolled boxes (the tables): move their content so the visible part is captured
    for (const [c, l, t] of shift) {
      const tb = c.querySelector(":scope > table > tbody");
      if (tb && !l) {     // tables: scroll the rows, keep the header row on top as on screen
        tb.style.transform = `translateY(${-t}px)`;
        c.querySelectorAll(":scope > table > thead th").forEach((th) => { th.style.position = "relative"; th.style.zIndex = "1"; });
        continue;
      }
      const wrap = document.createElement("div");
      wrap.style.transform = `translate(${-l}px, ${-t}px)`;
      while (c.firstChild) wrap.append(c.firstChild);
      c.append(wrap);
      c.querySelectorAll("th").forEach((th) => (th.style.position = "static"));
    }
    copy.querySelectorAll("script, iframe, object, embed, link, meta, [data-pt-ui]").forEach((n) => n.remove());
    for (const n of [copy, ...copy.querySelectorAll("*")]) {
      for (const at of [...n.attributes]) if (/^on/i.test(at.name) || /^\s*javascript:/i.test(at.value)) n.removeAttribute(at.name);
    }
    copy.style.margin = "0";
    copy.style.width = docW() + "px";
    copy.style.minHeight = docH() + "px";
    return copy;
  }

  function pageCSS() {
    let css = "";
    for (const sh of document.styleSheets) {
      try { for (const r of sh.cssRules) css += r.cssText + "\n"; } catch { /* other-origin sheet: skip */ }
    }
    return css.replace(/\]\]>/g, "");
  }

  async function renderPage(r, s) {
    const body = new XMLSerializer().serializeToString(cloneBody());
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(r.w * s)}" height="${Math.round(r.h * s)}" ` +
      `viewBox="${r.x} ${r.y} ${r.w} ${r.h}"><style><![CDATA[${pageCSS()}]]></style>` +
      `<foreignObject x="0" y="0" width="${docW()}" height="${docH()}">${body}</foreignObject></svg>`;
    // a data: URL (not blob:) so the browser treats the picture as same-origin and lets us read its pixels
    const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    {
      const img = new Image();
      img.decoding = "sync";
      img.src = url;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = Math.round(r.w * s); c.height = Math.round(r.h * s);
      if (c.width * c.height > MAX_PX) throw new Error("Image too large: choose a lower resolution or a smaller rectangle");
      const g = c.getContext("2d");
      g.fillStyle = getComputedStyle(document.body).backgroundColor || "#181818";
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      return c;
    }
  }

  /* Fallback for browsers that refuse to read pixels drawn from HTML-in-SVG (some Safari
   * versions): grab one frame of this tab with the browser's own screen-share prompt.
   * Only the part inside the window can be grabbed this way. */
  async function screenGrab(r, s) {
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("this browser blocks reading the rendered image; try Chrome, Edge or Firefox");
    const vx = r.x - scrollX, vy = r.y - scrollY;
    if (vx < 0 || vy < 0 || vx + r.w > innerWidth || vy + r.h > innerHeight) {
      throw new Error("this browser can only capture what is on screen: scroll so the whole rectangle is visible, or use Chrome, Edge or Firefox for any part of the page");
    }
    msg("Your browser will ask to share this tab: choose this tab. Only one frame is taken and sharing stops at once.");
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "browser" }, audio: false, preferCurrentTab: true });
    try {
      ui.overlay.hidden = true; ui.panel.hidden = true; ui.btn.hidden = true;
      const video = document.createElement("video");
      video.muted = true; video.srcObject = stream;
      await video.play();
      await new Promise((ok) => setTimeout(ok, 300));
      const f = video.videoWidth / innerWidth;
      const c = document.createElement("canvas");
      c.width = Math.round(r.w * s); c.height = Math.round(r.h * s);
      c.getContext("2d").drawImage(video, vx * f, vy * f, r.w * f, r.h * f, 0, 0, c.width, c.height);
      return c;
    } finally {
      stream.getTracks().forEach((t) => t.stop());
      ui.overlay.hidden = false; ui.panel.hidden = false; ui.btn.hidden = false;
    }
  }

  function addCaption(src, text, s) {
    const pad = Math.round(14 * s), size = Math.round(16 * s), lh = Math.round(size * 1.4);
    const g0 = document.createElement("canvas").getContext("2d");
    g0.font = `${size}px Arial, Helvetica, sans-serif`;
    const lines = [];
    for (const para of text.split(/\r?\n/)) {
      let line = "";
      for (const word of para.split(/\s+/)) {
        const t = line ? line + " " + word : word;
        if (g0.measureText(t).width > src.width - 2 * pad && line) { lines.push(line); line = word; } else line = t;
      }
      lines.push(line);
    }
    const c = document.createElement("canvas");
    c.width = src.width; c.height = src.height + pad * 2 + lines.length * lh;
    const g = c.getContext("2d");
    g.fillStyle = "#1c1c1e"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, 0, 0);
    g.fillStyle = "#3a3a3f"; g.fillRect(0, src.height, c.width, Math.max(1, Math.round(s)));
    g.fillStyle = "#ffffff"; g.font = g0.font; g.textBaseline = "top";
    lines.forEach((l, i) => g.fillText(l, pad, src.height + pad + i * lh));
    return c;
  }

  /* ------------------------------------------------------ TIFF encoder */
  /* Baseline TIFF 6.0, little-endian, 8-bit RGB, PackBits compression, one strip.
   * Tags: size, compression, colour model, description (UTF-8), document name,
   * resolution, software, date and an XMP packet with the description. */
  function encodeTIFF(canvas, meta) {
    const w = canvas.width, h = canvas.height;
    const rgba = canvas.getContext("2d").getImageData(0, 0, w, h).data;
    const row = new Uint8Array(w * 3);
    const parts = [];
    let total = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) { row[x * 3] = rgba[i]; row[x * 3 + 1] = rgba[i + 1]; row[x * 3 + 2] = rgba[i + 2]; }
      const p = packBits(row);
      parts.push(p); total += p.length;
    }
    const pixels = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { pixels.set(p, o); o += p.length; }

    const enc = new TextEncoder();
    const z = (s) => { const b = enc.encode(s); const r = new Uint8Array(b.length + 1); r.set(b); return r; };
    const d = new Date(), pad2 = (n) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}:${pad2(d.getMonth() + 1)}:${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    const xml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const xmp = enc.encode(`<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
      `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xml(meta.description || "")}</rdf:li></rdf:Alt></dc:description>` +
      `<dc:source>${xml(meta.document)}</dc:source></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`);

    const SHORT = 3, LONG = 4, ASCII = 2, RATIONAL = 5, BYTE = 1;
    const res = new Uint8Array(8); new DataView(res.buffer).setUint32(0, meta.dpi, true); new DataView(res.buffer).setUint32(4, 1, true);
    const bps = new Uint8Array(6); [8, 8, 8].forEach((v, i) => new DataView(bps.buffer).setUint16(i * 2, v, true));
    const tags = [
      [256, LONG, 1, w], [257, LONG, 1, h], [258, SHORT, 3, bps], [259, SHORT, 1, 32773], [262, SHORT, 1, 2],
      [269, ASCII, 0, z(meta.document)], [270, ASCII, 0, z(meta.description || "")], [273, LONG, 1, "PIXELS"],
      [277, SHORT, 1, 3], [278, LONG, 1, h], [279, LONG, 1, pixels.length], [282, RATIONAL, 1, res], [283, RATIONAL, 1, res],
      [284, SHORT, 1, 1], [296, SHORT, 1, 2], [305, ASCII, 0, z("Pseudom-TIFF, PA14 Transcriptome Browser")], [306, ASCII, 0, z(stamp)],
      [700, BYTE, 0, xmp],
    ];
    const ifdSize = 2 + tags.length * 12 + 4;
    let extra = 8 + ifdSize;                 // out-of-line values follow the IFD
    const blobs = [];
    for (const t of tags) {
      if (t[3] instanceof Uint8Array) {
        if (t[2] === 0) t[2] = t[3].length;
        if (t[3].length > 4) { t.push(extra); blobs.push([extra, t[3]]); extra += t[3].length + (t[3].length & 1); }
      }
    }
    const pixOff = extra;
    const buf = new Uint8Array(pixOff + pixels.length);
    const dv = new DataView(buf.buffer);
    buf.set([0x49, 0x49]); dv.setUint16(2, 42, true); dv.setUint32(4, 8, true);
    dv.setUint16(8, tags.length, true);
    tags.forEach((t, i) => {
      const at = 10 + i * 12;
      dv.setUint16(at, t[0], true); dv.setUint16(at + 2, t[1], true); dv.setUint32(at + 4, t[2], true);
      const v = t[3];
      if (v === "PIXELS") dv.setUint32(at + 8, pixOff, true);
      else if (v instanceof Uint8Array) { if (v.length > 4) dv.setUint32(at + 8, t[4], true); else buf.set(v, at + 8); }
      else if (t[1] === SHORT) dv.setUint16(at + 8, v, true);
      else dv.setUint32(at + 8, v, true);
    });
    dv.setUint32(10 + tags.length * 12, 0, true);   // no next IFD
    for (const [off, b] of blobs) buf.set(b, off);
    buf.set(pixels, pixOff);
    return buf;
  }

  function packBits(src) {
    const out = [];
    let i = 0;
    const n = src.length;
    while (i < n) {
      let run = 1;
      while (i + run < n && run < 128 && src[i + run] === src[i]) run++;
      if (run > 1) { out.push(257 - run, src[i]); i += run; continue; }
      let j = i + 1;
      while (j < n && j - i < 128 && !(j + 1 < n && src[j] === src[j + 1])) j++;
      out.push(j - i - 1);
      for (let k = i; k < j; k++) out.push(src[k]);
      i = j;
    }
    return Uint8Array.from(out);
  }

  /* ------------------------------------------------------------ helpers */
  function safeName(s) {
    const n = String(s || "").normalize("NFKD").replace(/\.tiff?$/i, "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^[._-]+|_+$/g, "").slice(0, 80);
    return n || "PA14_capture";
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = el("a", { href: url, download: name });
    document.documentElement.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  function msg(t, bad = false) {
    ui.msg.textContent = t;
    ui.msg.classList.toggle("bad", bad);
  }

  build();
})();
