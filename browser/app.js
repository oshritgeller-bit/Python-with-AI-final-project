/* PA14 transcriptome browser prototype.
 * Loads data/browser_data.json (built by scripts/build_browser_data.py) and draws
 * SVG tracks for one genome window. No libraries needed. */
"use strict";

const C = {
  c28: "#b080ee", c37: "#8644e6", gene: "#544870", srna: "#e0c8ff", novel: "#8f7bb0",
  tu: "#9a86bf", tss: "#d6bcff", lasr: "#f2e6ff", text: "#ece3fa", dim: "#b9a9d4", line: "#3a3a3f",
};
const LABEL_W = 120;          // left gutter for track names
const PAD_R = 14;
const CHAR_W = 8.2;           // approx width of one 14px Arial character
const MIN_SPAN = 40;          // most zoomed-in window, bp (single nucleotides readable)
const TP_SPAN = 30000;        // 3' ends are shown when the window is at most this wide
const TP_VMAX = 1e4;          // top of the shared log axis for 3' ends, RPM (higher values are capped)
const SEQ_PX = 9;             // pixels per base needed to print the sequence
const C_TP = "#d9cfe8";       // 3' ends: pale lilac-grey, distinct from the 28/37 °C colours
/* single-nucleotide data (GSE173073 3' ends + reference sequence), loaded in 25 kb chunks */
const TP = { meta: null, cond: "Pl_U", chunks: new Map(), seq: new Map(), pending: new Set() };

const S = { data: null, start: 50000, end: 70000, selected: null, tab: "s2", sort: null };
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString("en-US"));
const fmtR = (n) => (n == null ? "–" : Number(n) >= 100 ? Math.round(n).toLocaleString("en-US") : Number(n).toFixed(1));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function rows(tbl) {
  const f = tbl.fields;
  return tbl.rows.map((r) => Object.fromEntries(f.map((k, i) => [k, r[i]])));
}

