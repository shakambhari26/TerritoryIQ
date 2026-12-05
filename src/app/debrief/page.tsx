import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { InsightsLoader } from "@/features/visit-insights/components/InsightsLoader";
import { debriefAiConfigured } from "@/features/debrief/ai.server";
import { KIND_NAME, QUESTIONS, KINDS } from "@/features/debrief/questions";
import { debriefStorageKind, debriefStore, isExpired, type Debrief } from "@/features/debrief/store.server";

export const metadata: Metadata = { title: "Visit Debrief" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Visit Debrief (head office): after every finished visit the AI asks the rep the question sheet for that kind of
 * visit, by voice, in English, Hindi or Bengali, and keeps the answers as text. This page lists the debriefs, makes
 * demo visits to try it, and links to each one's answers and past records.
 */
export default function DebriefHome({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <PageHeader
        title="Visit Debrief"
        description="After each visit the AI asks the rep a fixed set of questions, by voice, in English, Hindi or Bengali. Only the text is kept: what the rep said, in English, and each answer as a clear value."
      />
      <div className="mt-5 grid gap-5">
        <Suspense fallback={<InsightsLoader label="Loading the debriefs" />}>
          <Body searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const DONE: Record<string, (n: string, real: string) => string> = {
  added: (n, real) => `${n} demo visit${n === "1" ? "" : "s"} added${Number(real) ? ` (${real} from real recent visits, with their past records)` : " (sample visits: the visit data was not reachable)"}. Open one as the rep to try it.`,
  cleared: (n) => `${n} demo debrief${n === "1" ? "" : "s"} deleted.`,
  error: () => "That did not work. Try again.",
};

async function Body({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const done = first(sp.done);
  const rows = await debriefStore().list(200);
  const ai = debriefAiConfigured();
  const api = (process.env.DEBRIEF_API_KEY?.trim().length ?? 0) >= 32;
  const submitted = rows.filter((d) => d.status === "submitted").length;
  return (
    <>
      {done && DONE[done] ? (
        <p role="status" className={`rounded-lg border px-4 py-3 text-sm ${done === "error" ? "border-warn-line bg-warn-soft text-warn-ink" : "border-line bg-accent-soft text-accent-ink"}`}>
          {DONE[done](first(sp.n) ?? "0", first(sp.real) ?? "0")}
        </p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <h2 className="text-base font-semibold text-ink">How it works</h2>
          <ol className="mt-3 grid gap-2 text-sm text-ink-muted">
            <li>
              <b className="text-ink">1. The rep finishes a visit in Frontier.</b> Frontier sends the visit here and opens the debrief link for the rep.
            </li>
            <li>
              <b className="text-ink">2. The AI asks the questions out loud.</b> The questions depend on whom the rep visited: {KINDS.map((k) => `${KIND_NAME[k].en} (${QUESTIONS[k].length})`).join(", ")}. The rep speaks, taps or types, and confirms each answer.
            </li>
            <li>
              <b className="text-ink">3. Head office reads the answers here</b> with the customer&apos;s and the rep&apos;s past visits. Frontier and the ML get the same answers through the API. No audio is stored.
            </li>
          </ol>
          <div className="mt-4 flex flex-wrap gap-2">
            <Badge tone={ai ? "neutral" : "warning"}>{ai ? "AI voice on (Gemini)" : "AI off: tap and type only"}</Badge>
            <Badge tone={api ? "neutral" : "warning"}>{api ? "Frontier API on" : "Frontier API off (DEBRIEF_API_KEY not set)"}</Badge>
            <Badge>Saved in: {debriefStorageKind()}</Badge>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-base font-semibold text-ink">Try it with demo visits</h2>
          <p className="mt-1 text-sm text-ink-muted">One finished visit for each kind of visit, taken from the newest real visits, so the past records are real. Demo answers are never sent to Frontier or the ML.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <form method="post" action="/api/debrief/demo">
              <input type="hidden" name="action" value="add" />
              <button type="submit" className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover">
                Add demo visits
              </button>
            </form>
            <form method="post" action="/api/debrief/demo">
              <input type="hidden" name="action" value="clear" />
              <button type="submit" className="h-10 rounded-lg border border-line px-4 text-sm font-semibold text-ink hover:bg-surface-muted">
                Delete demo visits
              </button>
            </form>
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold text-ink">Debriefs</h2>
          <p className="text-sm text-ink-muted">
            {rows.length} in all · {submitted} submitted
          </p>
        </div>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-surface-muted text-xs uppercase tracking-wide text-ink-subtle">
                <tr>
                  <th className="px-5 py-2 font-semibold">Visit</th>
                  <th className="px-3 py-2 font-semibold">Rep</th>
                  <th className="px-3 py-2 font-semibold">Customer</th>
                  <th className="px-3 py-2 font-semibold">Kind of visit</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-5 py-2 text-right font-semibold">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((d) => (
                  <Row key={d.id} d={d} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-6 text-sm text-ink-muted">No debriefs yet. Add demo visits above to try one, or connect Frontier (docs/frontier-integration.md, &quot;Visit debrief&quot;).</p>
        )}
      </Card>
    </>
  );
}

const when = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(iso));

function Row({ d }: { d: Debrief }) {
  const expired = isExpired(d);
  const status = d.status === "submitted" ? "Submitted" : expired ? "Expired" : d.answers.length ? `In progress (${d.answers.length})` : "Waiting for rep";
  return (
    <tr className="align-top">
      <td className="px-5 py-3 text-ink-muted">
        {when(d.visitAt ?? d.createdAt)}
        {d.source === "demo" ? <Badge className="ml-2">Demo</Badge> : null}
      </td>
      <td className="px-3 py-3 text-ink">{d.repName}</td>
      <td className="px-3 py-3 text-ink">
        {d.customerName}
        {d.location ? <span className="block text-xs text-ink-subtle">{d.location}</span> : null}
      </td>
      <td className="px-3 py-3 text-ink-muted">{d.kind ? KIND_NAME[d.kind].en : (d.frontierType ?? "Rep will choose")}</td>
      <td className="px-3 py-3">
        <span className={d.status === "submitted" ? "font-semibold text-accent-ink" : expired ? "text-ink-subtle" : "text-warn-ink"}>{status}</span>
      </td>
      <td className="whitespace-nowrap px-5 py-3 text-right">
        {d.status === "pending" && !expired ? (
          <a href={`/d?t=${d.token}`} target="_blank" rel="noopener" className="mr-3 font-semibold text-primary-ink hover:underline">
            Open as rep ↗
          </a>
        ) : null}
        <Link href={`/debrief/view?id=${d.id}`} className="font-semibold text-primary-ink hover:underline">
          Answers
        </Link>
      </td>
    </tr>
  );
}
