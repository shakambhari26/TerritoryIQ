import type { History, PastVisit } from "../history.server";
import { KIND_NAME, summaryLines } from "../questions";
import type { Debrief } from "../store.server";

/**
 * Past records next to a debrief: the customer's earlier visits and the rep's recent visits (from the Visit
 * Intelligence service: what each rep reported, and how it was grouped), and earlier debriefs from this feature.
 * Server component; it only shows what the service and the store hold.
 */

const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "date unknown");

function VisitRow({ v, show }: { v: PastVisit; show: "rep" | "customer" }) {
  return (
    <li className="py-2.5">
      <p className="text-xs text-ink-subtle">
        {day(v.at)} · {show === "rep" ? v.rep : v.customer}
        {v.category ? ` · ${v.category}` : ""}
        {v.segment ? (
          <>
            {" · "}
            <span aria-hidden="true">{v.emoji}</span> {v.segment}
          </>
        ) : null}
        {v.tonnes ? ` · ${v.tonnes} MT` : ""}
      </p>
      <p className="mt-0.5 text-sm text-ink">{v.remarks || "No remarks."}</p>
    </li>
  );
}

function DebriefRow({ d, show }: { d: Debrief; show: "rep" | "customer" }) {
  const lines = d.kind && d.status === "submitted" ? summaryLines(d.kind, d.answers) : [];
  return (
    <li className="py-2.5">
      <p className="text-xs text-ink-subtle">
        {day(d.visitAt ?? d.createdAt)} · {show === "rep" ? d.repName : d.customerName}
        {d.kind ? ` · ${KIND_NAME[d.kind].en}` : ""} · Debrief {d.status === "submitted" ? "submitted" : "not answered yet"}
        {d.source === "demo" ? " · Demo" : ""}
      </p>
      {lines.length ? (
        <ul className="mt-0.5 text-sm text-ink">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Block({ title, empty, children, count }: { title: string; empty: string; count: number; children: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <h3 className="text-sm font-semibold text-ink">
        {title} <span className="font-normal text-ink-subtle">({count})</span>
      </h3>
      {count ? <ul className="mt-1 divide-y divide-line">{children}</ul> : <p className="mt-1 text-sm text-ink-muted">{empty}</p>}
    </section>
  );
}

export function PastVisits({ history, customer, rep }: { history: History; customer: string; rep: string }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="grid content-start gap-5">
        <Block title={`Earlier visits to ${customer}`} count={history.customerVisits.length} empty="No earlier visits to this customer on record.">
          {history.customerVisits.map((v) => (
            <VisitRow key={v.key} v={v} show="rep" />
          ))}
        </Block>
        {history.customerDebriefs.length ? (
          <Block title={`Earlier debriefs for ${customer}`} count={history.customerDebriefs.length} empty="">
            {history.customerDebriefs.map((d) => (
              <DebriefRow key={d.id} d={d} show="rep" />
            ))}
          </Block>
        ) : null}
      </div>
      <div className="grid content-start gap-5">
        <Block title={`${rep}'s recent visits`} count={history.repVisits.length} empty="No recent visits by this rep on record.">
          {history.repVisits.map((v) => (
            <VisitRow key={v.key} v={v} show="customer" />
          ))}
        </Block>
        {history.repDebriefs.length ? (
          <Block title={`${rep}'s earlier debriefs`} count={history.repDebriefs.length} empty="">
            {history.repDebriefs.map((d) => (
              <DebriefRow key={d.id} d={d} show="customer" />
            ))}
          </Block>
        ) : null}
      </div>
      {history.note ? <p className="text-xs text-ink-subtle lg:col-span-2">Past visits could not be loaded: {history.note}</p> : null}
    </div>
  );
}
