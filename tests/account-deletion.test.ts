import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { subscriptions, transaction, del, transcripts } = vi.hoisted(() => ({
  subscriptions: vi.fn(),
  transaction: vi.fn(async () => []),
  del: vi.fn(async () => {}),
  transcripts: vi.fn(async () => {}),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUniqueOrThrow: async () => ({ email: "student@example.edu" }), delete: vi.fn() },
    class: { findMany: async () => [] },
    lecture: { findMany: async () => [{ audioUrl: "https://blob.example/a.webm", assemblyaiId: "t1" }] },
    emailAccount: { findUnique: async () => null },
    subscription: { findMany: subscriptions },
    extensionUploadPart: { deleteMany: vi.fn() },
    rateLimitEvent: { deleteMany: vi.fn() },
    $transaction: transaction,
  },
}));
vi.mock("@vercel/blob", () => ({ del, list: vi.fn() }));
vi.mock("@/lib/assemblyai", () => ({ deleteAssemblyAITranscripts: transcripts }));

import { deleteUserAndData, SubscriptionNotCanceledError } from "@/lib/account-deletion";

/** Stands in for Stripe: one [status, body] per "METHOD id". */
function stripeAnswers(answers: Record<string, [number, unknown] | Error>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method: string }) => {
      const call = `${init.method} ${url.split("/").pop()}`;
      calls.push(call);
      const answer = answers[call];
      if (!answer) throw new Error(`Unexpected request: ${call}`);
      if (answer instanceof Error) throw answer;
      return new Response(JSON.stringify(answer[1]), { status: answer[0] });
    })
  );
  return calls;
}

const missing = { error: { code: "resource_missing", param: "id", message: "No such subscription" } };

function expectNothingDeleted() {
  expect(transaction).not.toHaveBeenCalled();
  expect(del).not.toHaveBeenCalled();
  expect(transcripts).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "test-key");
  vi.spyOn(console, "error").mockImplementation(() => {});
  subscriptions.mockResolvedValue([{ externalId: "sub_1" }]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("deleteUserAndData with a website subscription", () => {
  it("cancels it, then deletes the account", async () => {
    const calls = stripeAnswers({ "DELETE sub_1": [200, { status: "canceled" }] });
    await deleteUserAndData("u1");
    expect(calls).toEqual(["DELETE sub_1"]);
    expect(transaction).toHaveBeenCalledOnce();
  });

  it("deletes nothing when Stripe can't be reached", async () => {
    stripeAnswers({ "DELETE sub_1": new TypeError("fetch failed"), "GET sub_1": new TypeError("fetch failed") });
    await expect(deleteUserAndData("u1")).rejects.toBeInstanceOf(SubscriptionNotCanceledError);
    expectNothingDeleted();
  });

  it("deletes nothing when Stripe refuses and the subscription is still on", async () => {
    stripeAnswers({ "DELETE sub_1": [500, {}], "GET sub_1": [200, { status: "active" }] });
    await expect(deleteUserAndData("u1")).rejects.toBeInstanceOf(SubscriptionNotCanceledError);
    expectNothingDeleted();
  });

  it("deletes nothing when Stripe's key is missing", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    stripeAnswers({});
    await expect(deleteUserAndData("u1")).rejects.toBeInstanceOf(SubscriptionNotCanceledError);
    expectNothingDeleted();
  });

  it("goes on when the subscription had already ended, so trying again works", async () => {
    subscriptions.mockResolvedValue([{ externalId: "sub_1" }, { externalId: "sub_2" }]);
    stripeAnswers({
      "DELETE sub_1": [404, missing],
      "GET sub_1": [200, { status: "canceled" }],
      "DELETE sub_2": [404, missing],
      "GET sub_2": [404, missing],
    });
    await deleteUserAndData("u1");
    expect(transaction).toHaveBeenCalledOnce();
  });

  it("never asks Stripe about a student without one", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    subscriptions.mockResolvedValue([]);
    const calls = stripeAnswers({});
    await deleteUserAndData("u1");
    expect(calls).toEqual([]);
    expect(transaction).toHaveBeenCalledOnce();
  });
});
