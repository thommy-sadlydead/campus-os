import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { advanceMaterialSync, queueCourseMaterialSync, upsertMaterial, type MaterialsSource } from "../src/lib/materials-sync";
import type { DiscoveredResource } from "../src/lib/canvas-materials";

type Row = Record<string, unknown>;

// Just the Prisma calls the materials engine makes, for one class.
function fakePrisma() {
  const materials = new Map<string, Row>();
  const state: Row = { id: "state-1", status: "PENDING", startedAt: null, updatedAt: new Date(0) };
  const cls = { id: "class-1", name: "Biology", lmsCourseId: "101", syncState: state };
  const prisma = {
    class: { findMany: async () => [{ ...cls, syncState: { ...state } }] },
    materialSyncState: {
      update: async ({ data }: { data: Row }) => Object.assign(state, data),
      upsert: async ({ update }: { update: Row }) => Object.assign(state, update),
    },
    classMaterial: {
      findMany: async () => [...materials.values()],
      updateMany: async () => ({ count: 0 }),
      upsert: async ({ create }: { create: Row }) => materials.set(create.lmsResourceId as string, create),
    },
  };
  return { prisma: prisma as unknown as PrismaClient, state, materials };
}

function file(id: string): DiscoveredResource {
  return {
    resourceId: id,
    resourceType: "file",
    title: `${id}.pdf`,
    filename: `${id}.pdf`,
    contentType: "application/pdf",
    updatedAt: "2026-01-01T00:00:00Z",
    sourceUrl: `https://school.example.com/files/${id}`,
  };
}

/** A course whose files are locked until `unlock()`; counts how often each one is tried. */
function lockedCourse(locked: string[], readable: string[] = []) {
  const tries: Record<string, number> = {};
  let open = false;
  const source: MaterialsSource = {
    provider: "canvas",
    discover: async () => [...locked, ...readable].map(file),
    processOne: async (prisma, _courseId, classId, resource) => {
      tries[resource.resourceId] = (tries[resource.resourceId] ?? 0) + 1;
      const ok = open || readable.includes(resource.resourceId);
      return upsertMaterial(prisma, "canvas", classId, resource, {
        title: resource.title,
        content: "text",
        materialType: "BOOK",
        syncStatus: ok ? "READY" : "FAILED",
        // As canvas-materials-sync.ts stores a failure, so the next sync tries it again.
        lmsUpdatedAt: ok && resource.updatedAt ? new Date(resource.updatedAt) : null,
      });
    },
  };
  return { source, tries, unlock: () => (open = true) };
}

/** Polls like MaterialSyncPanel until the course settles, giving up after `max` polls. */
async function pollUntilSettled(prisma: PrismaClient, source: MaterialsSource, max = 12) {
  for (let polls = 1; polls <= max; polls++) {
    const [course] = await advanceMaterialSync(prisma, source, "user-1", { readScansWithAi: false, userId: "user-1" });
    if (["READY", "PARTIAL", "FAILED"].includes(course.status)) return { polls, course };
  }
  throw new Error(`Still syncing after ${max} polls`);
}

const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);

describe("a course with files that can't be read", () => {
  it("finishes, trying each file once, when more fail than fit in one chunk", async () => {
    const { prisma } = fakePrisma();
    const { source, tries } = lockedCourse(ids("locked", 7));
    const { polls, course } = await pollUntilSettled(prisma, source);
    expect(course).toMatchObject({ status: "PARTIAL", resourcesFailed: 7 });
    expect(polls).toBe(2);
    expect(Object.values(tries)).toEqual(Array(7).fill(1));
  });

  it("doesn't retry an early failure while the rest of the course imports", async () => {
    const { prisma } = fakePrisma();
    const { source, tries } = lockedCourse(["locked1"], ids("ok", 11));
    const { course } = await pollUntilSettled(prisma, source);
    expect(course).toMatchObject({ status: "PARTIAL", resourcesDone: 11, resourcesFailed: 1 });
    expect(tries.locked1).toBe(1);
  });

  it("tries the failed files again on the next sync", async () => {
    const { prisma, state } = fakePrisma();
    const { source, tries, unlock } = lockedCourse(ids("locked", 7));
    await pollUntilSettled(prisma, source);
    await new Promise((resolve) => setTimeout(resolve, 5));
    unlock();
    await queueCourseMaterialSync(prisma, "user-1", "canvas");
    expect(state.status).toBe("PENDING");
    const { course } = await pollUntilSettled(prisma, source);
    expect(course).toMatchObject({ status: "READY", resourcesDone: 7, resourcesFailed: 0 });
    expect(Object.values(tries)).toEqual(Array(7).fill(2));
  });

  it("writes down a file that couldn't be saved, instead of trying it forever", async () => {
    const { prisma, materials } = fakePrisma();
    const { source } = lockedCourse([], ids("bad", 7));
    let tries = 0;
    const failing: MaterialsSource = {
      ...source,
      processOne: async () => {
        tries++;
        throw new Error("the database refused it");
      },
    };
    const { course } = await pollUntilSettled(prisma, failing);
    expect(course).toMatchObject({ status: "PARTIAL", resourcesFailed: 7 });
    expect(tries).toBe(7);
    expect([...materials.values()][0].syncError).toBe("Campus OS couldn't save this file.");
  });

  it("saves text without the null characters Postgres refuses", async () => {
    const { prisma, materials } = fakePrisma();
    await upsertMaterial(prisma, "canvas", "class-1", file("a"), {
      title: "Week\u0000 1",
      content: "Enzymes\u0000 speed up reactions.",
      materialType: "BOOK",
      syncStatus: "READY",
      lmsUpdatedAt: null,
    });
    expect(materials.get("a")).toMatchObject({ title: "Week 1", content: "Enzymes speed up reactions." });
  });
});