/* ------------------------------------------------------------------ data */
async function load() {
  const res = await fetch("data/browser_data.json");
  if (!res.ok) throw new Error(`Could not load data (${res.status})`);
  const raw = await res.json();
  const d = { meta: raw.meta };
  d.genes = rows(raw.genes);
  d.byId = new Map(d.genes.map((g) => [g.id, g]));
  d.expr = new Map();
  for (const [id, v] of Object.entries(raw.expr.rows)) {
    const e = Object.fromEntries(raw.expr.fields.map((k, i) => [k, v[i]]));
    e.m28 = mean(e.r1_28, e.r2_28);
    e.m37 = mean(e.r1_37, e.r2_37);
    d.expr.set(id, e);
  }
  d.tus = rows(raw.tus);
  d.tuOf = new Map();
  for (const t of d.tus) for (const g of t.genes) d.tuOf.set(g, t);
  d.lasr = rows(raw.lasr);
  d.novel = new Map(rows(raw.novel).map((n) => [n.id, n]));
  d.srnas = rows(raw.srnas).map((s, i) => ({ ...s, key: i }));
  d.length = raw.meta.length;

  // log10 scale maximum shared by both temperature lanes (one axis)
  let mx = 1;
  for (const e of d.expr.values()) mx = Math.max(mx, e.m28 ?? 0, e.m37 ?? 0);
  for (const s of d.srnas) mx = Math.max(mx, s.rpkm28 ?? 0, s.rpkm37 ?? 0);
  d.logMax = Math.ceil(Math.log10(mx + 1));
  return d;
}
function mean(a, b) {
  const v = [a, b].filter((x) => x != null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}

/* display label: locus tag, plus the short name when there is one */
function geneLabel(g) { return g.name ? `${g.id} (${g.name})` : g.id; }

/* ---------------------------------------------------------------- render */
function render() {
  const d = S.data;
  const el = $("viewer");
  const W = Math.max(600, el.clientWidth);
  const plotW = W - LABEL_W - PAD_R;
  const span = S.end - S.start;
  const x = (bp) => LABEL_W + ((bp - S.start) / span) * plotW;
  const vis = (a, b) => b >= S.start && a <= S.end;
  const cl = (X) => Math.min(W - PAD_R, Math.max(LABEL_W, X)); // keep marks inside the plot area
  const out = [];
  // label collision guard: one list of occupied [x1, x2] per text row
  const taken = {};
  const place = (row, cx, text) => {
    const w = text.length * CHAR_W, a = cx - w / 2 - 4, b = cx + w / 2 + 4;
    const occ = (taken[row] ??= []);
    if (occ.some(([p, q]) => a < q && b > p)) return false;
    occ.push([a, b]);
    return true;
  };
  const showTss = span <= 300000;

  let y = 0;
  // ---------- ruler
  const step = niceStep(span / 8);
  out.push(`<g class="axis">`);
  for (let t = Math.ceil(S.start / step) * step; t <= S.end; t += step) {
    const X = x(t);
    out.push(`<line class="grid" x1="${X}" x2="${X}" y1="26" y2="100%"/>`);
    out.push(`<text x="${X}" y="18" text-anchor="middle">${fmtBp(t, step)}</text>`);
  }
  out.push(`</g><text class="track-label" x="10" y="18">PA14 (bp)</text>`);
  y = 34;

  // ---------- expression lanes (one shared log axis)
  const laneH = 104;
  const exprFeats = [];
  for (const g of d.genes) {
    const e = d.expr.get(g.id);
    if (e && vis(g.start, g.end)) exprFeats.push({ k: `g:${g.id}`, a: g.start, b: g.end, v28: e.m28, v37: e.m37 });
  }
  for (const s of d.srnas) {
    if (vis(s.start, s.end)) exprFeats.push({ k: `s:${s.key}`, a: s.start, b: s.end, v28: s.rpkm28, v37: s.rpkm37 });
  }
  for (const [lane, key, color, label] of [[0, "v28", C.c28, "28 °C"], [1, "v37", C.c37, "37 °C"]]) {
    const top = y + 6, base = y + laneH;
    const yv = (v) => base - (Math.log10((v ?? 0) + 1) / d.logMax) * (laneH - 10);
    out.push(`<rect x="${LABEL_W}" y="${top}" width="${plotW}" height="${base - top}" fill="#202023"/>`);
    out.push(`<text class="track-label" x="10" y="${top + 18}">${label}</text>`);
    out.push(`<text class="track-label" x="10" y="${top + 36}" style="font-weight:normal">RPKM</text>`);
    for (let p = 1; p <= d.logMax; p += d.logMax > 4 ? 2 : 1) {
      const Y = yv(10 ** p - 1);
      out.push(`<line class="grid" x1="${LABEL_W}" x2="${W - PAD_R}" y1="${Y}" y2="${Y}" stroke-dasharray="2 4"/>`);
      out.push(`<text class="axis" x="${LABEL_W - 6}" y="${Y + 5}" text-anchor="end" fill="${C.dim}">${fmt(10 ** p)}</text>`);
    }
    out.push(`<line x1="${LABEL_W}" x2="${W - PAD_R}" y1="${base}" y2="${base}" stroke="${C.line}"/>`);
    for (const f of exprFeats) {
      const v = f[key];
      if (v == null) continue;
      const X1 = Math.max(LABEL_W, x(f.a)), X2 = Math.min(W - PAD_R, x(f.b + 1));
      const w = Math.max(2, X2 - X1 - 1);
      const Y = yv(v), h = Math.max(1, base - Y);
      out.push(`<g class="feat${sel(f.k)}" data-k="${f.k}"><path d="${barPath(X1, Y, w, h)}" fill="${color}"/>` +
        `<rect x="${X1 - 3}" y="${top}" width="${w + 6}" height="${base - top}" fill="transparent"/></g>`);
    }
    y = base + 4;
  }
  if (!exprFeats.length) {
    out.push(`<text x="${LABEL_W + 10}" y="${y - laneH}" fill="${C.dim}">No expression values in this window (only Table S2 genes and S6 sRNAs have values).</text>`);
  }
  y += 8;

  // ---------- transcription units + TSS (Table S3)
  const tuTop = y;
  out.push(`<text class="track-label" x="10" y="${tuTop + 20}">Transcripts</text>`);
  out.push(`<text class="track-label" x="10" y="${tuTop + 38}" style="font-weight:normal">TSS · TU</text>`);
  const tuRow = { "+": tuTop + 22, "-": tuTop + 48 };
  for (const t of d.tus) {
    const a = Math.min(t.tss ?? t.start, t.start), b = Math.max(t.tss ?? t.end, t.end);
    if (!vis(a, b)) continue;
    const Y = tuRow[t.strand];
    const X1 = cl(x(a)), X2 = cl(x(b + 1));
    out.push(`<g class="feat${sel("t:" + t.tu)}" data-k="t:${t.tu}">` +
      `<line x1="${X1}" x2="${Math.max(X2, X1 + 2)}" y1="${Y}" y2="${Y}" stroke="${C.tu}" stroke-width="3" stroke-linecap="round"/>` +
      `<rect x="${X1}" y="${Y - 7}" width="${Math.max(4, X2 - X1)}" height="14" fill="transparent"/></g>`);
    if (t.tss != null && showTss && vis(t.tss, t.tss)) {
      const X = x(t.tss), dir = t.strand === "+" ? 1 : -1;
      const up = t.strand === "+" ? -14 : 14;
      out.push(`<g class="feat" data-k="t:${t.tu}"><path d="M${X} ${Y} v${up} h${9 * dir}" stroke="${C.tss}" stroke-width="2" fill="none"/>` +
        `<path d="M${X + 9 * dir} ${Y + up - 4} l${5 * dir} 4 l${-5 * dir} 4 z" fill="${C.tss}"/>` +
        `<rect x="${X - 6}" y="${Y - 18}" width="22" height="36" fill="transparent"/></g>`);
    }
  }
  y = tuTop + 66;

  // ---------- genes (+ strand row, - strand row)
  const gTop = y;
  out.push(`<text class="track-label" x="10" y="${gTop + 20}">Genes</text>`);
  out.push(`<text class="axis" x="${LABEL_W - 8}" y="${gTop + 20}" text-anchor="end" fill="${C.dim}">+</text>`);
  out.push(`<text class="axis" x="${LABEL_W - 8}" y="${gTop + 64}" text-anchor="end" fill="${C.dim}">−</text>`);
  const gRow = { "+": gTop + 6, "-": gTop + 50 };
  const selG = S.selected?.startsWith("g:") ? d.byId.get(S.selected.slice(2)) : null;
  const visGenes = d.genes.filter((g) => vis(g.start, g.end) && g !== selG);
  if (selG && vis(selG.start, selG.end)) visGenes.unshift(selG); // selected label wins
  for (const g of visGenes) {
    const e = d.expr.get(g.id);
    const fill = g.type === "novel" ? C.novel : e ? (e.up === "37C" ? C.c37 : C.c28) : C.gene;
    const X1 = cl(x(g.start)), X2 = cl(x(g.end + 1)), Y = gRow[g.strand];
    out.push(`<g class="feat${sel("g:" + g.id)}" data-k="g:${g.id}">` +
      `<path d="${arrowPath(X1, X2, Y, 18, g.strand)}" fill="${fill}"/>`);
    const w = X2 - X1;
    const full = geneLabel(g);
    // full label "PA14_xxxxx (name)" when it does not collide with a neighbour, else the locus tag alone
    if (g.id.length * CHAR_W < w + 30) {
      for (const lab of g.name ? [full, g.id] : [g.id]) {
        const cx = Math.min(Math.max((X1 + X2) / 2, LABEL_W + (lab.length * CHAR_W) / 2), W - PAD_R - (lab.length * CHAR_W) / 2);
        if (place("g" + g.strand, cx, lab)) { out.push(`<text x="${cx}" y="${Y + 36}" text-anchor="middle">${esc(lab)}</text>`); break; }
      }
    }
    out.push(`</g>`);
  }
  y = gTop + 94;

  // ---------- DNA sequence (only when single bases are wide enough to read)
  const pxPerBp = plotW / span;
  if (TP.meta && pxPerBp >= SEQ_PX) {
    const sTop = y;
    out.push(`<text class="track-label" x="10" y="${sTop + 18}">Sequence</text>`);
    const seq = seqRange(Math.floor(S.start), Math.ceil(S.end));
    if (seq == null) out.push(`<text x="${LABEL_W + 10}" y="${sTop + 18}" fill="${C.dim}">loading…</text>`);
    else {
      const comp = { A: "T", T: "A", G: "C", C: "G" };
      for (let i = 0; i < seq.length; i++) {
        const p = Math.floor(S.start) + i, X = x(p + 0.5);
        if (X < LABEL_W || X > W - PAD_R) continue;
        out.push(`<text x="${X}" y="${sTop + 16}" text-anchor="middle">${seq[i]}</text>` +
          `<text x="${X}" y="${sTop + 36}" text-anchor="middle" fill="${C.dim}">${comp[seq[i]] ?? "N"}</text>`);
      }
      out.push(`<text class="axis" x="${LABEL_W - 8}" y="${sTop + 16}" text-anchor="end" fill="${C.dim}">5′ +</text>` +
        `<text class="axis" x="${LABEL_W - 8}" y="${sTop + 36}" text-anchor="end" fill="${C.dim}">3′ −</text>`);
    }
    y = sTop + 46;
  }

  // ---------- 3' ends at single-nucleotide resolution (GSE173073)
  if (TP.meta) {
    const cm = TP.meta.conditions[TP.cond];
    out.push(`<text class="track-label" x="10" y="${y + 18}">3′ ends</text>` +
      `<text x="${LABEL_W}" y="${y + 18}" fill="${C.dim}">RNA 3′ ends per nucleotide · ${esc(cm.label)}, 37 °C · reads per million (log scale) · GSE173073</text>`);
    const eTop = y + 18, half = 80, mid = eTop + 8 + half, eBot = mid + half;
    out.push(`<rect x="${LABEL_W}" y="${eTop + 8}" width="${plotW}" height="${2 * half}" fill="#202023"/>`);
    if (span > TP_SPAN) {
      out.push(`<text x="${LABEL_W + 12}" y="${mid + 5}" fill="${C.dim}">Zoom in to ${fmt(TP_SPAN / 1000)} kb or less to see RNA 3′ ends at single-nucleotide resolution (${esc(cm.label)}, GSE173073)</text>`);
    } else {
      const frac = (v) => Math.min(1, Math.log10(1 + v) / Math.log10(1 + TP_VMAX));
      for (const t of [10, 100, 1000, 10000]) {
        for (const sg of [-1, 1]) {
          const Y = mid - sg * frac(t) * half;
          out.push(`<line class="grid" x1="${LABEL_W}" x2="${W - PAD_R}" y1="${Y}" y2="${Y}" stroke-dasharray="2 4"/>`);
          out.push(`<text class="axis" x="${LABEL_W - 6}" y="${Y + 5}" text-anchor="end" fill="${C.dim}">${fmt(t)}</text>`);
        }
      }
      // masked rRNA operons
      for (const m of TP.meta.masked) {
        if (!vis(m.start, m.end)) continue;
        const X1 = cl(x(m.start)), X2 = cl(x(m.end + 1));
        out.push(`<rect x="${X1}" y="${eTop + 8}" width="${Math.max(2, X2 - X1)}" height="${2 * half}" fill="url(#hatch)"/>`);
        if (X2 - X1 > 220) out.push(`<text x="${(X1 + X2) / 2}" y="${mid + 5}" text-anchor="middle" fill="${C.dim}">rRNA operon: masked (reads multimap)</text>`);
      }
      const data = tpRange(TP.cond, S.start, S.end);
      if (data == null) out.push(`<text x="${LABEL_W + 12}" y="${mid + 5}" fill="${C.dim}">loading…</text>`);
      else {
        for (const [strand, sg] of [["+", 1], ["-", -1]]) {
          // one bar per base when bases are wide; otherwise the maximum per pixel column
          const cols = new Map();
          for (const [p, v] of data[strand]) {
            const key = pxPerBp >= 2 ? p : Math.floor(x(p));
            const c = cols.get(key);
            if (!c || v > c[1]) cols.set(key, [p, v]);
          }
          const bw = Math.max(1, pxPerBp >= 2 ? pxPerBp * 0.8 : 1.2);
          for (const [p, v] of cols.values()) {
            const X = x(p) + (pxPerBp >= 2 ? pxPerBp * 0.1 : 0), h = Math.max(1, frac(v) * half);
            if (X < LABEL_W || X > W - PAD_R) continue;
            out.push(`<rect x="${X}" y="${sg > 0 ? mid - h : mid}" width="${bw}" height="${h}" fill="${C_TP}"/>`);
            if (v > TP_VMAX) { // capped: small triangle at the end of the bar
              const Yc = sg > 0 ? mid - half : mid + half, cx = X + bw / 2;
              out.push(`<path d="M${cx - 5} ${Yc + sg * 7} L${cx + 5} ${Yc + sg * 7} L${cx} ${Yc} Z" fill="${C.text}"/>`);
            }
          }
        }
      }
      out.push(`<line x1="${LABEL_W}" x2="${W - PAD_R}" y1="${mid}" y2="${mid}" stroke="${C.line}"/>`);
      out.push(`<text class="axis" x="${W - PAD_R - 6}" y="${eTop + 26}" text-anchor="end" fill="${C.dim}">+ strand ↑</text>` +
        `<text class="axis" x="${W - PAD_R - 6}" y="${eBot - 8}" text-anchor="end" fill="${C.dim}">− strand ↓</text>`);
      out.push(`<rect class="feat-tp" data-tp="1" x="${LABEL_W}" y="${eTop + 8}" width="${plotW}" height="${2 * half}" fill="transparent"/>`);
    }
    y = eBot + 10;
  }

  // ---------- sRNAs + LasR sites
  const rTop = y;
  out.push(`<text class="track-label" x="10" y="${rTop + 20}">sRNAs</text>`);
  out.push(`<text class="track-label" x="10" y="${rTop + 96}">LasR sites</text>`);
  const rRow = { "+": rTop + 6, "-": rTop + 40 };
  for (const s of d.srnas) {
    if (!vis(s.start, s.end)) continue;
    const X1 = cl(x(s.start)), X2 = cl(x(s.end + 1)), Y = rRow[s.strand];
    out.push(`<g class="feat${sel("s:" + s.key)}" data-k="s:${s.key}"><path d="${arrowPath(X1, X2, Y, 14, s.strand)}" fill="${C.srna}"/>`);
    const w = X2 - X1;
    if (s.id.length * CHAR_W < w + 40 && place("s" + s.strand, (X1 + X2) / 2, s.id)) out.push(`<text x="${(X1 + X2) / 2}" y="${Y + 30}" text-anchor="middle">${esc(s.id)}</text>`);
    out.push(`</g>`);
  }
  d.lasr.forEach((l, i) => {
    const pos = l.site_start != null ? (l.site_start + l.site_end) / 2 : l.tss;
    if (pos == null || !vis(pos, pos)) return;
    const X = x(pos), Y = rTop + 91;
    out.push(`<g class="feat${sel("l:" + i)}" data-k="l:${i}"><path d="M${X} ${Y - 9} l7 9 l-7 9 l-7 -9 z" fill="${C.lasr}" stroke="#1c1c1e" stroke-width="2"/>` +
      `<rect x="${X - 10}" y="${Y - 12}" width="20" height="24" fill="transparent"/></g>`);
  });
  y = rTop + 110;

  const defs = `<defs><pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
    `<rect width="8" height="8" fill="#26262a"/><line x1="0" y1="0" x2="0" y2="8" stroke="#3a3a3f" stroke-width="3"/></pattern></defs>`;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${y}" height="${y}" role="img" aria-label="Genome tracks ${fmt(S.start)}-${fmt(S.end)}">${defs}${out.join("")}</svg>`;
  $("pos").value = `${fmt(Math.round(S.start))}-${fmt(Math.round(S.end))}`;
}
const sel = (k) => (S.selected === k ? " selected" : "");

function arrowPath(x1, x2, y, h, strand) {
  const w = Math.max(2, x2 - x1);
  const head = Math.min(8, w * 0.5);
  if (strand === "+") return `M${x1} ${y} h${w - head} l${head} ${h / 2} l${-head} ${h / 2} h${-(w - head)} z`;
  return `M${x2} ${y} h${-(w - head)} l${-head} ${h / 2} l${head} ${h / 2} h${w - head} z`;
}
/* bar with a 4px rounded top, flat on the baseline */
function barPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x} ${y + h} V${y + r} Q${x} ${y} ${x + r} ${y} H${x + w - r} Q${x + w} ${y} ${x + w} ${y + r} V${y + h} Z`;
}
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}
function fmtBp(t, step) {
  if (step >= 1e6) return `${t / 1e6} Mb`;
  if (step >= 1000) return `${fmt(t / 1000)} kb`;
  return fmt(t);
}


/* ------------------------------------------------- single-nucleotide chunks */
const chunkIdx = (p) => Math.floor((p - 1) / TP.meta.chunk);
function chunkRange(a, b) {
  const out = [];
  for (let i = Math.max(0, chunkIdx(Math.max(1, a))); i <= Math.min(TP.meta.chunks - 1, chunkIdx(b)); i++) out.push(i);
  return out;
}
function requestChunks(kind, idxs) {
  const store = kind === "tp" ? TP.chunks : TP.seq;
  const missing = idxs.filter((i) => !store.has(i) && !TP.pending.has(kind + i));
  if (!missing.length) return;
  Promise.all(missing.map((i) => {
    TP.pending.add(kind + i);
    const url = kind === "tp" ? `data/threeprime/chunk_${String(i).padStart(4, "0")}.json` : `data/seq/chunk_${String(i).padStart(4, "0")}.txt`;
    return fetch(url).then((r) => (r.ok ? (kind === "tp" ? r.json() : r.text()) : null)).then((v) => {
      store.set(i, kind === "tp" && v ? decodeChunk(v) : v ?? "");
      TP.pending.delete(kind + i);
    });
  })).then(render).catch(() => {});
}
/* chunk tracks are flat lists [delta position, RPM*100, ...] */
function decodeChunk(c) {
  const out = {};
  for (const [k, flat] of Object.entries(c.tracks)) {
    const arr = [];
    let p = c.start;
    for (let i = 0; i < flat.length; i += 2) { p += flat[i]; arr.push([p, flat[i + 1] / 100]); }
    out[k] = arr;
  }
  return out;
}
/* {"+": [[pos, rpm], ...], "-": [...]} for one condition in [a, b], or null while loading */
function tpRange(cond, a, b) {
  const idxs = chunkRange(Math.floor(a), Math.ceil(b));
  if (idxs.some((i) => !TP.chunks.has(i))) { requestChunks("tp", idxs); return null; }
  const res = { "+": [], "-": [] };
  for (const i of idxs) for (const st of ["+", "-"]) {
    for (const pv of TP.chunks.get(i)?.[cond + st] ?? []) if (pv[0] >= a && pv[0] <= b) res[st].push(pv);
  }
  return res;
}
function tpValue(cond, strand, p) {
  const c = TP.chunks.get(chunkIdx(p));
  const pv = c?.[cond + strand]?.find((q) => q[0] === p);
  return pv ? pv[1] : 0;
}
function seqRange(a, b) {
  const idxs = chunkRange(a, b);
  if (idxs.some((i) => !TP.seq.has(i))) { requestChunks("seq", idxs); return null; }
  let s = "";
  for (const i of idxs) s += TP.seq.get(i);
  const first = idxs[0] * TP.meta.chunk + 1;
  return s.slice(a - first, b - first + 1);
}
/* tooltip for the 3' end lane: strongest end within 4 px of the pointer */
function tpTooltip(clientX, clientY, rect, laneRect) {
  const plotW = rect.width - LABEL_W - PAD_R;
  const span = S.end - S.start;
  const bp = S.start + ((clientX - rect.left - LABEL_W) / plotW) * span;
  const tol = Math.max(0.5, (4 / plotW) * span);
  const strand = clientY < laneRect.top + laneRect.height / 2 ? "+" : "-";
  const data = tpRange(TP.cond, bp - tol, bp + tol);
  if (!data || !data[strand].length) return "";
  const [p, v] = data[strand].reduce((m, q) => (q[1] > m[1] ? q : m));
  const others = Object.entries(TP.meta.conditions).map(([k, c]) =>
    `${esc(c.label)}: ${fmtR(tpValue(k, strand, p))}`).join("<br>");
  if (!TP.seq.has(chunkIdx(p))) requestChunks("seq", [chunkIdx(p)]);
  const base = TP.seq.get(chunkIdx(p))?.[p - 1 - chunkIdx(p) * TP.meta.chunk];
  return `<b>3′ end at ${fmt(p)} (${strand} strand)</b>${base ? ` · base ${strand === "+" ? base : ({ A: "T", T: "A", G: "C", C: "G" }[base] ?? "N")}` : ""}<br>` +
    `${esc(TP.meta.conditions[TP.cond].label)}: <b>${fmtR(v)} RPM</b><br><span style="color:${C.dim}">${others}</span><br>` +
    `<span style="color:${C.dim}">GSE173073 · mean of replicates</span>`;
}

/* --------------------------------------------------------------- navigate */
function setView(a, b, push = true) {
  const L = S.data.length;
  let span = Math.min(L, Math.max(MIN_SPAN, b - a));
  a = Math.max(1, Math.min(a, L - span));
  S.start = a; S.end = a + span;
  render();
  if (push) history.replaceState(null, "", S.selected?.startsWith("g:") ? `#gene=${S.selected.slice(2)}` : `#pos=${Math.round(S.start)}-${Math.round(S.end)}`);
}
function zoom(f, center = (S.start + S.end) / 2) {
  const span = (S.end - S.start) * f;
  const frac = (center - S.start) / (S.end - S.start);
  setView(center - span * frac, center + span * (1 - frac));
}
function pan(frac) { const s = (S.end - S.start) * frac; setView(S.start + s, S.end + s); }

