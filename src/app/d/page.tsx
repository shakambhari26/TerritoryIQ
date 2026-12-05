import type { Metadata } from "next";
import { Suspense } from "react";
import { Card } from "@/components/ui/Card";
import { InsightsLoader } from "@/features/visit-insights/components/InsightsLoader";
import { debriefAiConfigured } from "@/features/debrief/ai.server";
import { Interview } from "@/features/debrief/components/Interview";
import { PastVisits } from "@/features/debrief/components/PastVisits";
import { historyFor } from "@/features/debrief/history.server";
import { KIND_NAME, summaryLines } from "@/features/debrief/questions";
import { debriefStore, isDebriefToken, isExpired } from "@/features/debrief/store.server";

export const metadata: Metadata = { title: "Visit debrief", robots: { index: false, follow: false } };

/**
 * /d?t=<token>: the rep's debrief for one finished visit, opened from Frontier (or from a demo on /debrief). Public: reps
 * have no TerritoryIQ account, so the proxy lets /d through and the token (32 random bytes) is the only key; it opens
 * this one debrief. (A query string, not a [token] segment, like Visit Insights, so the prerendered shell never waits on
 * an unknown path.) No sidebar or footer (the rep has no use for the rest of the app, and cannot open it).
 */
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function DebriefPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="mx-auto max-w-3xl">
      <style>{"[data-app-chrome]{display:none!important}"}</style>
      <Suspense fallback={<InsightsLoader label="Opening the debrief" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <Card className="p-6">
      <h1 className="text-xl font-semibold text-ink">{title}</h1>
      <p className="mt-2 text-sm text-ink-muted">{text}</p>
    </Card>
  );
}

async function Body({ searchParams }: { searchParams: SearchParams }) {
  const t = (await searchParams).t;
  const token = Array.isArray(t) ? t[0] : t;
  const d = isDebriefToken(token) ? await debriefStore().byToken(token) : null;
  if (!d) return <Message title="Link not valid" text="This debrief link is not valid. Open it again from Frontier." />;
  if (isExpired(d)) return <Message title="Link expired" text="This debrief link has expired. Ask your supervisor for a new one." />;
  if (d.status === "submitted") {
    return (
      <Card className="p-6">
        <h1 className="text-xl font-semibold text-ink">Debrief already submitted ✅</h1>
        <p className="mt-1 text-sm text-ink-muted">
          {d.customerName} · {d.kind ? KIND_NAME[d.kind].en : ""}
        </p>
        {d.kind ? (
          <ul className="mt-4 grid gap-1 text-sm text-ink">
            {summaryLines(d.kind, d.answers).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        ) : null}
      </Card>
    );
  }
  const history = await historyFor(d);
  const when = d.visitAt ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(d.visitAt)) : null;
  return (
    <div className="grid gap-4">
      <header className="px-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
          Visit debrief · विज़िट रिपोर्ट · ভিজিট রিপোর্ট{d.source === "demo" ? " · Demo" : ""}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">{d.customerName}</h1>
        <p className="mt-0.5 text-sm text-ink-muted">
          {[d.location, d.frontierType, when, d.repName].filter(Boolean).join(" · ")}
        </p>
      </header>
      <Interview
        token={d.token}
        visit={{ customerName: d.customerName, location: d.location, frontierType: d.frontierType, kind: d.kind }}
        saved={{ lang: d.language, kind: d.kind, answers: d.answers }}
        ai={debriefAiConfigured()}
      />
      <details className="rounded-card bg-surface p-5 shadow-card">
        <summary className="cursor-pointer text-sm font-semibold text-ink">
          Past visits · पिछली विज़िट · আগের ভিজিট ({history.customerVisits.length + history.repVisits.length})
        </summary>
        <div className="mt-4">
          <PastVisits history={history} customer={d.customerName} rep={d.repName} />
        </div>
      </details>
    </div>
  );
}
