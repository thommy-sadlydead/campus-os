import { describe, it, expect } from "vitest";
import { appliesLabel, nextNotice, NOTICES, type Notice } from "../src/lib/notices";

const NOW = new Date("2027-01-10T12:00:00Z");
const notice = (id: string, more: Partial<Notice> = {}): Notice => ({
  id,
  announcedAt: "2027-01-05T00:00:00Z",
  audience: "everyone",
  title: "A change",
  body: "What changes.",
  ...more,
});
const reader = { createdAt: new Date("2026-11-01T00:00:00Z"), subscribed: false, seen: [] as string[] };

describe("nextNotice", () => {
  it("shows a notice until the student has seen it", () => {
    expect(nextNotice([notice("a")], reader, NOW)?.id).toBe("a");
    expect(nextNotice([notice("a")], { ...reader, seen: ["a"] }, NOW)).toBeNull();
  });

  it("shows the oldest first, then the next", () => {
    const both = [notice("new", { announcedAt: "2027-01-08T00:00:00Z" }), notice("old")];
    expect(nextNotice(both, reader, NOW)?.id).toBe("old");
    expect(nextNotice(both, { ...reader, seen: ["old"] }, NOW)?.id).toBe("new");
  });

  it("leaves out accounts made after it, and notices dated later than now", () => {
    expect(nextNotice([notice("a")], { ...reader, createdAt: new Date("2027-01-06T00:00:00Z") }, NOW)).toBeNull();
    expect(nextNotice([notice("a", { announcedAt: "2027-01-11T00:00:00Z" })], reader, NOW)).toBeNull();
  });

  it("shows a price change only to subscribers", () => {
    const price = notice("price", { audience: "subscribers" });
    expect(nextNotice([price], reader, NOW)).toBeNull();
    expect(nextNotice([price], { ...reader, subscribed: true }, NOW)?.id).toBe("price");
  });
});

describe("appliesLabel", () => {
  it("says when it starts, and that it started from that day on", () => {
    const n = notice("a", { appliesOn: "2027-02-01" });
    expect(appliesLabel(n, "2027-01-31")).toBe("Starts February 1, 2027.");
    expect(appliesLabel(n, "2027-02-01")).toBe("Started February 1, 2027.");
    expect(appliesLabel(notice("a"), "2027-01-31")).toBeNull();
  });
});

describe("the published notices", () => {
  it("have their own ids and real dates", () => {
    expect(new Set(NOTICES.map((n) => n.id)).size).toBe(NOTICES.length);
    for (const n of NOTICES) {
      expect(Number.isNaN(Date.parse(n.announcedAt))).toBe(false);
      if (n.appliesOn) expect(n.appliesOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
