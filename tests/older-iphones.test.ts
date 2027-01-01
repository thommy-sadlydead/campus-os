import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Safari before 16.4 can't read a lookbehind, "(?<=" or "(?<!", in a pattern.
// One in a package the browser loads stopped Today and every class page from
// opening on iOS 15 to 16.3, which the iPhone app allows.

const LOOKBEHIND = /\(\?<[=!]/;
const root = path.resolve(__dirname, "..");

/** The folder of an installed package, looked up the way Node does. */
function find(name: string, from: string): string | null {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const folder = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(folder, "package.json"))) return folder;
    if (dir === root || dir === path.dirname(dir)) return null;
  }
}

/** The package and everything it needs. */
function withDependencies(names: string[]): string[] {
  const seen = new Set<string>();
  const visit = (name: string, from: string) => {
    const folder = find(name, from);
    if (!folder || seen.has(folder)) return;
    seen.add(folder);
    const { dependencies = {} } = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"));
    for (const next of Object.keys(dependencies)) visit(next, folder);
  };
  for (const name of names) visit(name, root);
  return [...seen];
}

function scripts(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules") return [];
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return scripts(file);
    return /\.[cm]?js$/.test(entry.name) ? [file] : [];
  });
}

describe("the packages that draw notes and answers", () => {
  it("have no pattern an iPhone on iOS 15 can't read", () => {
    const folders = withDependencies(["react-markdown", "remark-gfm"]);
    expect(folders.length).toBeGreaterThan(50);
    const unreadable = folders.flatMap(scripts).filter((file) => LOOKBEHIND.test(fs.readFileSync(file, "utf8")));
    expect(unreadable.map((file) => path.relative(root, file))).toEqual([]);
  });
});
