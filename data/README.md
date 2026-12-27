# Data

This folder holds the input data for the [PA14 Transcriptome Browser](https://oshritgeller-bit.github.io/Python-with-AI-final-project/browser/).
It is used only to build the website's data files, and is not published on the website itself.

## Files in this folder

| File | What it is |
|---|---|
| [`annotation/CP000438.1.ft`](annotation/CP000438.1.ft) | The PA14 gene list from NCBI GenBank (CP000438.1, same coordinates as Wurtzel *et al.* 2012): each gene's position, strand, locus tag (`PA14_00560`), short name (`exoT`), product and type (CDS / tRNA / rRNA). 5,977 genes, 2,391 of them with a short name. Downloaded automatically by the build script if missing. |

## Where the other data live

| Data | Location | What it is |
|---|---|---|
| Supplementary tables S2–S6 | [`Wurtzel et al 2012 data /`](../Wurtzel%20et%20al%202012%20data%20/) | The Excel tables from Wurtzel *et al.* 2012, *PLoS Pathogens* 8:e1002945 (CC BY). |
| 3′-end RNA-seq, GSE173073 | `data/gse173073/` (downloaded by the build script, not in the repository) | 22 bedGraph files (3′ ends per nucleotide and strand) and the Cooper lab PA14 genome (GFF3 with FASTA). |
| PA14 genome sequence | `data/annotation/CP000438.1.fasta` (downloaded, not in the repository) | Reference sequence, for the coordinate conversion and the base-level view. |
| 3′-end track for the website | [`browser/data/threeprime/`](../browser/data/threeprime/) | `meta.json` + 262 files of 25 kb each. |
| Sequence for the website | [`browser/data/seq/`](../browser/data/seq/) | The reference genome in 262 pieces of 25 kb. |
| Website data file | [`browser/data/browser_data.json`](../browser/data/browser_data.json) | Everything the website shows, in one file. Built by the Python script below. |

What each supplementary table contains:

| Table | Content | Rows |
|---|---|---|
| S2 | Genes whose expression changes between 28 °C and 37 °C: RPKM for each replicate, fold change, p-values, antisense flag | 378 genes |
| S3 | Transcription units (operons): genes in each unit, TSS, 5′ UTR length, PAO1 homologs | 3,794 units |
| S4 | LasR binding sites: position relative to the TSS, sequence, validation | 63 sites |
| S5 | Novel ORFs not in the original annotation | 23 ORFs |
| S6 | Small RNAs (sRNAs): position, RPKM at 28 °C and 37 °C, conservation | 200 sRNAs |

## How the data are processed

```
Tables S2–S6 (Excel)  ─┐
                       ├─► scripts/build_browser_data.py ─► browser/data/browser_data.json ─► browser/app.js draws it
NCBI annotation (.ft) ─┘          (Python, run once)                                        (JavaScript, in the visitor's browser)
```

**The Python script** ([`scripts/build_browser_data.py`](../scripts/build_browser_data.py)) combines existing
results. It does not recalculate any statistics: fold changes, p-values, TSSs and transcription units are the
paper's own results. Its steps:

1. **Reads the NCBI annotation.** A small parser groups the file's lines into genes. It also turns NCBI's
   minus-strand notation (start > end) into start < end plus a "−" strand.
2. **Matches PAO1 homologs.** Table S3 lists each unit's genes and their PAO1 homologs as two parallel lists
   (`PA14_00010, PA14_00020` ↔ `PA0001, PA0002`). The script pairs them by position and skips "NA"
   entries. Genes still without a homolog take it from the annotation's note. Result: 5,326 of 6,000 genes
   have a PAO1 homolog.
3. **Converts LasR site positions to genome coordinates.** Table S4 gives each site relative to the TSS (e.g. −53
   to −38). The script calculates the genome position: TSS + offset on the + strand, TSS − offset on the − strand.
4. **Merges and cleans.** It adds the novel ORFs (S5) to the gene list, attaches the S2 expression values to
   their genes, turns empty cells into nulls, and writes one compact JSON file.

**The JavaScript** ([`browser/app.js`](../browser/app.js)) then:

- averages the 2 replicates for each gene and temperature;
- draws bars on a log₁₀(RPKM + 1) scale that both temperatures share;
- converts genome positions to screen pixels on every zoom and drag;
- places gene labels so that they don't overlap;
- ranks search results: exact matches, then prefix matches, then matches in the product text.

## The 3′-end track (GSE173073)

Source: Konikkat S, *et al.* (2021) Quantitative mapping of mRNA 3′ ends in *Pseudomonas aeruginosa* reveals a
pervasive role for premature 3′ end formation in response to azithromycin. *PLoS Genet* 17(7): e1009634.
[doi:10.1371/journal.pgen.1009634](https://doi.org/10.1371/journal.pgen.1009634). GEO
[GSE173073](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE173073).

The authors counted, for every nucleotide and strand, how many RNA molecules end there (37 °C, LB; planktonic
and biofilm, each with and without azithromycin; 3 replicates each).
[`scripts/build_3prime_track.py`](../scripts/build_3prime_track.py) processes it in five steps:

1. **Convert coordinates.** The authors mapped reads to the Cooper lab's own PA14 isolate, whose genome is 87 bp
   shorter than the reference CP000438.1 because of scattered small indels. The script builds a direct sequence
   map: unique 25-letter sequences, sampled every 50 bp along the Cooper genome, are located in the reference
   (128,855 matches). Each position moves by the offset of the matches around it. Tested against this map, a
   simpler gene-by-gene conversion was exact at 99.78% of points, so the direct map is used.
2. **Mask the rRNA operons.** PA14 has four nearly identical rRNA operons. Reads there were assigned to a copy at
   random by the aligner, so no copy's signal is meaningful. All four are masked.
3. **Normalize.** Each sample is scaled to reads per million (RPM). The total leaves out tRNA genes: tRNA 3′ ends
   hold ~40% of all reads and would otherwise push every other signal down. tRNA signal is still shown.
4. **Combine replicates.** Each condition is the mean of its replicates. GSM5259356 (biofilm + azithromycin,
   replicate 2) is excluded: it has 5–7 times less signal than the other 11 samples. GSM5259366's GEO record
   says "treatment: PA25" while its title says untreated; it is used as untreated replicate 3.
5. **Export** 25 kb chunks, so the browser loads only the region on screen. Each chunk stores, per condition and
   strand, a flat list `[distance from previous position, RPM × 100, …]`.

These are 3′-end counts, not coverage: they show where transcripts end (terminators, processing sites,
premature ends in 5′ UTRs), not how much RNA covers each base.

## Structure of `browser_data.json`

Each section has a `fields` list (the column names) and `rows`:

| Section | Rows | Fields |
|---|---|---|
| `genes` | 6,000 | id, name, start, end, strand, product, pao1, type |
| `expr` | 378 | r1_28, r1_37, r2_28, r2_37, fold, up, antisense, bonf1, bonf2 (keyed by locus tag) |
| `tus` | 3,794 | tu, tss, start, end, strand, genes, utr, comment |
| `srnas` | 200 | id, start, end, strand, length, rpkm28, rpkm37, terminator, conservation, orf, comment, described |
| `lasr` | 63 | pa14, pao1, tss, start_rel, end_rel, site_start, site_end, strand, sequence, comment, validated, method, validated_in, described |
| `novel` | 23 | id, tss, homolog |

## Rebuild the data file

Rebuild it only when the input tables change:

```bash
pip install pandas openpyxl
python3 scripts/build_browser_data.py
```

## Sources and license

- Wurtzel O, *et al.* (2012) The single-nucleotide resolution transcriptome of *Pseudomonas aeruginosa*
  grown in body temperature. *PLoS Pathog* 8(9): e1002945. [doi:10.1371/journal.ppat.1002945](https://doi.org/10.1371/journal.ppat.1002945) (CC BY)
- PA14 genome: Lee DG, *et al.* (2006) *Genome Biology* 7:R90. NCBI GenBank CP000438.1.
