# Tests

Runner: Node's built-in `node:test` (Node 22.18 or newer, which strips TypeScript types
natively), so no test dependency exists. Under Node 20 the `.ts` and `.mts` tests will not load.
Browser tests use `playwright-core` with the installed Chrome or Edge; it downloads no browser.

| Command | What it runs |
| --- | --- |
| `npm test` | **The canonical non-browser suite.** Everything in `tests/unit/` and `tests/guardrails.test.ts`. One run, one count |
| `npm run check` | `npm run typecheck`, `npm run lint`, then `npm test` |
| `npm run test:e2e` | `tests/e2e/`: the production build in a real browser. Needs `npm run data:build-globe` and `npm run build` first; starts its own server on `127.0.0.1:3199`. Set `E2E_BASE_URL` to test an already running server, `CHROME_PATH` to choose a browser |
| `npm run verify:build` | After `npm run build`: no staff name, layer ID or data file is a public asset. It runs `verify:assets` (the fixture scan it used to include went with the fixture) |

Quote a result with its command: the figures from `npm test` and `npm run test:e2e` are different
suites and are never added together. Counts are not recorded in this file because they go stale;
run the command.

## `tests/unit/` (the prototype)

| File | Covers |
| --- | --- |
| `geo-names-crosswalk.test.mts` | Name keys, numerals, similarity scores, the T1 to T4 matcher, link statuses, no territory input |
| `geo-geometry.test.mts` | Ring stitching, holes, simplification, interior point, path encoding, OSM district and block linking |
| `map-drilldown.test.mts` | The district-to-block rules on the real build: level from selection, click actions, breadcrumbs, back and Escape, which blocks are drawn, duplicate block names in search, geographic confidence, and the district and block label plans |
| `representatives.test.mts` | The representative-pin rules on the real build: pins sit exactly on stored anchors, one ASM pin per supported territory, no pin for unmatched, weak, ambiguous or excluded rows or for a block with no outline or only vacant markers, co-located rows grouped and not merged, implied information marked, grouping is deterministic and uses a real anchor, and pins follow local changes |
| `scale-bar.test.mts` | The scale bar's ground distance against a known real-world length, round lengths, Mercator stretch, and refusing a view it cannot measure |
| `viewport.test.mts` | Fit, zoom about a point, zoom limits, invalid zoom factors, zero-size containers, pan; and `fitClear`, the map's own fit: whole extent on the map, uniform scale, clear of every control and notice at desktop, laptop, tablet and phone sizes |
| `model-allocation.test.mts` | The four allocation states, official-unit states, local changes, validation, summary counts (synthetic data) |
| `selection-layer.test.mts` | Selection by ID and URL hash, layer validation (provenance and the provisional status), wording helpers |
| `data-integrity.test.mts` | The real build: counts against the Phase 0E audit, crosswalk rules, boundary provenance and shapes, no email or salary data, source hashes. Skipped, not failed, if `data:build` has not been run |
| `home-globe-entry.test.mts` | The homepage "Explore on the globe" card, from the source: it imports only `next/link`, `Badge`, `Card` and `RotatingEarth` (nothing from `features/globe`, no Three.js, loader, renderer or boundary module, no dynamic import), is not a client component and takes no props, links to exactly `/globe` and `/workspace`, keeps its provisional and unofficial wording, has no figure, percentage, coverage or official, verified, confirmed, live or integrated claim, and sits between `PageHeader` and `OverviewDashboard` outside the dataset condition, with the Overview and its Workspace links unchanged |
| `overview-data.test.mts` | The Overview's data boundary: on synthetic names, the serialised `OverviewData` and the model input rebuilt from it contain no name (however cased or escaped) and only the explicit fields; people are bare integer keys shared exactly where the model counts one name; the Overview's figures equal the full dataset's with no local changes and under every kind of local change; the one known limit (a local name equal to a workbook name counts as distinct); the homepage passes `OverviewData`, never the dataset, to the dashboard. On the real build, it reports counts only: same figures, no staff name in the serialised data, and the same scan does find them in the full dataset. Skipped, not failed, if `data:build` has not been run |
| `local-boundary.test.mts` | The localhost-only boundary: `-H 127.0.0.1` on `dev` and `start`, the loopback Host check, no data in `public/`, no client import of the dataset, provisional and attributed layer, the only network request the app makes, the fetch script's limits, no write to `data-source/`, and the public-asset scanner itself on synthetic builds |
| `globe-workspace-link.test.mts` | The globe-to-workspace hand-off: state, district, block and workbook-row URLs, encoding, unknown, empty and wrong-kind IDs, and, on the real build, that every district, block and row the globe lists gives a hash the workspace's own parser accepts and a map level that agrees with the globe |
| `globe-names-on-demand.test.mts` | Globe names on demand, on synthetic names and then on the real build (counts only, never printed; the real-build part is skipped, not failed, if the overlay is not built). The projected manifest the page carries: only allowed keys at every level, built from named keys so a field added to the generated file does not reach the page, no name, row label, territory or record field, `rowIds` in the order of the records' row IDs, every drawing field, state, count and reviewed confirmation unchanged. The `POST /api/globe/block-rows` handler: that block's rows only, field by field, as `private, no-store` and `nosniff` JSON; an empty array for a block with no rows; the fixed 403, 405, 415, 413, 400 and 404 refusals (a body with no length stops being read at 256 bytes), none echoing the input; 404 when nothing is built; IDs resolved by exact `Map` lookup, so no prototype key is a block. The browser's response check (`parseBlockRowsPayload`): only the expected block and row sequence, never another block, missing, extra or reordered rows or wrong types. Structure, from the source: no client file reaches a server-only module, even through a chain; `overlay.server` exports only the projection and one block's rows; the route is dynamic, reads no URL or query and sends every method through one handler that checks host, method, media type and size first; `next.config.ts` marks `/api/*` private, no-store; and the Workspace links on the globe and in the navigation set `prefetch={false}` (the navigation's for `/workspace` only). Browser proof is `globe-privacy.test.mts` |
| `globe-insights.test.mts` | The Globe's insight figures (`features/globe/insights.ts`) on a synthetic dataset: the state totals are the Overview model's summary unchanged and the hand-counted figures hold; a district counts its blocks and the rows whose link reaches it by allocation state; a block carries the model's state and the slots of its linked rows; a block no row is linked to is missing / unverified, never confirmed unallocated; every state key is one of the four allocation states and vacancy is a slot count of its own, never a state; the serialised result holds no synthetic name and only count and ID keys (none of the field names the privacy checks look for); the module is pure; and the panel wording keeps rows, blocks and staff slots apart and invents no trend or percentage |
| `response-headers-config.test.mts` | The declared header rules in `next.config.ts`: `private, no-store` on `/`, `/workspace`, `/globe` and `/geo/*` only, the baseline (nosniff, referrer policy, frame-ancestors and X-Frame-Options, Permissions-Policy) on every path, no script or style CSP yet, and no feature that Permissions-Policy switches off appears in `src/`; and every response `/geo/boundaries.json` builds (the layer and the "not built" 404) sets the same `Cache-Control` as the `/geo/*` rule. It reads the config; the real responses are checked by `response-headers.test.mts` |
| `server-only-marker.test.mts` | `src/features/territory/dataset.server.ts` and `src/features/globe/overlay.server.ts` start with `import "server-only"` (a real import, not a comment), and any importable `src` module that reads `data/generated` is one of those two, so a new data module cannot skip the marker. Reachability from client code is `globe-names-on-demand.test.mts` (no `.server` module under a `"use client"` file, even through a chain) |

## `tests/e2e/` (the built app in Chrome)

The Workspace and the Overview show the Globe's team: `harness.mts`'s `dataset()` builds the dataset they show from the
Globe's build (`datasetFromGlobe` on `data/generated/globe-overlay.json`), and the tests work every figure out from it with the
Globe's own counting (`teamPeople` in `features/territory/people.ts`) instead of typing numbers in.

`workspace.test.mts`: the Workspace on the Globe's team. The Overview's district link opens that district; the KPI strip, the
state summary and the details panel's band counts equal the Globe's count; the Globe's outline file is drawn (one shape per
outlined place and district, the attribution, the provisional chip and the coverage disclosure); every place is coloured by
its people (`data-band` and fill equal the Globe's band, the key lists the four bands, no layer switch or allocation colouring
is left); the three map levels and their breadcrumbs, 23 district names inside the map at desktop width, place names inside
an open district with the pins shown, search (two places of one name, search scoped to a district), the phone layout,
selection (a click, a `#unit=` deep link showing the row's place, invented IDs), zoom, pan (drag, keys, and the on-screen pan
buttons); the "Find a place" list (every place once, fewest people first, band and district filters, search by place, district
or person); a place's people by role, combined over every sheet row placed there and never "conflicting"; team changes
linked to `/globe#team-manager` and no editing or browser storage in the Workspace; a place with no outline shown as a gap with
its people; a sales territory as a set of places; an unavailable or refused outline file; no request off the app's own host;
no staff name in any downloaded script, style, font or image or in the outline file; `/geo/globe-boundaries.json`'s headers
and content and a 404 for the removed `/geo/boundaries.json`; a 403 for any non-loopback Host; the `/territory-map` redirect;
accessibility (axe); phone width; and the build-output scan.
`navigator.test.mts`: the district navigator, a rail beside a wide map and the details panel's list otherwise (at 1920, 1440,
1280, 820 and 390 px); each row's people per place and colour, and its tooltip, equal to the Globe's count, A to Z; "no places"
for a district the sheet lists none in; picking, hovering and focusing a row; the summary card (places, different people,
band bar, pin count) following the map; keyboard focus ring; and axe.
`response-headers.test.mts`: headers on real responses from the production server (needs only `npm run build`, no browser and no dataset): `private, no-store` and the baseline on the pages, their RSC and prefetch variants and `/geo/globe-boundaries.json`; the removed `/geo/boundaries.json` answering 404 with no outline data, its source gone, and a private, never-stored response; no one-year `s-maxage` left, static assets still immutable, and the loopback Host check unchanged (403 for other hosts, 200 for `localhost`, `127.0.0.1` and `[::1]`).
`overview-privacy.test.mts`: the Territory Overview (a server component on the Globe's team) sends no staff name to the browser.
The homepage HTML, its RSC payload and the homepage files under `.next/server/app` contain none of the team's names (reported as
a count, never printed) and no team-data field (slots, row labels, row numbers, per-role lists), with `/workspace` as the
positive control; in Chrome the Overview shows the KPIs, the band counts and every district row (order, cells and link) the
Globe's count gives, no name in its text or DOM, and it ignores a stored local-changes overlay and writes nothing to storage.
`pins.test.mts`: the representative pins in Chrome. One state pin per sales territory against the pin logic, no staff name readable
or logged until a pin is opened, the panel's dialog semantics, keyboard (Tab, Enter, Escape, focus return), Escape closing
only the panel, district and territory drill-down pin counts, grouping and the toggle, reduced motion and eased motion,
phone, tablet and wide layouts, 24 px targets, and axe with the panel open.
`block-interaction.test.mts`: what a block shows on the Workspace map is decided by the current selection (the URL hash) and never
by an earlier click. A block pin selects its block exactly as a click on the outline does (a group of block pins zooms in
instead), opens no floating card, and the details panel holds the people; the map shows one compact "Selected" card (name,
people and colour band, no staff name). Selecting block B replaces A everywhere (card, details, URL, no staff name of A
readable); hovering another block shows a labelled hover tooltip and never changes the selected card, details or URL;
Escape and the URL step the selection up and clear it; a block opened from the globe's own link lands on its card; and the
territory ASM card closes when the selection changes and does not return when it changes back.
`grid-glow.test.mts`: the coordinate grid is off by default, the toggle's `aria-pressed` state, mouse and keyboard
operation (Enter, Space, the G key, Tab order), the grid not disturbing pins or the scale bar, the selection glow's
layering and legibility (glow under the wash, casing and orange line), no glow without a selection, the taller
control column inside the map at phone, tablet and wide sizes, and axe with the grid on.
`map-visual.test.mts`: visual and layout regression for the map, as measurements, at a 1440 x 900 desktop (details panel
open), a 1280 x 720 laptop, an 820 x 1180 tablet and a 390 x 844 phone. At each size: the map's height and the share of it
the state fills (minimums sit just under the redesign's figures, so shrinking either fails), the state's on-screen aspect
equal to the data's, all 23 districts named or marked with a dot (with a minimum of names both with the pins shown and,
where only the geometry decides, with them hidden), and no overlap between names, between markers, between
a name and a marker, or between either and a control, the scale bar or the provisional chip; no control or chip over drawn
geography; the legend not clipped and the page not scrolling sideways; the permanent "Provisional boundaries" chip; the
coverage disclosure collapsed by default; the grid hidden with its toggle unpressed; no request off the app's own host.
Also a Bankura drill-down at desktop and phone width (no name over the selected outline, none under a control), and the
disclosure opening and closing from the keyboard with the attribution still shown. The first-use hint is replaced by a
one-line summary after the first click, key press, zoom or pan, with the strip and the map keeping their size. The
icon-only Representatives and Details controls keep their accessible names, tooltips and a drawn focus ring reached by Tab
(desktop with the panel open, and phone). No screen calls the places or their outlines "official": the disclosure counts the
Globe's places with provisional outlines, and the overview says "provisional, not official boundaries". Run it alone with
`npm run build` first, then `node --test --test-concurrency=1 tests/e2e/map-visual.test.mts` (it starts its own server on
`127.0.0.1:3199`, or set `E2E_BASE_URL`).
`globe.test.mts`: the 3D globe at `/globe` in Chrome with software WebGL (flight, arrival, outlines revealed after arrival, selection by search, pointer and keyboard, reduced motion, no WebGL, failed textures, failed or refused outline data, the real outline route, axe, phone, leaving and returning).
`globe-design-c.test.mts`: the Design C layout of `/globe` on the production build: the Earth's measured diameter and centring at 1440, 1280, 768 and 390px wide; both panels float over a stage they never narrow, and closing them leaves the Earth unchanged and returns the keyboard focus to the button that reopens them; the Districts and Blocks tabs, the marked selection and the trail; zoom and Recentre moving the camera; the insights adapting from the globe to the state, a district and a block with rows, blocks and staff slots kept apart; no staff name in the HTML, the RSC payload or the DOM before a block is chosen, and no Workspace or block-rows request; the provisional notice, legend and attribution at every size; the phone drawer and details sheet; and axe with the panels open.
`globe-integration.test.mts`: Phase 1 of the globe integration. `/globe` loads the globe with the local-prototype badge and the provisional-outline notice; `/globe-prototype` answers 307 to `/globe`; the navigation is Globe, Overview, Workspace and the planned modules with exactly one `aria-current` link on `/`, `/workspace`, `/globe` and `/globe-prototype`, and the Globe link is on screen at 390px; "Open in 2D workspace" for the state, a district, a block and a workbook row opens the workspace at the matching level with the matching `#feature=` or `#unit=` ID (and a second block after going back shows the second block); the link is present without WebGL and when the outline request is aborted; a hand-off URL works when opened or reloaded directly; `/` is still the Territory Overview and neither `/` nor `/workspace` downloads Three.js (with `/globe` as the positive control); the workspace opens at the state overview, draws only `/geo/globe-boundaries.json` (the validated bytes, one shape per outline the globe draws), and the removed `/geo/boundaries.json` answers 404.
The same file also covers Phase 2, the homepage "Explore on the globe" card: `/` is still the Territory Overview (heading, four KPI cards, the panels, a district row for every district with a place, both Workspace links); the card, its badge, notice and two links render in order between the heading and the KPIs; the primary link opens `/globe` and the globe becomes ready, Back returns to the Overview, and the secondary link opens `/workspace`; at 390, 768 and 1440px there is no sideways scroll, the card stays inside the page and clear of the KPI row, both links are at least 44px high, the phone links are full width, and on a desktop the actions sit to the right on one line with the KPI row on screen; keyboard order and a drawn focus ring; axe at 390 and 1440px; and opening `/` (with the default link prefetching observed, and shown to have run) loads no Three.js, no `/globe/` texture and neither `/geo/globe-boundaries.json` nor `/geo/boundaries.json`, with `/globe` and `/workspace` as positive controls.
`globe-privacy.test.mts`: Globe names on demand, on the production build with the dataset's names counted and never printed.
The `/globe` HTML, its RSC payload and the prefetch variants of it, and every Globe-prefixed file under `.next` (page, RSC,
segment and route-cache files, the block-rows route) contain none, with `/workspace` as the positive control for every scan
(and the only named build output). In Chrome with WebGL and in the no-WebGL fallback, opening `/globe` or a district puts no
name in the DOM or in any response body, and no request is made to the block-rows endpoint; selecting a block sends one
`POST` of exactly `{ blockId }` and shows only that block's rows (and row links), and switching blocks, Back, Escape and Return
to globe drop them again. Neither opening `/globe` nor selecting a block (with the panel's links rendered and time given for
prefetching) requests `/workspace` in any form, and the test excludes no `/workspace` response: the block-rows response is the
only one that may carry names. Clicking the navigation's Workspace link, or a row link, still opens `/workspace`, which then
shows its names. Loading, empty and error states (404, 500, abort, a non-JSON or another block's answer) with a working Retry,
a ten-second timeout, and a late or abort-ignoring answer for a block that is no longer selected never reaching the new
block; axe on the loading, ready and error states. Against the real server: the endpoint's 200 shape and `private, no-store`
and baseline headers, 405 for other methods, 415, 413, 400 (extra keys, arrays, bad, lower-case, row or `__proto__` IDs, bad
JSON), 404 for an unknown block, 403 for a non-loopback Host, fixed error bodies free of names, and each block's answer a small
fraction of the full manifest. This narrows what a page load carries; it does not test authentication, because there is none.
`harness.mts` starts the server and the browser, and gives the tests the Globe-derived dataset (`dataset()`) and the Globe's outline file (`globeLayer()`).

## `guardrails.test.ts` and the removed Gate P0 tests

The six Gate P0 test files (`allocation-state`, `boundary-layer`, `coverage`, `fixture`, `selection`,
`viewport`) and `fixtures/abstract-layer.ts` were removed on 2026-10-15 together with the retired
`/territory-map` code they tested (see [docs/prototype.md](../docs/prototype.md), section 10, for the
backup and for what else changed).

`guardrails.test.ts` is shared and stays. Its checks, all over the application as it is now: no
data file of any kind in `public/` (it used to fail on purpose while the boundary layer sat there; the
layer lives in `data/generated/` now), no geographic or JSON data file under `src` or `tests`, no email
address anywhere, no User-Agent set by the app, no map or geometry library imported, and the runtime
dependencies are exactly `next`, `react` and `react-dom`. Its Gate P0 fixture, route and
Gate-P0-scoped network checks were removed with their subject; the network rules for the whole app are
in `unit/local-boundary.test.mts`.

Synthetic fixtures in the tests are not geography and not people.
