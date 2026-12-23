# PA14 Transcriptome Browser

Oshrit's final project for *Python with AI*: a useful tool, programmed with AI, for my research in the Dar lab.
Inspired by the work of [Wurtzel *et al.* 2012, *PLoS Pathogens*](https://doi.org/10.1371/journal.ppat.1002945).

## 🔗 Open the browser

### **[▶ Open the PA14 Transcriptome Browser](https://oshritgeller-bit.github.io/Python-with-AI-final-project/browser/#gene=PA14_00560)**

`https://oshritgeller-bit.github.io/Python-with-AI-final-project/browser/`

No installation needed. It opens in any web browser.

---

## What it is

An interactive dark-mode genome browser for the *Pseudomonas aeruginosa* **PA14** transcriptome, comparing
growth at **28 °C** and **37 °C** (LB, OD<sub>600</sub> 1.8, 2 biological replicates). All data come from the
supplementary tables of Wurtzel *et al.* 2012. Gene coordinates and short gene names come from the
PA14 GenBank annotation (CP000438.1).

### What you can do

- **Search** by PA14 locus tag, short gene name, PAO1 locus tag, sRNA name or product
  (try `exoT`, `lasR`, `PA0044`, `RsmY`, `phenazine`).
- **Browse the genome**: zoom with the buttons or mouse wheel, drag to scroll, or type a position.
- **Compare temperatures**: expression bars for 28 °C (lilac) and 37 °C (purple) on a shared log scale.
- **Click any feature** to see its product, PAO1 homolog, values for each replicate, fold change,
  transcription unit, TSS and 5′ UTR.
- **Browse the tables** of temperature-regulated genes, sRNAs and LasR sites. Click a column to sort it,
  or a row to jump to that gene.
- **Share a view**: the address bar keeps the gene or position, e.g. `…/browser/#gene=PA14_45960`.

### Tracks

| Track | Source |
|---|---|
| Expression at 28 °C and 37 °C (mean RPKM) | Table S2 (378 temperature-regulated genes), Table S6 (sRNAs) |
| Transcripts: TSS and transcription units | Table S3 (3,794 transcription units) |
| Genes, colored by the temperature they are higher at | NCBI annotation CP000438.1 + Table S5 (novel ORFs) |
| sRNAs | Table S6 (200 sRNAs) |
| LasR binding sites | Table S4 (63 sites) |

Gene labels always show the locus tag, plus the short name when there is one, e.g. `PA14_00560 (exoT)`.

> **Note:** this is a prototype. The supplementary tables give expression values only for the 378
> temperature-regulated genes and the sRNAs, not the full read coverage of the original browser.

---

## Project plan

- [P. aeruginosa Transcriptome Browser project notes](pa-browser-project-notes.md): goals, data sources,
  architecture and next steps.

## Repository contents

| Path | What it is |
|---|---|
| [`browser/`](browser/) | The website: HTML, CSS, JavaScript and `data/browser_data.json` |
| [`scripts/build_browser_data.py`](scripts/build_browser_data.py) | Python: reads Tables S2–S6 + the annotation, writes the data file |
| [`data/annotation/CP000438.1.ft`](data/annotation/CP000438.1.ft) | PA14 GenBank annotation from NCBI |
| [`.github/workflows/jekyll-gh-pages.yml`](.github/workflows/jekyll-gh-pages.yml) | Publishes the site to GitHub Pages on every push to `main` |

---

## For developers

### Rebuild the data (only when the tables change)

```bash
pip install pandas openpyxl
python3 scripts/build_browser_data.py
```

### Run it on your own computer

```bash
cd browser
python3 -m http.server 8000
```

Then open http://localhost:8000. Double-clicking `index.html` does not work, because browsers block it
from loading the data file.

To share it with lab colleagues on the same network:

```bash
python3 -m http.server 8000 --bind 0.0.0.0
ipconfig getifaddr en0        # your IP on macOS; colleagues open http://<your-IP>:8000
```

### Publishing

Every push to `main` runs the Jekyll workflow, and the updated site is live about a minute later. Check
progress in the **Actions** tab. `_config.yml` keeps the build scripts and Excel tables off the website.
The site is public, so only published data belongs in this repository.
