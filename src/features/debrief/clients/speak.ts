/**
 * A spoken question or read-back: a same-origin POST of `{ speech }` (the link token and the text) to
 * `/api/debrief/rep/speak`, returning the audio. The URL is a literal.
 */

const SPEECH_URL = "/api/debrief/rep/speak";

export async function fetchSpeech(speech: { token: string; text: string }): Promise<Response> {
  return fetch(SPEECH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ speech }),
    cache: "no-store",
  });
}
