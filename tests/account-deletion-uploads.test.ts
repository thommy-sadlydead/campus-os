import { describe, it, expect, vi, beforeEach } from "vitest";

const { del, list, deleted } = vi.hoisted(() => ({ del: vi.fn(), list: vi.fn(), deleted: { keys: [] as string[], user: 0 } }));
vi.mock("@vercel/blob", () => ({ del, list }));
vi.mock("@/lib/assemblyai", () => ({ deleteAssemblyAITranscripts: vi.fn() }));
vi.mock("@/lib/google-oauth", () => ({ revokeGoogleToken: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripeConfigured: () => false, stripeRequest: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUniqueOrThrow: async () => ({ email: "Sam@Example.edu" }), delete: async () => void deleted.user++ },
    class: { findMany: async () => [{ id: "c1" }] },
    lecture: { findMany: async () => [{ audioUrl: "https://blob/known", assemblyaiId: null }] },
    emailAccount: { findUnique: async () => null },
    subscription: { findMany: async () => [] },
    extensionUploadPart: { deleteMany: async () => {} },
    rateLimitEvent: { deleteMany: async (q: { where: { key: { in: string[] } } }) => void (deleted.keys = q.where.key.in) },
    $transaction: (steps: Promise<unknown>[]) => Promise.all(steps),
  },
}));

import { deleteUserAndData } from "@/lib/account-deletion";

beforeEach(() => {
  del.mockReset();
  list.mockReset();
  deleted.user = 0;
});

describe("deleteUserAndData", () => {
  it("deletes uploads no lecture points at, across pages, once each", async () => {
    list.mockImplementation(async ({ prefix, cursor }: { prefix: string; cursor?: string }) => {
      if (prefix === "materials/c1/") return { blobs: [{ url: "https://blob/book" }], hasMore: false };
      if (!cursor) return { blobs: [{ url: "https://blob/known" }], hasMore: true, cursor: "2" };
      return { blobs: [{ url: "https://blob/orphan" }], hasMore: false };
    });
    await deleteUserAndData("u1");
    expect(del).toHaveBeenCalledTimes(1);
    expect([...del.mock.calls[0][0]].sort()).toEqual(["https://blob/book", "https://blob/known", "https://blob/orphan"]);
  });

  it("still deletes the known audio and the account when listing files fails", async () => {
    list.mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await deleteUserAndData("u1");
    expect(del).toHaveBeenCalledWith(["https://blob/known"], expect.anything());
    expect(deleted.user).toBe(1);
  });

  it("deletes the account within about 10 seconds when file storage never answers", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      list.mockImplementation(({ prefix }: { prefix: string }) =>
        prefix === "lectures/c1/"
          ? Promise.resolve({ blobs: [{ url: "https://blob/orphan" }], hasMore: false })
          : new Promise(() => {})
      );
      del.mockReturnValue(new Promise(() => {}));
      const done = deleteUserAndData("u1");
      await vi.advanceTimersByTimeAsync(10_000);
      await done;
      // What was found before the listing gave up is still deleted.
      expect([...del.mock.calls[0][0]].sort()).toEqual(["https://blob/known", "https://blob/orphan"]);
      expect(list.mock.calls[0][0].abortSignal.aborted).toBe(true);
      expect(deleted.user).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the limit rows that hold the email address or account id", async () => {
    list.mockResolvedValue({ blobs: [], hasMore: false });
    await deleteUserAndData("u1");
    expect(deleted.keys).toEqual(expect.arrayContaining(["lms-connect:u1", "password-reset-email:sam@example.edu", "login-email:sam@example.edu"]));
  });
});
