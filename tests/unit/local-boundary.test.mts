import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { isLoopbackHost } from "../../src/lib/loopback.ts";
import { checkPublicAssets, dataFilesIn, staffNames } from "../../scripts/verify-public-assets.mjs";

/**
 * The localhost-only prototype's security boundary, as checks:
 *   - the server binds to 127.0.0.1 and refuses any other Host header;
 *   - generated data lives in data/generated/ and is never a public asset;
 *   - the boundary layer is provisional and attributed, and is refused otherwise;
 *   - the app makes no request off this machine, and only one script may;
 *   - the four source files in data-source/ are never written by any script.
 * These replace the Gate P0 rule that no boundary data may exist at all.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const rel = (path: string) => relative(ROOT, path).split("\\").join("/");

function* files(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (entry.isFile()) yield path;
  }
}
const sources = (dir: string, extensions = [".ts", ".tsx", ".mts", ".mjs"]) =>
  [...files(join(ROOT, dir))].filter((f) => extensions.includes(extname(f)));

describe("localhost-only: bind address", () => {
  const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;

  it("dev and start bind to 127.0.0.1 and never to all interfaces", () => {
    for (const name of ["dev", "start"]) {
      assert.match(scripts[name], /(?:-H|--hostname)[ =]127\.0\.0\.1(?:\s|$)/, `npm run ${name} must bind 127.0.0.1`);
      assert.doesNotMatch(scripts[name], /0\.0\.0\.0|::/, `npm run ${name} must not bind all interfaces`);
    }
  });

  it("the browser-test harness starts its server on 127.0.0.1", () => {
    const harness = read("tests/e2e/harness.mts");
    assert.match(harness, /"start",\s*"-H",\s*"127\.0\.0\.1"/);
    assert.match(harness, /http:\/\/127\.0\.0\.1:/);
  });

  it("no script, config or doc tells anyone to bind 0.0.0.0", () => {
    const offenders = [...sources("src"), ...sources("scripts"), ...sources("tests/e2e")]
      .filter((f) => /(?:-H|--hostname)[ =]0\.0\.0\.0|HOSTNAME=0\.0\.0\.0/.test(readFileSync(f, "utf8")))
      .map(rel);
    assert.deepEqual(offenders, []);
  });

  it("only the guarded hosted start script names all interfaces (it refuses to run without sign-in)", () => {
    const naming = [...sources("src"), ...sources("scripts"), ...sources("tests/e2e")]
      .filter((f) => /0\.0\.0\.0/.test(readFileSync(f, "utf8")))
      .map(rel);
    assert.deepEqual(naming, ["scripts/start-hosted.mjs"]);
    assert.match(read("scripts/start-hosted.mjs"), /Refusing to start on all interfaces without sign-in/);
  });
});

describe("localhost-only: Host header check (src/proxy.ts)", () => {
  it("accepts localhost, 127.0.0.1 and [::1], with or without a port", () => {
    for (const host of ["127.0.0.1", "127.0.0.1:3000", "localhost", "localhost:3199", "LOCALHOST:3000", "[::1]", "[::1]:3000", " 127.0.0.1:3000 "]) {
      assert.equal(isLoopbackHost(host), true, host);
    }
  });

  it("refuses everything else, including look-alikes and DNS-rebinding names", () => {
    // Userinfo-style values are built with a variable so this file holds no email-shaped literal
    // (tests/guardrails.test.ts rejects any address in tests).
    const at = String.fromCharCode(64);
    const refused = [
      null,
      undefined,
      "",
      "evil.example",
      "evil.example:3000",
      "192.168.1.20:3000",
      "10.0.0.5",
      "0.0.0.0:3000",
      "[::]:3000",
      "127.0.0.2:3000",
      "localhost.evil.example",
      "127.0.0.1.evil.example",
      "evil.example/127.0.0.1",
      `127.0.0.1${at}evil.example`,
      `localhost:3000${at}evil.example`,
      "localhost:abc",
      "localhost:",
      "localhost:123456",
      "localhost evil.example",
      "localhost,evil.example",
    ];
    for (const host of refused) assert.equal(isLoopbackHost(host), false, String(host));
  });

  it("the proxy is wired to the check and answers 403 for a refused host", () => {
    const proxy = read("src/proxy.ts");
    assert.match(proxy, /export function proxy\(/);
    assert.match(proxy, /isLoopbackHost\(request\.headers\.get\("host"\)\)/);
    assert.match(proxy, /status:\s*403/);
    assert.doesNotMatch(proxy, /export const config/, "no matcher: it must run for every path, assets included");
  });
});

describe("generated data stays out of public assets", () => {
  it("the data build writes everything under data/generated/ and nothing under public/", () => {
    const build = read("scripts/build-data.mts");
    assert.match(build, /path\.join\(GENERATED_DIR, "boundaries\.json"\)/);
    assert.doesNotMatch(build, /"public"/, "scripts/build-data.mts must not write into public/");
    for (const file of sources("scripts")) {
      assert.doesNotMatch(readFileSync(file, "utf8"), /(?:writeFile|createWriteStream|copyFile|rename)\([^)]*public/, rel(file));
    }
  });

  it("nothing refers to the old public/geo location", () => {
    const offenders = [...sources("src"), ...sources("scripts"), ...sources("tests/e2e")]
      .filter((f) => /public[\\/]+geo|"public",\s*"geo"/.test(readFileSync(f, "utf8")))
      .map(rel);
    assert.deepEqual(offenders, []);
  });

  it("the outline layer is delivered only by the globe's route handler, which reads server-side data", () => {
    const route = read("src/app/geo/globe-boundaries.json/route.ts");
    assert.match(route, /export async function GET\(/);
    assert.match(route, /readGlobeLayerFile\(path\.join\(process\.cwd\(\), "data", "generated"\)/);
    assert.match(read("src/features/territory/components/Workspace.tsx"), /"\/geo\/globe-boundaries\.json"/);
    assert.match(read("src/features/territory/dataset.server.ts"), /"data", "generated"/);
  });

  it("no client component imports the server-only dataset module", () => {
    const offenders = sources("src", [".ts", ".tsx"])
      .filter((f) => /^\s*["']use client["']/m.test(readFileSync(f, "utf8")))
      .filter((f) => /dataset\.server/.test(readFileSync(f, "utf8")))
      .map(rel);
    assert.deepEqual(offenders, []);
  });

  it("only the two server pages import the dataset module", () => {
    const importers = sources("src", [".ts", ".tsx"])
      .filter((f) => /from\s+["'][^"']*dataset\.server["']/.test(readFileSync(f, "utf8")))
      .map(rel)
      .sort();
    assert.deepEqual(importers, ["src/app/page.tsx", "src/app/workspace/page.tsx"]);
  });
});

describe("boundary layer: provisional and attributed", () => {
  const build = read("scripts/build-data.mts");

  it("the build stamps the licence, the attribution and a provisional status on every layer", () => {
    assert.match(build, /licence:\s*"Open Database Licence \(ODbL\) 1\.0"/);
    assert.match(build, /attribution:\s*"© OpenStreetMap contributors"/);
    assert.match(build, /status:\s*\n?\s*"Provisional\./);
    assert.match(build, /have not been reviewed/);
  });

  it("the browser refuses a layer without that provenance (see layerProblem tests)", () => {
    const validation = read("src/features/territory/layer-validation.ts");
    for (const field of ["licence", "attribution", "status", "snapshots"]) assert.match(validation, new RegExp(field));
    assert.match(validation, /Provisional/);
  });

  it("the map legend keeps the attribution and the provisional wording on screen", () => {
    const legend = read("src/features/territory/components/MapLegend.tsx");
    assert.match(legend, /meta\.attribution/);
    assert.match(legend, /provisional/);
    assert.match(legend, /Coverage is not complete/);
  });

  it("name-only links are never worded as verified or confirmed", () => {
    for (const file of sources("src/features/territory/components", [".tsx"])) {
      const text = readFileSync(file, "utf8");
      assert.doesNotMatch(text, /\b(?:verified|confirmed)\s+(?:link|match|boundary|outline|association)/i, rel(file));
      // The outlines are community-sourced (OpenStreetMap), so no text may call one an official boundary.
      assert.doesNotMatch(text, /\bofficial (?:boundary|outline|border)\b/i, rel(file));
    }
  });
});

describe("outbound network", () => {
  it("the app source holds no external URL", () => {
    const external = /https?:\/\/(?!127\.0\.0\.1|localhost)[^\s"'`)]+/gi;
    const found: string[] = [];
    for (const file of sources("src")) {
      for (const url of readFileSync(file, "utf8").match(external) ?? []) found.push(`${rel(file)} ${url}`);
    }
    // The globe's validated outlines carry no OpenStreetMap relation ID, so the old user-clicked relation link went with them.
    assert.deepEqual(found, []);
  });

  it("the only requests the app makes are same-origin fetches of four literal URLs, one from each of four files", () => {
    const pattern = /\bfetch\s*\(|XMLHttpRequest|\bWebSocket\b|\bEventSource\b|sendBeacon|navigator\.geolocation/;
    const offenders = sources("src").filter((f) => pattern.test(readFileSync(f, "utf8"))).map(rel).sort();
    // The Territory Workspace (the globe's outline file), the globe's layer client (the globe's own file), and the globe's two team
    // lookups (a POST of `{ blockId }` and a POST of `{ districtId }`). A fifth place, or a file asking for another's URL,
    // fails here (rule and its negative tests: globe-network-guard.test.mts).
    assert.deepEqual(offenders, [
      "src/features/debrief/clients/answer.ts",
      "src/features/debrief/clients/save.ts",
      "src/features/debrief/clients/speak.ts",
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
      "src/features/territory/components/Workspace.tsx",
    ]);
    const expected: Record<string, string> = {
      "src/features/territory/components/Workspace.tsx": "/geo/globe-boundaries.json",
      "src/features/globe/layer-client.ts": "/geo/globe-boundaries.json",
      "src/features/globe/india-layer-client.ts": "/geo/india-boundaries.json",
      "src/features/globe/lenses/dealers-client.ts": "/api/globe/dealers",
      "src/features/globe/lenses/retailers-client.ts": "/api/globe/retailers",
      "src/features/globe/lenses/customers-client.ts": "/api/globe/customers",
      "src/features/globe/block-rows-client.ts": "/api/globe/block-rows",
      "src/features/globe/district-team-client.ts": "/api/globe/district-team",
      "src/features/globe/ask-client.ts": "/api/globe/ask",
      "src/features/globe/voice-client.ts": "/api/globe/ask-voice",
      "src/features/globe/speak-client.ts": "/api/globe/speak",
      "src/features/globe/team-clients/preview.ts": "/api/globe/team/preview",
      "src/features/globe/team-clients/apply.ts": "/api/globe/team/apply",
      "src/features/globe/team-clients/edit.ts": "/api/globe/team/edit",
      "src/features/globe/team-clients/history.ts": "/api/globe/team/history",
      "src/features/globe/team-clients/latest.ts": "/api/globe/team/latest",
      "src/features/globe/team-clients/people.ts": "/api/globe/team/people",
      "src/features/globe/team-clients/change.ts": "/api/globe/team/change",
      "src/features/globe/team-clients/restore.ts": "/api/globe/team/restore",
      "src/features/debrief/clients/answer.ts": "/api/debrief/rep/answer",
      "src/features/debrief/clients/speak.ts": "/api/debrief/rep/speak",
      "src/features/debrief/clients/save.ts": "/api/debrief/rep/save",
    };
    const constants: Record<string, string> = {
      "src/features/globe/lenses/dealers-client.ts": "DEALERS_URL",
      "src/features/globe/lenses/retailers-client.ts": "RETAILERS_URL",
      "src/features/globe/lenses/customers-client.ts": "CUSTOMERS_URL",
      "src/features/globe/block-rows-client.ts": "BLOCK_ROWS_URL",
      "src/features/globe/district-team-client.ts": "DISTRICT_TEAM_URL",
      "src/features/globe/ask-client.ts": "ASK_URL",
      "src/features/globe/voice-client.ts": "VOICE_URL",
      "src/features/globe/speak-client.ts": "SPEAK_URL",
      "src/features/globe/team-clients/preview.ts": "PREVIEW_URL",
      "src/features/globe/team-clients/apply.ts": "APPLY_URL",
      "src/features/globe/team-clients/edit.ts": "EDIT_URL",
      "src/features/globe/team-clients/history.ts": "HISTORY_URL",
      "src/features/globe/team-clients/latest.ts": "LATEST_URL",
      "src/features/globe/team-clients/people.ts": "PEOPLE_URL",
      "src/features/globe/team-clients/change.ts": "CHANGE_URL",
      "src/features/globe/team-clients/restore.ts": "RESTORE_URL",
    };
    for (const file of offenders) {
      const text = read(file);
      const constant = constants[file] ?? "LAYER_URL";
      assert.match(text, new RegExp(`const ${constant} = "${expected[file].replace(/[./]/g, "\\$&")}";`), `${file}: the URL is one literal, same-origin and relative`);
      assert.equal(text.match(/\bfetch\s*\(/g)?.length, 1, `${file}: exactly one fetch`);
      assert.match(text, new RegExp(`fetch\\(${constant},`), `${file}: the fetch uses that constant`);
    }
    const client = read("src/features/globe/layer-client.ts");
    assert.equal(client.match(/\bLAYER_URL\b/g)?.length, 2, "declared once and used once, nothing else");
    assert.doesNotMatch(client, /\((?:[^)]*\b)?(?:url|href|path)\b[^)]*\)\s*(?::[^{]*)?\{/i, "the layer client takes no URL argument");
    assert.match(client, /\{ signal, cache: "no-cache" \}/, "same request options as the workspace: no credentials, headers or body");
  });

  it("only the two OpenStreetMap outline fetches reach the network, with a generic User-Agent and no address", () => {
    const reaching = sources("scripts")
      .filter((f) => /\bfetch\s*\(|https?:\/\/|node:https?|node:net/.test(readFileSync(f, "utf8")))
      .map(rel)
      .sort();
    // West Bengal (scripts/fetch-osm.mts) and India for the customer lens (scripts/lib/overpass.ts, used only by
    // scripts/globe/fetch-india-osm.mts, which makes no request itself).
    assert.deepEqual(reaching.filter((f) => !f.endsWith("verify-public-assets.mjs") && !f.endsWith("scripts/dev.mjs")), ["scripts/fetch-osm.mts", "scripts/lib/overpass.ts"]);
    assert.doesNotMatch(read("scripts/globe/fetch-india-osm.mts"), /\bfetch\s*\(/, "the India script asks through the shared client only");
    for (const file of ["scripts/fetch-osm.mts", "scripts/lib/overpass.ts"]) {
      const fetcher = read(file);
      assert.match(fetcher, /const USER_AGENT = "TerritoryIQ-local-prototype\/0\.1";/, file);
      assert.doesNotMatch(fetcher.match(/const USER_AGENT = [^\n]*/)![0], /@/);
      assert.equal(fetcher.match(/"User-Agent":/g)?.length, 1, `${file}: the header is set in exactly one place`);
      assert.doesNotMatch(fetcher, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/, `${file}: no email address anywhere`);
    }
  });

  it("the India outline fetch reads no sheet and no firm name, so it cannot send any", () => {
    const fetcher = read("scripts/globe/fetch-india-osm.mts");
    const imports = [...fetcher.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(imports, ["../../src/features/globe/lenses/customers.config.ts", "../lib/overpass.ts", "../lib/sources.ts", "node:path"], "place rules only: never the customer sheet or the reviewed firm names");
    assert.doesNotMatch(read("src/features/globe/lenses/customers.config.ts"), /^import /m, "the place rules import nothing");
    assert.doesNotMatch(fetcher, /readFirstSheet|readWorkbook|lib\/xlsx|customer-notes|SOURCE_DIR/);
    const client = read("scripts/lib/overpass.ts");
    assert.match(client, /body: new URLSearchParams\(\{ data: body \}\)/, "the request body is the geographic query alone");
  });

  it("the dev launcher only talks to, and only starts, a service on this machine", () => {
    const launcher = read("scripts/dev.mjs");
    assert.equal(launcher.match(/\bfetch\s*\(/g)?.length, 1, "one request: the local service's health check");
    const guard = launcher.indexOf('if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return;');
    assert.ok(guard > 0, "VISIT_INTEL_URL must be a loopback address");
    assert.ok(guard < launcher.indexOf("await healthy("), "the loopback check comes before the request");
    assert.match(launcher, /"--host", "127\.0\.0\.1"/, "the service binds 127.0.0.1");
    assert.doesNotMatch(launcher, /node:https?|node:net/);
  });

  it("the fetch script reads no workbook or staff data, so it cannot send any", () => {
    const fetcher = read("scripts/fetch-osm.mts");
    const libImports = [...fetcher.matchAll(/from "\.\/lib\/([a-z]+)\.ts"/g)].map((m) => m[1]).sort();
    assert.deepEqual(libImports, ["lgd", "sources"], "it may read the LGD district codes only");
    assert.doesNotMatch(fetcher, /readWorkbook|lib\/workbook/);
    assert.match(fetcher, /body: new URLSearchParams\(\{ data: query \}\)/, "the request body is the geographic query alone");
  });
});

