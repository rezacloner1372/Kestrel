import {expect, test} from "vitest";
import {fromJalali, toJalali} from "./date-input";

test("solar and gregorian dates convert both ways", () => {
  expect(toJalali("2026-09-28")).toBe("1405-07-06");
  expect(fromJalali("1405/07/06")).toBe("2026-09-28");
  expect(fromJalali("۱۴۰۵/۰۷/۰۶")).toBe("2026-09-28");
  // Nowruz and the leap day: 1403 is a leap year in the Solar calendar.
  expect(toJalali("2024-03-20")).toBe("1403-01-01");
  expect(fromJalali("1403-12-30")).toBe("2025-03-20");
  expect(fromJalali("1404-12-30")).toBeNull();
  // A range of dates round-trips exactly.
  for (let i = 0; i < 400; i++) {
    const day = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
    expect(fromJalali(toJalali(day))).toBe(day);
  }
});

test("invalid solar input is rejected", () => {
  for (const bad of ["", "1405", "1405/13/01", "1405/00/10", "1405/07/32", "abcd/07/01"]) {
    expect(fromJalali(bad)).toBeNull();
  }
});
