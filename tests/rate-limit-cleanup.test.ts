import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// Limit rows are found by a text key, not a relation, so deleting an account
// doesn't take them along by itself.
it("deleting an account clears every limit kept under the student's id", () => {
  const src = path.join(__dirname, "../src");
  const files = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  const names = new Set<string>();
  for (const file of files) {
    const text = fs.readFileSync(path.join(src, file), "utf8");
    for (const [, name] of text.matchAll(/RateLimit\(\s*`([\w-]+):\$\{(?:user\.id|userId|options\.userId)\}`/g)) names.add(name);
  }
  expect(names.size).toBeGreaterThan(8);
  const deletion = fs.readFileSync(path.join(src, "lib/account-deletion.ts"), "utf8");
  expect([...names].filter((name) => !deletion.includes(`\`${name}:\${userId}\``))).toEqual([]);
});
