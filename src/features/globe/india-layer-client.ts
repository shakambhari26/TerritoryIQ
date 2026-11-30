/**
 * The customer lens's outline request: a same-origin GET of the India map's outline file from the route handler at
 * `/geo/india-boundaries.json` (src/app/geo/india-boundaries.json/route.ts). The URL is a literal. The response is not
 * trusted: it goes through mergeLayer (layer-merge.ts) with the India identity before anything is drawn.
 */

import { LayerRequestError } from "./layer-client";

const LAYER_URL = "/geo/india-boundaries.json";

export async function fetchIndiaLayer(signal: AbortSignal): Promise<unknown> {
  const response = await fetch(LAYER_URL, { signal, cache: "no-cache" });
  if (!response.ok) {
    let code: string | null = null;
    try {
      const body: unknown = await response.json();
      const value = (body as { code?: unknown } | null)?.code;
      if (typeof value === "string" && /^[a-z]{1,16}$/.test(value)) code = value;
    } catch {
      /* no usable body: the status alone is reported */
    }
    throw new LayerRequestError(response.status, code);
  }
  return response.json();
}
