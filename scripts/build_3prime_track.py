#!/usr/bin/env python3
"""Build the single-nucleotide 3'-end track (GSE173073) and the genome sequence for the browser.

Data: Konikkat et al. 2021, PLoS Genet 17:e1009634, GEO GSE173073. 3'-end RNA-seq of PA14
at 37 °C: planktonic and biofilm, each untreated and with azithromycin, 3 replicates each.
The files give, for every nucleotide and strand, how many RNA 3' ends map there (bedGraph).

Steps
1. Coordinate liftover. GSE173073 is mapped to the Cooper lab's own PA14 isolate, whose genome
   is 87 bp shorter than the reference (CP000438.1) used by the browser. We build a direct
   sequence map: unique 25-mers sampled every 50 bp along the Cooper genome are located in the
   reference. Each position is moved by the offset of the surrounding anchors. Positions with
   no anchor within 200 bp (repeats) are dropped.
2. Masking. All four rRNA operons are masked: their copies are nearly identical, so reads there
   were assigned to a copy at random by the aligner and do not measure any one locus.
3. Normalization. Each sample is scaled to reads per million (RPM). The total excludes the masked
   rRNA and all tRNA genes (+10 bp): tRNA 3' ends hold ~40% of all reads and would otherwise push
   every other signal down. tRNA signal is still shown. GSM5259356 (biofilm + azithromycin, replicate 2) is excluded: it has 5-7x
   less signal than the other 11 samples.
4. Each condition is the mean of its replicates, per nucleotide and strand.
5. Export in 25 kb chunks, so the browser loads only the region on screen:
     browser/data/threeprime/meta.json and chunk_NNNN.json
     browser/data/seq/chunk_NNNN.txt   (reference sequence, for the base-level view)

Run from the repository root:  python3 scripts/build_3prime_track.py
"""

from __future__ import annotations

import bisect
import collections
import gzip
import json
import re
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
IN = REPO / "data" / "gse173073"
REF_FASTA = REPO / "data" / "annotation" / "CP000438.1.fasta"
GENES_JSON = REPO / "browser" / "data" / "browser_data.json"
OUT = REPO / "browser" / "data" / "threeprime"
SEQ_OUT = REPO / "browser" / "data" / "seq"

GEO = "https://ftp.ncbi.nlm.nih.gov/geo"
COOPER_GFF = "GSE173073_CooperLap-UCBPP-PA14-genome.gff3.gz"
REF_URL = ("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi"
           "?db=nuccore&id=CP000438.1&rettype=fasta&retmode=text")

CHUNK = 25_000      # bp per output file
K = 25              # k-mer length for the liftover
STEP = 50           # sample a k-mer every STEP bp
MAX_GAP = 200       # no anchor within this distance -> position cannot be lifted

CONDITIONS = {      # id: (label, samples)
    "Pl_U":  ("Planktonic", ["GSM5259364_PA_Pl_U1", "GSM5259365_PA_Pl_U2", "GSM5259366_PA_Pl_U3"]),
    "Pl_AZ": ("Planktonic + azithromycin", ["GSM5259361_PA_Pl_AZ1", "GSM5259362_PA_Pl_AZ2", "GSM5259363_PA_Pl_AZ3"]),
    "BF_U":  ("Biofilm", ["GSM5259358_PA_BF_U1", "GSM5259359_PA_BF_U2", "GSM5259360_PA_BF_U3"]),
    "BF_AZ": ("Biofilm + azithromycin", ["GSM5259355_PA_BF_AZ1", "GSM5259357_PA_BF_AZ3"]),  # AZ2 excluded
}


def fetch(url: str, path: Path):
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        print(f"downloading {url}")
        with urllib.request.urlopen(url, timeout=300) as r:
            path.write_bytes(r.read())


def ensure_inputs():
    fetch(REF_URL, REF_FASTA)
    fetch(f"{GEO}/series/GSE173nnn/GSE173073/suppl/{COOPER_GFF}", IN / COOPER_GFF)
    for _, samples in CONDITIONS.values():
        for s in samples:
            gsm = s.split("_")[0]
            for st in ("Pos", "Neg"):
                name = f"{s}_{st}.bedGraph.gz"
                fetch(f"{GEO}/samples/{gsm[:7]}nnn/{gsm}/suppl/{name}", IN / name)


