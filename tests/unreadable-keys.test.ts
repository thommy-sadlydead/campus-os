import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// AUTH_SECRET also encrypts what's saved for each student. If it's ever
// changed, those can't be read: pages must still open, and each connection
// must say how to fix it.

const db = vi.hoisted(() => ({
  calendarFeed: { findUnique: vi.fn() },
  emailAccount: { findUnique: vi.fn(), update: vi.fn() },
  lmsConnection: { findUnique: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost" }), cookies: async () => ({ get: () => undefined }) }));

import { calendarLinksFor } from "@/lib/calendar-feed-server";
import { encryptSecret, savedCanvasToken, tryDecryptSecret } from "@/lib/crypto";
import { getValidAccessToken } from "@/lib/gmail";
import { runLmsSync } from "@/lib/lms/connections";

let saved = "";
beforeAll(() => {
  vi.stubEnv("AUTH_SECRET", "before");
  saved = encryptSecret("made-up");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("after AUTH_SECRET changes", () => {
  it("reads what was saved before the change, and only before", () => {
    vi.stubEnv("AUTH_SECRET", "before");
    expect(savedCanvasToken(saved)).toBe("made-up");
    vi.stubEnv("AUTH_SECRET", "after");
    expect(tryDecryptSecret(saved)).toBeNull();
    // Still sent to Canvas, whose refusal is what asks the student for a new token.
    expect(savedCanvasToken(saved)).toBe("unreadable");
  });

  it("opens Schedule, as if there were no calendar link", async () => {
    db.calendarFeed.findUnique.mockResolvedValue({ tokenEnc: saved });
    vi.stubEnv("AUTH_SECRET", "before");
    expect((await calendarLinksFor("u"))?.https).toContain("/calendar/made-up.ics");
    vi.stubEnv("AUTH_SECRET", "after");
    expect(await calendarLinksFor("u")).toBeNull();
  });

  it("says to connect Schoology again, not to sync again", async () => {
    vi.stubEnv("AUTH_SECRET", "after");
    db.lmsConnection.findUnique.mockResolvedValue({ id: "l", method: "api", baseUrl: "https://school.schoology.com", credentialsEnc: saved, settings: "{}" });
    const report = await runLmsSync("u", "schoology", "America/New_York");
    expect(report.error).toContain("Disconnect, then connect again");
  });

  it("says to connect Gmail again, whether or not its key was still fresh", async () => {
    const account = (minutes: number) => ({ accessTokenEnc: saved, refreshTokenEnc: saved, expiresAt: new Date(Date.now() + minutes * 60_000) });
    db.emailAccount.findUnique.mockResolvedValue(account(30));
    vi.stubEnv("AUTH_SECRET", "before");
    expect(await getValidAccessToken("u")).toBe("made-up");
    vi.stubEnv("AUTH_SECRET", "after");
    await expect(getValidAccessToken("u")).rejects.toThrow("Disconnect Gmail");
    db.emailAccount.findUnique.mockResolvedValue(account(-30));
    await expect(getValidAccessToken("u")).rejects.toThrow("Disconnect Gmail");
  });
});
