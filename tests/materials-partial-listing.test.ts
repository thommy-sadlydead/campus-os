import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { canvasMaterialsSource } from "../src/lib/canvas-materials-sync";
import { SchoologyClient } from "../src/lib/lms/schoology";
import { schoologyMaterialsSource } from "../src/lib/lms/schoology-materials";
import { advanceMaterialSync, type MaterialsSource } from "../src/lib/materials-sync";

// Canvas requests go through safe-fetch.ts, which uses Node's own https; here they go to the stubbed fetch.
vi.mock("../src/lib/lms/safe-fetch", async (original) => ({
  ...(await original<typeof import("../src/lib/lms/safe-fetch")>()),
  fetchPublicResponse: (url: string, options: { headers?: Record<string, string> }) => fetch(url, { headers: options.headers }),
}));

// A sync that can't list part of a course must not decide that the files it
// couldn't see are gone.

type Row = Record<string, unknown>;

afterEach(() => vi.unstubAllGlobals());

// Just the Prisma calls the engine makes, for one class whose files (by id) were imported before.
function fakePrisma(imported: string[]) {
  const updatedAt = new Date("2026-01-01T00:00:00Z");
  const materials: Row[] = imported.map((id) => ({ lmsResourceId: id, lmsUpdatedAt: updatedAt, syncStatus: "READY" }));
  const state: Row = { id: "state-1", status: "PENDING", startedAt: null, updatedAt: new Date(0) };
  const cls = { id: "class-1", name: "Biology", lmsCourseId: "101" };
  const prisma = {
    class: { findMany: async () => [{ ...cls, syncState: { ...state } }] },
    materialSyncState: { update: async ({ data }: { data: Row }) => Object.assign(state, data) },
    classMaterial: {
      findMany: async () => materials.map((m) => ({ ...m })),
      updateMany: async ({ where, data }: { where: { lmsResourceId: { in: string[] } }; data: Row }) => {
        for (const m of materials) if (where.lmsResourceId.in.includes(m.lmsResourceId as string)) Object.assign(m, data);
      },
    },
  };
  const statuses = () => Object.fromEntries(materials.map((m) => [m.lmsResourceId, m.syncStatus]));
  return { prisma: prisma as unknown as PrismaClient, statuses };
}

async function sync(prisma: PrismaClient, source: MaterialsSource) {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const [course] = await advanceMaterialSync(prisma, source, "user-1", { readScansWithAi: false, userId: "user-1" });
  return course;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "retry-after": "0" } });
const pdf = { id: 1, display_name: "Ch1.pdf", "content-type": "application/pdf", size: 9, url: "http://x/1", updated_at: "2026-01-01T00:00:00Z" };

describe("Canvas", () => {
  const canvas = canvasMaterialsSource({ baseUrl: "https://school.example.com", token: "made-up" });
  // File 1 is in Files; file 2 is only linked from the week 1 module.
  function canvasAnswers(over: Record<string, () => Response> = {}) {
    const routes: Record<string, () => Response> = {
      "/items?": () => json([{ id: 1, title: "Reading", type: "File", content_id: 2 }]),
      "/modules?": () => json([{ id: 5, name: "Week 1" }]),
      "/files?": () => json([pdf]),
      "/pages?": () => json([]),
      "/assignments?": () => json([]),
      syllabus_body: () => json({ syllabus_body: null }),
      ...over,
    };
    vi.stubGlobal("fetch", async (url: string) => {
      const key = Object.keys(routes).find((k) => url.includes(k));
      if (!key) throw new Error(`Unexpected request: ${url}`);
      return routes[key]();
    });
  }

  it("keeps every file and says the token is the problem when Canvas refuses it", async () => {
    const { prisma, statuses } = fakePrisma(["1", "2"]);
    vi.stubGlobal("fetch", async () => json({ errors: [{ message: "Expired access token." }] }, 401));
    const course = await sync(prisma, canvas);
    expect(statuses()).toEqual({ "1": "READY", "2": "READY" });
    expect(course.status).toBe("FAILED");
    expect(course.errorMessage).toContain("access token");
  });

  it.each([
    ["the module list fails", { "/modules?": () => json({}, 500) }],
    ["one module's items fail", { "/items?": () => json({}, 500) }],
    // Canvas's usual answer to too many requests is a 403, not a 429.
    ["Canvas is rate limiting", { "/modules?": () => new Response("403 Forbidden (Rate Limit Exceeded)\n", { status: 403, headers: { "retry-after": "0" } }) }],
  ])("keeps the files it couldn't look for when %s", async (_why, over) => {
    const { prisma, statuses } = fakePrisma(["1", "2"]);
    canvasAnswers(over);
    const course = await sync(prisma, canvas);
    expect(statuses()).toEqual({ "1": "READY", "2": "READY" });
    expect(course.status).toBe("PARTIAL");
    expect(course.errorMessage).toContain("Canvas");
    expect(course).toMatchObject({ resourcesDone: 2, resourcesFound: 2 }); // not "2 / 1 materials"
  });

  it("still marks a file as gone when everything could be listed", async () => {
    const { prisma, statuses } = fakePrisma(["1", "2", "3"]);
    canvasAnswers();
    const course = await sync(prisma, canvas);
    expect(statuses()).toEqual({ "1": "READY", "2": "READY", "3": "MISSING" });
    expect(course).toMatchObject({ status: "READY", errorMessage: null });
  });

  it("still marks a file as gone when a tab is simply switched off for students", async () => {
    const { prisma, statuses } = fakePrisma(["1", "2", "3"]);
    canvasAnswers({ "/pages?": () => json({ message: "That page has been disabled for this course" }, 404) });
    const course = await sync(prisma, canvas);
    expect(statuses()).toEqual({ "1": "READY", "2": "READY", "3": "MISSING" });
    expect(course.status).toBe("READY");
  });
});

describe("Schoology", () => {
  const schoology = () =>
    schoologyMaterialsSource(new SchoologyClient({ consumerKey: "k", consumerSecret: "s", domain: "https://app.schoology.com" }));
  const answers = (documents: () => Response) =>
    vi.stubGlobal("fetch", async (url: string | URL) => (String(url).includes("/documents") ? documents() : json({})));

  it("keeps the files it couldn't look for when the documents list fails", async () => {
    const { prisma, statuses } = fakePrisma(["file:1"]);
    answers(() => json({}, 401)); // not retried, so the test stays quick
    const course = await sync(prisma, schoology());
    expect(statuses()).toEqual({ "file:1": "READY" });
    expect(course.status).toBe("PARTIAL");
    expect(course.errorMessage).toContain("Schoology");
  });

  it("still marks a file as gone when everything could be listed", async () => {
    const { prisma, statuses } = fakePrisma(["file:1"]);
    answers(() => json({ document: [] }));
    expect((await sync(prisma, schoology())).status).toBe("READY");
    expect(statuses()).toEqual({ "file:1": "MISSING" });
  });
});