function goToGene(id) {
  const g = S.data.byId.get(id);
  if (!g) return false;
  const t = S.data.tuOf.get(id);
  const a = Math.min(g.start, t?.tss ?? g.start, t?.start ?? g.start);
  const b = Math.max(g.end, t?.end ?? g.end);
  const pad = Math.max(3000, (b - a) * 1.5);
  S.selected = `g:${id}`;
  setView(a - pad, b + pad);
  showDetails(S.selected);
  return true;
}
function goToKey(k) {
  const [type, id] = splitKey(k);
  if (type === "g") return goToGene(id);
  let a, b;
  if (type === "s") { const s = S.data.srnas[+id]; a = s.start; b = s.end; }
  if (type === "l") { const l = S.data.lasr[+id]; a = b = l.site_start ?? l.tss; }
  if (type === "t") { const t = S.data.tus.find((u) => u.tu === +id); a = Math.min(t.tss ?? t.start, t.start); b = t.end; }
  S.selected = k;
  setView(a - 3000, b + 3000);
  showDetails(k);
  return true;
}
const splitKey = (k) => [k.slice(0, 1), k.slice(2)];

/* ---------------------------------------------------------------- details */
function showDetails(k) {
  const d = S.data, box = $("details");
  if (!k) return;
  const [type, id] = splitKey(k);
  let h = "";
  if (type === "g") {
    const g = d.byId.get(id), e = d.expr.get(id), t = d.tuOf.get(id), n = d.novel.get(id);
    h += `<h2>${esc(g.id)}${g.name ? ` <span style="font-weight:normal">(${esc(g.name)})</span>` : ""}</h2>`;
    h += `<dl><dt>Product</dt><dd>${esc(g.product ?? "–")}</dd>` +
      `<dt>PAO1 homolog</dt><dd>${esc(g.pao1 ?? "none listed")}</dd>` +
      `<dt>Position</dt><dd>${fmt(g.start)}–${fmt(g.end)} (${g.strand})</dd>` +
      `<dt>Length</dt><dd>${fmt(g.end - g.start + 1)} nt</dd>` +
      `<dt>Type</dt><dd>${g.type === "novel" ? "Novel ORF (Table S5)" : esc(g.type)}</dd>` +
      (n ? `<dt>Homolog</dt><dd>${esc(n.homolog ?? "–")}</dd><dt>TSS</dt><dd>${fmt(n.tss)}</dd>` : "") + `</dl>`;
    h += `<h3>Expression, 28 °C vs 37 °C</h3>`;
    if (e) {
      const cls = e.up === "37C" ? "p37" : "p28";
      h += `<p>Higher at <span class="pill ${cls}">${e.up === "37C" ? "37 °C" : "28 °C"}</span>, fold change ${e.fold?.toFixed(2)}</p>`;
      h += miniBars([["Rep 1 · 28 °C", e.r1_28, C.c28], ["Rep 2 · 28 °C", e.r2_28, C.c28],
        ["Rep 1 · 37 °C", e.r1_37, C.c37], ["Rep 2 · 37 °C", e.r2_37, C.c37]]);
      h += `<dl><dt>Bonferroni p</dt><dd>rep 1: ${sci(e.bonf1)} · rep 2: ${sci(e.bonf2)}</dd>` +
        `<dt>Antisense in locus</dt><dd>${esc(e.antisense ?? "–")}</dd></dl>`;
    } else {
      h += `<p>Not in Table S2: the paper reports no significant temperature change for this gene.</p>`;
    }
    h += tuBlock(t, g.id);
    const ls = d.lasr.map((l, i) => [l, i]).filter(([l]) => l.pa14 === id);
    if (ls.length) h += `<h3>LasR binding site</h3>` + ls.map(([l, i]) => `<button class="link" data-k="l:${i}">${esc(l.sequence ?? "site")}</button> (${esc(l.validated ? "validated: " + l.method : "not validated")})`).join("<br>");
  } else if (type === "s") {
    const s = d.srnas[+id];
    h += `<h2>${esc(s.id)}</h2><dl><dt>Type</dt><dd>sRNA (Table S6)</dd>` +
      `<dt>Position</dt><dd>${fmt(s.start)}–${fmt(s.end)} (${s.strand})</dd><dt>Length</dt><dd>${fmt(s.length)} nt</dd>` +
      `<dt>Terminator</dt><dd>${esc(s.terminator ?? "–")}</dd><dt>Conservation</dt><dd>${esc(s.conservation ?? "–")}</dd>` +
      `<dt>Putative ORF</dt><dd>${esc(s.orf ?? "–")}</dd>` + (s.comment ? `<dt>Comment</dt><dd>${esc(s.comment)}</dd>` : "") +
      `<dt>Described in</dt><dd>${esc(s.described ?? "–")}</dd></dl>`;
    h += `<h3>Expression (RPKM)</h3>` + miniBars([["28 °C", s.rpkm28, C.c28], ["37 °C", s.rpkm37, C.c37]]);
  } else if (type === "l") {
    const l = d.lasr[+id], g = d.byId.get(l.pa14);
    h += `<h2>LasR binding site</h2><dl><dt>Gene</dt><dd><button class="link" data-k="g:${esc(l.pa14)}">${esc(g ? geneLabel(g) : l.pa14)}</button></dd>` +
      `<dt>PAO1</dt><dd>${esc(l.pao1 ?? "–")}</dd><dt>TSS</dt><dd>${fmt(l.tss)}</dd>` +
      `<dt>Site vs TSS</dt><dd>${l.start_rel ?? "ND"} to ${l.end_rel ?? "ND"} nt</dd>` +
      `<dt>Sequence</dt><dd>${esc(l.sequence ?? "ND")}</dd><dt>Validated</dt><dd>${esc(l.validated ?? "–")} ${l.method ? "· " + esc(l.method) : ""}</dd>` +
      `<dt>Validated in</dt><dd>${esc(l.validated_in ?? "–")}</dd><dt>First described</dt><dd>${esc(l.described ?? "–")}</dd>` +
      (l.comment ? `<dt>Comment</dt><dd>${esc(l.comment)}</dd>` : "") + `</dl>`;
  } else if (type === "t") {
    const t = d.tus.find((u) => u.tu === +id);
    h += `<h2>Transcription unit ${t.tu}</h2>` + tuBlock(t, null, true);
  }
  box.innerHTML = h;
}
function tuBlock(t, current, open) {
  if (!t) return `<h3>Transcription unit</h3><p>Not assigned to a TU in Table S3.</p>`;
  const genes = t.genes.map((g) => {
    const gg = S.data.byId.get(g);
    const lab = esc(gg ? geneLabel(gg) : g);
    return g === current ? `<b>${lab}</b>` : `<button class="link" data-k="g:${esc(g)}">${lab}</button>`;
  }).join(", ");
  return `${open ? "" : `<h3>Transcription unit ${t.tu} (Table S3)</h3>`}<dl>` +
    `<dt>Genes</dt><dd>${t.genes.length}: ${genes}</dd><dt>Strand</dt><dd>${t.strand}</dd>` +
    `<dt>TSS</dt><dd>${t.tss != null ? fmt(t.tss) : "not mapped"}</dd>` +
    `<dt>5′ UTR</dt><dd>${t.utr != null ? fmt(t.utr) + " nt" : "–"}</dd>` +
    `<dt>ORFs</dt><dd>${fmt(t.start)}–${fmt(t.end)}</dd>` + (t.comment ? `<dt>Comment</dt><dd>${esc(t.comment)}</dd>` : "") + `</dl>`;
}
function miniBars(items) {
  const mx = Math.max(1, ...items.map((i) => i[1] ?? 0));
  return `<div class="mini">` + items.map(([lab, v, c]) =>
    `<div class="row"><span>${lab}</span><div class="bar" style="width:${Math.max(1, ((v ?? 0) / mx) * 100)}%;background:${c}"></div><span class="val">${fmtR(v)}</span></div>`).join("") + `</div>`;
}
const sci = (v) => (v == null ? "–" : v === 0 ? "0 (as reported)" : v < 0.001 ? v.toExponential(1) : v.toFixed(3));

