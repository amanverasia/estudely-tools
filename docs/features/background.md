# Background removal

## Model and distribution decision · 2026-12-15

Use this for a **distinct subject on a mostly plain backdrop** (for example, a product on card). This is a small statistical colour matte. It cannot recognise people, objects or intent. It is particularly unreliable on busy scenes, matching colours, deep shadows, transparent materials, very fine hair and large soft transitions. Always inspect the result.

- **Provenance and rights:** `public/models/matte.json` is a first-party numerical table produced by `scripts/matte-train.mjs` from generated RGB triples, perturbations and known coverage. No external model, photograph, dataset, code generator dependency or third-party weights are used. The project can distribute this asset with its static app and optional offline copy without a third-party model licence, attribution or source-release condition. The model follows the [project’s licensing terms](../../README.md#licensing).
- **Size:** 1,877 bytes uncompressed (about 2 KB), SHA-256 `7ee194b2cbb40ebfefb32cf1d795bfc187c3c29e6d71fd8635880dd1401385f0`. This measures the model alone. The utility, worker and shared image code are ordinary app assets. No separate runtime or GPU download.
- **Prerequisites:** a browser that can decode the selected still image with `createImageBitmap`, read and write Canvas 2D pixels, encode PNG with `toBlob`, fetch same-origin assets, and run a module worker with transferable buffers. Plain JavaScript on CPU; neither WASM nor WebGPU is required. Saving for offline use also requires the site's optional service worker and available storage. An unsupported decoder or worker, unavailable model, missing opaque sample or empty subject needs a clear error and no download.
- **Bounds:** first frame only. Reduce proportionally if either side exceeds 4,096 px or the area exceeds 4,194,304 pixels, rounding down. Reject a resulting side under 2 px. Show actual output dimensions. The browser still needs to decode the input; these are processing bounds, not guarantees that a given device can open a photo.

### Measured before UI integration

Tested with Node 24.23.0, macOS arm64, Apple M1, using `node scripts/matte-benchmark.mjs`. Each size used five independent processes, one generated noisy-gradient image and one cold inference each. Time is median CPU-engine wall time with the source already decoded; **peak RSS** is the largest whole-process high-water mark from `process.resourceUsage().maxRSS`, including Node, script loading, fixture generation, input and scratch arrays. It is not incremental model memory.

| Synthetic pixels | Median inference | Max process RSS |
| --- | ---: | ---: |
| 768 × 1,024 | 57.5 ms | 84.4 MiB |
| 1,920 × 1,080 | 122.9 ms | 99.3 MiB |
| 2,048 × 2,048 | 226.3 ms | 117.4 MiB |

The dense arrays use 4 bytes/pixel for the transferred RGBA input/output, 3 for distance, local maximum and alpha, and 4 for the optional flood queue (44 MiB total at the processing bound). Browser peak memory is **unmeasured**. These timings exclude file decoding, canvas, worker startup, transfer and PNG encoding. Browser and physical mobile performance remain unmeasured; the small case is a pixel count, not a phone benchmark.

### Held-out quality

The same harness rasterises separate 256 × 192 shapes with analytic ground truth, never used to train the table. Each row is **one synthetic image**. MAE is mean absolute coverage error on a 0–1 scale over all pixels; edge MAE uses only truth strictly between 0 and 1. Intersection over union (IoU) thresholds both masks at 0.5. Default automatic sampling, tolerance 12, soft edges and border connectivity except where noted.

| Fixture | MAE | Edge MAE | IoU |
| --- | ---: | ---: | ---: |
| Contrasting ellipse on plain card | 0.00017 | 0.0154 | 0.9993 |
| Six-pixel transition | 0.00067 | 0.0153 | 0.9980 |
| One narrow wavy strand | 0.00021 | 0.0155 | 0.9991 |
| Two-axis gradient with noise | 0.00676 | 0.0172 | 0.9992 |
| Subject crosses bottom edge | 0.00012 | 0.0143 | 1.0000 |
| Near-matching foreground | 0.17001 | 0.4034 | 0.0000 |
| Two-colour checkerboard backdrop | 0.64952 | 0.4877 | 0.2690 |
| Same near-match, tolerance **4** | 0.00038 | 0.0346 | 1.0000 |

The negative controls matter: the default can fade a low-contrast subject almost away, or keep much of a patterned backdrop. These measurements justify a plain-background tool with adjustable settings, not a real-photo accuracy claim.

## How it works

1. Rebuild with `node scripts/matte-train.mjs` (Node ≥22.19). A fixed-seed generator mixes 1,200,000 noisy background, foreground and partially covered swatches. For each binned distance and ratio to a nearby peak, estimate mean foreground coverage, with 16 prior samples at the linear mixing ratio. Quantise to 17 × 33 one-byte predictions, stored as JSON numbers. Training is offline, never in the visitor's browser.
2. Estimate a per-channel colour plane from near-opaque border pixels with three rounds of outlier trimming. Alternatively take a constant median from one corner. Compute RMS RGB distance, scale by the tolerance and estimated noise, and compare to the local peak in a 9 × 9 neighbourhood. Read a coverage estimate from the model and clip near-zero/near-full values.
3. By default flood four-connected background from the frame, admitting a further four pixels of mixed edge without crossing solid pixels. Protect enclosed colours. Optionally remove matching enclosed regions too, useful for the centre of a handle but liable to punch holes in a subject.
4. Unmix the estimated backdrop in partially covered pixels to reduce colour fringes. Multiply by existing opacity, optionally thresholding the inferred mask first. Clear RGB under zero alpha. Export a new transparent PNG. The comparison surface is never baked in.

## Review and privacy

`#/background` takes one image. Loading the tool or selecting a picture does not fetch the model. Opt in and press **Run** to request the fixed same-origin `/models/matte.json`; the offline-copy control treats this model as a separate choice. Reuse the loaded table in this editor. Only app assets may be saved by the optional offline copy. No photo, name, pixels, predictions or settings enter a request, log or persistent store.

Inspect boundaries over alternating squares, light and dark, and in the alpha mask. Change settings and run again against the original. Lower tolerance if the subject fades, raise it if backdrop remains, try an unobstructed corner if the border is crowded, or try crisp edges for a flat graphic. A new photo on a contrasting plain surface can work better than further adjustments.

For device checks, try a small image and a full-size phone photo, review the stated reduced dimensions, cancel during loading and processing, repeat offline with the model saved, and inspect the downloaded PNG on a different background. Measure whole-browser memory separately before making device-specific performance claims.
