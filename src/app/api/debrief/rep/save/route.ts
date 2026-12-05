import { connection } from "next/server";
import { todayInIndia } from "@/features/debrief/questions";
import { cleanAnswers, fail, ok, openDebrief, pickKind, pickLang, one, readJson } from "@/features/debrief/request.server";
import { debriefStore } from "@/features/debrief/store.server";

/**
 * POST /api/debrief/rep/save: {"debrief": {token, lang, kind, answers, submit}}. Saves the answers so far (so a reload or a lost
 * signal picks up where the rep stopped), or with submit:true checks that every question that applies is answered and
 * closes the debrief. A submitted debrief cannot be changed.
 */
export async function POST(request: Request) {
  await connection();
  const body = await readJson(request, 64 * 1024);
  if (body instanceof Response) return body;
  const inner = one(body, "debrief");
  if (inner instanceof Response) return inner;
  const d = await openDebrief(inner.token);
  if (d instanceof Response) return d;
  const kind = pickKind(inner.kind);
  const lang = pickLang(inner.lang);
  const submit = inner.submit === true;
  if (submit && (!kind || !lang)) return fail(400, "Choose the language and the kind of visit first.");
  const cleaned = kind ? cleanAnswers(kind, inner.answers ?? [], todayInIndia(), submit) : { answers: [] };
  if ("error" in cleaned) return fail(400, cleaned.error);
  const saved = await debriefStore().save(d.id, { language: lang, kind, answers: cleaned.answers, submit });
  if (!saved) return fail(409, "This debrief was already submitted.");
  return ok({ status: saved.status, saved: saved.answers.length, submittedAt: saved.submittedAt });
}
