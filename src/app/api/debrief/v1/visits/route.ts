import { connection } from "next/server";
import { kindFromFrontierType } from "@/features/debrief/questions";
import { exportDebrief } from "@/features/debrief/export.server";
import { fail, frontierGate, ok, readJson, repLink } from "@/features/debrief/request.server";
import { debriefStore } from "@/features/debrief/store.server";

/**
 * The Frontier connection (server to server, DEBRIEF_API_KEY). See docs/frontier-integration.md, "Visit debrief".
 *
 * POST /api/debrief/v1/visits: Frontier reports a finished visit and gets back the link to open for the rep.
 *   {"visit_id": "1042", "rep_id": "25", "rep_name": "Amit Sharma", "customer_name": "M/S Kumar Enterprises",
 *    "contact_person": "Ramesh Kumar", "location": "Barasat", "contact_no": "98300...", "visit_type": "Dealer",
 *    "visit_at": "2026-12-05T11:15:00+05:30"}
 *   -> 201 (new) or 200 (already reported) {id, visit_id, status, url, expires_at, ...}
 *   Sending the same visit_id again returns the same debrief, so a retry never makes a second one.
 *
 * GET /api/debrief/v1/visits?status=submitted&since=2026-12-01T00:00:00Z&limit=200: the debriefs, newest first.
 */

const str = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) || null : null);

export async function POST(request: Request) {
  await connection();
  const gate = frontierGate(request);
  if (gate) return gate;
  const body = await readJson(request, 16 * 1024, { sameSite: false });
  if (body instanceof Response) return body;
  const visitId = str(body.visit_id, 64);
  const repName = str(body.rep_name, 120);
  const customer = str(body.customer_name, 160) ?? str(body.firm_name, 160);
  if (!visitId || !/^[A-Za-z0-9_.:-]+$/.test(visitId)) return fail(400, "visit_id is required (letters, digits, _ . : -).");
  if (!repName || !customer) return fail(400, "rep_name and customer_name are required.");
  const visitAt = str(body.visit_at, 40);
  if (visitAt && Number.isNaN(Date.parse(visitAt))) return fail(400, "visit_at must be a date and time (ISO 8601).");
  const person = str(body.contact_person, 120);
  const frontierType = str(body.visit_type, 40);

  const { debrief, created } = await debriefStore().create({
    source: "frontier",
    visitId,
    repId: str(body.rep_id, 64),
    repName,
    // The firm name, exactly as Frontier writes it, so the customer's past visits are found under the same name.
    customerName: customer,
    location: str(body.location, 160),
    contact: [person && person.toLowerCase() !== customer.toLowerCase() ? person : null, str(body.contact_no, 20)].filter(Boolean).join(" · ") || null,
    frontierType,
    kind: kindFromFrontierType(frontierType),
    visitAt: visitAt ? new Date(visitAt).toISOString() : null,
  });
  return ok({ created, ...exportDebrief(debrief, repLink(request, debrief)) }, created ? 201 : 200);
}

export async function GET(request: Request) {
  await connection();
  const gate = frontierGate(request);
  if (gate) return gate;
  const params = new URL(request.url).searchParams;
  const status = params.get("status");
  const since = params.get("since");
  const limit = Math.min(Math.max(Number(params.get("limit")) || 100, 1), 500);
  if (since && Number.isNaN(Date.parse(since))) return fail(400, "since must be a date and time (ISO 8601).");
  const all = await debriefStore().list(2000);
  const rows = all
    .filter((d) => d.source === "frontier")
    .filter((d) => !status || d.status === status)
    .filter((d) => !since || Date.parse(d.updatedAt) >= Date.parse(since))
    .slice(0, limit);
  return ok({ debriefs: rows.map((d) => exportDebrief(d, repLink(request, d))) });
}
