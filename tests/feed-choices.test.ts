import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectFeedAction, previewSavedFeedAction, saveFeedCoursesAction } from "../src/app/connect/feed-actions";
import { mergeCourseChoices } from "../src/lib/lms/feed-courses";
import { createFakePrisma, type FakeDb } from "./helpers/fake-prisma";

// Which classes a student ticks in the calendar preview, and what that does
// to classes they already have. The calendar holds Art (id:9) and Biology (id:10).

const state = vi.hoisted(() => ({ prisma: {} as Record<string, unknown>, settings: null as string | null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "u", timezone: "America/New_York" }) }));
vi.mock("@/lib/prisma", () => ({ prisma: new Proxy({}, { get: (_, key) => state.prisma[key as string] }) }));
vi.mock("@/lib/rate-limit", () => ({ consumeRateLimit: async () => true, RATE_LIMITS: {} }));
vi.mock("@/lib/lms/connections", () => ({
  getLmsConnection: async () => ({ id: "conn", credentialsEnc: "", settings: state.settings }),
  readCredentials: () => ({ feedUrls: ["https://bs.school.edu/feed.ics"] }),
  readSettings: (settings: string | null, fallback: unknown) => (settings ? JSON.parse(settings) : fallback),
  runLmsSync: async () => ({ classes: [], skipped: [], reopened: [] }),
  saveLmsConnection: async (_user: string, _provider: string, data: { settings: unknown }) => {
    state.settings = JSON.stringify(data.settings);
  },
}));
vi.mock("@/lib/lms/report", () => ({ summarizeReport: () => "Synced." }));
vi.mock("@/lib/lms/safe-fetch", async (original) => ({
  ...(await original<typeof import("../src/lib/lms/safe-fetch")>()),
  fetchPublicText: async () =>
    [
      "BEGIN:VCALENDAR",
      ...["9", "10"].flatMap((ou) => [
        "BEGIN:VEVENT",
        `UID:${ou}`,
        "DTSTART:20990120T190000Z",
        "SUMMARY:Project - Due",
        `LOCATION:${ou === "9" ? "Art" : "Biology"}`,
        `URL:https://bs.school.edu/d2l/le/calendar/${ou}/event/1/detailsview?ou=${ou}`,
        "END:VEVENT",
      ]),
      "END:VCALENDAR",
    ].join("\r\n"),
}));

let db: FakeDb;
const saved = () => JSON.parse(state.settings ?? "{}").courses;
const hidden = () => db.class.filter((c) => c.archived).map((c) => c.lmsCourseId);

function start(classes: Record<string, boolean>, courses: object = {}) {
  const fake = createFakePrisma({
    class: Object.entries(classes).map(([id, archived]) => ({ id: `c${id}`, userId: "u", lmsProvider: "brightspace", lmsCourseId: id, name: id, archived })),
  });
  db = fake.db;
  state.settings = JSON.stringify({ courses });
  state.prisma = { ...fake.prisma, lmsConnection: { update: async ({ data }: { data: { settings: string } }) => (state.settings = data.settings) } };
}

beforeEach(() => start({}));

describe("saving the classes from a calendar link", () => {
  it("leaves a hidden class alone when the calendar no longer has it", async () => {
    start({ "id:9": false, "id:7": true }, { "id:7": { skip: true, name: "Latin" } });
    await saveFeedCoursesAction("brightspace", { "id:9": { name: "Drawing" }, "id:10": {} });
    expect(hidden()).toEqual(["id:7"]);
    expect(saved()).toEqual({ "id:9": { name: "Drawing" }, "id:7": { skip: true, name: "Latin" } });
  });

  it("brings back a class that's ticked and hides one that isn't", async () => {
    start({ "id:9": true, "id:10": false }, { "id:9": { skip: true } });
    await saveFeedCoursesAction("brightspace", { "id:9": {}, "id:10": { skip: true } });
    expect(hidden()).toEqual(["id:10"]);
    expect(saved()).toEqual({ "id:10": { skip: true } });
  });

  it("brings back a hidden class that's ticked when connecting again", async () => {
    start({ "id:9": true, "id:7": true });
    await connectFeedAction("brightspace", ["https://bs.school.edu/feed.ics"], { "id:9": {}, "id:10": { skip: true } });
    expect(hidden()).toEqual(["id:7"]);
  });

  it("never touches another student's classes", async () => {
    start({ "id:9": true });
    db.class[0].userId = "someone-else";
    await saveFeedCoursesAction("brightspace", { "id:9": {} });
    expect(hidden()).toEqual(["id:9"]);
  });
});

it("tells the preview which classes are already here, and hidden", async () => {
  start({ "id:9": true });
  const { courses } = await previewSavedFeedAction("brightspace");
  expect(Object.fromEntries(courses?.map((c) => [c.key, c.stored]) ?? [])).toEqual({ "id:9": "hidden", "id:10": null });
});

it("keeps the newest choices when there are too many to store", () => {
  const old = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`old${i}`, { skip: true }]));
  const merged = mergeCourseChoices({ courses: old }, { new: { skip: true } }).courses;
  expect(Object.keys(merged)).toHaveLength(200);
  expect(merged.new).toEqual({ skip: true });
});
