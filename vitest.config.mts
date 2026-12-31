import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(dirname, "./src"),
      // Next.js's bundler swaps the real "server-only" package for a no-op
      // when compiling server code, and only lets it throw if pulled into
      // a Client Component bundle by mistake. Vitest has no such
      // distinction, and every test here exercises server-side logic, so
      // this mirrors that same no-op — see tests/mocks/server-only.ts.
      "server-only": path.resolve(dirname, "./tests/mocks/server-only.ts"),
    },
  },
  // tsconfig leaves JSX for Next.js to compile; tests that draw a component
  // need it compiled here.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
  },
});
