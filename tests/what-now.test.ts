import { beforeEach, expect, it, vi } from "vitest";

// "What should I do now?" answers with the plain reason at once, and the AI's
// wording follows, so a slow AI doesn't hold up other changes.

const ai = vi.hoisted(() => ({ consent: true, allowed: async () => true, ask: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "u1", timezone: "America/New_York" }) }));
vi.mock("@/lib/ai-consent", () => ({ AI_CONSENT_MESSAGE: "", hasAiConsent: () => ai.consent }));
vi.mock("@/lib/rate-limit", () => ({ AI_LIMIT_MESSAGE: "", allowAiRequest: () => ai.allowed() }));
vi.mock("@/lib/anthropic", () => ({ askClaude: ai.ask, getAnthropicClient: () => null }));
vi.mock("@/lib/workload", () => ({ loadWorkItemsForUser: async () => [], getAvailableMinutesToday: async () => 30 }));
vi.mock("@/lib/priority-engine", () => ({
  whatShouldIDoRightNow: () => ({ item: { title: "Lab report", className: "Biology", estimatedMinutes: 60 }, bucket: "SOON", reason: "Due tomorrow" }),
}));
vi.mock("@/lib/study-agent/agent", () => ({ runStudyAgent: vi.fn() }));
vi.mock("@/lib/question-limit-server", () => ({ takeQuestion: vi.fn() }));

import { whatShouldIDoRightNowAction } from "../src/app/dashboard/actions";

beforeEach(() => {
  Object.assign(ai, { consent: true, allowed: async () => true });
  ai.ask.mockReset();
});

async function pick() {
  const result = await whatShouldIDoRightNowAction();
  if (!result.found) throw new Error("Nothing was picked");
  return result;
}

it("doesn't wait for the AI", async () => {
  let answer = (_text: string) => {};
  ai.ask.mockReturnValue(new Promise((r) => (answer = r)));
  const result = await pick();
  expect(result.reason).toBe("Due tomorrow");
  answer("Start the lab report.");
  expect(await result.aiMessage).toBe("Start the lab report.");
});

it("asks no AI without permission", async () => {
  ai.consent = false;
  expect(await (await pick()).aiMessage).toBeNull();
  expect(ai.ask).not.toHaveBeenCalled();
});

it("keeps the plain reason when the wording fails", async () => {
  ai.allowed = async () => Promise.reject(new Error("The database went away"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await (await pick()).aiMessage).toBeNull();
  log.mockRestore();
});
