import { describe, expect, it } from "vitest";
import { siteUrl } from "@/lib/site";

describe("siteUrl", () => {
  it("reads the site's address, ignoring stray spaces", () => {
    expect(siteUrl(" https://app.example.com/ ")?.origin).toBe("https://app.example.com");
  });

  it("is undefined, not an error, when the address is missing or malformed", () => {
    for (const bad of ["", "app.example.com", "localhost:3000", "not a url"]) expect(siteUrl(bad)).toBeUndefined();
  });
});
