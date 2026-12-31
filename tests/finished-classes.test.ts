import { describe, expect, it } from "vitest";
import { keepClasses, keptClassIds } from "@/lib/finished-classes";
import { emptyReport, parseReport } from "@/lib/lms/report";

describe("classes Canvas says are finished", () => {
  it("adds to the kept list without repeats", () => {
    expect(keptClassIds(keepClasses("abc.def", ["def", "ghi"]))).toEqual(["abc", "def", "ghi"]);
  });

  it("ignores anything in the cookie that isn't an id", () => {
    expect(keptClassIds("abc.;x=1..def")).toEqual(["abc", "def"]);
    expect(keptClassIds(undefined)).toEqual([]);
  });

  it("keeps the cookie small", () => {
    const ids = Array.from({ length: 100 }, (_, i) => `id${i}`);
    expect(keptClassIds(keepClasses(undefined, ids))).toEqual(ids.slice(-60));
  });

  it("survives being stored in a sync report", () => {
    const report = { ...emptyReport("canvas", new Date()), finished: ["12"] };
    expect(parseReport(JSON.stringify(report))?.finished).toEqual(["12"]);
  });
});
