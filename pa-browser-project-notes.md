# P. aeruginosa Transcriptome Browser: Project Notes

*Last updated: 2026-12-21. Status: planning, nothing built yet.*

---

## 1. Goal

A static website that gives P. aeruginosa researchers (me and others) a view of the **whole transcriptome** and of **individual transcripts**, to help understand the organism's biology. It extends the Sorek lab browser (Wurtzel et al. 2012) with more conditions, more recent TSS datasets, operons, and regulatory elements.

**Core user questions the site must answer**
- Where does gene X start (TSS, 5'UTR), and is it in an operon?
- How is it expressed across growth conditions: **LB** and **M9 + 20 mM succinate**, each at **OD 0.25, 0.8, 1.2, 2.2, 5**?
- Are there operators / TF binding sites, riboswitches, sRNAs or antisense RNAs nearby?
- What is the PAO1 <-> PA14 equivalent of this gene?
- (Later) How does bulk expression compare with my seqFISH results?

**Reference browser:** https://www.weizmann.ac.il/molgen/Sorek/pseudomonas_browser/
It is built on PA14 (NC_008463), shows log10 read coverage for two conditions (28 C vs 37 C), TSS flags (colored by strand and ORF vs ncRNA), sRNA/asRNA and operon tracks, and navigates by PA14 locus tag, PAO1 locus tag, sRNA and asRNA.

---

## 2. Reference genomes (focus on PAO1 and PA14)

| | PAO1 | PA14 (UCBPP-PA14) |
|---|---|---|
| Genome paper | Stover et al. 2000, *Nature* 406:959-964, doi:10.1038/35023079 | Lee et al. 2006, *Genome Biology* 7:R90, doi:10.1186/gb-2006-7-10-r90 |
| RefSeq / GenBank | NC_002516 (assembly GCF_000006765.1) | NC_008463 / CP000438 (assembly GCA_000014625.1) |
| Size | ~6.3 Mb | 6,537,648 bp |
| Protein genes (KEGG) | 5572 | 5892 |
| Locus tag style | PA0001... | PA14_00010... |

*Citation check:* the PA14 genome paper is Lee et al. 2006 (not "Li"), and the PAO1 paper is Stover et al. 2000. Please verify against your reference manager.

**Notes**
- Lee et al. 2006 reports a large chromosomal rearrangement in PAO1 relative to PA14 (it moves the replication terminus relative to the origin). Expect an inversion in whole-genome alignments, so any coordinate liftover must be synteny-block based and handle inversions.
- PAO1 has many lab sublines. Record which one each dataset used.
- The two genomes get **separate browser views**, linked by an **ortholog table** (PAO1 locus <-> PA14 locus). Strain-specific genes are flagged (PA14 carries gene clusters absent from PAO1).
- Pin annotation versions (RefSeq release / pseudomonas.com release) in `genomes.yaml`.

---

## 3. Data sources

**Stated sources:** the Wurtzel 2012 paper, plus datasets published through NCBI (GEO/SRA) and Pseudomonas.com.

### 3.1 Wurtzel et al. 2012 (PLoS Pathog 8:e1002945, PMC3460626)
What the paper actually contains (checked on the PMC full text):
- **Strain:** PA14, mapped to NC_008463 (PAO1 was used only for some Western blots, a reporter and GO annotation).
- **Conditions:** LB (Lennox) grown to **OD600 1.8**, at **28 C and 37 C**.
- **Replicates:** 2 biological replicates per temperature (whole-transcriptome RNA-seq).
- **TSS method:** strand-specific 5'-end mapping with **TAP+ / TAP- libraries** (tobacco acid pyrophosphatase); positions with >= 5 uniquely mapped reads treated as reproducible TSSs.
- **Accession:** the paper page I checked did not list a GEO/SRA number. Find it via GEO/SRA search (author, title) or the browser site.

> **Important gap:** Wurtzel 2012 does **not** cover the LB / M9+succinate OD series (0.25-5), and it is **PA14 only**. The condition series and the PAO1 data must come from other datasets.

### 3.2 Other datasets to find (survey needed)
- RNA-seq: LB and M9+succinate across growth (ODs of interest), PAO1 and PA14, with replicates.
- TSS / 5'-end datasets (dRNA-seq, Cappable-seq, TAP, RppH, etc.), especially for PAO1.
- Operon evidence: long-read RNA-seq, term-seq, published operon maps.
- Pseudomonas.com (Pseudomonas Genome Database): annotation, orthologs, operon predictions, links to expression data.

### 3.3 Regulatory and annotation layers to gather from other resources
| Layer | Possible sources | Evidence tiers |
|---|---|---|
| Operators / TF binding sites | published ChIP-seq, SELEX, footprinting; PRODORIC, CollecTF; Pseudomonas.com | experimental vs motif-predicted |
| Riboswitches / RNA elements | Rfam models scanned with Infernal (`cmscan`), including c-di-GMP classes | computational hit, supported by TSS/5'UTR |
| sRNAs / asRNAs | Wurtzel 2012 sets, later published sets, Rfam | as reported |
| Operons | integrate TSS + terminators + coverage continuity + long reads | confidence tiers |
| Orthologs | Pseudomonas.com ortholog groups or OrthoFinder | reciprocal best hit |
| Functional annotation | PseudoCAP, GO, KEGG | - |

Predicted sites: scan promoter regions with FIMO or MOODS, flag clearly as predictions, and compute position relative to the nearest TSS (operators should sit near a TSS; riboswitches inside a 5'UTR).

### 3.4 Provenance (mandatory)
For every sample and every regulatory site record: paper, accession, strain/subline, medium, OD, temperature, library type, replicates, original coordinates, genome version, processing route (reprocessed from raw reads vs author-supplied table), license.

---

## 4. Architecture

Static site; **Python does all computation offline** and exports precomputed files.

```
pa-browser/
  config/          samples.tsv (metadata + provenance), genomes.yaml, datasets.yaml
  workflow/        Snakemake: fetch -> QC -> align -> coverage -> counts -> TSS -> stats
  src/pabrowser/   coverage.py, tss.py, operons.py, regulatory.py, stats.py, export.py
  tests/
  site/            JBrowse 2 config + custom JS panels + generated JSON
  data/            built, versioned bigWig / tabix GFF / per-gene JSON
```

- **Viewer:** JBrowse 2 (or igv.js), per-strand bigWig coverage, GFF3/BED with tabix, URL-shareable sessions.
- **Custom panels:** gene search, condition selector (medium x OD), expression-vs-OD plots (Plotly/D3), heatmap for gene lists, gene pages.
- **Processing:** reprocess raw reads from SRA/GEO uniformly where possible (same aligner, normalization, annotation). Use author tables only when raw data is unavailable, and label them "author-processed".
- **Optional:** Pyodide (in-browser Python) for custom gene-list enrichment; skip in v1.

### Python statistics (stats.py)
- Differential expression between condition pairs (PyDESeq2; needs replicates)
- Trends across OD per medium (regression/spline, Spearman with OD)
- Differential TSS usage across conditions
- Co-expression clustering across conditions
- PseudoCAP / GO / regulon enrichment (hypergeometric + FDR)
- Motif enrichment among regulated genes

---

## 5. Hosting plan

### Phase A: lab-local (now)
Because the site is static, "hosting" = serving a folder of files on my computer to colleagues on the lab network.

**How it works**
- My machine has a **LAN (private) IP address** (e.g. 10.x.x.x or 192.168.x.x). Find it with `ipconfig getifaddr en0` (macOS), `ip addr` (Linux) or `ipconfig` (Windows).
- Run a web server that listens on all interfaces, not just localhost, on a chosen port. Colleagues open `http://<my-IP>:<port>` in a browser.
- Colleagues must be on the **same network/subnet** (or on the institute VPN). Wi-Fi networks often use **client isolation**, which blocks device-to-device traffic; wired lab network or VPN is more reliable.
- **"We approve each other"** = allow the port in each machine's **firewall**, ideally restricted to specific colleague IPs (allow-list) rather than the whole network.

**Gotchas**
- **Range requests:** JBrowse/igv.js read bigWig and tabix files with HTTP Range requests. Python's built-in `python -m http.server` does **not** support Range requests, so tracks may fail to load. Use a server that does (Caddy `file-server`, nginx, `npx http-server`, or a RangeHTTPServer package). Test with `curl -I -H "Range: bytes=0-99" http://<ip>:<port>/data/<file>.bw` and look for `206 Partial Content`.
- **DHCP:** my IP can change. Ask IT for a reserved address or a hostname, or share the new IP when it changes.
- **Laptop sleeps or leaves the network -> site disappears.** Better long-term for phase A: a small always-on lab machine or an IT-provided web space.
- **Security:** keep it read-only, static, no secrets, never port-forward to the internet. Check Weizmann IT policy before opening ports.
- Unpublished data (e.g. seqFISH) can live in the local version only.

### Phase B: GitHub Pages (long-term, public)
- Maintained as part of my GitHub profile as a long-term support resource.
- **Assume the site is public.** Publish only data that is already published; never put unpublished (seqFISH) data in the repo, including in its history.
- **Size limits to plan for:** published site up to ~1 GB, a repo should stay well under that, and individual files over 100 MB are blocked. Estimate: ~40 bigWigs (10 conditions x 2 strands x 2 genomes), a few MB each for a 6 Mb genome, so likely fine, but check once built.
- **Git LFS files are not served by GitHub Pages**, so do not rely on LFS for track files. If files outgrow the limit, host data on Zenodo or another static host and point the config at it (needs CORS + Range support; test early).
- GitHub Pages serves Range requests normally, but verify with the same curl test.
- **Build locally, commit the built site** (or `docs/`), and use GitHub Actions only to deploy. Regenerating from raw reads in CI is too heavy.
- Add a license (code: MIT; data/derived tables: CC-BY, respecting each source's terms), a CITATION.cff, versioned releases, and a Zenodo DOI per release.
- **Decision needed:** which GitHub account hosts it. I have a Weizmann-email account (school/research) and a personal one. Since this is meant to outlive the master's, the personal account is the safer long-term home (an institutional email can lapse), but it is my call.

---

## 6. seqFISH comparison (future)
- Mark which genes are in my seqFISH probe panel (PAO1 + PA14 IDs).
- Input table: gene ID, condition, mean transcripts per cell.
- Compare bulk vs seqFISH by ranks or log values (bulk is relative, seqFISH absolute).
- Add a field mapping each bulk condition (OD, medium) to the matching seqFISH condition; planktonic bulk vs biofilm/host-cell conditions will not map one-to-one.
- TSS, operon and asRNA annotations can inform probe design.

---

## 7. Build order
1. Repo, `samples.tsv`, genome + annotation download scripts (PAO1 + PA14)
2. Dataset survey (GEO/SRA/Pseudomonas.com) -> fill `datasets.yaml` and `samples.tsv`
3. Ortholog table; synteny / liftover (inversion-aware) if wanted
4. Uniform RNA-seq processing -> normalized per-strand bigWigs + count tables
5. TSS calling and operon calls
6. Regulatory layers (ChIP/SELEX sites, motif scans, Infernal/Rfam hits)
7. Statistics + export of the data package
8. JBrowse 2 site: condition selector, gene pages, PAO1 <-> PA14 navigation
9. Local-lab deployment (phase A), validate against known biology (e.g. T3SS temperature response, QS genes rising with OD)
10. Public release on GitHub Pages (phase B) with license, citation, Zenodo DOI

## 8. Cautions
- **Study batch is confounded with condition** when conditions come from different papers: keep a `study` column, account for it in statistics, and show the source on every track.
- Single-sample conditions get descriptive views only (no p-values).
- Keep PAO1 and PA14 coordinates separate; link only through orthologs (or inversion-aware liftover).
- Distinguish experimental from predicted regulatory sites everywhere in the UI.
- Check each source's license before redistributing processed data.

---

## 9. Open items

**Resolved**
- [x] Datasets: Wurtzel 2012, plus NCBI and Pseudomonas.com published datasets
- [x] Strains: PAO1 (Stover 2000) and PA14 (Lee 2006)
- [x] Hosting: lab-local first, GitHub Pages long-term
- [x] Own TSS data: none, all from published results

**To do**
- [ ] Find the Wurtzel 2012 GEO/SRA accession (not listed on the paper page I checked)
- [ ] **Find published datasets for the LB / M9+succinate OD 0.25-5 series** (Wurtzel covers only LB OD 1.8, PA14, 28/37 C), for both PAO1 and PA14
- [ ] Find published PAO1 TSS / 5'-end datasets
- [ ] Survey published ChIP-seq / SELEX / footprinting data for regulator binding sites
- [ ] Confirm strain/subline and replicate count for every dataset
- [ ] Verify citations in reference manager (Stover 2000, Lee 2006)
- [ ] Decide which GitHub account hosts the public site
- [ ] Pick the local server (Caddy / nginx) and test Range requests; ask Weizmann IT about ports/firewall and a reserved IP
- [ ] Decide whether a small always-on lab machine can host phase A
- [ ] Define the seqFISH input format once the probe panel is known
