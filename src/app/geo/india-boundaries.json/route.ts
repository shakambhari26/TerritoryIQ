import path from "node:path";
import { connection } from "next/server";
import { INDIA_LAYER } from "@/features/globe/layer-identity";
import { globeLayerResponse, readGlobeLayerFile } from "@/features/globe/layer-integrity";
import { getIndiaManifest } from "@/features/globe/lenses/customers.server";

/**
 * Serves the customer lens's outline file, `data/generated/india-boundaries.json` (scripts/globe/build-india-map.mts):
 * only while its bytes match the SHA-256 and identity the India manifest recorded, exactly like
 * /geo/globe-boundaries.json does for West Bengal. Read and checked on every request; never from public/.
 */
export async function GET() {
  await connection();
  return globeLayerResponse(await readGlobeLayerFile(path.join(process.cwd(), "data", "generated"), await getIndiaManifest(), INDIA_LAYER));
}
