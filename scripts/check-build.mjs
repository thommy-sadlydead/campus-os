// Run after `next build`: stops a build in which a page lost one of its
// components. Next.js 15 gives every component a number, partly at random, and
// leaves the one that gets 0 out of the page's list. The build says nothing, and
// that page then shows "This page didn't load" to everyone. It happened in a
// local build on Dec 31, 2026 (Today). Building again is enough: the numbers
// change. Fixed in Next.js 16.4 (vercel/next.js#97936), so from 16 on this does
// nothing and can be deleted.
//
// node scripts/check-build.mjs [folder, .next by default]
import fs from "node:fs";
import path from "node:path";

const next = JSON.parse(fs.readFileSync("node_modules/next/package.json", "utf8")).version;
if (Number(next.split(".")[0]) >= 16) {
  console.log(`check-build: not needed with Next.js ${next}`);
  process.exit(0);
}

const server = path.join(process.argv[2] ?? ".next", "server");
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(dir, f.name)) : [path.join(dir, f.name)]));
/** The client components a server file uses: registerClientReference(…, "/path/File.tsx", "Name"). */
const usedIn = (file) => new Set([...fs.readFileSync(file, "utf8").matchAll(/"((?:[A-Za-z]:)?[\\/][^"]+\.[cm]?[jt]sx?)","[^"]*"\)/g)].map((m) => JSON.parse(`"${m[1]}"`)));

let pages = 0;
let found = 0;
const lost = [];
for (const list of files(path.join(server, "app")).filter((f) => f.endsWith("page_client-reference-manifest.js"))) {
  const page = list.replace("_client-reference-manifest.js", ".js");
  if (!fs.existsSync(page)) continue; // a page built ahead of time
  pages++;
  const { clientModules } = JSON.parse(fs.readFileSync(list, "utf8").replace(/^[^]*?\]=(?=\{)/, "").replace(/;\s*$/, ""));
  for (const component of usedIn(page)) {
    found++;
    if (!(component in clientModules)) lost.push(`${path.relative(path.join(server, "app"), page)}: ${path.relative(process.cwd(), component)}`);
  }
}
// Finding nothing means Next.js writes its files differently now, and this needs another look.
if (found === 0) lost.push("no components found at all, so scripts/check-build.mjs no longer understands the build");
if (lost.length > 0) {
  console.error(`check-build: this build is broken, don't use it. Build again.\n  ${lost.join("\n  ")}`);
  process.exit(1);
}
console.log(`check-build: ${pages} pages have all their components`);
