import { connection } from "next/server";
import { exportDebrief } from "@/features/debrief/export.server";
import { fail, frontierGate, ok, repLink } from "@/features/debrief/request.server";
import { debriefStore } from "@/features/debrief/store.server";

/** GET /api/debrief/v1/visits/<visit_id>: one Frontier visit's debrief (its status, link while open, and answers). */
export async function GET(request: Request, ctx: RouteContext<"/api/debrief/v1/visits/[visitId]">) {
  await connection();
  const gate = frontierGate(request);
  if (gate) return gate;
  const { visitId } = await ctx.params;
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(visitId)) return fail(400, "Not a visit id.");
  const d = await debriefStore().byVisit("frontier", visitId);
  if (!d) return fail(404, "No debrief for this visit.");
  return ok(exportDebrief(d, repLink(request, d)));
}
