import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applicable,
  check,
  describe as say,
  kindFromFrontierType,
  KINDS,
  LANGS,
  QUESTIONS,
  questionById,
  readTyped,
  summaryLines,
  todayInIndia,
  toTonnes,
  type Answer,
} from "../../src/features/debrief/questions.ts";

/**
 * The visit debrief's question sheet (src/features/debrief/questions.ts): the four columns, the skip rules, the checks
 * every answer goes through before it is saved, and the words a confirmed answer is shown in.
 */

const TODAY = "2026-12-05";
const q = (kind: Parameters<typeof questionById>[0], id: string) => {
  const found = questionById(kind, id);
  assert.ok(found, `${kind}.${id} exists`);
  return found;
};

describe("debrief question sheet", () => {
  it("has the sheet's four columns, each starting with whom the rep met, every text in three languages", () => {
    assert.deepEqual([...KINDS], ["ihb", "influencer", "prospect", "dealer"]);
    assert.deepEqual(
      KINDS.map((k) => QUESTIONS[k].length),
      [8, 6, 6, 7],
    );
    for (const k of KINDS) {
      assert.equal(QUESTIONS[k][0].id, "met");
      const ids = QUESTIONS[k].map((x) => x.id);
      assert.equal(new Set(ids).size, ids.length, `${k}: ids are unique`);
      for (const question of QUESTIONS[k]) {
        for (const l of LANGS) {
          assert.ok(question.ask[l].trim(), `${k}.${question.id} asks in ${l}`);
          assert.ok(question.hint[l].trim(), `${k}.${question.id} hints in ${l}`);
        }
        if (question.shape.type === "choice" || question.shape.type === "multi") {
          for (const o of question.shape.options) for (const l of LANGS) assert.ok(o.label[l].trim(), `${k}.${question.id}.${o.id} in ${l}`);
        }
        if (question.when) assert.ok(ids.indexOf(question.when.q) < ids.indexOf(question.id), `${k}.${question.id} depends on an earlier question`);
      }
    }
  });

  it("maps Frontier's visit types to the right column", () => {
    assert.equal(kindFromFrontierType("IHB"), "ihb");
    assert.equal(kindFromFrontierType("New IHB"), "ihb");
    assert.equal(kindFromFrontierType("Mason"), "influencer");
    assert.equal(kindFromFrontierType("New Contractor"), "influencer");
    assert.equal(kindFromFrontierType("Engineer"), "influencer");
    assert.equal(kindFromFrontierType("New Dealer"), "prospect");
    assert.equal(kindFromFrontierType("New Retailer"), "prospect");
    assert.equal(kindFromFrontierType("Dealer"), "dealer");
    assert.equal(kindFromFrontierType("retailer"), "dealer");
    assert.equal(kindFromFrontierType("Something else"), null);
    assert.equal(kindFromFrontierType(""), null);
  });

  it("asks 'did he agree' only of inactive or prospective influencers, and the complaint detail only after a complaint", () => {
    const ids = (k: Parameters<typeof applicable>[0], v: Parameters<typeof applicable>[1]) => applicable(k, v).map((x) => x.id);
    assert.ok(!ids("influencer", { status: { choice: "active" } }).includes("agreed"));
    assert.ok(ids("influencer", { status: { choice: "inactive" } }).includes("agreed"));
    assert.ok(ids("influencer", { status: { choice: "prospective" } }).includes("agreed"));
    assert.ok(!ids("influencer", {}).includes("agreed"));
    assert.ok(!ids("dealer", { complaint: { choice: "none" } }).includes("complaint_detail"));
    assert.ok(ids("dealer", { complaint: { choice: "quality" } }).includes("complaint_detail"));
  });
});

describe("answer checks", () => {
  it("keeps only real options, and asks for the reason when Rejected or Others is picked", () => {
    const response = q("ihb", "response");
    assert.deepEqual(check(response, { choice: "agreed", detail: "x" }, TODAY), { ok: true, value: { choice: "agreed", detail: undefined } });
    assert.equal(check(response, { choice: "maybe" }, TODAY).ok, false);
    assert.deepEqual(check(response, { choice: "rejected" }, TODAY), { ok: false, value: { choice: "rejected", detail: undefined }, missing: "detail" });
    assert.equal(check(response, { choice: "rejected", detail: "Price too high" }, TODAY).ok, true);
  });

  it("lets None stand alone among brands, and drops unknown brands", () => {
    const brand = q("ihb", "brand");
    assert.deepEqual(check(brand, { choices: ["shyam", "none", "tata"] }, TODAY), { ok: true, value: { choices: ["none"], detail: undefined } });
    assert.deepEqual(check(brand, { choices: ["shyam", "srmb", "shyam"] }, TODAY), { ok: true, value: { choices: ["shyam", "srmb"], detail: undefined } });
    assert.equal(check(brand, { choices: ["others"] }, TODAY).ok, false);
    assert.equal(check(brand, { choices: [] }, TODAY).ok, false);
  });

  it("needs tonnes after an order and rupees after a payment, and a reason after No", () => {
    const order = q("dealer", "order");
    assert.deepEqual(check(order, { yes: true, number: 12, unit: "MT" }, TODAY), { ok: true, value: { yes: true, number: 12, unit: "MT" } });
    assert.equal(check(order, { yes: true }, TODAY).ok, false);
    assert.equal(check(order, { yes: false }, TODAY).ok, false);
    assert.equal(check(order, { yes: false, detail: "Old stock not sold" }, TODAY).ok, true);
    const payment = q("dealer", "payment");
    assert.deepEqual(check(payment, { yes: true, number: 50000 }, TODAY), { ok: true, value: { yes: true, number: 50000, unit: "INR" } });
    assert.equal(check(payment, { yes: true, number: -5 }, TODAY).ok, false);
  });

  it("takes whole counts only, and follow-up dates from a week ago to a year ahead", () => {
    const sites = q("influencer", "sites");
    assert.equal(check(sites, { number: 3 }, TODAY).ok, true);
    assert.equal(check(sites, { number: 2.5 }, TODAY).ok, false);
    const next = q("dealer", "next_date");
    assert.equal(check(next, { date: "2026-12-09" }, TODAY).ok, true);
    assert.deepEqual(check(next, { date: "2027-02-30" }, TODAY), { ok: false, value: { date: undefined }, missing: "date" });
    assert.equal(check(next, { date: "2025-12-09" }, TODAY).ok, false);
    assert.equal(check(next, { date: "2028-01-01" }, TODAY).ok, false);
  });

  it("needs a name for whom the rep met; the location may be left out", () => {
    const met = q("dealer", "met");
    assert.equal(check(met, { name: "  Kumar Enterprises ", location: "" }, TODAY).ok, true);
    assert.deepEqual(check(met, { location: "Barasat" }, TODAY), { ok: false, value: { name: undefined, location: "Barasat" }, missing: "name" });
  });
});

