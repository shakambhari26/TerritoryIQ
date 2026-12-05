import { connection } from "next/server";
import { speak } from "@/features/globe/ask.server";
import { debriefAiConfigured } from "@/features/debrief/ai.server";
import { allowAi, fail, HEADERS, openDebrief, one, readJson } from "@/features/debrief/request.server";

/**
 * POST /api/debrief/rep/speak: {"speech": {token, text}} read aloud by Gemini's voice (WAV). Used for the questions and the
 * read-back, at most 400 characters. The same question in the same language is asked many times a day, so the audio
 * is kept in memory (never on disk) and reused.
 */
const cache = new Map<string, { bytes: Uint8Array; mimeType: string }>();
const MAX_CACHED = 400;

export async function POST(request: Request) {
  await connection();
  const body = await readJson(request, 8192);
  if (body instanceof Response) return body;
  const inner = one(body, "speech");
  if (inner instanceof Response) return inner;
  const d = await openDebrief(inner.token);
  if (d instanceof Response) return d;
  const text = typeof inner.text === "string" ? inner.text.replace(/\s+/g, " ").trim() : "";
  if (!text || text.length > 400) return fail(400, "text must be 1 to 400 characters.");
  if (!debriefAiConfigured()) return fail(503, "Spoken questions need the AI to be switched on.");

  let audio = cache.get(text);
  if (!audio) {
    if (!allowAi(d.id)) return fail(429, "Too many tries on this debrief. Wait a while.");
    const made = await speak(text);
    if (!made) return fail(502, "The voice could not be made. Read the question on screen.");
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    cache.set(text, made);
    audio = made;
  }
  return new Response(Buffer.from(audio.bytes), { headers: { ...HEADERS, "Content-Type": audio.mimeType } });
}
