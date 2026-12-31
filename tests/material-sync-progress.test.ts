import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { advanceMaterialSync, queueCourseMaterialSync, type MaterialsSource } from "../src/lib/materials-sync";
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
      { readScansWithAi: false, userId: "user-1" }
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

describe("a hidden class", () => {
  it("isn't queued for materials and does no work, but keeps its place for when it's back", async () => {
    const rows = [
      { id: "old", name: "Fall Biology", archived: true, lmsCourseId: "1", syncState: { id: "s1", status: "PENDING", updatedAt: new Date(0) } },
      { id: "new", name: "Spring Biology", archived: false, lmsCourseId: "2", syncState: { id: "s2", status: "READY", updatedAt: new Date(0) } },
    ];
    const queued: string[] = [];
    const prisma = {
      class: { findMany: async ({ where }: { where: { archived?: boolean } }) => rows.filter((r) => where.archived === undefined || r.archived === where.archived) },
      materialSyncState: { upsert: async ({ where }: { where: { classId: string } }) => queued.push(where.classId) },
    } as unknown as PrismaClient;

    // `source` has no discover(), so starting on the hidden class would fail it.
    const progress = await advanceMaterialSync(prisma, source, "user-1", { readScansWithAi: false, userId: "user-1" });
    expect(progress.map((p) => p.className)).toEqual(["Spring Biology"]);
    await queueCourseMaterialSync(prisma, "user-1", "canvas");
    expect(queued).toEqual(["new"]);
    expect(rows[0].syncState.status).toBe("PENDING");
  });
});