def read_fasta(path: Path, opener=open) -> str:
    return "".join(l.strip() for l in opener(path, "rt") if not l.startswith(">")).upper()


def cooper_genome() -> str:
    seq, on = [], False
    with gzip.open(IN / COOPER_GFF, "rt") as f:
        for line in f:
            if line.startswith("##FASTA"):
                on = True
            elif on and not line.startswith(">"):
                seq.append(line.strip())
    return "".join(seq).upper()


# ----------------------------------------------------------------------------------- liftover
def build_liftover(coo: str, ref: str):
    """Anchors (cooper_pos, offset) from unique k-mers; returns sorted lists."""
    counts = collections.Counter(ref[i:i + K] for i in range(len(ref) - K + 1))
    where = {}
    for i in range(len(ref) - K + 1):
        k = ref[i:i + K]
        if counts[k] == 1:
            where[k] = i
    del counts
    pts = []
    for i in range(0, len(coo) - K, STEP):
        j = where.get(coo[i:i + K])
        if j is not None:
            pts.append((i + 1, j - i))          # 1-based cooper position, offset to reference
    # keep anchors whose offset agrees with a neighbour (drops stray off-diagonal hits)
    good = [p for n, p in enumerate(pts)
            if (n > 0 and pts[n - 1][1] == p[1]) or (n + 1 < len(pts) and pts[n + 1][1] == p[1])]
    print(f"liftover: {len(good):,} anchors from {len(pts):,} unique k-mer hits")
    return [c for c, _ in good], [o for _, o in good]


def make_lift(A, O):
    def lift(x: int):
        i = bisect.bisect_right(A, x) - 1
        left = (A[i], O[i]) if i >= 0 else None
        right = (A[i + 1], O[i + 1]) if i + 1 < len(A) else None
        cands = [a for a in (left, right) if a and abs(a[0] - x) <= MAX_GAP]
        if not cands:
            return None
        if left and right and left[1] == right[1] and left in cands:
            return x + left[1]
        return x + min(cands, key=lambda a: abs(a[0] - x))[1]
    return lift


# ------------------------------------------------------------------------------------ masking
def rrna_operons(genes):
    """Reference intervals of rRNA operons (rRNA genes within 7 kb, plus the tRNAs between)."""
    # only true ribosomal RNAs (the annotation also labels the sRNA RsmY as "rRNA")
    rr = sorted((g[2], g[3]) for g in genes if g[7] == "rRNA" and "ribosomal" in (g[5] or ""))
    ops = []
    for s, e in rr:
        if ops and s - ops[-1][1] < 7000:
            ops[-1][1] = max(ops[-1][1], e)
        else:
            ops.append([s, e])
    return [(s - 50, e + 50) for s, e in ops]


