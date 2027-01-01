import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it as test } from "vitest";
import next from "next/package.json";

// scripts/check-build.mjs on a made-up build, written the way Next.js writes one.
// From Next.js 16 on it does nothing, and both files can go.
const it = test.skipIf(Number(next.version.split(".")[0]) >= 16);
let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), "check-build-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function build(used: string[], listed: string[]) {
  const page = path.join(dir, "server/app/classes/[id]");
  fs.mkdirSync(page, { recursive: true });
  const call = (file: string) => `(0,d.registerClientReference)(function(){throw Error("Not from the server.")},"${file}","Card")`;
  fs.writeFileSync(path.join(page, "page.js"), `let a=[${used.map(call)}];`);
  const clientModules = Object.fromEntries(listed.map((file, id) => [file, { id, name: "*", chunks: [] }]));
  fs.writeFileSync(
    path.join(page, "page_client-reference-manifest.js"),
    `globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST["/classes/[id]/page"]=${JSON.stringify({ clientModules })};`
  );
}
const check = () => {
  try {
    return execFileSync("node", ["scripts/check-build.mjs", dir], { encoding: "utf8", stdio: "pipe" });
  } catch (err) {
    return `stopped: ${(err as { stderr: string }).stderr}`;
  }
};

it("passes a build whose pages list every component they use", () => {
  build(["/app/src/A.tsx", "/app/src/B.tsx"], ["/app/src/A.tsx", "/app/src/B.tsx", "/app/src/C.tsx"]);
  expect(check()).toMatch("1 pages have all their components");
});

it("stops one with a component missing, and says which", () => {
  build(["/app/src/A.tsx", "/app/src/B.tsx"], ["/app/src/A.tsx"]);
  expect(check()).toMatch(/^stopped: [^]*classes\/\[id\]\/page\.js: .*B\.tsx/);
});

it("stops when it can't find any component, instead of passing everything", () => {
  build([], ["/app/src/A.tsx"]);
  expect(check()).toMatch("no longer understands");
});
