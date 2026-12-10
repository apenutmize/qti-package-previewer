# apenutmize QTI 3 package previewer

A small local app for previewing and sanity-checking QTI 3 items and
packages, including PCI (Portable Custom Interaction) items, with either the
[Amp-up.io](https://github.com/amp-up-io) or the
[Cito](https://github.com/Citolab/qti-components) player.

**QTI 2.x is not supported.** Both players are QTI 3 only: a 2.1 item shows its
text but its interactions are not created and it never becomes ready. Convert 2.x
content to QTI 3 first.

Upload one of:

- **Item XML** (`.xml`) — a single self-contained `assessmentItem`.
- **Item package** (`.zip`) — a content package with `imsmanifest.xml` and one or more items.
- **Test package** (`.zip`) — a content package containing an `assessmentTest`.

…and press **Start**. Item packages render the item(s); test packages deliver
every referenced item in order with Prev / Next. Responses **persist** across
navigation (an item shows a "● saved" badge once answered and restores on
return). **Score / End attempt** runs the player's outcome processing and shows
both the **response variables** (e.g. `RESPONSE`, or a PCI's own state) and the
outcome variables.

## Views

Choose **Amp-up.io**, **Cito** or **XML** next to the file picker; the choice is
remembered. Switching between the two players while an item is running restarts
the package and clears the responses.

The Cito player is [`@citolab/qti-components`](https://github.com/Citolab/qti-components)
(`cito.html` + `src/cito.js`). It runs in its own frame because it registers
global `qti-*` custom elements.

Differences seen with the Cito player:

- Test packages are delivered item by item, but test-level outcomes are only
  aggregated with Amp-up.io.
- A shared stimulus goes into the item's `data-stimulus-idref` element if there
  is one; otherwise the host adds a left column for it.
- A PCI without a `module` attribute on the interaction stays empty (the
  interaction needs `module` to name the module to load).
- PCIs run in an iframe, so the item's `qti-stylesheet` does not style them.
- The host defines `--table-border-color`, which Cito's `qti-bordered` needs.

The **XML** view shows the package's XML files as authored, with line numbers.
It follows the current item and keeps the running player and its responses.
**Reformat** is for display only, so line numbers then differ from the file.

## Run

```bash
npm install
npm run dev
```

Then open the printed URL (default http://localhost:5178).

## How it works

- **Rendering:** [`qti3-item-player-vue3`](https://github.com/amp-up-io/qti3-item-player-vue3)
  renders items and runs PCIs in its sandbox iframe (`public/assets/pci/pci.html`,
  copied from the player's `dist/assets` by `scripts/copy-assets.mjs`). The item
  player — not `qti3-test-vue3` — is what actually displays items; the test
  component is only an ordering/outcome engine, so this app does its own
  item-by-item delivery (the "test runner" pattern).
- **Test-level scoring:** [`qti3-test-vue3`](https://github.com/amp-up-io/qti3-test-vue3)
  parses the `assessmentTest`, and on **Submit test** each item's saved state is fed
  in via `setTestStateItemState(part, section, item, state)`; `endAttempt()` runs the
  test's `qti-outcome-processing` (e.g. summing item `SCORE`s) and the aggregated
  test outcomes are shown. **Gotcha:** the test plugin only registers its
  outcome-processing components when `qti-assessment-item` is *not* already
  registered, so it must run in its **own isolated Vue app** (`src/testEngine.js`) —
  installing it alongside the item player in one app silently breaks aggregation.
- **Package serving:** zips are unpacked in the browser with JSZip. A service
  worker (`public/pkgsw.js`) serves the unpacked files at `/pkgfs/<id>/…`, so a
  package's own resources (PCI runtime JS, images, CSS) resolve by real relative
  URLs — the way a hosted platform serves an uploaded package. Each item's
  resource references are rewritten to that served base before loading.
- **Shared stimulus:** a stimulus is provided as a dependency of the item's
  resource in the manifest. A `qti-assessment-stimulus-ref` is matched to the
  dependency holding the stimulus with that identifier; if the manifest declares
  none, an error is shown and nothing is loaded. `src/stimulus.js` places it next
  to the item body (Amp-up.io); Cito loads it itself (see above).
- **Vue build:** `vite.config.js` aliases `vue` to the ESM **bundler** build,
  because the item/PCI components compile templates at runtime.

## Notes / limitations

- Outcome processing is the player's. A placeholder item with no
  response-processing rules will score 0 / `not_attempted` — expected.
- The test flow walks items in document order from the `assessmentTest`. It does
  **not** apply `selection`/`ordering` rules, and does not follow
  `qti-assessment-section-ref` (neither player does either).
- Responses persist per item via `suspendAttempt` (save on navigation) and
  `configuration.state` (restore on load). Note: the player omits an *untouched*
  restored response from `endAttempt`, so the results panel merges the persisted
  response back in for an accurate view.
- No sample packages are included. Dev hook, for a package served from `public/`:
  `window.__previewer.loadFromUrl('/my-package.zip')`. `public/samples/` and
  `*.zip` are git-ignored so test material is not committed by accident.

## Third-party players and licences

The previewer's own code is released under the [MIT licence](LICENSE). This
repository contains only that code. The players are **not**
included or redistributed: `npm install` fetches them from the npm registry, and
`npm run dev` / `npm run build` copy the Amp-up.io player's runtime assets from
its package into `public/assets` (git-ignored).

| Component | Licence |
|---|---|
| [`qti3-item-player-vue3`](https://github.com/amp-up-io/qti3-item-player-vue3), [`qti3-test-vue3`](https://github.com/amp-up-io/qti3-test-vue3) | MIT |
| [`@citolab/qti-components`](https://github.com/Citolab/qti-components) | GPL-3.0-only |
| Vue, Vite, JSZip, Lit | MIT / BSD-3-Clause |

`scripts/third-party-notices.mjs` writes the licence texts of everything a build
serves to `public/third-party-notices.html`, linked from the page footer. It runs
on install, `dev` and `build`.

A build of this app (`dist/`) **does** contain these libraries. Anyone who
distributes such a build must meet their licences, and for Cito that means
GPL-3.0 for the distributed build. Amp-up.io and Cito are names of their
respective owners; this project is not affiliated with either.