/* ---------------------------------------------------------------- tooltip */
function tooltipFor(k) {
  const d = S.data, [type, id] = splitKey(k);
  if (type === "g") {
    const g = d.byId.get(id), e = d.expr.get(id);
    return `<b>${esc(geneLabel(g))}</b><br>${esc(g.product ?? "")}<br>${fmt(g.start)}–${fmt(g.end)} (${g.strand})` +
      (g.pao1 ? ` · PAO1 ${esc(g.pao1)}` : "") +
      (e ? `<br>Mean RPKM 28 °C ${fmtR(e.m28)} · 37 °C ${fmtR(e.m37)}<br>Higher at ${e.up === "37C" ? "37" : "28"} °C (×${e.fold?.toFixed(2)})` : "");
  }
  if (type === "s") { const s = d.srnas[+id]; return `<b>${esc(s.id)}</b> sRNA<br>${fmt(s.start)}–${fmt(s.end)} (${s.strand})<br>RPKM 28 °C ${fmtR(s.rpkm28)} · 37 °C ${fmtR(s.rpkm37)}`; }
  if (type === "l") { const l = d.lasr[+id]; return `<b>LasR site</b> · ${esc(l.pa14)}<br>${esc(l.sequence ?? "sequence ND")}`; }
  if (type === "t") {
    const t = d.tus.find((u) => u.tu === +id);
    return `<b>TU ${t.tu}</b> (${t.strand}) · ${t.genes.length} gene${t.genes.length > 1 ? "s" : ""}<br>TSS ${t.tss != null ? fmt(t.tss) : "not mapped"}${t.utr != null ? ` · 5′ UTR ${t.utr} nt` : ""}`;
  }
  return "";
}

