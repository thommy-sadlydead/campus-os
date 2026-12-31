import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

// One account mustn't be able to fill the database everyone shares: whatever
// an action adds for a student has to sit behind a limit of some kind.

/** Actions that add rows with no limit in them, and why that's fine. */
const NO_LIMIT_NEEDED: Record<string, string> = {
  syncEmailAction: "reads the student's own inbox, a few new messages at a time",
  addClassMaterialFromBlobAction: "each file needs an upload first, and those have their own daily limit",
  acknowledgeNoticeAction: "one row per announcement we make",
  addCommitmentAction: "at most 60 per account, counted first",
  createExamPrepPlanAction: "a few short rows, once per exam unless its sessions were skipped",
};

it("every action that adds something has a limit", () => {
  const app = path.join(__dirname, "../src/app");
  const files = fs.readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  const adds: string[] = [];
  const unlimited: string[] = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(app, file), "utf8");
    if (!/^["']use server["']/.test(text)) continue;
    ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true).forEachChild((node) => {
      if (!ts.isFunctionDeclaration(node) || !node.name) return;
      if (!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return;
      const body = node.getText();
      if (!/\.(create|createMany|createManyAndReturn)\(|saveMaterialFromDocument\(|saveAssistantNote\(/.test(body)) return;
      adds.push(node.name.text);
      if (!/allowAdding\(|consumeRateLimit\(|allowAiRequest\(|takeQuestion\(/.test(body)) unlimited.push(node.name.text);
    });
  }
  expect(adds.length).toBeGreaterThan(12);
  expect(unlimited.filter((name) => !(name in NO_LIMIT_NEEDED))).toEqual([]);
});