def main():
    ensure_inputs()
    ref = read_fasta(REF_FASTA)
    coo = cooper_genome()
    print(f"reference {len(ref):,} bp, Cooper genome {len(coo):,} bp")
    lift = make_lift(*build_liftover(coo, ref))

    genes = json.loads(GENES_JSON.read_text())["genes"]["rows"]
    masked = rrna_operons(genes)
    print("masked rRNA operons:", [(f"{a:,}", f"{b:,}") for a, b in masked])

    def is_masked(p):
        return any(a <= p <= b for a, b in masked)

    trna = sorted((g[2] - 10, g[3] + 10) for g in genes if g[7] == "tRNA")
    trna_starts = [a for a, _ in trna]

    def in_trna(p):
        i = bisect.bisect_right(trna_starts, p) - 1
        return i >= 0 and p <= trna[i][1]

    # ---- load, lift, mask, normalize every sample
    cond_tracks = {}
    stats = []
    for cid, (label, samples) in CONDITIONS.items():
        sums = {"+": collections.defaultdict(float), "-": collections.defaultdict(float)}
        for s in samples:
            raw = {"+": collections.defaultdict(float), "-": collections.defaultdict(float)}
            dropped = 0
            for st, sym in (("Pos", "+"), ("Neg", "-")):
                with gzip.open(IN / f"{s}_{st}.bedGraph.gz", "rt") as f:
                    for line in f:
                        _, a, b, v = line.split()
                        v = float(v)
                        for x in range(int(a) + 1, int(b) + 1):   # bedGraph is 0-based, end-exclusive
                            y = lift(x)
                            if y is None or is_masked(y):
                                dropped += v
                                continue
                            raw[sym][y] += v
            total = sum(v for sym in "+-" for p, v in raw[sym].items() if not in_trna(p))
            trna_ends = sum(v for sym in "+-" for p, v in raw[sym].items() if in_trna(p))
            stats.append({"sample": s, "condition": cid, "norm_total": round(total),
                          "trna_ends": round(trna_ends), "dropped_masked_or_unmapped": round(dropped)})
            for sym in "+-":
                for p, v in raw[sym].items():
                    sums[sym][p] += v / total * 1e6
        n = len(samples)
        cond_tracks[cid] = {sym: {p: v / n for p, v in sums[sym].items()} for sym in "+-"}
        print(f"{cid}: {n} replicates, {len(cond_tracks[cid]['+']):,} (+) and "
              f"{len(cond_tracks[cid]['-']):,} (-) positions")

    # ---- export chunks: per track a flat list [delta_pos, value*100, ...]
    OUT.mkdir(parents=True, exist_ok=True)
    SEQ_OUT.mkdir(parents=True, exist_ok=True)
    for old in list(OUT.glob("chunk_*.json")) + list(SEQ_OUT.glob("chunk_*.txt")):
        old.unlink()
    n_chunks = (len(ref) + CHUNK - 1) // CHUNK
    vmax = {cid: 0.0 for cid in CONDITIONS}
    for c in range(n_chunks):
        lo, hi = c * CHUNK + 1, min(len(ref), (c + 1) * CHUNK)
        out = {"start": lo, "tracks": {}}
        for cid, tr in cond_tracks.items():
            for sym in "+-":
                pts = sorted((p, v) for p, v in tr[sym].items() if lo <= p <= hi)
                flat, prev = [], lo
                for p, v in pts:
                    iv = round(v * 100)
                    if iv < 1:
                        continue
                    flat += [p - prev, iv]
                    prev = p
                    vmax[cid] = max(vmax[cid], v)
                out["tracks"][f"{cid}{sym}"] = flat
        (OUT / f"chunk_{c:04d}.json").write_text(json.dumps(out, separators=(",", ":")))
        (SEQ_OUT / f"chunk_{c:04d}.txt").write_text(ref[lo - 1:hi])

    meta = {
        "source": "Konikkat et al. 2021, PLoS Genet 17:e1009634, GEO GSE173073",
        "doi": "10.1371/journal.pgen.1009634",
        "note": ("3'-end RNA-seq, 37 °C. Mapped by the authors to the Cooper lab PA14 isolate and lifted to "
                 "CP000438.1 with a direct sequence map (99.78% of test points exact). rRNA operons masked."),
        "chunk": CHUNK, "chunks": n_chunks, "length": len(ref), "units": "RPM (per million 3' ends outside tRNA and rRNA), mean of replicates",
        "conditions": {cid: {"label": lab, "replicates": len(s), "max": round(vmax[cid], 2)}
                       for cid, (lab, s) in CONDITIONS.items()},
        "masked": [{"start": a, "end": b, "reason": "rRNA operon (multimapping reads)"} for a, b in masked],
        "samples": stats,
    }
    (OUT / "meta.json").write_text(json.dumps(meta, indent=1))
    size = sum(f.stat().st_size for f in OUT.glob("*.json")) / 1e6
    seq_size = sum(f.stat().st_size for f in SEQ_OUT.glob("*.txt")) / 1e6
    print(f"wrote {n_chunks} chunks: 3' ends {size:.1f} MB, sequence {seq_size:.1f} MB")


if __name__ == "__main__":
    main()