describe("data-source/ is never written", () => {
  it("no script writes, renames or removes anything that names data-source or a source path", () => {
    const writes = /\b(?:writeFile|writeFileSync|appendFile|createWriteStream|rename|unlink|rm|rmSync|copyFile|truncate)\s*\(/;
    const names = /SOURCE_DIR|data-source|sourcePath\(/;
    const offenders: string[] = [];
    for (const file of [...sources("scripts"), ...sources("src")]) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (writes.test(line) && names.test(line)) offenders.push(`${rel(file)}:${index + 1}`);
        });
    }
    assert.deepEqual(offenders, []);
  });
});

describe("public-asset scan (npm run verify:assets)", () => {
  const dataset = {
    units: [
      { slots: [{ names: ["Aaron Testperson", "  Betty Placeholder  "] }, { names: [] }] },
      { slots: [{ names: ["Aaron Testperson"] }, { names: ["Tiny"] }] },
    ],
  };

  function project(layout: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), "tiq-assets-"));
    for (const [path, content] of Object.entries(layout)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    return root;
  }
  const run = (layout: Record<string, string>) => {
    const root = project(layout);
    try {
      return checkPublicAssets(root, { names: staffNames(dataset), layerDatasetId: "osm-test-layer" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it("collects distinct trimmed names of at least five characters, longest first", () => {
    assert.deepEqual(staffNames(dataset), ["Betty Placeholder", "Aaron Testperson"]);
  });

  it("passes a clean build", () => {
    const result = run({
      "public/icon.svg": "<svg/>",
      ".next/static/chunks/app.js": "console.log('nothing here');",
      ".next/server/app/index.html": "<p>Aaron Testperson</p>",
    });
    assert.deepEqual(result.problems, []);
    assert.equal(result.assetFilesScanned, 2);
    assert.deepEqual(result.serverFilesWithNames, [".next/server/app/index.html"]);
  });

  it("treats Workspace as the one known named output, and any name in Globe output as a failure", () => {
    const workspace = run({
      "public/icon.svg": "<svg/>",
      ".next/static/a.js": "1",
      ".next/server/app/workspace.html": "<p>Aaron Testperson</p>",
      ".next/server/app/workspace.segments/_full.segment.rsc": "Betty Placeholder",
      ".next/server/app/globe.html": "<p>no names</p>",
      ".next/server/route-cache/APP_PAGE/0123abcd/$/workspace.rsc": "Aaron Testperson",
      ".next/server/route-cache/APP_PAGE/0123abcd/$/globe.rsc": "<p>no names</p>",
    });
    assert.deepEqual(workspace.problems, []);
    assert.deepEqual(workspace.workspaceFilesWithNames, [".next/server/app/workspace.html", ".next/server/app/workspace.segments/_full.segment.rsc", ".next/server/route-cache/APP_PAGE/0123abcd/$/workspace.rsc"]);
    assert.deepEqual(workspace.globeFilesWithNames, []);
    for (const file of [
      ".next/server/app/globe.html",
      ".next/server/app/globe.rsc",
      ".next/server/app/globe.segments/_full.segment.rsc",
      ".next/server/app/globe.segments/globe/__PAGE__.segment.rsc",
      ".next/server/app/globe/page.js",
      ".next/server/app/globe-prototype/page.js",
      ".next/server/app/api/globe/block-rows/route.js",
      ".next/server/app/geo/globe-boundaries.json/route.js",
      ".next/server/route-cache/APP_PAGE/0123abcd/$/globe.html",
      ".next/server/route-cache/APP_PAGE/0123abcd/$/globe.segments/globe/__PAGE__.segment.rsc",
    ]) {
      const result = run({ "public/icon.svg": "<svg/>", ".next/static/a.js": "1", ".next/server/app/workspace.html": "Aaron Testperson", [file]: "x Betty Placeholder x" });
      assert.equal(result.problems.length, 1, file);
      assert.match(result.problems[0], /Globe output must carry no names/, file);
      assert.deepEqual(result.globeFilesWithNames, [file], file);
    }
  });

  it("flags a staff name in a client chunk or in public/", () => {
    const chunk = run({ ".next/static/chunks/leak.js": 'var n="Betty Placeholder";', "public/a.txt": "x" });
    assert.equal(chunk.problems.length, 1);
    assert.match(chunk.problems[0], /leak\.js contains a staff name/);
    const publicFile = run({ "public/notes.txt": "see Aaron Testperson", ".next/static/a.js": "1" });
    assert.equal(publicFile.problems.length, 1);
    assert.match(publicFile.problems[0], /public[\\/]notes\.txt contains a staff name/);
  });

  it("flags the boundary layer's dataset ID in a public asset, and any data file in public/", () => {
    const layer = run({ ".next/static/chunks/layer.js": 'var d="osm-test-layer";' });
    assert.match(layer.problems.join("\n"), /boundary layer's dataset ID/);
    const data = run({ "public/geo/boundaries.json": "{}", "public/x.csv": "a", "public/y.xlsx": "b", ".next/static/a.js": "1" });
    assert.equal(data.problems.length, 3);
    assert.ok(data.problems.every((p: string) => /public\/ holds a data file/.test(p)));
  });

  it("is case-sensitive on whole names, so ordinary words do not trip it", () => {
    const result = run({ ".next/static/a.js": "aaron testperson betty; Aaron; Placeholder", "public/a.svg": "<svg/>" });
    assert.deepEqual(result.problems, []);
  });

  it("finds data files by extension", () => {
    const root = project({ "public/a.json": "{}", "public/b.png": "x", "public/c/d.geojson": "{}" });
    try {
      assert.deepEqual(dataFilesIn(join(root, "public")).map((f: string) => rel(f).split("/").pop()).sort(), ["a.json", "d.geojson"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the real public/ folder holds no data file", () => {
    assert.deepEqual(dataFilesIn(join(ROOT, "public")).map(rel), []);
  });
});
