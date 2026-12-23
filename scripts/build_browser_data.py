#!/usr/bin/env python3
"""Build the data file for the PA14 transcriptome browser prototype.

Reads the Wurtzel et al. 2012 supplementary tables (S2-S6) and the original
PA14 GenBank annotation (CP000438.1, same coordinates as the paper), and
writes one JSON file the static web page loads:

    browser/data/browser_data.json

Run from the repository root:

    python3 scripts/build_browser_data.py

The annotation is downloaded once from NCBI and cached in data/annotation/.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import urllib.request
import warnings
from pathlib import Path

import pandas as pd

warnings.filterwarnings("ignore", category=UserWarning, module="openpyxl")

REPO = Path(__file__).resolve().parent.parent
DEFAULT_TABLES = REPO / "Wurtzel et al 2012 data "  # folder name ends with a space
ANNOTATION = REPO / "data" / "annotation" / "CP000438.1.ft"
ANNOTATION_URL = (
    "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi"
    "?db=nuccore&id=CP000438.1&rettype=ft&retmode=text"
)
OUT = REPO / "browser" / "data" / "browser_data.json"
GENOME_LENGTH = 6537648  # PA14, CP000438.1 / NC_008463.1
PAO1_TAG = re.compile(r"^PA\d{4}(\.\d)?$")


def clean(v):
    """Convert pandas/numpy values to plain JSON values (NaN -> None)."""
    if v is None:
        return None
    if isinstance(v, float):
        if math.isnan(v):
            return None
        return round(v, 3)
    if hasattr(v, "item"):  # numpy scalar
        return clean(v.item())
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


def to_int(v):
    v = clean(v)
    if v is None:
        return None
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


# --------------------------------------------------------------------------
# Annotation (gene coordinates, short gene names, products)
# --------------------------------------------------------------------------
def load_annotation(path: Path) -> list[dict]:
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading PA14 annotation from NCBI -> {path}")
        with urllib.request.urlopen(ANNOTATION_URL, timeout=120) as r:
            path.write_bytes(r.read())

    genes: dict[str, dict] = {}
    order: list[str] = []
    current = None  # the gene record that the current feature belongs to
    feature = None  # 'gene', 'CDS', 'tRNA', ...
    for line in path.read_text().splitlines():
        if line.startswith(">"):
            continue
        parts = line.split("\t")
        if parts[0]:  # new feature: start, end, type
            a, b = int(parts[0].lstrip("<>")), int(parts[1].lstrip("<>"))
            feature = parts[2] if len(parts) > 2 else feature
            if feature == "gene":
                current = {
                    "start": min(a, b),
                    "end": max(a, b),
                    "strand": "+" if a <= b else "-",
                    "type": "gene",
                }
            elif current is not None and feature in ("CDS", "tRNA", "rRNA", "ncRNA"):
                current["type"] = feature
            continue
        if len(parts) < 5 or current is None:
            continue
        key, value = parts[3], parts[4]
        if feature == "gene":
            if key == "locus_tag":
                current["id"] = value
                if value not in genes:
                    genes[value] = current
                    order.append(value)
            elif key == "gene":
                current["name"] = value
            elif key == "note":
                m = re.search(r"PAO1 locus (PA\d{4})", value)
                if m:
                    current["pao1_note"] = m.group(1)
        elif key == "product" and "product" not in current:
            current["product"] = value
    return [genes[k] for k in order]


# --------------------------------------------------------------------------
# Supplementary tables
# --------------------------------------------------------------------------
def load_tables(folder: Path) -> dict:
    s2 = pd.read_excel(folder / "Table_S2.xlsx", header=1)
    s3 = pd.read_excel(folder / "Table_S3.xlsx", header=0)
    s4 = pd.read_excel(folder / "Table_S4.xlsx", header=1)
    s5 = pd.read_excel(folder / "Table_S5.xlsx", header=0)
    s6 = pd.read_excel(folder / "Table_S6.xlsx", header=1)
    return {"S2": s2, "S3": s3, "S4": s4, "S5": s5, "S6": s6}


def build(tables_dir: Path) -> dict:
    ann = load_annotation(ANNOTATION)
    t = load_tables(tables_dir)

    # --- PAO1 homologs from Table S3 (gene lists and homolog lists line up) ---
    pao1: dict[str, str] = {}
    tus = []
    for _, r in t["S3"].iterrows():
        genes = [g.strip() for g in str(r["Genes in TU"]).split(",") if g.strip()]
        homs = [h.strip() for h in str(clean(r["Gene homologs in PAO1"]) or "").split(",")]
        if len(homs) == len(genes):
            for g, h in zip(genes, homs):
                if PAO1_TAG.match(h):
                    pao1[g] = h
        tus.append([
            to_int(r["TU id"]),
            to_int(r["TSS of TU"]),
            to_int(r["Start of first ORF in TU"]),
            to_int(r["End of last ORF in TU"]),
            clean(r["Strand"]),
            genes,
            to_int(r["5' UTR length (nt)"]),
            clean(r["Comment"]),
        ])

    # --- Temperature expression (Table S2) ---
    s2 = t["S2"]
    expr = {}
    for _, r in s2.iterrows():
        expr[clean(r["Locus"])] = [
            clean(r["replicate 1 28°C"]),
            clean(r["replicate 1 37°C"]),
            clean(r["replicate 2 28°C"]),
            clean(r["replicate 2 37°C"]),
            clean(r["Fold-change"]),
            clean(r["Condition"]),  # condition where the gene is higher: 28C / 37C
            clean(r["Antisense transcription in locus?"]),
            clean(r["Bonferroni correction"]),
            clean(r["Bonferroni correction.1"]),
        ]

    # --- Genes: annotation + novel ORFs (Table S5) ---
    genes = []
    for g in ann:
        gid = g["id"]
        genes.append([
            gid,
            g.get("name"),
            g["start"],
            g["end"],
            g["strand"],
            g.get("product"),
            pao1.get(gid) or g.get("pao1_note"),
            g["type"],
        ])
    novel = []
    for _, r in t["S5"].iterrows():
        nid = clean(r["New locus tag"])
        genes.append([
            nid, None, to_int(r["From"]), to_int(r["To"]), clean(r["Strand"]),
            clean(r["Annotation"]), None, "novel",
        ])
        novel.append([nid, to_int(r["TSS"]), clean(r["Homolog"])])
    genes.sort(key=lambda g: g[2])

    # --- LasR binding sites (Table S4) ---
    lasr = []
    for _, r in t["S4"].iterrows():
        tss = to_int(r["TSS"])
        s_rel = to_int(r["Start relative to TSS (nt)"])
        e_rel = to_int(r["End relative to TSS (nt)"])
        strand = clean(r["Strand"])
        site = None
        if tss is not None and s_rel is not None and e_rel is not None:
            if strand == "+":
                site = [tss + s_rel, tss + e_rel]
            else:
                site = [tss - e_rel, tss - s_rel]
        lasr.append([
            clean(r["PA14"]), clean(r["PAO1"]), tss, s_rel, e_rel,
            site[0] if site else None, site[1] if site else None, strand,
            clean(r["Sequence of binding site"]), clean(r["Comment"]),
            clean(r["Validated?"]), clean(r["Validation method"]),
            clean(r["Validated performed in"]), clean(r["First described"]),
        ])

    # --- sRNAs (Table S6) ---
    s6 = t["S6"]
    srnas = []
    for _, r in s6.iterrows():
        srnas.append([
            clean(r["Id"]), to_int(r["From"]), to_int(r["To"]), clean(r["Strand"]),
            to_int(r["Length"]), clean(r["Sample 28°C"]), clean(r["Sample 37°C"]),
            clean(r["Has terminator? (Y/N)"]), clean(r["Conservation"]),
            clean(r["Putative ORF in sequence"]), clean(r[s6.columns[10]]),
            clean(r[s6.columns[11]]),
        ])

    return {
        "meta": {
            "genome": "Pseudomonas aeruginosa UCBPP-PA14 (CP000438.1 / NC_008463.1)",
            "length": GENOME_LENGTH,
            "source": "Wurtzel et al. 2012, PLoS Pathog 8:e1002945, Tables S2-S6",
            "conditions": "LB, OD600 1.8, 28 °C vs 37 °C, 2 biological replicates",
            "annotation": "NCBI GenBank CP000438.1 feature table",
        },
        "genes": {"fields": ["id", "name", "start", "end", "strand", "product", "pao1", "type"], "rows": genes},
        "expr": {"fields": ["r1_28", "r1_37", "r2_28", "r2_37", "fold", "up", "antisense", "bonf1", "bonf2"], "rows": expr},
        "tus": {"fields": ["tu", "tss", "start", "end", "strand", "genes", "utr", "comment"], "rows": tus},
        "lasr": {"fields": ["pa14", "pao1", "tss", "start_rel", "end_rel", "site_start", "site_end", "strand",
                            "sequence", "comment", "validated", "method", "validated_in", "described"], "rows": lasr},
        "novel": {"fields": ["id", "tss", "homolog"], "rows": novel},
        "srnas": {"fields": ["id", "start", "end", "strand", "length", "rpkm28", "rpkm37", "terminator",
                             "conservation", "orf", "comment", "described"], "rows": srnas},
    }


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--tables", type=Path, default=DEFAULT_TABLES, help="folder with Table_S2..S6.xlsx")
    p.add_argument("--out", type=Path, default=OUT)
    a = p.parse_args()

    data = build(a.tables)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
    named = sum(1 for g in data["genes"]["rows"] if g[1])
    with_pao1 = sum(1 for g in data["genes"]["rows"] if g[6])
    print(f"genes: {len(data['genes']['rows'])} ({named} with short names, {with_pao1} with PAO1 homolog)")
    print(f"temperature-regulated genes (S2): {len(data['expr']['rows'])}")
    print(f"transcription units (S3): {len(data['tus']['rows'])}")
    print(f"LasR sites (S4): {len(data['lasr']['rows'])}, novel ORFs (S5): {len(data['novel']['rows'])}, "
          f"sRNAs (S6): {len(data['srnas']['rows'])}")
    print(f"wrote {a.out} ({a.out.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
