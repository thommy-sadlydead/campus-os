import { beforeEach, describe, expect, it, vi } from "vitest";

const { claim, release, ocr } = vi.hoisted(() => ({ claim: vi.fn(), release: vi.fn(), ocr: vi.fn() }));
vi.mock("../src/lib/rate-limit", () => ({ RATE_LIMITS: { scan: { limit: 40, windowMs: 1 } }, claimRateLimit: claim, releaseRateLimit: release }));
vi.mock("../src/lib/pdf-ocr", () => ({ ocrPdf: ocr }));

import { readDocumentText } from "../src/lib/materials-sync";

// Not a real PDF, so it has no text layer, like a scan.
const scan = Buffer.from("%PDF-1.4 scanned");
const read = (readScansWithAi = true) => readDocumentText(scan, "application/pdf", "reading.pdf", { readScansWithAi, userId: "user-1" });

describe("scanned PDFs read by AI", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    claim.mockReset().mockResolvedValue("claim-1");
    release.mockReset();
    ocr.mockReset().mockResolvedValue("The text printed on the scanned page.");
  });

  it("count toward the student's own daily limit", async () => {
    expect(await read()).toContain("scanned page");
    expect(claim).toHaveBeenCalledWith("scan:user-1", expect.anything());
    expect(release).not.toHaveBeenCalled();
  });

  it("aren't sent once the limit is reached, and the student is told when to try again", async () => {
    claim.mockResolvedValue(null);
    await expect(read()).rejects.toThrow(/40 scans can be read in 24 hours\. Sync again tomorrow/);
    expect(ocr).not.toHaveBeenCalled();
  });

  it("don't count when the AI service fails", async () => {
    ocr.mockRejectedValue(new Error("OCR unavailable right now"));
    await expect(read()).rejects.toThrow("OCR unavailable");
    expect(release).toHaveBeenCalledWith("claim-1");
  });

  it("don't count or go to AI for a student who turned AI off", async () => {
    await expect(read(false)).rejects.toThrow(/turned off in Account/);
    expect(claim).not.toHaveBeenCalled();
  });
});