/* ----------------------------------------------------------------- search */
function buildIndex() {
  const idx = [];
  for (const g of S.data.genes) {
    idx.push({ k: `g:${g.id}`, main: geneLabel(g), sub: `${g.product ?? ""}${g.pao1 ? " · PAO1 " + g.pao1 : ""}`,
      terms: [g.id, g.name, g.pao1, g.product].filter(Boolean).map((s) => s.toLowerCase()) });
  }
  for (const s of S.data.srnas) idx.push({ k: `s:${s.key}`, main: s.id, sub: `sRNA · ${fmt(s.start)}–${fmt(s.end)}`, terms: [s.id.toLowerCase()] });
  S.index = idx;
}
function searchItems(q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const exact = [], starts = [], has = [];
  for (const it of S.index) {
    if (it.terms.some((t) => t === q)) exact.push(it);
    else if (it.terms.slice(0, 3).some((t) => t.startsWith(q))) starts.push(it);
    else if (q.length > 2 && it.terms.some((t) => t.includes(q))) has.push(it);
    if (exact.length + starts.length > 40) break;
  }
  return [...exact, ...starts, ...has].slice(0, 25);
}
let sugg = [], suggI = -1;
function showSuggestions(items) {
  sugg = items; suggI = -1;
  const ul = $("suggestions");
  ul.hidden = !items.length;
  ul.innerHTML = items.map((it, i) => `<li role="option" data-i="${i}">${esc(it.main)}<br><span class="sub">${esc(it.sub)}</span></li>`).join("");
}
function choose(it) { $("suggestions").hidden = true; $("search").value = it.main; goToKey(it.k); }

