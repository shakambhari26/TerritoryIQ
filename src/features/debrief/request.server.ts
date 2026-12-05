import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { isSameOrigin } from "@/features/visit-insights/label-form";
import { applicable, check, isKind, isLang, questionById, type Answer, type AnswerValue, type Kind, type Lang } from "./questions";
import { debriefStore, isDebriefToken, isExpired, type Debrief } from "./store.server";

/**
 * Checks shared by the debrief routes.
 *
 * Rep routes (/api/debrief/rep/*): reps have no TerritoryIQ account, so the proxy lets these through and the link
 * token in the body is the key; it opens one debrief and nothing else. Same site only, JSON only, size-capped, and the
 * AI routes are rate-limited per debrief.
 *
 * Frontier routes (/api/debrief/v1/*): server to server, with DEBRIEF_API_KEY (at least 32 characters) in X-API-Key or
 * `Authorization: Bearer`. Unset key = the routes answer 503 and do nothing.
 */

export const HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } as const;
export const fail = (status: number, error: string) => Response.json({ error }, { status, headers: HEADERS });
export const ok = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });

export async function readJson(request: Request, maxBytes: number, { sameSite = true } = {}): Promise<Record<string, unknown> | Response> {
  if (sameSite && !isSameOrigin(request.headers)) return fail(403, "Cross-site request refused.");
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return fail(415, "The request must be application/json.");
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) return fail(413, "The request is too large.");
  const text = await request.text();
  if (text.length > maxBytes) return fail(413, "The request is too large.");
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body !== "object" || body === null || Array.isArray(body)) return fail(400, "The request body must be a JSON object.");
    return body as Record<string, unknown>;
  } catch {
    return fail(400, "The request body is not valid JSON.");
  }
}

/**
 * The rep routes take a body of exactly one key holding an object (`{ answer }`, `{ speech }`, `{ debrief }`), the
 * shape the app's network guard allows (tests/unit/helpers/network-guard.mts).
 */
export function one(body: Record<string, unknown>, key: string): Record<string, unknown> | Response {
  const keys = Object.keys(body);
  const inner = body[key];
  if (keys.length !== 1 || keys[0] !== key || typeof inner !== "object" || inner === null || Array.isArray(inner)) {
    return fail(400, `The request must hold exactly one key, ${key}, with an object.`);
  }
  return inner as Record<string, unknown>;
}

/** The debrief a rep's token opens, still open for answers. */
export async function openDebrief(token: unknown): Promise<Debrief | Response> {
  if (!isDebriefToken(token)) return fail(404, "This debrief link is not valid.");
  const d = await debriefStore().byToken(token);
  if (!d) return fail(404, "This debrief link is not valid.");
  if (d.status === "submitted") return fail(409, "This debrief was already submitted.");
  if (isExpired(d)) return fail(410, "This debrief link has expired.");
  return d;
}

/** At most 200 AI calls (readings and spoken questions) per debrief per hour: a full debrief needs about 30. */
const LIMIT = 200;
const used = new Map<number, { count: number; since: number }>();
export function allowAi(id: number, now = Date.now()): boolean {
  const u = used.get(id);
  if (!u || now - u.since > 3_600_000) {
    if (used.size > 5000) used.clear();
    used.set(id, { count: 1, since: now });
    return true;
  }
  u.count += 1;
  return u.count <= LIMIT;
}

// ------------------------------------------------------------------ Frontier --
const digest = (s: string) => createHash("sha256").update(s).digest();

export function frontierAuthorized(request: Request, env: Record<string, string | undefined> = process.env): "ok" | "off" | "denied" {
  const expected = env.DEBRIEF_API_KEY?.trim() ?? "";
  if (expected.length < 32) return "off";
  const given = request.headers.get("x-api-key")?.trim() || /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim() || "";
  return given && timingSafeEqual(digest(given), digest(expected)) ? "ok" : "denied";
}

export function frontierGate(request: Request): Response | null {
  const auth = frontierAuthorized(request);
  if (auth === "off") return fail(503, "The debrief API is not switched on (DEBRIEF_API_KEY is not set).");
  if (auth === "denied") return fail(401, "A valid API key is required.");
  return null;
}

/** The address reps open: PUBLIC_BASE_URL when set, otherwise this request's own host. */
export function baseUrl(request: Request): string {
  const set = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
  if (set && /^https?:\/\//.test(set)) return set;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  const proto = request.headers.get("x-forwarded-proto") === "https" ? "https" : new URL(request.url).protocol.replace(":", "");
  return `${proto}://${host}`;
}

export const repLink = (request: Request, d: Debrief) => `${baseUrl(request)}/d?t=${d.token}`;

// ------------------------------------------------------------------- answers --

/**
 * The answers a page sends, re-checked here: only questions of this kind, each value through `check()`, the rep's
 * words capped. With `complete`, every question that applies must have a good answer.
 */
export function cleanAnswers(kind: Kind, raw: unknown, today: string, complete: boolean): { answers: Answer[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length > 40) return { error: "answers must be a list." };
  const byQ = new Map<string, Answer>();
  const nowIso = new Date().toISOString();
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const a = item as Record<string, unknown>;
    const q = typeof a.q === "string" ? questionById(kind, a.q) : undefined;
    if (!q) continue;
    const c = check(q, a.value as AnswerValue, today);
    if (!c.ok) {
      if (complete) return { error: `The answer to "${q.ask.en}" is not complete.` };
      continue;
    }
    const via = a.via === "voice" || a.via === "typed" || a.via === "frontier" ? a.via : "tap";
    const words = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 600) : undefined);
    const at = typeof a.at === "string" && !Number.isNaN(Date.parse(a.at)) && Math.abs(Date.parse(a.at) - Date.now()) < 7 * 86_400_000 ? new Date(a.at).toISOString() : nowIso;
    byQ.set(q.id, { q: q.id, value: c.value, heard: words(a.heard), english: words(a.english), via, at });
  }
  // Keep only the questions that still apply (an answer that switched a later question off drops it).
  const values = Object.fromEntries([...byQ].map(([id, a]) => [id, a.value]));
  const asked = applicable(kind, values);
  if (complete) {
    const gap = asked.find((q) => !byQ.has(q.id));
    if (gap) return { error: `"${gap.ask.en}" is not answered yet.` };
  }
  return { answers: asked.flatMap((q) => (byQ.has(q.id) ? [byQ.get(q.id)!] : [])) };
}

export const pickKind = (v: unknown): Kind | null => (isKind(v) ? v : null);
export const pickLang = (v: unknown): Lang | null => (isLang(v) ? v : null);
