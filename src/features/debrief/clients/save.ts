/**
 * Saving the answers so far, or submitting them: a same-origin POST of `{ debrief }` (the link token, language, kind
 * of visit, answers and whether to submit) to `/api/debrief/rep/save`. The URL is a literal.
 */

const SAVE_URL = "/api/debrief/rep/save";

export async function saveDebrief(debrief: { token: string; lang: string | null; kind: string | null; answers: unknown[]; submit: boolean }): Promise<Response> {
  return fetch(SAVE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ debrief }),
    cache: "no-store",
  });
}
