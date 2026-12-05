import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { InsightsLoader } from "@/features/visit-insights/components/InsightsLoader";
import { PastVisits } from "@/features/debrief/components/PastVisits";
import { historyFor } from "@/features/debrief/history.server";
import { describe, KIND_NAME, LANG_NAME, questionById } from "@/features/debrief/questions";
import { debriefStore, isExpired } from "@/features/debrief/store.server";

export const metadata: Metadata = { title: "Debrief · Visit Debrief" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const VIA: Record<string, string> = { voice: "Spoken", typed: "Typed", tap: "Tapped", frontier: "From Frontier" };

/** /debrief/view?id=<n>: one debrief's answers (in English, with the rep's own words), and the past records. */
export default function DebriefView({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <PageHeader title="Debrief" description="What the rep answered after the visit, and the earlier visits of the customer and the rep." />
      <div className="mt-5 grid gap-5">
        <Link href="/debrief" className="text-sm font-semibold text-primary-ink hover:underline">
          ← All debriefs
        </Link>
        <Suspense fallback={<InsightsLoader label="Loading the debrief" />}>
          <Body searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

async function Body({ searchParams }: { searchParams: SearchParams }) {
  const id = Number(first((await searchParams).id));
  const d = Number.isInteger(id) && id > 0 ? await debriefStore().byId(id) : null;
  if (!d) return <Card className="p-6 text-sm text-ink-muted">No such debrief.</Card>;
  const history = await historyFor(d);
  const status = d.status === "submitted" ? "Submitted" : isExpired(d) ? "Expired" : "Not submitted yet";
  const fmt = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "—");
  return (
    <>
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-ink">{d.customerName}</h2>
            <p className="mt-0.5 text-sm text-ink-muted">
              {[d.location, d.contact, d.kind ? KIND_NAME[d.kind].en : d.frontierType].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {d.source === "demo" ? <Badge>Demo</Badge> : null}
            <Badge tone={d.status === "submitted" ? "neutral" : "warning"}>{status}</Badge>
          </div>
        </div>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-ink-subtle">Rep</dt>
            <dd className="font-semibold text-ink">{d.repName}</dd>
          </div>
          <div>
            <dt className="text-ink-subtle">Visit</dt>
            <dd className="text-ink">{fmt(d.visitAt)}</dd>
          </div>
          <div>
            <dt className="text-ink-subtle">Answered in</dt>
            <dd className="text-ink">{d.language ? LANG_NAME[d.language] : "—"}</dd>
          </div>
          <div>
            <dt className="text-ink-subtle">Submitted</dt>
            <dd className="text-ink">{fmt(d.submittedAt)}</dd>
          </div>
        </dl>
        {d.status === "pending" && !isExpired(d) ? (
          <a href={`/d?t=${d.token}`} target="_blank" rel="noopener" className="mt-4 inline-block text-sm font-semibold text-primary-ink hover:underline">
            Open as rep ↗
          </a>
        ) : null}
      </Card>

      <Card className="overflow-hidden">
        <h3 className="border-b border-line px-5 py-4 text-base font-semibold text-ink">Answers</h3>
        {d.kind && d.answers.length ? (
          <ol className="divide-y divide-line">
            {d.answers.map((a, i) => {
              const q = questionById(d.kind!, a.q);
              if (!q) return null;
              return (
                <li key={a.q} className="grid gap-1 px-5 py-3 sm:grid-cols-[2rem_1fr_1.2fr]">
                  <span className="text-xs font-semibold text-ink-subtle">{i + 1}</span>
                  <p className="text-sm text-ink-muted">{q.ask.en}</p>
                  <div>
                    <p className="font-semibold text-ink">{describe(q, a.value, "en")}</p>
                    {a.heard ? (
                      <p className="mt-1 text-sm text-ink-muted">
                        <span className="text-ink-subtle">Rep said:</span> “{a.heard}”{a.english && a.english !== a.heard ? <span className="block text-ink-subtle">In English: “{a.english}”</span> : null}
                      </p>
                    ) : null}
                    <p className="mt-0.5 text-xs text-ink-subtle">{VIA[a.via] ?? a.via}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="px-5 py-6 text-sm text-ink-muted">No answers yet.</p>
        )}
      </Card>

      <Card className="p-5">
        <h3 className="mb-4 text-base font-semibold text-ink">Past records</h3>
        <PastVisits history={history} customer={d.customerName} rep={d.repName} />
      </Card>
    </>
  );
}