/* ----------------------------------------------------------------- tables */
const TABLES = {
  s2: {
    cols: [["Locus", "id"], ["Name", "name"], ["Product", "product", "wrap"], ["PAO1", "pao1"], ["Higher at", "upLab"],
      ["Fold change", "fold", "num"], ["Mean RPKM 28 °C", "m28", "num"], ["Mean RPKM 37 °C", "m37", "num"], ["Antisense", "antisense"]],
    rows: () => [...S.data.expr.entries()].map(([id, e]) => { const g = S.data.byId.get(id);
      return { k: `g:${id}`, id, name: g.name ?? "", product: g.product ?? "", pao1: g.pao1 ?? "", up: e.up,
        upLab: e.up === "37C" ? "37 °C" : "28 °C", fold: e.fold, m28: e.m28, m37: e.m37, antisense: e.antisense ?? "" }; }),
  },
  s6: {
    cols: [["sRNA", "id"], ["Start", "start", "num"], ["End", "end", "num"], ["Strand", "strand"], ["Length", "length", "num"],
      ["RPKM 28 °C", "rpkm28", "num"], ["RPKM 37 °C", "rpkm37", "num"], ["Higher at", "upLab"], ["Terminator", "terminator"], ["Conservation", "conservation", "wrap"]],
    rows: () => S.data.srnas.map((s) => ({ ...s, k: `s:${s.key}`, up: (s.rpkm37 ?? 0) > (s.rpkm28 ?? 0) ? "37C" : "28C",
      upLab: (s.rpkm37 ?? 0) > (s.rpkm28 ?? 0) ? "37 °C" : "28 °C" })),
  },
  s4: {
    cols: [["Gene", "gene"], ["PAO1", "pao1"], ["TSS", "tss", "num"], ["Site vs TSS", "rel"], ["Sequence", "sequence"],
      ["Validated", "validated"], ["Method", "method", "wrap"], ["First described", "described"]],
    rows: () => S.data.lasr.map((l, i) => { const g = S.data.byId.get(l.pa14);
      return { ...l, k: `l:${i}`, gene: g ? geneLabel(g) : l.pa14, rel: l.start_rel != null ? `${l.start_rel} to ${l.end_rel}` : "ND" }; }),
  },
};
function renderTable() {
  const T = TABLES[S.tab];
  let rs = T.rows();
  const f = $("filter").value;
  $("filter").parentElement.hidden = S.tab === "s4";
  if (f !== "all" && S.tab !== "s4") rs = rs.filter((r) => r.up === f);
  if (S.sort) {
    const [key, dir] = S.sort;
    rs.sort((a, b) => { const x = a[key], y = b[key];
      return (typeof x === "number" || typeof y === "number" ? (x ?? -Infinity) - (y ?? -Infinity) : String(x ?? "").localeCompare(String(y ?? ""))) * dir; });
  }
  $("table-count").textContent = `${rs.length} rows · click a row to show it in the browser`;
  const head = `<thead><tr>${T.cols.map(([l, k, c]) => `<th class="${c ?? ""}" data-sort="${k}">${l}${S.sort?.[0] === k ? (S.sort[1] > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>`;
  const body = rs.map((r) => `<tr data-k="${esc(r.k)}">${T.cols.map(([, k, c]) => {
    const v = r[k];
    return `<td class="${c ?? ""}">${typeof v === "number" && !["start", "end", "tss", "length"].includes(k) ? fmtR(v) : typeof v === "number" ? fmt(v) : esc(v ?? "")}</td>`;
  }).join("")}</tr>`).join("");
  $("table").innerHTML = head + `<tbody>${body}</tbody>`;
}

/* ----------------------------------------------------------------- events */
function wire() {
  const viewer = $("viewer"), tip = $("tooltip");
  document.querySelector(".controls").addEventListener("click", (ev) => {
    const a = ev.target.closest("button[data-act]")?.dataset.act;
    ({ left2: () => pan(-0.9), left: () => pan(-0.3), right: () => pan(0.3), right2: () => pan(0.9),
      zoomin: () => zoom(0.5), zoomout: () => zoom(2) })[a]?.();
  });
  $("pos-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const n = $("pos").value.replace(/,/g, "").match(/\d+/g)?.map(Number) ?? [];
    if (n.length >= 2) setView(Math.min(n[0], n[1]), Math.max(n[0], n[1]));
    else if (n.length === 1) setView(n[0] - 5000, n[0] + 5000);
  });

  // drag to pan, wheel to zoom
  let drag = null;
  viewer.addEventListener("pointerdown", (ev) => {
    drag = { x: ev.clientX, s: S.start, e: S.end, moved: false };
    viewer.setPointerCapture(ev.pointerId);
  });
  viewer.addEventListener("pointermove", (ev) => {
    if (drag) {
      const dx = ev.clientX - drag.x;
      if (Math.abs(dx) > 3) { drag.moved = true; viewer.classList.add("dragging"); tip.hidden = true; }
      if (drag.moved) {
        const bpPerPx = (drag.e - drag.s) / (viewer.clientWidth - LABEL_W - PAD_R);
        setView(drag.s - dx * bpPerPx, drag.e - dx * bpPerPx, false);
      }
      return;
    }
    let html = "";
    if (ev.target.dataset?.tp) {
      html = tpTooltip(ev.clientX, ev.clientY, viewer.getBoundingClientRect(), ev.target.getBoundingClientRect());
    } else {
      const k = ev.target.closest(".feat")?.dataset.k;
      if (k) html = tooltipFor(k);
    }
    if (!html) { tip.hidden = true; return; }
    tip.innerHTML = html;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(ev.clientX + 14, window.innerWidth - r.width - 8)}px`;
    tip.style.top = `${Math.min(ev.clientY + 14, window.innerHeight - r.height - 8)}px`;
  });
  viewer.addEventListener("pointerup", (ev) => {
    const wasDrag = drag?.moved;
    drag = null; viewer.classList.remove("dragging");
    if (wasDrag) { setView(S.start, S.end); return; }
    const k = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".feat")?.dataset.k;
    if (k) { S.selected = k; render(); showDetails(k);
      history.replaceState(null, "", k.startsWith("g:") ? `#gene=${k.slice(2)}` : location.hash); }
  });
  viewer.addEventListener("pointerleave", () => { tip.hidden = true; });
  viewer.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    const rect = viewer.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (ev.clientX - rect.left - LABEL_W) / (rect.width - LABEL_W - PAD_R)));
    zoom(ev.deltaY > 0 ? 1.25 : 0.8, S.start + frac * (S.end - S.start));
  }, { passive: false });

  // links inside the details panel
  $("details").addEventListener("click", (ev) => { const k = ev.target.closest("[data-k]")?.dataset.k; if (k) goToKey(k); });

  // search
  const input = $("search");
  input.addEventListener("input", () => showSuggestions(searchItems(input.value)));
  input.addEventListener("keydown", (ev) => {
    if (!sugg.length) return;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      suggI = (suggI + (ev.key === "ArrowDown" ? 1 : -1) + sugg.length) % sugg.length;
      [...$("suggestions").children].forEach((li, i) => li.setAttribute("aria-selected", i === suggI));
    } else if (ev.key === "Escape") $("suggestions").hidden = true;
  });
  $("search-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const items = sugg.length ? sugg : searchItems(input.value);
    if (items.length) choose(items[Math.max(0, suggI)]);
  });
  $("suggestions").addEventListener("mousedown", (ev) => { const li = ev.target.closest("li"); if (li) choose(sugg[+li.dataset.i]); });
  input.addEventListener("blur", () => setTimeout(() => ($("suggestions").hidden = true), 150));

  // tables
  document.querySelector(".tabs").addEventListener("click", (ev) => {
    const b = ev.target.closest(".tab"); if (!b) return;
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === b));
    S.tab = b.dataset.tab; S.sort = null; renderTable();
  });
  $("filter").addEventListener("change", renderTable);
  $("table").addEventListener("click", (ev) => {
    const th = ev.target.closest("th");
    if (th) { const k = th.dataset.sort; S.sort = [k, S.sort?.[0] === k ? -S.sort[1] : 1]; renderTable(); return; }
    const tr = ev.target.closest("tr[data-k]");
    if (tr) { goToKey(tr.dataset.k); window.scrollTo({ top: 0, behavior: "smooth" }); }
  });

  let rt; window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(render, 100); });
}

