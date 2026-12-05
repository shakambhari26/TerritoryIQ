/**
 * One answer to read: a same-origin POST of `{ answer }` to `/api/debrief/rep/answer`, where `answer` holds the link
 * token, the question and either the recording (base64 WAV) or the typed text. The URL is a literal.
 */

const ANSWER_URL = "/api/debrief/rep/answer";

export interface AnswerRequest {
  token: string;
  kind: string;
  lang: string;
  q: string;
  audio?: string;
  text?: string;
}

export async function readAnswer(answer: AnswerRequest): Promise<Response> {
  return fetch(ANSWER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answer }),
    cache: "no-store",
  });
}
