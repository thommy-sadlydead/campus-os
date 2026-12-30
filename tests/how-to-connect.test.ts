import { describe, expect, it } from "vitest";
import { howToConnect } from "@/lib/lms/providers";

describe("howToConnect", () => {
  it("offers the Chrome extension only once it can be installed", () => {
    for (const provider of ["brightspace", "blackboard"] as const) {
      expect(howToConnect(provider, false)).toBe("With your calendar link.");
      expect(howToConnect(provider, true)).toContain("extension for Chrome");
    }
  });

  it("doesn't mention the extension for sites that don't use it", () => {
    expect(howToConnect("canvas", true)).not.toContain("extension");
    expect(howToConnect("schoology", true)).not.toContain("extension");
  });
});
