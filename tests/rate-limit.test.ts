import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory RateLimitEvent table whose calls each take a moment, so
// requests made together really do overlap.
const db = vi.hoisted(() => ({ rows: [] as { id: string; key: string; createdAt: Date }[], next: 0 }));
const tick = () => new Promise((r) => setTimeout(r, Math.random() * 3));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    rateLimitEvent: {
      count: async ({ where }: { where: { key: string; createdAt: { gte: Date } } }) => {
        await tick();
        return db.rows.filter((r) => r.key === where.key && r.createdAt >= where.createdAt.gte).length;
      },
      create: async ({ data }: { data: { key: string } }) => {
        await tick();
        const row = { id: String(db.next++), key: data.key, createdAt: new Date() };
        db.rows.push(row);
        return { id: row.id };
      },
      deleteMany: async ({ where }: { where: { id?: string; key?: string; OR?: unknown } }) => {
        await tick();
        if (where.OR) return; // the occasional clean-up of old rows; none here are old
        db.rows = db.rows.filter((r) => (where.id !== undefined ? r.id !== where.id : r.key !== where.key));
      },
    },
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { claimRateLimit, consumeRateLimit, releaseRateLimit } from "../src/lib/rate-limit";

const RULE = { limit: 5, windowMs: 60_000 };

describe("rate limits", () => {
  beforeEach(() => {
    db.rows = [];
  });

  it("allows up to the limit, then refuses and keeps nothing", async () => {
    for (let i = 0; i < RULE.limit; i++) expect(await consumeRateLimit("a", RULE)).toBe(true);
    expect(await consumeRateLimit("a", RULE)).toBe(false);
    expect(db.rows).toHaveLength(RULE.limit);
    expect(await consumeRateLimit("b", RULE)).toBe(true);
  });

  it("never goes past the limit when requests arrive together", async () => {
    const results = await Promise.all(Array.from({ length: 50 }, () => consumeRateLimit("a", RULE)));
    expect(results.filter(Boolean).length).toBeLessThanOrEqual(RULE.limit);
    expect(db.rows.length).toBeLessThanOrEqual(RULE.limit);
  });

  it("gives a released place back", async () => {
    const claims = [];
    for (let i = 0; i < RULE.limit; i++) claims.push(await claimRateLimit("a", RULE));
    expect(await claimRateLimit("a", RULE)).toBeNull();
    await releaseRateLimit(claims[0]!);
    expect(await claimRateLimit("a", RULE)).not.toBeNull();
  });
});
