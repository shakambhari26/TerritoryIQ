import "server-only";
import { ApiError, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { check, readTyped, type AnswerValue, type Checked, type Lang, type Question } from "./questions";

/**
 * The debrief's AI: Gemini hears one spoken answer (or reads a typed one) and returns what was said word for word,
 * the same in English, and the answer as a typed value for that one question. The value is then checked by
 * `check()` like any tap, so the AI can only fill the fields the question has, with options that exist.
 *
 * The audio is sent to Gemini and dropped: it is never written anywhere.
 *
 *   GEMINI_API_KEY     the same key as the globe assistant (a paid key: free-tier data may be used for training)
 *   GEMINI_MODEL       optional, default gemini-3.8-flash
 *
 * Without a key, typed answers are read by `readTyped()` (option words, numbers, dates); voice needs the key.
 */

const MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
const key = () => process.env.GEMINI_API_KEY?.trim() || null;
export const debriefAiConfigured = () => key() !== null;

export interface Reading {
  /** The rep's words in the script spoken ("" when nothing usable was heard). */
  heard: string;
  english: string;
  checked: Checked;
  by: "ai" | "rules";
}

export type ReadFail = { error: string; status: number };

function shapeForPrompt(q: Question): string {
  const s = q.shape;
  const opts = (o: { id: string; label: { en: string } }[]) => o.map((x) => `${x.id} (${x.label.en})`).join(", ");
  switch (s.type) {
    case "person":
      return `{"name": person's or firm's name, "location": place/village/market or null}`;
    case "choice":
      return `{"choice": exactly one id of: ${opts(s.options)}; "detail": the reason or what "others" was, in English, only for ${s.options.filter((o) => o.detail).map((o) => o.id).join(", ") || "none"}}`;
    case "multi":
      return `{"choices": array of ids from: ${opts(s.options)}; "detail": the other brand/item named, in English, if "others" was picked}`;
    case "quantity":
      return `{"number": the amount, "unit": "MT" or "Kg" (tonnes = MT; if no unit is said assume MT)}`;
    case "count":
      return `{"number": a whole number}`;
    case "yesno": {
      const part = (f: string | undefined, when: string) =>
        f === "mt" ? `; if ${when}: "number" = tonnes ordered with "unit" "MT" or "Kg"` : f === "inr" ? `; if ${when}: "number" = rupees collected (lakh = 100000, hazaar = 1000)` : f === "reason" ? `; if ${when}: "detail" = the reason in English` : "";
      return `{"yes": true or false${part(s.ifYes, "yes")}${part(s.ifNo, "no")}}`;
    }
    case "date":
      return `{"date": "YYYY-MM-DD"} (resolve kal/tomorrow, parso, next Monday, "15th" etc. against today's date; "kal" about a follow-up means tomorrow)`;
    case "text":
      return `{"text": the answer in one short English line}`;
  }
}

/**
 * The reply's JSON schema, with only the fields this question uses (offered every field, the model fills the wrong
 * ones: a date and a sentence instead of the tonnes).
 */
function schemaFor(q: Question) {
  const s = q.shape;
  const str = (description: string) => ({ type: "string", description });
  const ids = (o: { id: string }[]) => o.map((x) => x.id);
  const fields: Record<string, unknown> = (() => {
    switch (s.type) {
      case "person":
        return { name: str("The person's or firm's name"), location: str("The place, village or market") };
      case "choice":
        return { choice: { type: "string", enum: ids(s.options) }, detail: str("The reason, or what 'others' was, in English") };
      case "multi":
        return { choices: { type: "array", items: { type: "string", enum: ids(s.options) } }, detail: str("The other brand or item named, in English") };
      case "quantity":
        return { number: { type: "number", description: "The amount, in digits" }, unit: { type: "string", enum: ["MT", "Kg"] } };
      case "count":
        return { number: { type: "integer", description: "The count, in digits" } };
      case "yesno": {
        const f: Record<string, unknown> = { yes: { type: "boolean" } };
        if (s.ifYes === "mt" || s.ifNo === "mt") Object.assign(f, { number: { type: "number", description: "Tonnes (or kg), in digits" }, unit: { type: "string", enum: ["MT", "Kg"] } });
        if (s.ifYes === "inr" || s.ifNo === "inr") f.number = { type: "number", description: "Rupees, in digits" };
        if (s.ifYes === "reason" || s.ifNo === "reason") f.detail = str("The reason or explanation given, in English");
        return f;
      }
      case "date":
        return { date: str("YYYY-MM-DD") };
      case "text":
        return { text: str("The answer in one short English line") };
    }
  })();
  return {
    type: "object",
    properties: {
      heard: str("What the rep said, word for word, in the script of the language spoken. Empty if no clear speech."),
      english: str("The same in plain English."),
      value: { type: "object", properties: fields },
    },
    required: ["heard", "english", "value"],
  };
}

export async function readAnswer(
  q: Question,
  input: { audio: string } | { text: string },
  context: { lang: Lang; today: string; customer: string | null },
): Promise<Reading | ReadFail> {
  const apiKey = key();
  if (!apiKey) {
    if ("audio" in input) return { status: 503, error: "Voice answers need the AI to be switched on. Type or tap the answer instead." };
    return { heard: input.text, english: "", checked: check(q, readTyped(q, input.text, context.today), context.today), by: "rules" };
  }
  const task = [
    `A field sales rep of Elegant Steel (TMT bars, West Bengal) is answering one question after a customer visit.`,
    `Question: "${q.ask.en}" (${q.hint.en}).`,
    context.customer ? `The customer visited: ${context.customer}.` : "",
    `Today's date: ${context.today}.`,
    `The answer is ${"audio" in input ? "in the recording" : `the typed text: """${input.text.slice(0, 600)}"""`}, in English, Hindi or Bengali (or a mix).`,
    `Return JSON. "heard": the words exactly as said, in the script of the language spoken (Bengali in Bengali script, Hindi in Devanagari). "english": the same in plain English.`,
    `"value": ${shapeForPrompt(q)}.`,
    `Fill every field the rep's words give. Numbers said in words, in any language, are written as digits: বারো = 12, पचास हज़ार = 50000, দেড় লাখ = 150000, "dhai ton" = 2.5. When the rep says no and gives any reason or explanation, that is "detail" (in English).`,
    `Leave a field out only if the rep did not say it. Never invent a number, a date or a name that was not said.`,
  ]
    .filter(Boolean)
    .join("\n");
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: MODEL,
      contents: [{ role: "user", parts: [...("audio" in input ? [{ inlineData: { mimeType: "audio/wav", data: input.audio } }] : []), { text: task }] }],
      config: {
        temperature: 0,
        responseMimeType: "application/json",
        responseJsonSchema: schemaFor(q),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        maxOutputTokens: 1500,
      },
    });
    const parsed = JSON.parse(response.text ?? "{}") as { heard?: unknown; english?: unknown; value?: AnswerValue };
    const heard = typeof parsed.heard === "string" ? parsed.heard.trim().slice(0, 600) : "";
    const english = typeof parsed.english === "string" ? parsed.english.trim().slice(0, 600) : "";
    return { heard, english, checked: check(q, heard || "text" in input ? parsed.value : {}, context.today) /* nothing heard: nothing filled */, by: "ai" };
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 0;
    if (status === 429) return { status: 503, error: "The AI is busy right now. Try again in a minute, or tap or type the answer." };
    return { status: 502, error: "The AI could not read that answer. Try again, or tap or type it." };
  }
}