describe("answers in words", () => {
  it("reads back in the rep's language and in English for head office", () => {
    const order = q("dealer", "order");
    assert.equal(say(order, { yes: true, number: 12, unit: "MT" }, "en"), "Yes: 12 MT");
    assert.equal(say(order, { yes: true, number: 12, unit: "MT" }, "hi"), "हाँ: 12 MT");
    assert.equal(say(order, { yes: true, number: 12, unit: "MT" }, "bn"), "হ্যাঁ: ১২ MT");
    assert.equal(say(q("dealer", "payment"), { yes: true, number: 150000, unit: "INR" }, "en"), "Yes: ₹1,50,000");
    assert.equal(say(q("ihb", "brand"), { choices: ["shyam", "srmb"] }, "bn"), "শ্যাম, SRMB");
    assert.equal(say(q("ihb", "volume"), { number: 1500, unit: "Kg" }, "en"), "1,500 kg");
    assert.equal(toTonnes({ number: 1500, unit: "Kg" }), 1.5);
  });

  it("summarises a debrief in English from the confirmed answers only, skipping questions that no longer apply", () => {
    const at = "2026-12-05T10:00:00.000Z";
    const answers: Answer[] = [
      { q: "met", value: { name: "Kumar Enterprises", location: "Barasat" }, via: "frontier", at },
      { q: "order", value: { yes: false, detail: "Old stock not sold" }, via: "voice", heard: "না, পুরনো স্টক বিক্রি হয়নি", at },
      { q: "complaint", value: { choice: "none" }, via: "tap", at },
      { q: "complaint_detail", value: { text: "left over from before" }, via: "typed", at },
    ];
    assert.deepEqual(summaryLines("dealer", answers), [
      "Whom did you meet? Kumar Enterprises, Barasat",
      "Did you receive an order? No: Old stock not sold",
      "Did you hear any complaint? No complaint",
    ]);
  });
});

describe("typed answers without the AI", () => {
  it("reads yes/no in all three languages, with the number or the reason", () => {
    const order = q("dealer", "order");
    assert.deepEqual(check(order, readTyped(order, "haan 12 tonne", TODAY), TODAY), { ok: true, value: { yes: true, number: 12, unit: "MT" } });
    assert.deepEqual(check(order, readTyped(order, "হ্যাঁ ৫০০ কেজি", TODAY), TODAY), { ok: true, value: { yes: true, number: 500, unit: "Kg" } });
    assert.deepEqual(check(order, readTyped(order, "नहीं, पुराना स्टॉक बचा है", TODAY), TODAY), { ok: true, value: { yes: false, detail: "पुराना स्टॉक बचा है" } });
  });

  it("matches option words in any script, numbers with Indian digit grouping, and simple dates", () => {
    assert.equal(readTyped(q("ihb", "stage"), "ছাদ ঢালাই চলছে", TODAY).choice, "roof");
    assert.equal(readTyped(q("ihb", "stage"), "2", TODAY).choice, "foundation");
    assert.deepEqual(readTyped(q("ihb", "brand"), "Shyam and SRMB", TODAY).choices, ["shyam", "srmb"]);
    assert.equal(readTyped(q("dealer", "payment"), "yes 1,50,000", TODAY).number, 150000);
    assert.equal(readTyped(q("dealer", "next_date"), "kal", TODAY).date, "2026-12-06");
    assert.equal(readTyped(q("dealer", "next_date"), "9/12/2026", TODAY).date, "2026-12-09");
    assert.equal(readTyped(q("dealer", "next_date"), "2026-12-20", TODAY).date, "2026-12-20");
  });

  it("gives today's date in India", () => {
    assert.equal(todayInIndia(new Date("2026-12-05T20:00:00Z")), "2026-12-06");
    assert.equal(todayInIndia(new Date("2026-12-05T10:00:00Z")), "2026-12-05");
  });
});
