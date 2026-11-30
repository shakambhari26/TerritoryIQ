import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export const inputClass =
  "block w-full rounded-xl border border-line-strong/80 bg-white px-3 py-2 text-sm text-ink shadow-[0_1px_2px_rgb(23_43_77/0.04)] transition placeholder:text-ink-subtle hover:border-line-strong focus:border-primary focus:ring-4 focus:ring-primary/10 focus:outline-none";

export const buttonClass =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-line-strong/80 bg-white px-3 py-1.5 text-sm font-medium text-ink shadow-[0_1px_2px_rgb(23_43_77/0.05)] transition hover:border-primary/40 hover:bg-primary-soft/50 hover:text-primary-ink disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line-strong/80 disabled:hover:bg-white disabled:hover:text-ink";

export const primaryButtonClass =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white shadow-[0_6px_14px_-8px_rgb(37_99_235/0.8)] transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50";

export function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-xs font-semibold text-ink">
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1 text-xs text-ink-muted">{hint}</p> : null}
    </div>
  );
}

export function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("border-t border-line/80 pt-5", className)}>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <div className="mt-3 space-y-2.5 text-sm leading-6 text-ink">{children}</div>
    </section>
  );
}

export function Problems({ items }: { items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <ul role="alert" className="space-y-0.5 rounded-md border border-red-700/30 bg-red-50 px-3 py-2 text-xs text-red-900">
      {items.map((problem) => (
        <li key={problem}>{problem}</li>
      ))}
    </ul>
  );
}

export function Note({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warn" }) {
  return (
    <p
      className={cn(
        "rounded-xl border px-3 py-2 text-xs leading-5",
        tone === "warn" ? "border-warn-line bg-warn-soft text-warn-ink" : "border-line/80 bg-surface-muted/70 text-ink-muted",
      )}
    >
      {children}
    </p>
  );
}
