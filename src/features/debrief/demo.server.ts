import "server-only";
import { getExplore } from "@/features/visit-insights/client.server";
import { kindFromFrontierType, KINDS, type Kind } from "./questions";
import { debriefStore, type NewDebrief } from "./store.server";

/**
 * Demo visits for trying the debrief without Frontier: one finished visit per kind of visit (IHB, influencer,
 * prospective counter, existing dealer). Each is the newest real visit of that type from the Visit Intelligence
 * service, so the rep, the customer and their past visits are real; it is marked Demo and never sent anywhere.
 * When the service is not connected, clearly labelled sample visits are made instead, with no past records.
 */

const SAMPLE: Record<Kind, Omit<NewDebrief, "source" | "visitId" | "kind" | "visitAt">> = {
  ihb: { repId: null, repName: "Demo rep", customerName: "Demo IHB site", location: "Sample location", contact: null, frontierType: "IHB" },
  influencer: { repId: null, repName: "Demo rep", customerName: "Demo mason", location: "Sample location", contact: null, frontierType: "Mason" },
  prospect: { repId: null, repName: "Demo rep", customerName: "Demo new counter", location: "Sample location", contact: null, frontierType: "New Retailer" },
  dealer: { repId: null, repName: "Demo rep", customerName: "Demo dealer", location: "Sample location", contact: null, frontierType: "Dealer" },
};

export async function makeDemoVisits(): Promise<{ made: number; real: number }> {
  const store = debriefStore();
  // The newest visits the service holds (at most 200), grouped by the question column their Frontier type maps to.
  const recent = await getExplore({}, 60);
  const visits = recent.ok ? [...recent.data.visits].sort((a, b) => (b.visit_at ?? "").localeCompare(a.visit_at ?? "")) : [];
  let made = 0;
  let real = 0;
  for (const kind of KINDS) {
    const newest = visits.find((v) => kindFromFrontierType(v.visit_category) === kind);
    let input: NewDebrief | null = null;
    if (newest) {
      input = {
        source: "demo",
        // The real visit's key plus a stamp, so "Add demo visits" always makes a fresh set to try.
        visitId: `${newest.visit_key}~${Date.now()}`,
        repId: null,
        repName: newest.rep_name,
        customerName: newest.customer_name,
        location: null,
        contact: newest.contact || null,
        frontierType: newest.visit_category,
        kind,
        visitAt: newest.visit_at,
      };
      real += 1;
    }
    input ??= { source: "demo", visitId: `sample-${kind}-${Date.now()}`, kind, visitAt: new Date().toISOString(), ...SAMPLE[kind] };
    const { created } = await store.create(input);
    if (created) made += 1;
  }
  return { made, real };
}
