import { Card } from "@/components/ui/Card";

/** Shown when the Globe's data has not been built. The app does not invent data. */
export function DatasetMissing() {
  return (
    <Card className="mt-6 p-6" data-testid="dataset-missing">
      <h2 className="text-base font-semibold text-ink">The team data has not been built</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-muted">
        This page shows the same team as the Globe, read from <code>data/generated/globe-overlay.json</code>, which is produced from the area-mapping
        sheet in <code>data-source/</code>. Nothing is shown until it exists, rather than showing made-up figures.
      </p>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-ink">
        <li>
          <code>npm run data:build</code> builds the reference data.
        </li>
        <li>
          <code>npm run data:build-globe</code> builds the Globe&apos;s places, outlines and team, then restart the server.
        </li>
      </ol>
    </Card>
  );
}
