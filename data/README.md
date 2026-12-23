# Data

This folder holds the input data for the [PA14 Transcriptome Browser](https://oshritgeller-bit.github.io/Python-with-AI-final-project/browser/).
It is used only to build the website's data file, and is not published on the website itself.

## Files in this folder

| File | What it is |
|---|---|
| [`annotation/CP000438.1.ft`](annotation/CP000438.1.ft) | The PA14 gene list from NCBI GenBank (CP000438.1, same coordinates as Wurtzel *et al.* 2012): each gene's position, strand, locus tag (`PA14_00560`), short name (`exoT`), product and type (CDS / tRNA / rRNA). 5,977 genes, 2,391 of them with a short name. Downloaded automatically by the build script if missing. |

## Where the other data live

| Data | Location | What it is |
|---|---|---|
| Supplementary tables S2–S6 | `Wurtzel et al 2012 data /` (local only, not in the repository) | The Excel tables from Wurtzel *et al.* 2012, *PLoS Pathogens* 8:e1002945. |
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
