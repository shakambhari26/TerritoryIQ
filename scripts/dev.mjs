/**
 * npm run dev: starts the local Visit Intelligence service (services/visit-intel) next to `next dev`.
 *
 * package.json runs `node scripts/dev.mjs next dev -H 127.0.0.1`; everything after the script name is the Next.js
 * command, so the loopback bind stays visible in package.json (tests/unit/local-boundary.test.mts checks it) and
 * `npm run dev -- -p 3001` still works.
 *
 * The service is started only when all of these hold, and Next.js starts either way:
 *   - VISIT_INTEL_AUTOSTART is not "0";
 *   - VISIT_INTEL_URL (shell, .env.local or .env) is a loopback address such as http://127.0.0.1:8100;
 *   - nothing already answers on its /health (a running copy is reused, not duplicated);
 *   - a Python with the service's requirements is found: VISIT_INTEL_PYTHON, else ~/.venvs/visit-intel, else
 *     services/visit-intel/.venv.
 * It binds 127.0.0.1 only. It gets the shell environment plus VISIT_INTEL_API_KEY, not the rest of .env.local, so
 * it uses its own local database (services/visit-intel/visit_intel.db) unless DATABASE_URL is set in the shell.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serviceDir = path.join(root, "services", "visit-intel");
const tag = "[visit-intel]";
const log = (message) => console.log(`${tag} ${message}`);

const [command, ...nextArgs] = process.argv.slice(2);
if (command !== "next") {
  console.error("Usage: node scripts/dev.mjs next <next arguments>");
  process.exit(1);
}

/** Minimal KEY=value reader for .env files: enough for the two variables this script needs. */
function readEnvFile(file) {
  const values = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    let value = match[2];
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    values[match[1]] = value;
  }
  return values;
}

// Same precedence as Next.js: the shell wins, then .env.local, then .env.
const fileEnv = { ...readEnvFile(path.join(root, ".env")), ...readEnvFile(path.join(root, ".env.local")) };
const setting = (name) => (process.env[name] ?? fileEnv[name] ?? "").trim();

function findPython() {
  const windows = process.platform === "win32";
  const candidates = [
    setting("VISIT_INTEL_PYTHON"),
    path.join(os.homedir(), ".venvs", "visit-intel", windows ? "Scripts/python.exe" : "bin/python"),
    path.join(serviceDir, ".venv", windows ? "Scripts/python.exe" : "bin/python"),
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? null;
}

async function healthy(baseUrl) {
  try {
    return (await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

/** Prefixes each line of a child's output so service lines are told apart from Next.js lines. */
function pipeLines(stream, write) {
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) if (line.trim()) write(`${tag} ${line}\n`);
  });
}

let service = null;

async function startService() {
  if (setting("VISIT_INTEL_AUTOSTART") === "0") return;
  const raw = setting("VISIT_INTEL_URL").replace(/\/+$/, "");
  if (!raw) return;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return;
  }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return; // a remote service: nothing to start
  const port = url.port || (url.protocol === "https:" ? "443" : "80");

  if (await healthy(raw)) {
    log(`already running at ${raw}`);
    return;
  }
  const python = findPython();
  if (!python) {
    log("not started: no Python environment found. Set it up once with:");
    log(`  uv venv --python 3.13 ${path.join(os.homedir(), ".venvs", "visit-intel")}`);
    log(`  uv pip install --python <that venv's python> -r services/visit-intel/requirements.txt`);
    log("or set VISIT_INTEL_PYTHON. Visit Insights will say the service did not respond.");
    return;
  }
  const key = setting("VISIT_INTEL_API_KEY");
  if (!key) {
    log("not started: VISIT_INTEL_API_KEY is not set in .env.local.");
    return;
  }

  service = spawn(
    python,
    ["-m", "uvicorn", "visit_intel.api:app", "--app-dir", "src", "--host", "127.0.0.1", "--port", port, "--no-access-log"],
    // Shares this console (no windowsHide), so Ctrl+C in the terminal reaches it as well as Next.js.
    { cwd: serviceDir, env: { ...process.env, VISIT_INTEL_API_KEY: key }, stdio: ["ignore", "pipe", "pipe"] },
  );
  pipeLines(service.stdout, (line) => process.stdout.write(line));
  pipeLines(service.stderr, (line) => process.stderr.write(line));
  service.on("error", (error) => log(`could not start: ${error.message}`));
  service.on("exit", (code, signal) => {
    if (!shuttingDown) log(`stopped (${signal ?? `exit code ${code}`}). Next.js keeps running; restart npm run dev to retry.`);
    service = null;
  });
}

let shuttingDown = false;
function stopService() {
  shuttingDown = true;
  if (!service || service.exitCode !== null || service.signalCode !== null) return;
  if (process.platform === "win32") {
    // A venv's python.exe is a launcher that runs the real interpreter as a child; kill() would stop only the
    // launcher and leave the server holding the port. taskkill /T takes the whole tree. Synchronous, so it also
    // works from the process "exit" handler.
    spawnSync("taskkill", ["/T", "/F", "/PID", String(service.pid)], { stdio: "ignore" });
  } else {
    service.kill();
  }
}

await startService();

const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
const next = spawn(process.execPath, [nextBin, ...nextArgs], { cwd: root, stdio: "inherit" });

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopService();
    next.kill(signal);
  });
}
next.on("exit", (code, signal) => {
  stopService();
  process.exit(code ?? (signal ? 1 : 0));
});
process.on("exit", stopService);
