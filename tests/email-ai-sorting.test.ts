import { beforeEach, expect, it, vi } from "vitest";

// A sync sends an inbox to AI only once emailAiChoice says "allowed".

const BEFORE = new Date("2026-11-01T12:00:00Z");
const fake = vi.hoisted(() => ({ aiSorting: null as boolean | null, askClaudeForJson: vi.fn(), saved: [] as unknown[] }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "s1", aiConsentAt: BEFORE }) }));
vi.mock("@/lib/anthropic", () => ({ askClaudeForJson: fake.askClaudeForJson }));
vi.mock("@/lib/google-oauth", () => ({}));
vi.mock("@/lib/gmail", () => ({
  getValidAccessToken: async () => "token",
  listMessageIds: async () => ["m1"],
  getMessage: async () => ({
    id: "m1",
    fromAddress: "friend@example.com",
    fromName: "A friend",
    subject: "Dinner?",
    snippet: "Dinner on Friday?",
    bodyText: "Dinner on Friday?",
    receivedAt: BEFORE,
    isBulk: false,
  }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    emailAccount: { findUnique: async () => ({ connectedAt: BEFORE, aiSorting: fake.aiSorting }), update: async () => ({}) },
    class: { findMany: async () => [] },
    pendingChange: { count: async () => 0 },
    email: {
      updateMany: async () => ({}),
      findMany: async () => [],
      create: async ({ data }: { data: unknown }) => {
        fake.saved.push(data);
        return { id: "e1" };
      },
    },
  },
}));
import { syncEmailAction } from "@/app/email/actions";

beforeEach(() => {
  fake.saved = [];
  fake.askClaudeForJson.mockReset().mockResolvedValue(null);
});

it.each([
  ["no answer yet", null, 0],
  ["no", false, 0],
  ["yes", true, 1],
])("answer: %s", async (_answer, aiSorting, calls) => {
  fake.aiSorting = aiSorting;
  expect(await syncEmailAction()).toMatchObject({ ok: true, fetched: 1 });
  expect(fake.askClaudeForJson).toHaveBeenCalledTimes(calls);
  // Sorted and saved either way.
  expect(fake.saved).toHaveLength(1);
});
