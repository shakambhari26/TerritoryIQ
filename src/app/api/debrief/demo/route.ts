import { connection } from "next/server";
import { makeDemoVisits } from "@/features/debrief/demo.server";
import { debriefStore } from "@/features/debrief/store.server";
import { back, readHoForm } from "@/features/visit-insights/guard.server";

/**
 * POST /api/debrief/demo (head office, signed in): `action=add` makes one demo finished visit per kind of visit;
 * `action=clear` deletes every demo debrief. Back to /debrief with what happened.
 */
export async function POST(request: Request) {
  await connection();
  const body = await readHoForm(request);
  if (body instanceof Response) return body;
  const action = new URLSearchParams(body).get("action");
  try {
    if (action === "clear") {
      const n = await debriefStore().removeDemos();
      return back(`/debrief?done=cleared&n=${n}`);
    }
    if (action === "add") {
      const { made, real } = await makeDemoVisits();
      return back(`/debrief?done=added&n=${made}&real=${real}`);
    }
  } catch (error) {
    console.error("Debrief demo visits failed:", error instanceof Error ? error.message : error);
  }
  return back("/debrief?done=error");
}
