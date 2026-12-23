# Python-with-AI-final-project
Oshrit final project proposal. a project to program with AI a usefull system for my research in the Dar lab. Inspired by the work of Wurtzel et al.2012 in PLOS pathogens 

link : https://oshritgeller-bit.github.io/Python-with-AI-final-project/browser/#gene=PA14_00560

## Proposals

- [P. aeruginosa Transcriptome Browser project notes](pa-browser-project-notes.md)

## PA14 Transcriptome Browser (prototype)

A dark-mode web browser for the PA14 transcriptome at 28 °C vs 37 °C, built from the
Wurtzel et al. 2012 supplementary tables S2–S6. Open it: [browser/](browser/)

| Path | What it is |
|---|---|
| `scripts/build_browser_data.py` | Python: reads Tables S2–S6 + the PA14 annotation, writes the data file |
| `data/annotation/CP000438.1.ft` | PA14 GenBank annotation (gene coordinates, short names), downloaded from NCBI |
| `browser/` | The static website (HTML, CSS, JS, `data/browser_data.json`) |

### 1. Rebuild the data (only when the tables change)

```bash
pip install pandas openpyxl
python3 scripts/build_browser_data.py
```

### 2. Run it on your computer

```bash
cd browser
python3 -m http.server 8000
```

Open http://localhost:8000. Opening `index.html` directly (double-click) does not work, because
browsers block loading the data file from `file://`.

To let lab colleagues on the same network open it, bind to all interfaces and share your IP:

```bash
python3 -m http.server 8000 --bind 0.0.0.0
ipconfig getifaddr en0        # your IP on macOS -> colleagues open http://<IP>:8000
```

### 3. Publish with GitHub Pages (Jekyll workflow)

The repo already has `.github/workflows/jekyll-gh-pages.yml`, which builds the whole repo with Jekyll and
deploys it on every push to `main`. Jekyll copies `browser/` unchanged (no front matter), so no extra setup.

1. On GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Commit `browser/` (including `browser/data/browser_data.json`) and push to `main`.
3. Watch the run under the **Actions** tab. When it is green the browser is at
   `https://oshritgeller-bit.github.io/Python-with-AI-final-project/browser/`

Notes: GitHub Pages on a free account needs a **public** repo, and the site is public. Only published data
belongs here (Wurtzel 2012 is published). `_config.yml` keeps the build scripts and Excel tables off the site.
