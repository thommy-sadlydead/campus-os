import { beforeEach, describe, expect, it, vi } from "vitest";

// Refresh-token rotation in src/lib/oauth/oauth-server.ts, with a pretend database.
type Token = { id: string; grantId: string; kind: string; tokenHash: string; expiresAt: Date; usedAt: Date | null };
type Where = { grantId?: string; id?: string; kind?: string; usedAt?: { lt: Date } | null; expiresAt?: { lt: Date }; OR?: Where[] };

const fake = vi.hoisted(() => ({ tokens: [] as Token[], grant: { id: "g1", clientId: "app", resource: "r", scope: "s", revokedAt: null as Date | null } }));

vi.mock("@/lib/auth", () => ({ hashToken: (t: string) => `hash:${t}` }));
vi.mock("@/lib/billing-server", () => ({ requestOrigin: async () => null }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    oAuthGrant: { updateMany: async ({ data }: { data: { revokedAt: Date } }) => Object.assign(fake.grant, data) },
    oAuthToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        const row = fake.tokens.find((t) => t.tokenHash === where.tokenHash);
        return row ? { ...row, grant: { ...fake.grant } } : null;
      },
      updateMany: async ({ where, data }: { where: Where; data: Partial<Token> }) => {
        const rows = fake.tokens.filter((t) => t.id === where.id && t.usedAt === null);
        rows.forEach((t) => Object.assign(t, data));
        return { count: rows.length };
      },
      createMany: async ({ data }: { data: Omit<Token, "id" | "usedAt">[] }) => {
        for (const t of data) fake.tokens.push({ ...t, id: `t${fake.tokens.length}-${t.tokenHash}`, usedAt: null });
      },
      deleteMany: async ({ where }: { where: Where }) => {
        const matches = (t: Token, w: Where): boolean =>
          (!w.OR || w.OR.some((o) => matches(t, o))) &&
          (!w.kind || t.kind === w.kind) &&
          (!w.expiresAt || t.expiresAt < w.expiresAt.lt) &&
          (!w.usedAt || (t.usedAt !== null && t.usedAt < w.usedAt.lt));
        fake.tokens = fake.tokens.filter((t) => !matches(t, where));
      },
    },
  },
}));

const { refreshTokens } = await import("@/lib/oauth/oauth-server");
const refresh = (refreshToken: string) => refreshTokens({ refreshToken, clientId: "app", resource: null });
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-01T00:00:00Z") });
  fake.grant.revokedAt = null;
  fake.tokens = [{ id: "t0", grantId: "g1", kind: "refresh", tokenHash: "hash:first", expiresAt: new Date(Date.now() + 60 * DAY), usedAt: null }];
  return () => vi.useRealTimers();
});

describe("refreshTokens", () => {
  it.each([1, 3, 30])("disconnects the app when a used token comes back %i days later", async (days) => {
    const second = await refresh("first");
    vi.advanceTimersByTime(days * DAY);
    await refresh(second.refresh_token);
    await expect(refresh("first")).rejects.toThrow();
    expect(fake.grant.revokedAt).not.toBeNull();
  });

  it("refuses two refreshes racing without disconnecting the app", async () => {
    await refresh("first");
    await expect(refresh("first")).rejects.toThrow();
    expect(fake.grant.revokedAt).toBeNull();
  });
});
