import { beforeEach, describe, expect, it, vi } from "vitest";

const account = { userId: "u1", baseUrl: "https://school.instructure.com", accessTokenEnc: "enc", lastSyncReport: null as string | null };
const db = vi.hoisted(() => ({
  canvasAccount: { findUnique: vi.fn(), updateMany: vi.fn() },
  class: { findUnique: vi.fn() },
}));
const canvas = vi.hoisted(() => ({ fetchActiveCourses: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ savedCanvasToken: () => "token" }));
vi.mock("@/lib/rate-limit", () => ({ RATE_LIMITS: { gradesRefresh: {} }, consumeRateLimit: async () => true }));
vi.mock("@/lib/canvas", async (original) => ({ ...(await original<object>()), fetchActiveCourses: canvas.fetchActiveCourses }));

import { CanvasApiError } from "@/lib/canvas";
import { checkCanvasOnOpen } from "@/lib/grades-server";
import { failedReport, needsNewToken, parseReport } from "@/lib/lms/report";

const refused = () => JSON.stringify(failedReport("canvas", new Date(), "Canvas stopped accepting your access token.", true));
const saved = () => db.canvasAccount.updateMany.mock.calls[0]?.[0];

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  account.lastSyncReport = null;
  db.canvasAccount.findUnique.mockImplementation(async () => ({ ...account }));
});

describe("the check when Today opens", () => {
  it("records a refused token, even with Grades off, only over the token it checked", async () => {
    canvas.fetchActiveCourses.mockRejectedValue(new CanvasApiError(401, "Invalid access token."));
    await checkCanvasOnOpen("u1", { recordGrades: false });
    expect(saved().where).toEqual({ userId: "u1", accessTokenEnc: "enc" });
    expect(needsNewToken(parseReport(saved().data.lastSyncReport))).toBe(true);
  });

  it.each([new CanvasApiError(500, "down"), new CanvasApiError(403, "Rate Limit Exceeded"), new TypeError("fetch failed")])(
    "says nothing about the token when Canvas only failed: %s",
    async (err) => {
      canvas.fetchActiveCourses.mockRejectedValue(err);
      await checkCanvasOnOpen("u1", { recordGrades: true });
      expect(db.canvasAccount.updateMany).not.toHaveBeenCalled();
    }
  );

  it("stops asking once Canvas accepts the token again", async () => {
    account.lastSyncReport = refused();
    canvas.fetchActiveCourses.mockResolvedValue([]);
    await checkCanvasOnOpen("u1", { recordGrades: false });
    expect(saved().data).toEqual({ lastSyncReport: null });
  });

  it("leaves a good sync report alone, and keeps no grades with Grades off", async () => {
    canvas.fetchActiveCourses.mockResolvedValue([{ id: 1, enrollments: [{ type: "student", computed_current_score: 91 }] }]);
    await checkCanvasOnOpen("u1", { recordGrades: false });
    expect(db.canvasAccount.updateMany).not.toHaveBeenCalled();
    expect(db.class.findUnique).not.toHaveBeenCalled();
  });
});
