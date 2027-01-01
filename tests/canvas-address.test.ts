import { describe, expect, it } from "vitest";
import { canvasSettingsUrl } from "@/lib/canvas-address";

describe("canvasSettingsUrl", () => {
  it.each([
    "school.instructure.com",
    "  School.Instructure.com ",
    "https://school.instructure.com/courses/12?x=1",
    "someone@school.instructure.com",
  ])("reads %s", (typed) => {
    expect(canvasSettingsUrl(typed)).toBe("https://school.instructure.com/profile/settings");
  });

  it.each(["", "school", "school.", "school.instructure.", "school.instructure.c", "not a url.com", "javascript:alert(1)"])(
    "gives nothing for %j",
    (typed) => {
      expect(canvasSettingsUrl(typed)).toBeNull();
    }
  );
});
