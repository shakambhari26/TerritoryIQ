import { connection } from "next/server";
import { readAnswer } from "@/features/debrief/ai.server";
import { describe, questionById, todayInIndia } from "@/features/debrief/questions";
import { allowAi, fail, ok, openDebrief, pickKind, pickLang, one, readJson } from "@/features/debrief/request.server";

/**
 * POST /api/debrief/rep/answer: one spoken (base64 16 kHz WAV, at most 45 s) or typed answer to one question.
 * Body: {"answer": {token, kind, lang, q, audio}} or {"answer": {token, kind, lang, q, text}}.
 * Returns {heard, english, value, ok, missing, readback}: what was heard, in English, the answer as a value, and the
 * value in the rep's language for them to confirm. Nothing is saved here; the audio is dropped after the AI reads it.
 */
export async function POST(request: Request) {
  await connection();
  const body = await readJson(request, 3 * 1024 * 1024);
  if (body instanceof Response) return body;
  const inner = one(body, "answer");
  if (inner instanceof Response) return inner;
  const d = await openDebrief(inner.token);
  if (d instanceof Response) return d;
  const kind = pickKind(inner.kind);
  const lang = pickLang(inner.lang);
  const q = kind && typeof inner.q === "string" ? questionById(kind, inner.q) : undefined;
  if (!kind || !lang || !q) return fail(400, "kind, lang and q must name a question.");

  let input: { audio: string } | { text: string };
  if (typeof inner.audio === "string") {
    const raw = Buffer.from(inner.audio, "base64");
    if (raw.length < 1000 || raw.subarray(0, 4).toString("ascii") !== "RIFF") return fail(400, "audio must be a WAV recording.");
    input = { audio: inner.audio };
  } else if (typeof inner.text === "string" && inner.text.trim() && inner.text.length <= 600) {
    input = { text: inner.text.trim() };
  } else {
    return fail(400, "Send audio or text.");
  }
  if (!allowAi(d.id)) return fail(429, "Too many tries on this debrief. Wait a while, or tap the answers.");

  const reading = await readAnswer(q, input, { lang, today: todayInIndia(), customer: d.customerName });
  if ("error" in reading) return fail(reading.status, reading.error);
  const c = reading.checked;
  return ok({
    heard: reading.heard,
    english: reading.english,
    value: c.value,
    ok: c.ok,
    missing: c.ok ? null : c.missing,
    readback: c.ok ? describe(q, c.value, lang) : null,
    by: reading.by,
  });
}
