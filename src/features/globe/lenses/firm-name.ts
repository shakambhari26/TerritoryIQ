/**
 * When two firm names count as "the same name" for the NB notes of the customer lens. Only used to WRITE A NOTE: no
 * row is ever merged, moved or dropped because of it. Pure; shared by scripts/globe/build-customers.mts and the tests.
 *
 * Same name = equal after ignoring case, punctuation and spaces, the words M/S, The, And, &, Co, Company, Pvt, Ltd,
 * Private, Limited, and the usual spellings of a few business words (Enterprise / Enterprises / Ent, Traders / Trading,
 * Hardware / HW, Store / Stores, Builders, Sri / Shree / Sree, Maa / Ma). Anything looser is a reviewed pair in
 * customer-notes.config.ts, never a guess.
 */

const DROP = /\b(?:M\/S|MS|THE|AND|CO|COMPANY|PVT|LTD|PRIVATE|LIMITED)\b/g;
const SAME_WORD: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:ENTERPRISES?|ENETRPRISES?|ENTP|ENT)\b/g, "ENT"],
  [/\b(?:TRADERS?|TRADING|TRD)\b/g, "TRD"],
  [/\b(?:HARDWARES?|HW)\b/g, "HW"],
  [/\bSTORES?\b/g, "STORE"],
  [/\bBUILDERS?\b/g, "BUILDER"],
  [/\b(?:SRI|SHRI|SREE|SHREE)\b/g, "SRI"],
  [/\b(?:MAA|MA)\b/g, "MAA"],
];

export function firmKey(name: string): string {
  let text = name.toUpperCase().replace(/&/g, " AND ").replace(/[.,()'"\-_/\\]+/g, (m) => (m.includes("/") ? m : " "));
  text = text.replace(DROP, " ");
  for (const [pattern, word] of SAME_WORD) text = text.replace(pattern, word);
  return text.replace(/[^A-Z0-9]/g, "");
}
