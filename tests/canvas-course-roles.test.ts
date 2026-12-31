import { beforeEach, describe, expect, it, vi } from "vitest";

const canvas = vi.hoisted(() => ({
  fetchActiveCourses: vi.fn(),
  fetchPendingCourses: vi.fn(async () => []),
  fetchCourseAssignments: vi.fn(async () => []),
  fetchCourseCalendarEvents: vi.fn(async () => []),
}));
const apply = vi.hoisted(() => ({ applyLmsCourses: vi.fn(async () => ({ classes: [], reopened: [], checkedOff: 0 })) }));

vi.mock("@/lib/canvas", async (original) => ({ ...(await original<object>()), ...canvas }));
vi.mock("@/lib/lms/apply", () => apply);

import { isStaffOnlyCourse, type CanvasCourse } from "@/lib/canvas";
import { syncCanvasForUser } from "@/lib/canvas-sync";

const course = (id: number, ...roles: string[]) => ({ id, name: `Course ${id}`, enrollments: roles.map((type) => ({ type })) }) as CanvasCourse;
const prisma = { materialSyncState: { deleteMany: vi.fn() } };

beforeEach(() => vi.clearAllMocks());

describe("courses the person only teaches or assists with", () => {
  it("counts only a course whose every listed role is staff", () => {
    for (const roles of [["teacher"], ["ta"], ["designer", "ta"]]) expect(isStaffOnlyCourse(course(1, ...roles))).toBe(true);
    for (const roles of [["student"], ["ta", "student"], ["observer"], []]) expect(isStaffOnlyCourse(course(1, ...roles))).toBe(false);
    expect(isStaffOnlyCourse({ id: 1 } as CanvasCourse)).toBe(false);
  });

  it("never asks for their work, says why, and stops their file sync", async () => {
    canvas.fetchActiveCourses.mockResolvedValue([course(1, "student"), course(2, "ta")]);
    const report = await syncCanvasForUser(prisma as never, "u1", { baseUrl: "https://s.example.edu", token: "t" });
    expect(canvas.fetchCourseAssignments.mock.calls.map((c: unknown[]) => c[1])).toEqual([1]);
    expect(report.skipped).toEqual([{ name: "Course 2", reason: expect.stringContaining("courses you're taking") }]);
    expect(prisma.materialSyncState.deleteMany).toHaveBeenCalledWith({
      where: { class: { userId: "u1", lmsProvider: "canvas", lmsCourseId: { in: ["2"] } } },
    });
  });
});
