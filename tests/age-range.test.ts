import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_PAUSED, isPaused, parseAgeRange, shouldAskAgeRange } from "@/lib/age-range";

type User = { id: string; ageRangeLow: number | null; ageRangeHigh: number | null; ageRangeAt: Date | null };
const fake = vi.hoisted(() => ({ user: null as unknown, saved: [] as unknown[] }));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "token" }) }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    session: { findUnique: async () => ({ user: fake.user, expiresAt: new Date(Date.now() + 60_000) }) },
    user: {
      findUnique: async () => fake.user,
      updateMany: async (query: unknown) => {
        fake.saved.push(query);
        return { count: 1 };
      },
    },
    extensionToken: { findUnique: async () => ({ id: "t", userId: "u1", user: fake.user, lastUsedAt: new Date() }) },
    calendarFeed: { findUnique: async () => null },
    rateLimitEvent: { create: async () => ({}), count: async () => 0, deleteMany: async () => ({}) },
  },
}));
vi.mock("@/lib/rate-limit", async (original) => ({ ...(await original<object>()), consumeRateLimit: async () => true }));
vi.mock("@/lib/calendar-feed-server", () => ({ calendarFeedFor: async () => ({ userId: "u1", ics: "BEGIN:VCALENDAR" }) }));

const { requireUser } = await import("@/lib/auth");
const { authenticateExtension } = await import("@/lib/lms/extension-auth");
const { runTool } = await import("@/lib/mcp/tools-server");
const calendar = await import("@/app/calendar/[token]/route");
const audioUpload = await import("@/app/api/lecture-audio/upload/route");
const fileUpload = await import("@/app/api/material-upload/route");
const gmailLink = await import("@/app/api/email/oauth/native-link/route");
const gmailFinish = await import("@/app/api/email/oauth/native-finish/route");
const { saveAgeRangeAction } = await import("@/app/paused/actions");

const NOW = new Date("2027-01-15T12:00:00Z");
const user = (low: number | null, high: number | null, at: Date | null = NOW): User => ({
  id: "u1",
  ageRangeLow: low,
  ageRangeHigh: high,
  ageRangeAt: at,
});

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "test");
  fake.user = user(null, null, null);
  fake.saved = [];
});

describe("parseAgeRange", () => {
  it("reads what the app sends", () => {
    expect(parseAgeRange({ shared: true, upper: 13 })).toEqual({ low: null, high: 13 });
    expect(parseAgeRange({ shared: true, lower: 16, upper: 18 })).toEqual({ low: 16, high: 18 });
    expect(parseAgeRange({ shared: true, lower: 18 })).toEqual({ low: 18, high: null });
  });

  it("treats everything else as unknown", () => {
    for (const answer of [
      null,
      "13",
      {},
      { shared: false },
      { shared: true },
      { shared: false, upper: 13 },
      { shared: true, upper: "13" },
      { shared: true, upper: 12.5 },
      { shared: true, upper: -1 },
      { shared: true, lower: 18, upper: 13 },
    ]) {
      expect(parseAgeRange(answer)).toBeNull();
    }
  });
});

describe("isPaused", () => {
  it("is only for a range entirely under 13", () => {
    expect(isPaused(user(null, 13))).toBe(true);
    expect(isPaused(user(null, 12))).toBe(true);
    expect(isPaused(user(13, 16))).toBe(false);
    expect(isPaused(user(null, 16))).toBe(false);
    expect(isPaused(user(18, null))).toBe(false);
    expect(isPaused(user(null, null, null))).toBe(false);
  });
});

describe("shouldAskAgeRange", () => {
  it("asks when it isn't known, and again after a year", () => {
    expect(shouldAskAgeRange(user(null, null, null), NOW)).toBe(true);
    expect(shouldAskAgeRange(user(16, 18, new Date("2026-06-01")), NOW)).toBe(false);
    expect(shouldAskAgeRange(user(16, 18, new Date("2026-01-01")), NOW)).toBe(true);
    expect(shouldAskAgeRange(user(null, 13, new Date("2020-01-01")), NOW)).toBe(false);
  });
});

describe("a paused account", () => {
  const post = () => new Request("https://example.com", { method: "POST", body: "{}" });
  const extension = () => new Request("https://example.com", { headers: { authorization: `Bearer cosx_${"a".repeat(43)}` } });
  const feed = () => calendar.GET(post(), { params: Promise.resolve({ token: "x" }) });

  it("is sent to /paused, even from pages an ended trial can open", async () => {
    fake.user = user(null, 13);
    await expect(requireUser()).rejects.toThrow("redirect /paused");
    await expect(requireUser({ allowWithoutAccess: true })).rejects.toThrow("redirect /paused");
    await expect(requireUser({ allowPaused: true })).resolves.toMatchObject({ id: "u1" });
  });

  it("gets nothing through uploads, Gmail, the extension, the calendar link or connected apps", async () => {
    fake.user = user(null, 13);
    for (const route of [audioUpload, fileUpload, gmailLink, gmailFinish]) {
      const response = await route.POST(post());
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: ACCOUNT_PAUSED });
    }
    expect(await authenticateExtension(extension())).toMatchObject({ ok: false, error: ACCOUNT_PAUSED });
    expect((await feed()).status).toBe(403);
    expect(await runTool("u1", "get_profile", {})).toMatchObject({ isError: true, content: [{ text: ACCOUNT_PAUSED }] });
  });

  it("isn't what an unknown or older range gets", async () => {
    for (const other of [user(null, null, null), user(13, 16), user(18, null)]) {
      fake.user = other;
      await expect(requireUser()).resolves.toMatchObject({ id: "u1" });
      expect(await authenticateExtension(extension())).toMatchObject({ ok: true });
      expect((await feed()).status).toBe(200);
    }
  });
});

describe("saveAgeRangeAction", () => {
  it("saves a usable answer, and never over a pause", async () => {
    await saveAgeRangeAction({ shared: true, lower: 16, upper: 18 });
    expect(fake.saved).toEqual([
      {
        where: { id: "u1", OR: [{ ageRangeHigh: null }, { ageRangeHigh: { gt: 13 } }] },
        data: { ageRangeLow: 16, ageRangeHigh: 18, ageRangeAt: expect.any(Date) },
      },
    ]);
  });

  it("saves nothing for a no", async () => {
    expect(await saveAgeRangeAction({ shared: false })).toEqual({ paused: false });
    expect(fake.saved).toEqual([]);
  });
});

describe("code that signs someone in without requireUser", () => {
  /** Use getCurrentUser() or a token of their own, and don't need the check. */
  const NO_CHECK: Record<string, string> = {
    "app/page.tsx": "only sends a signed-in student to Today, which checks",
    "components/AppShell.tsx": "the frame around pages that already checked",
    "components/notices/NoticeBanner.tsx": "only shown inside pages that already checked",
    "lib/auth.ts": "where requireUser checks",
  };

  it("checks for a pause", () => {
    const src = path.join(__dirname, "..", "src");
    const files = fs
      .readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => file.split(path.sep).join("/"));
    const unchecked = files.filter((file) => {
      const code = fs.readFileSync(path.join(src, file), "utf8");
      return /\bgetCurrentUser\(\)/.test(code) && !/\bis(Account)?Paused\(/.test(code) && !NO_CHECK[file];
    });
    expect(unchecked).toEqual([]);
  });
});
