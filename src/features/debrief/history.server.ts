import "server-only";
import { getExplore } from "@/features/visit-insights/client.server";
import type { VisitBrief } from "@/features/visit-insights/types";
import { debriefStore, type Debrief } from "./store.server";

/**
 * Past records for a debrief: the earlier visits of the same customer and of the same rep, from the Visit Intelligence
 * service (every Frontier visit it has pulled, with its remarks and segment), plus earlier debriefs from this feature.
 * Names are matched as Frontier writes them (case ignored). When the service is not connected the visit lists are
 * empty and `note` says why; nothing is made up to fill them.
 */

export interface PastVisit {
  key: string;
  at: string | null;
  rep: string;
  customer: string;
  category: string;
  segment: string;
  emoji: string;
  remarks: string;
  tonnes: number | null;
}

export interface History {
  customerVisits: PastVisit[];
  repVisits: PastVisit[];
  customerDebriefs: Debrief[];
  repDebriefs: Debrief[];
  /** Why the visit lists may be empty (service not connected or not answering). */
  note: string | null;
}

const LIMIT = 8;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const newestFirst = (a: PastVisit, b: PastVisit) => (b.at ?? "").localeCompare(a.at ?? "");

const toPast = (v: VisitBrief): PastVisit => ({
  key: v.visit_key,
  at: v.visit_at,
  rep: v.rep_name,
  customer: v.customer_name,
  category: v.visit_category,
  segment: v.segment_name,
  emoji: v.emoji,
  remarks: v.transcript,
  tonnes: v.qty_mt,
});

export async function historyFor(d: Debrief): Promise<History> {
  const store = debriefStore();
  // The visit being debriefed is not its own past (a demo's id is the real visit's key plus "~stamp").
  const own = d.visitId?.split("~")[0] ?? null;
  const skip = (v: VisitBrief) => own !== null && v.visit_key === own;
  const [byCustomer, byRep, customerDebriefs, repDebriefs] = await Promise.all([
    getExplore({ q: d.customerName.slice(0, 100) }, null),
    // The service returns at most 200 visits per call, so a busy rep is looked up over the last 120 days only.
    getExplore({ rep: d.repName }, 120),
    store.related("customer", d.customerName, d.id, LIMIT),
    store.related("rep", d.repName, d.id, LIMIT),
  ]);
  const customerVisits = byCustomer.ok ? byCustomer.data.visits.filter((v) => same(v.customer_name, d.customerName) && !skip(v)).map(toPast).sort(newestFirst).slice(0, LIMIT) : [];
  const repVisits = byRep.ok ? byRep.data.visits.filter((v) => same(v.rep_name, d.repName) && !skip(v)).map(toPast).sort(newestFirst).slice(0, LIMIT) : [];
  const failed = !byCustomer.ok ? byCustomer : !byRep.ok ? byRep : null;
  return { customerVisits, repVisits, customerDebriefs, repDebriefs, note: failed ? failed.message : null };
}
