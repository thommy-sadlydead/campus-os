import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { advanceMaterialSync, type MaterialsSource } from "../src/lib/materials-sync";
import { isSettled, NOT_FETCHED } from "../src/lib/material-sync-progress";

// Classes as advanceMaterialSync reads them (findMany with their sync state).
function prismaWith(classes: { id: string; name: string; status: string | null }[]): PrismaClient {
  const rows = classes.map((c) => ({
    id: c.id,
    name: c.name,
    lmsCourseId: `course-${c.id}`,
    syncState: c.status
      ? { id: `state-${c.id}`, status: c.status, updatedAt: new Date(0), resourcesFound: 2, resourcesDone: 2, resourcesFailed: 0, errorMessage: null }
      : null,
  }));
  return { class: { findMany: async () => rows } } as unknown as PrismaClient;
}

// Never called here: no class has work left to do.
const source = { provider: "canvas" } as unknown as MaterialsSource;

describe("a class that was never queued for materials", () => {
  it("comes back NOT_FETCHED, not Queued, and does no work", async () => {
    const progress = await advanceMaterialSync(
      prismaWith([
        { id: "a", name: "Microeconomics", status: null },
        { id: "b", name: "Composition", status: "READY" },
      ]),
      source,
      "user-1",
      { readScansWithAi: false }
    );
    expect(progress.map((p) => [p.className, p.status])).toEqual([
      ["Microeconomics", NOT_FETCHED],
      ["Composition", "READY"],
    ]);
    expect(progress[0]).toMatchObject({ resourcesFound: 0, resourcesDone: 0, resourcesFailed: 0, errorMessage: null });
  });

  it("doesn't keep the panel polling, while queued or running work does", () => {
    expect(isSettled(NOT_FETCHED)).toBe(true);
    for (const done of ["READY", "PARTIAL", "FAILED"]) expect(isSettled(done)).toBe(true);
    for (const busy of ["PENDING", "DISCOVERING", "DOWNLOADING"]) expect(isSettled(busy)).toBe(false);
  });
});
