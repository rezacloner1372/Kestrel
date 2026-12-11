import {readFileSync} from "node:fs";
import {expect, test} from "vitest";
import {analyze, buildProfiles} from "./customer-model";
import type {PeopleData} from "./customer-model";

const data = JSON.parse(readFileSync("/tmp/people.json", "utf8")) as PeopleData;

test("every order becomes a named lead with history, interests and an analysis", () => {
  const profiles = buildProfiles(data);
  expect(profiles.length).toBeGreaterThan(600);
  const top = profiles.filter(p => Object.keys(p.categories).length > 1).sort((a, b) => b.spent - a.spent)[0];
  expect(top.first).not.toBe("");
  expect(top.last).not.toBe("");
  expect(top.paid.length).toBeLessThanOrEqual(top.orders.length);
  expect(top.paid.length).toBeGreaterThan(0);
  expect(top.spent).toBeGreaterThan(0);
  expect(Object.keys(top.categories).length).toBeGreaterThan(0);
  const a = analyze(top, data.asOf);
  expect(a.segment).toBe("loyal");
  expect(a.score).toBeGreaterThan(0);
  expect(a.insights[0].text).toContain("خرید موفق");
  expect(a.insights.length).toBeGreaterThan(1);
});

test("a buyer with only failed orders is flagged and explained", () => {
  const sample: PeopleData = {asOf: "2026-09-28", snapshot: true, products: [],
    rows: [{id: 1, person: "account:9", first: "سارا", last: "احمدی", phone: "09120000000", city: "تهران", day: "2026-09-01", currency: "IRT", status: "failed", gateway: "زیبال", gross: "1000", paid: false, refund: "0", coupons: 0, items: []}]};
  const [p] = buildProfiles(sample);
  const a = analyze(p, sample.asOf);
  expect(p.name).toBe("سارا احمدی");
  expect(a.segment).toBe("unpaid");
  expect(a.insights[0].tone).toBe("warn");
});

test("a buyer who stopped purchasing is flagged at risk or churned", () => {
  const rows = [1, 2].map(i => ({id: i, person: "account:5", first: "نازنین", last: "کریمی", city: "", day: `2026-0${i}-10`, currency: "IRT", status: "completed", gateway: "زیبال", gross: "2000", paid: true, refund: "0", coupons: 0, items: []}));
  const [p] = buildProfiles({asOf: "2026-09-28", snapshot: true, products: [], rows} as PeopleData);
  expect(analyze(p, "2026-09-28").segment).toBe("risk");
  expect(analyze(p, "2026-09-28").gap).toBe(31);
});
