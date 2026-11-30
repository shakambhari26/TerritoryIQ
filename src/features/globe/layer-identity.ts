/**
 * The identity of the globe's own outline files, shared by the server check (layer-integrity.ts) and the browser
 * join (layer-merge.ts). The same words are written by the builds that make them.
 *
 *   West Bengal   districts and blocks of the team sheet, scripts/globe/build-area-map.mts (sales and dealer lenses)
 *   India         states and districts of the customer list, scripts/globe/build-india-map.mts (customer lens)
 *
 * Each has its own file, kind and route, so one can never pass for the other.
 */

/** File name under data/generated/, and the key of the file's record in the manifest's `meta.inputs`. */
export const GLOBE_LAYER_FILE = "globe-boundaries.json";

/** `meta.kind` of that file. The workspace's layer has no such kind, so it can never pass for it. */
export const GLOBE_LAYER_KIND = "globe-validated-outlines";

export const INDIA_LAYER_FILE = "india-boundaries.json";
export const INDIA_LAYER_KIND = "india-validated-outlines";

export interface LayerIdentity {
  file: string;
  kind: string;
}

export const WEST_BENGAL_LAYER: LayerIdentity = { file: GLOBE_LAYER_FILE, kind: GLOBE_LAYER_KIND };
export const INDIA_LAYER: LayerIdentity = { file: INDIA_LAYER_FILE, kind: INDIA_LAYER_KIND };
