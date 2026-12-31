# Bundled fonts

Monopolymon bundles four SIL Open Font License 1.1 families so every renderer (dev, CI,
Docker) produces identical PNGs without host fonts or `fc-match`.

- Upstream: [google/fonts](https://github.com/google/fonts) (`ofl/` directory), fetched at
  commit [`d50d12f162efc7bde4ce60f64b03949c56c9f317`](https://github.com/google/fonts/commit/d50d12f162efc7bde4ce60f64b03949c56c9f317) (2026-12-26).
- License: SIL Open Font License 1.1. The original license text for each family ships next
  to the fonts as `OFL-<Family>.txt`; keep those files with the fonts when redistributing.
- Registration: `src/render/fonts.ts` registers each file under a Monopolymon-owned canvas
  alias (`MonopolymonDisplay`, `MonopolymonSans`, ...). No host family names are required.

| File | Family | Weight | Source | Role |
|---|---|---:|---|---|
| `Bitter-Bold.ttf` | Bitter | 700 | Statically instanced from `Bitter[wght].ttf` (google/fonts `ofl/bitter`) | Emphasis display |
| `Bitter-Black.ttf` | Bitter | 900 | Statically instanced from `Bitter[wght].ttf` | Display only (wordmark, titles, hero labels) |
| `Archivo-Regular.ttf` | Archivo | 400 | Statically instanced from `Archivo[wdth,wght].ttf` (google/fonts `ofl/archivo`) | Fine print / metadata |
| `Archivo-Medium.ttf` | Archivo | 500 | Statically instanced from `Archivo[wdth,wght].ttf` | Labels / captions |
| `Archivo-SemiBold.ttf` | Archivo | 600 | Statically instanced from `Archivo[wdth,wght].ttf` | Names / values |
| `Archivo-Bold.ttf` | Archivo | 700 | Statically instanced from `Archivo[wdth,wght].ttf` | Emphasis |
| `Archivo-ExtraBold.ttf` | Archivo | 800 | Statically instanced from `Archivo[wdth,wght].ttf` | Heavy UI emphasis |
| `BarlowCondensed-SemiBold.ttf` | Barlow Condensed | 600 | Unmodified static from google/fonts `ofl/barlowcondensed` | Dense board labels (secondary) |
| `BarlowCondensed-Bold.ttf` | Barlow Condensed | 700 | Unmodified static from google/fonts `ofl/barlowcondensed` | Dense board labels (tile names, corner lines) |
| `IBMPlexMono-SemiBold.ttf` | IBM Plex Mono | 600 | Unmodified static from google/fonts `ofl/ibmplexmono` | Numbers / values |
| `IBMPlexMono-Bold.ttf` | IBM Plex Mono | 700 | Unmodified static from google/fonts `ofl/ibmplexmono` | Emphasis numbers (prices, rent, hero values) |

## Static instances (fontTools)

Bitter and Archivo are published upstream as variable fonts. Static instances were generated
with fontTools 4.69 (`python3 -m fontTools.varLib.instancer`), pinning the width axis
(`wdth=100`) and the requested weight, with the name table updated to the real weight:

```sh
# Bitter (wght 100-900)
python3 -m fontTools.varLib.instancer "Bitter[wght].ttf" wght=700 --update-name-table -o Bitter-700.ttf
python3 -m fontTools.varLib.instancer "Bitter[wght].ttf" wght=900 --update-name-table -o Bitter-900.ttf

# Archivo (wdth 62-125, wght 100-900) — pin normal width, instance each weight
for w in 400 500 600 700 800; do
  python3 -m fontTools.varLib.instancer "Archivo[wdth,wght].ttf" wdth=100 wght=$w --update-name-table -o Archivo-$w.ttf
done
```

Barlow Condensed (600/700) and IBM Plex Mono (600/700) are copied as-is from upstream.

## Reserved Font Name (RFN) check

Each OFL was read before instancing; the RFN clauses and how they are handled:

- **Bitter** — `Copyright 2011 The Bitter Project Authors ... with Reserved Font Name "Bitter Pro".`
  The reserved name is **"Bitter Pro"**; the Google Fonts variable font and its instances use
  the family names "Bitter" / "Bitter Black", which are not the reserved name, so instancing
  into `Bitter-Bold.ttf` / `Bitter-Black.ttf` does not use the RFN. Canvas registration uses
  Monopolymon aliases and does not claim the reserved name either.
- **Archivo** — OFL has no Reserved Font Name clause. Instancing to statics is allowed.
- **Barlow Condensed** — OFL has no Reserved Font Name clause. Files are unmodified statics.
- **IBM Plex Mono** — `Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"`. The files
  are **unmodified** upstream statics (no rename, no modification), bundled under the OFL for
  embedding/rendering. Canvas registration alias `MonopolymonMono` / `MonopolymonMonoBold` is
  ours and is not a modified font name.

No font file was subsetted or otherwise modified beyond the documented Bitter/Archivo
instancing. If you regenerate or modify these fonts, re-check the RFN clauses first.

## SHA-256 of bundled files

```
1051056a4e4967bdaccc11eeed1d61eaed0975720fae22848ed82b97660cb68b  Archivo-Bold.ttf
1db110626a151db2ecc22b0e548ad3a1d251c434524e85cfd394bb5d68757274  Archivo-ExtraBold.ttf
700461fef374a9dd7bcba2e0641f2a0926c2e80f47f65b664a18fb116f4a70e1  Archivo-Medium.ttf
e61de050f70487891a253d138707ff25d87406d0006db6046033f915af1b2a60  Archivo-Regular.ttf
ef856aa2d79341ba2c13500b98ae51178427b2a36a1c4d04fa857090792ca693  Archivo-SemiBold.ttf
e476562ec9c1e16cf16475895b511f08c804f438cc9a9f80a44ea50a0eeb5b65  BarlowCondensed-Bold.ttf
7b619d14bc2327509a9ef32b0890f709626f7ecc9ff61191c2a4314c5499d2d9  BarlowCondensed-SemiBold.ttf
c5203044d79547aeb18a1e75ed4833f9b1f11d28c818fed321ec7600dcc76567  Bitter-Black.ttf
296054608d89bb4bf7c06c064476cff2d716159ada7846d4332004252102d8ab  Bitter-Bold.ttf
ac27abd6450a64dd94467580a02fe6235156d5b92f2926ebbc8e7489df64e0be  IBMPlexMono-Bold.ttf
d3c38e55c78f5b0f28009fddba4834ec503278936a5986032424c9bd2d23aa46  IBMPlexMono-SemiBold.ttf
```