function fromHash() {
  const h = decodeURIComponent(location.hash.slice(1));
  const g = h.match(/^gene=(.+)$/);
  if (g && goToGene(g[1])) return;
  const p = h.match(/^pos=(\d+)-(\d+)$/);
  if (p) return setView(+p[1], +p[2], false);
  goToGene("PA14_00560"); // exoT, a T3SS gene higher at 37 °C, as the start page
}

async function loadTP() {
  try {
    const r = await fetch("data/threeprime/meta.json");
    if (!r.ok) return;
    TP.meta = await r.json();
    const selEl = $("tp-cond");
    selEl.innerHTML = Object.entries(TP.meta.conditions).map(([k, c]) =>
      `<option value="${k}">${esc(c.label)} (${c.replicates} reps)</option>`).join("");
    selEl.value = TP.cond;
    selEl.addEventListener("change", () => { TP.cond = selEl.value; render(); });
    selEl.parentElement.hidden = false;
    render();
  } catch { /* the browser works without the 3' end track */ }
}

load().then((d) => {
  S.data = d;
  loadTP();
  buildIndex();
  wire();
  fromHash();
  renderTable();
}).catch((err) => {
  $("viewer").innerHTML = `<p style="padding:16px">${esc(err.message)}. Serve this folder with a web server ` +
    `(for example <code>python3 -m http.server</code>) instead of opening the file directly.</p>`;
});
