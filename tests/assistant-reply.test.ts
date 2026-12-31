import { beforeEach, expect, it, vi } from "vitest";

// Asking the assistant ends the Server Action at once and the answer follows:
// the browser sends one action at a time, so waiting would hold back a
// check-off made meanwhile.

const agent = vi.hoisted(() => ({ run: vi.fn(), cards: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    class: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, name: "Biology", userId: where.id === "mine" ? "u1" : "u2" }),
      findFirst: async () => ({ id: "mine", name: "Biology" }),
    },
    classMaterial: { findMany: async () => [] },
    flashcardDeck: { create: async () => ({ id: "d1" }) },
    noteSection: { findFirst: async () => ({ id: "s1" }) },
    note: {
      findFirst: async () => null,
      findMany: async () => [{ id: "n1", title: "Cells", bodyMarkdown: "Cells have walls.", lectureId: null }],
      aggregate: async () => ({ _min: { order: null } }),
      create: async () => ({ id: "n1", title: "Cells" }),
    },
  },
}));
// As in Next.js: once the action has ended, revalidatePath throws.
vi.mock("next/cache", () => ({
  revalidatePath: () => {
    throw new Error("used revalidatePath during render");
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "u1", timezone: "America/New_York" }) }));
vi.mock("@/lib/ai-consent", () => ({ AI_CONSENT_MESSAGE: "", hasAiConsent: () => true }));
vi.mock("@/lib/anthropic", () => ({ askClaude: vi.fn(), askClaudeForJson: agent.cards, getAnthropicClient: () => null }));
vi.mock("@/lib/rate-limit", () => ({ AI_LIMIT_MESSAGE: "", allowAiRequest: async () => true }));
vi.mock("@/lib/question-limit-server", () => ({ takeQuestion: async () => ({ ok: true, left: 9, giveBack: async () => {} }) }));
vi.mock("@/lib/features-server", () => ({ featuresFor: async () => new Set() }));
vi.mock("@/lib/cross-app-context", () => ({ buildCrossAppPrompt: async () => ({ deterministicSummary: "" }) }));
vi.mock("@/lib/study-agent/agent", () => ({ runStudyAgent: agent.run }));

import { askClassAssistantAction } from "../src/app/classes/[id]/ai-actions";
import { startFlashcardsAction } from "../src/app/classes/[id]/study-actions";
import { askCrossAppAction } from "../src/app/dashboard/actions";

const answered = (answer: string) => ({ answer, sources: [], classIds: ["mine"] });

beforeEach(() => {
  agent.run.mockReset();
});

it.each([
  ["a class's assistant", () => askClassAssistantAction("mine", { question: "What are cells?" })],
  ["Today's Ask", () => askCrossAppAction("What are cells?")],
])("%s doesn't hold the action open while it thinks", async (_name, ask) => {
  let finish = (_r: unknown) => {};
  agent.run.mockReturnValue(new Promise((r) => (finish = r)));
  const { reply } = await ask();
  finish(answered("They have walls."));
  expect((await reply).answer).toBe("They have walls.");
});

it.each([
  ["a class's assistant", () => askClassAssistantAction("mine", { quickAction: "study-guide" })],
  ["Today's Ask", () => askCrossAppAction("Make a study guide for biology")],
])("%s says a study guide was saved, though the action has ended", async (_name, ask) => {
  agent.run.mockResolvedValue(answered("# Cells\n\nThey have walls."));
  expect((await (await ask()).reply).savedNote).toEqual({ id: "n1", title: "Cells", classId: "mine" });
});

it("makes flashcards after the action has ended", async () => {
  let finish = (_r: unknown) => {};
  agent.cards.mockReturnValue(new Promise((r) => (finish = r)));
  const { reply } = await startFlashcardsAction("mine", { source: "all", count: 10 });
  finish({ cards: ["a", "b", "c"].map((x) => ({ front: `What is ${x}?`, back: `It is ${x}` })) });
  expect(await reply).toEqual({ deckId: "d1" });
});

it("answers with a retry message when something breaks", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  agent.run.mockRejectedValue(new Error("The database went away"));
  const reply = await (await askClassAssistantAction("mine", { question: "What are cells?" })).reply;
  expect(reply).toMatchObject({ answer: expect.stringContaining("Try again"), remember: false });
  log.mockRestore();
});

it("refuses another student's class before anything starts", async () => {
  await expect(askClassAssistantAction("theirs", { question: "What are cells?" })).rejects.toThrow("Not found.");
  expect(agent.run).not.toHaveBeenCalled();
});
