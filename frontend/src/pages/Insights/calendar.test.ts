import { it, expect } from "vitest";
import { move, range } from "./calendar";
it("groups dates by calendar week starting Monday and includes Sunday", () => {
  expect(range("2027-01-03", "week")).toMatchObject({
    start: "2026-12-28",
    next: "2027-01-04",
  });
  expect(range("2027-01-04", "week").start).toBe("2027-01-04");
});
it("navigates through months of different lengths and leap days", () => {
  expect(move("2028-01-31", "month", 1)).toBe("2028-02-01");
  expect(range("2028-02-29", "month")).toMatchObject({
    start: "2028-02-01",
    next: "2028-03-01",
  });
  expect(move("2028-03-01", "day", -1)).toBe("2028-02-29");
});
