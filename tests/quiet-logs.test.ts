import http from "node:http";
import type { AddressInfo } from "node:net";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";

// What a failure writes to the server's log must not repeat a student's
// text, or a link that works like a password.

const answer = vi.hoisted(() => ({ text: "" }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: answer.text }], usage: {} }) } };
  },
}));

/** Everything written to the log while `run` runs. */
async function logged(run: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...parts) => void lines.push(parts.map((p) => inspect(p)).join(" ")));
  await run();
  spy.mockRestore();
  return lines.join("\n");
}

describe("what goes in the log", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("a refused query doesn't repeat what was being saved", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgresql://none@localhost:1/none");
    const { prisma } = await import("@/lib/prisma");
    const wrong: [() => Promise<unknown>, string][] = [
      [() => prisma.assignment.create({ data: { classId: "x", name: "PRIVATE essay", dueAt: new Date(NaN) } }), "dueAt"],
      [() => prisma.assignment.create({ data: { classId: "x", name: "PRIVATE essay", color: "PRIVATE" } as never }), "color"],
      [() => prisma.assignment.create({ data: { name: "PRIVATE essay", description: "PRIVATE\n\nPRIVATE" } as never }), "class"],
      [() => prisma.note.update({ where: { id: { in: ["PRIVATE"] } as never }, data: { title: "PRIVATE" } }), "id"],
      [() => prisma.note.findMany({ where: { title: { bogus: "PRIVATE" } as never } }), "bogus"],
      [() => prisma.$transaction([prisma.note.create({ data: { title: 5, bodyMarkdown: "PRIVATE" } as never })]), "section"],
    ];
    for (const [run, field] of wrong) {
      const err = await run().then(() => null, (e: unknown) => e);
      expect(inspect(err)).toContain(field);
      expect(inspect(err)).not.toContain("PRIVATE");
      expect(inspect(err)).toMatch(/\n    at /); // Still says where it happened.
    }
  });

  it("a calendar link that redirects to a broken address isn't repeated", async () => {
    vi.stubEnv("LMS_ALLOW_LOCAL_URLS", "1");
    const server = http.createServer((_req, res) => res.writeHead(302, { location: "http://[bad" }).end());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const link = `http://127.0.0.1:${(server.address() as AddressInfo).port}/feed.ics?token=PRIVATE`;
    const { loadFeeds } = await import("@/lib/lms/feed-sync");
    let told: unknown;
    const log = await logged(() => loadFeeds([link], "America/New_York").catch((e: unknown) => (told = e)));
    server.close();
    expect(log).not.toContain("PRIVATE");
    expect(inspect(told)).toContain("redirected to a broken address");
    expect(inspect(told)).not.toContain("PRIVATE");
  });

  it("an AI answer that can't be read isn't quoted", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "placeholder");
    answer.text = "PRIVATE words, not JSON";
    const { askClaudeForJson } = await import("@/lib/anthropic");
    let got: unknown = "nothing yet";
    const log = await logged(async () => (got = await askClaudeForJson({ job: "short", system: "s", prompt: "p" })));
    expect(got).toBeNull();
    expect(log).toContain("valid JSON");
    expect(log).not.toContain("PRIVATE");
  });
});
