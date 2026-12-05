import "server-only";
import { describe, KIND_NAME, questionById, summaryLines } from "./questions";
import { isExpired, type Debrief } from "./store.server";

/**
 * A debrief as the API gives it to Frontier and to the ML: the visit, who answered, and every answer with the
 * question in English, the answer in English, the typed value, and the rep's own words with their translation.
 * The link is included only while the debrief can still be answered.
 */
export function exportDebrief(d: Debrief, link: string | null) {
  return {
    id: d.id,
    source: d.source,
    visit_id: d.visitId,
    status: isExpired(d) ? "expired" : d.status,
    url: d.status === "pending" && !isExpired(d) ? link : null,
    expires_at: d.expiresAt,
    rep: { id: d.repId, name: d.repName },
    customer: { name: d.customerName, location: d.location, contact: d.contact },
    visit_type: d.frontierType,
    kind: d.kind,
    kind_name: d.kind ? KIND_NAME[d.kind].en : null,
    visit_at: d.visitAt,
    language: d.language,
    created_at: d.createdAt,
    submitted_at: d.submittedAt,
    answers: d.kind
      ? d.answers.map((a) => {
          const q = questionById(d.kind!, a.q);
          return {
            q: a.q,
            question: q?.ask.en ?? a.q,
            answer: q ? describe(q, a.value, "en") : "",
            value: a.value,
            heard: a.heard ?? null,
            english: a.english ?? null,
            via: a.via,
            at: a.at,
          };
        })
      : [],
    summary: d.kind && d.status === "submitted" ? summaryLines(d.kind, d.answers).join("\n") : null,
  };
}
