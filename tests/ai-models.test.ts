import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiRequest } from "@/lib/ai-models";

describe("aiRequest", () => {
  it("runs short jobs on Haiku with thinking off, so a small limit is all answer", () => {
    const req = aiRequest("short", 150, {});
    expect(req).toMatchObject({ model: "claude-haiku-5-5", thinking: { type: "disabled" } });
    // Haiku has no server-side fallback; naming one is an error there.
    expect(req).not.toHaveProperty("fallbacks");
    expect(req.max_tokens).toBeGreaterThanOrEqual(150 * 1.3);
    expect(req.max_tokens).toBeLessThan(300);
  });

  it("runs writing jobs on Sonnet at low effort, with room to think before answering", () => {
    const req = aiRequest("writing", 300, {});
    expect(req).toMatchObject({ model: "claude-sonnet-5-6", output_config: { effort: "low" }, fallbacks: "default" });
    // Sonnet 5.6 rejects any request that tries to turn thinking off.
    expect(req).not.toHaveProperty("thinking");
    expect(req.max_tokens).toBeGreaterThan(300 * 1.3 + 3000);
  });

  it("uses ANTHROPIC_MODEL for every job, sending only what any model accepts", () => {
    for (const job of ["short", "writing"] as const) {
      const req = aiRequest(job, 150, { ANTHROPIC_MODEL: "claude-sonnet-4-6" });
      expect(Object.keys(req).sort()).toEqual(["max_tokens", "model"]);
      expect(req.model).toBe("claude-sonnet-4-6");
      // The chosen model may think by default, so leave room for it.
      expect(req.max_tokens).toBeGreaterThan(3000);
    }
  });

  it("treats a blank ANTHROPIC_MODEL as not set", () => {
    expect(aiRequest("short", 150, { ANTHROPIC_MODEL: "" }).model).toBe("claude-haiku-5-5");
  });

  it("stays under the size the SDK refuses to send without streaming", () => {
    for (const env of [{}, { ANTHROPIC_MODEL: "claude-sonnet-4-6" }]) {
      expect(aiRequest("writing", 8192, env).max_tokens).toBeLessThanOrEqual(21_333);
    }
  });
});

describe("askClaude", () => {
  const create = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("ANTHROPIC_MODEL", "");
    vi.doMock("@anthropic-ai/sdk", () => ({ default: class { beta = { messages: { create } }; } }));
  });
  afterEach(() => {
    vi.doUnmock("@anthropic-ai/sdk");
    vi.unstubAllEnvs();
    create.mockReset();
  });

  async function ask() {
    const { askClaude } = await import("@/lib/anthropic");
    return askClaude({ job: "writing", system: "s", prompt: "p", maxTokens: 300 });
  }

  it("skips the thinking block and returns the answer", async () => {
    create.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: " Hi " }] });
    expect(await ask()).toBe("Hi");
  });

  it("returns null when the limit ran out before any answer", async () => {
    create.mockResolvedValue({ stop_reason: "max_tokens", content: [{ type: "thinking", thinking: "" }] });
    expect(await ask()).toBeNull();
  });

  it("throws away a partial answer when the model declined", async () => {
    create.mockResolvedValue({ stop_reason: "refusal", content: [{ type: "text", text: "Half an ans" }] });
    expect(await ask()).toBeNull();
  });
});
