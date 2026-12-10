import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { networkViolations, type AllowedFetch } from "./helpers/network-guard.mts";

/**
 * The network guard, widened by exactly three requests: the globe's same-origin GET of /geo/globe-boundaries.json, its
 * same-origin POST of `{ blockId }` to /api/globe/block-rows and its POST of `{ districtId }` to /api/globe/district-team.
 * These tests check the real source tree against the allowed list, and then check that the guard still catches
 * everything it must (external URLs, arbitrary fetch URLs, XHR, sockets, beacons, a third fetch, and a file asking
 * for another file's URL), with synthetic sources, so a guard that has gone slack fails here.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const ALLOWED: AllowedFetch[] = [
  // The Workspace draws the globe's own validated outlines, so both maps show the same places.
  { file: "src/features/territory/components/Workspace.tsx", url: "/geo/globe-boundaries.json" },
  { file: "src/features/globe/layer-client.ts", url: "/geo/globe-boundaries.json" },
  { file: "src/features/globe/block-rows-client.ts", url: "/api/globe/block-rows", constant: "BLOCK_ROWS_URL", method: "POST" },
  // Everyone in one selected district (the team panel): a POST of `{ districtId }`, to its own route.
  { file: "src/features/globe/district-team-client.ts", url: "/api/globe/district-team", constant: "DISTRICT_TEAM_URL", method: "POST", bodyKey: "districtId" },
  // The dealer lens: one selected district's dealers (or the state summary), a POST of `{ districtId }`, to its own route.
  { file: "src/features/globe/lenses/dealers-client.ts", url: "/api/globe/dealers", constant: "DEALERS_URL", method: "POST", bodyKey: "districtId" },
  // The retailer lens: the same, for one district's retailers, to its own route.
  { file: "src/features/globe/lenses/retailers-client.ts", url: "/api/globe/retailers", constant: "RETAILERS_URL", method: "POST", bodyKey: "districtId" },
  // The customer lens: its own map of India (a GET of its validated outline file) and one state's customers (or the
  // India-wide NB notes), a POST of `{ districtId }`, to its own route.
  { file: "src/features/globe/india-layer-client.ts", url: "/geo/india-boundaries.json" },
  { file: "src/features/globe/lenses/customers-client.ts", url: "/api/globe/customers", constant: "CUSTOMERS_URL", method: "POST", bodyKey: "districtId" },
  // The team assistant: a POST of `{ question }`; the answer streams back as text.
  { file: "src/features/globe/ask-client.ts", url: "/api/globe/ask", constant: "ASK_URL", method: "POST", bodyKey: "question" },
  // A spoken question (base64 WAV) and a spoken answer (its text), each to its own route.
  { file: "src/features/globe/voice-client.ts", url: "/api/globe/ask-voice", constant: "VOICE_URL", method: "POST", bodyKey: "audio" },
  { file: "src/features/globe/speak-client.ts", url: "/api/globe/speak", constant: "SPEAK_URL", method: "POST", bodyKey: "text" },
  // Managing the team: preview and apply an uploaded sheet, one person added or removed, the history (a GET), a restore.
  { file: "src/features/globe/team-clients/preview.ts", url: "/api/globe/team/preview", constant: "PREVIEW_URL", method: "POST", bodyKey: "file" },
  { file: "src/features/globe/team-clients/apply.ts", url: "/api/globe/team/apply", constant: "APPLY_URL", method: "POST", bodyKey: "upload" },
  { file: "src/features/globe/team-clients/edit.ts", url: "/api/globe/team/edit", constant: "EDIT_URL", method: "POST", bodyKey: "change" },
  { file: "src/features/globe/team-clients/history.ts", url: "/api/globe/team/history", constant: "HISTORY_URL" },
  { file: "src/features/globe/team-clients/latest.ts", url: "/api/globe/team/latest", constant: "LATEST_URL" },
  { file: "src/features/globe/team-clients/people.ts", url: "/api/globe/team/people", constant: "PEOPLE_URL" },
  { file: "src/features/globe/team-clients/change.ts", url: "/api/globe/team/change", constant: "CHANGE_URL", method: "POST", bodyKey: "change" },
  { file: "src/features/globe/team-clients/restore.ts", url: "/api/globe/team/restore", constant: "RESTORE_URL", method: "POST", bodyKey: "versionId" },
  // The visit debrief (a rep's link): one answer to read (recording or typed), a spoken question, and saving/submitting.
  { file: "src/features/debrief/clients/answer.ts", url: "/api/debrief/rep/answer", constant: "ANSWER_URL", method: "POST", bodyKey: "answer" },
  { file: "src/features/debrief/clients/speak.ts", url: "/api/debrief/rep/speak", constant: "SPEECH_URL", method: "POST", bodyKey: "speech" },
  { file: "src/features/debrief/clients/save.ts", url: "/api/debrief/rep/save", constant: "SAVE_URL", method: "POST", bodyKey: "debrief" },
];

function* files(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (entry.isFile()) yield path;
  }
}

describe("network guard: the real source tree", () => {
  const sources: Record<string, string> = {};
  for (const file of files(join(ROOT, "src"))) {
    if ([".ts", ".tsx", ".mts", ".mjs"].includes(extname(file))) sources[relative(ROOT, file).split("\\").join("/")] = readFileSync(file, "utf8");
  }

  it("holds: only the four allowed files request anything, each only its own literal URL", () => {
    assert.deepEqual(networkViolations(sources, ALLOWED), []);
  });

  it("the globe's three allowed files are the only globe files that can request, and they ask for the globe's URLs, not the workspace's", () => {
    const globe = Object.keys(sources).filter((f) => f.startsWith("src/features/globe/") || f.startsWith("src/app/globe/"));
    const requesting = globe.filter((f) => /\bfetch\s*\(|XMLHttpRequest|\bWebSocket\b|\bEventSource\b|sendBeacon/.test(sources[f])).sort();
    assert.deepEqual(requesting, [
      "src/features/globe/ask-client.ts",
      "src/features/globe/block-rows-client.ts",
      "src/features/globe/district-team-client.ts",
      "src/features/globe/india-layer-client.ts",
      "src/features/globe/layer-client.ts",
      "src/features/globe/lenses/customers-client.ts",
      "src/features/globe/lenses/dealers-client.ts",
      "src/features/globe/lenses/retailers-client.ts",
      "src/features/globe/speak-client.ts",
      "src/features/globe/team-clients/apply.ts",
      "src/features/globe/team-clients/change.ts",
      "src/features/globe/team-clients/edit.ts",
      "src/features/globe/team-clients/history.ts",
      "src/features/globe/team-clients/latest.ts",
      "src/features/globe/team-clients/people.ts",
      "src/features/globe/team-clients/preview.ts",
      "src/features/globe/team-clients/restore.ts",
      "src/features/globe/voice-client.ts",
    ]);
    assert.match(sources["src/features/globe/layer-client.ts"], /const LAYER_URL = "\/geo\/globe-boundaries\.json";/);
    assert.doesNotMatch(sources["src/features/globe/layer-client.ts"], /"\/geo\/boundaries\.json"/);
  });

  it("the server route for the globe's file is a GET that reads no request input and takes no URL", () => {
    for (const file of ["src/app/geo/globe-boundaries.json/route.ts", "src/app/geo/india-boundaries.json/route.ts"]) {
      const route = sources[file].replace(/\/\*[\s\S]*?\*\//g, "");
      assert.match(route, /export async function GET\(\)/, `${file}: no request argument: nothing from the caller can choose a file`);
      assert.match(route, /path\.join\(process\.cwd\(\), "data", "generated"\)/);
      assert.doesNotMatch(route, /request|searchParams|params|headers\(|cookies\(/);
    }
  });
});

describe("network guard: it still blocks everything else", () => {
  const client = (url: string, extra = "") => `const LAYER_URL = "${url}";\nexport const load = (s: AbortSignal) => fetch(LAYER_URL, { signal: s, cache: "no-cache" });\n${extra}`;
  const good = { "src/features/globe/layer-client.ts": client("/geo/globe-boundaries.json"), "src/features/territory/components/Workspace.tsx": client("/geo/globe-boundaries.json") };
  const flagged = (sources: Record<string, string>) => networkViolations({ ...good, ...sources }, ALLOWED);

  it("accepts the two allowed requests as written", () => {
    assert.deepEqual(networkViolations(good, ALLOWED), []);
  });

  it("blocks an external URL in an allowed file, an absolute same-host URL, a protocol-relative URL and a parent path", () => {
    for (const url of ["https://example.test/outlines.json", "http://127.0.0.1:3000/geo/globe-boundaries.json", "//cdn.example.test/outlines.json", "/geo/../secret.json", "/geo/globe-boundaries.json?x=1"]) {
      assert.notDeepEqual(flagged({ "src/features/globe/layer-client.ts": client(url) }), [], url);
    }
  });

  it("blocks a file asking for a URL other than its own (the old workspace layer, or another file's route)", () => {
    // Both maps read the globe's validated outlines; the retired workspace layer and the team routes are not theirs to ask for.
    assert.match(flagged({ "src/features/globe/layer-client.ts": client("/geo/boundaries.json") }).join("\n"), /requests \/geo\/boundaries\.json, not \/geo\/globe-boundaries\.json/);
    assert.match(flagged({ "src/features/territory/components/Workspace.tsx": client("/geo/boundaries.json") }).join("\n"), /requests \/geo\/boundaries\.json, not \/geo\/globe-boundaries\.json/);
    assert.match(flagged({ "src/features/territory/components/Workspace.tsx": client("/api/globe/block-rows") }).join("\n"), /not \/geo\/globe-boundaries\.json/);
  });

  it("blocks an arbitrary fetch URL: a variable, a template, a parameter or a concatenation, in any file", () => {
    const attempts = [
      'export const a = (u: string) => fetch(u);',
      "export const b = (id: string) => fetch(`/geo/${id}.json`);",
      'export const c = () => fetch("/api/anything");',
      'export const d = (p: string) => fetch("/geo/" + p);',
      'export const e = () => window.fetch("https://example.test/x");',
    ];
    for (const code of attempts) assert.match(flagged({ "src/features/globe/other.ts": code }).join("\n"), /not on the allowed list/, code);
    for (const code of attempts) assert.notDeepEqual(flagged({ "src/features/globe/layer-client.ts": client("/geo/globe-boundaries.json", code) }), [], `second fetch in the allowed file: ${code}`);
  });

  it("blocks XHR, sockets, event streams, beacons and geolocation, in any file, allowed or not", () => {
    const attempts = [
      'new XMLHttpRequest().open("GET", "/geo/globe-boundaries.json");',
      'new WebSocket("ws://127.0.0.1:3000/x");',
      'new EventSource("/geo/globe-boundaries.json");',
      'navigator.sendBeacon("/geo/globe-boundaries.json", "x");',
      "navigator.geolocation.getCurrentPosition(() => {});",
    ];
    for (const code of attempts) {
      assert.match(flagged({ "src/features/globe/other.ts": code }).join("\n"), /not on the allowed list/, code);
      assert.match(flagged({ "src/features/globe/layer-client.ts": client("/geo/globe-boundaries.json", code) }).join("\n"), /XHR, a socket|not hold exactly one fetch/, `in the allowed file: ${code}`);
    }
  });

  it("blocks a new file that is not on the list even if it copies the allowed code exactly", () => {
    assert.match(flagged({ "src/features/globe/second-client.ts": client("/geo/globe-boundaries.json") }).join("\n"), /second-client\.ts: .*not on the allowed list/);
  });

  it("blocks an allowed file that stops using its constant, or declares it twice", () => {
    assert.notDeepEqual(flagged({ "src/features/globe/layer-client.ts": 'export const x = () => fetch("/geo/globe-boundaries.json");' }), []);
    assert.notDeepEqual(flagged({ "src/features/globe/layer-client.ts": client("/geo/globe-boundaries.json", 'const OTHER = "/x"; fetch(OTHER);') }), []);
  });
});

describe("network guard: the block-rows POST", () => {
  const post = (url: string, init = 'method: "POST",\n    headers: { "Content-Type": "application/json" },\n    body: JSON.stringify({ blockId }),\n    signal,\n    cache: "no-store",', extra = "") =>
    `const BLOCK_ROWS_URL = "${url}";\nexport const load = async (blockId: string, signal: AbortSignal) => {\n  const response = await fetch(BLOCK_ROWS_URL, {\n    ${init}\n  });\n  return response;\n};\n${extra}`;
  const FILE = "src/features/globe/block-rows-client.ts";
  const flagged = (text: string) => networkViolations({ [FILE]: text }, ALLOWED);

  it("the real client sends exactly one fetch: the approved literal URL, method POST, body { blockId }, never cached", () => {
    const source = readFileSync(join(ROOT, FILE), "utf8");
    assert.match(source, /const BLOCK_ROWS_URL = "\/api\/globe\/block-rows";/);
    assert.match(source, /method: "POST"/);
    assert.match(source, /body: JSON\.stringify\(\{ blockId \}\)/);
    assert.match(source, /cache: "no-store"/);
    assert.deepEqual(flagged(source), []);
  });

  it("accepts the POST as written", () => {
    assert.deepEqual(flagged(post("/api/globe/block-rows")), []);
  });

  it("blocks a different URL, a query string, an absolute URL and the other globe URLs", () => {
    for (const url of ["/api/globe/block-rows?blockId=GB-1", "/api/globe/other", "https://example.test/api/globe/block-rows", "/geo/globe-boundaries.json", "/api/globe/../x"]) {
      assert.notDeepEqual(flagged(post(url)), [], url);
    }
  });

  it("blocks a GET, another method, a missing method and a body that is not exactly { blockId }", () => {
    assert.match(flagged(post("/api/globe/block-rows", 'method: "GET",\n    body: JSON.stringify({ blockId }),')).join("\n"), /not method: "POST"/);
    assert.match(flagged(post("/api/globe/block-rows", 'method: "PUT",\n    body: JSON.stringify({ blockId }),')).join("\n"), /not method: "POST"/);
    assert.match(flagged(post("/api/globe/block-rows", "signal,\n    cache: \"no-store\",")).join("\n"), /not method: "POST"/);
    for (const body of ["JSON.stringify({ blockId, extra: 1 })", "JSON.stringify({ id: blockId })", "JSON.stringify(blockId)", "blockId", "JSON.stringify({ blockId: blockId.toLowerCase() })"]) {
      assert.match(flagged(post("/api/globe/block-rows", `method: "POST",\n    body: ${body},`)).join("\n"), /body is not exactly/, body);
    }
  });

  it("blocks a second fetch, other channels, and a plain GET entry that starts sending a body", () => {
    assert.notDeepEqual(flagged(post("/api/globe/block-rows", undefined, 'fetch("/api/other");')), []);
    assert.notDeepEqual(flagged(post("/api/globe/block-rows", undefined, 'navigator.sendBeacon("/api/globe/block-rows", "x");')), []);
    const layer = 'const LAYER_URL = "/geo/globe-boundaries.json";\nexport const a = () => fetch(LAYER_URL, { method: "POST", body: JSON.stringify({ blockId }) });';
    assert.match(networkViolations({ "src/features/globe/layer-client.ts": layer }, ALLOWED).join("\n"), /plain GET entry/);
  });
});

describe("network guard: the district-team POST", () => {
  const FILE = "src/features/globe/district-team-client.ts";
  const post = (url: string, body = "JSON.stringify({ districtId })") =>
    `const DISTRICT_TEAM_URL = "${url}";\nexport const load = async (districtId: string, signal: AbortSignal) => {\n  const response = await fetch(DISTRICT_TEAM_URL, {\n    method: "POST",\n    body: ${body},\n    signal,\n    cache: "no-store",\n  });\n  return response;\n};\n`;
  const flagged = (text: string) => networkViolations({ [FILE]: text }, ALLOWED);

  it("the real client is the one allowed POST of { districtId }", () => {
    assert.deepEqual(flagged(readFileSync(join(ROOT, FILE), "utf8")), []);
  });

  it("blocks another URL, and a body that is not exactly { districtId }", () => {
    assert.notDeepEqual(flagged(post("/api/globe/block-rows")), []);
    for (const body of ["JSON.stringify({ blockId })", "JSON.stringify({ districtId, x: 1 })", "districtId"]) {
      assert.match(flagged(post("/api/globe/district-team", body)).join("\n"), /body is not exactly JSON\.stringify\(\{ districtId \}\)/, body);
    }
  });
});
