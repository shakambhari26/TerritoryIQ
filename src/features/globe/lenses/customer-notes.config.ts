/**
 * Customer and dealer names that are close but not the same name (firm-name.ts), listed one by one after review, so the
 * NB box of the customer lens can mention them. A note only: both rows stay exactly as they are. Read by
 * scripts/globe/build-customers.mts, which fails if a name here no longer matches its row. Kept apart from the place
 * rules (customers.config.ts) so the outline download, which reads those, never holds a firm name.
 *
 * Reviewed with the sheet's owner (2026-11-30): "keep all", with one NB for viewers.
 */

export interface SimilarName {
  customerErp: string;
  customerFirm: string;
  /** The dealer list row's ID (`DL-<sheet row>`). */
  dealerId: string;
  dealerName: string;
}

export const SIMILAR_NAMES: SimilarName[] = [
  { customerErp: "60010844", customerFirm: "Radhe Krishna Enterprises", dealerId: "DL-377", dealerName: "Radhakrishna Enterprise" },
  { customerErp: "60011666", customerFirm: "Sri Balaji Enterprises", dealerId: "DL-131", dealerName: "Sree Balaji Enterprise-Haldibari" },
  { customerErp: "60010883", customerFirm: "Sri Balaji Enterprises", dealerId: "DL-131", dealerName: "Sree Balaji Enterprise-Haldibari" },
  { customerErp: "60011750", customerFirm: "Durga Enterprises", dealerId: "DL-8", dealerName: "Ma Durga Enterprise" },
  { customerErp: "60011750", customerFirm: "Durga Enterprises", dealerId: "DL-254", dealerName: "Sri Durga Enterprise" },
];
