import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetRecording, keepRecording, keptRecordings, onKeptRecordingsChange, whyNotRecord } from "../src/components/lectures/recording-safety";

describe("whyNotRecord", () => {
  afterEach(() => vi.useRealTimers());

  it("gives the reason when the lecture would be refused, and nothing when it wouldn't", async () => {
    expect(await whyNotRecord(async () => ({ error: "Daily limit." }))).toBe("Daily limit.");
    expect(await whyNotRecord(async () => ({}))).toBeNull();
  });

  it("lets the student record when the check fails", async () => {
    expect(
      await whyNotRecord(async () => {
        throw new Error("offline");
      })
    ).toBeNull();
  });

  it("lets the student record when the check hasn't answered after 3 seconds", async () => {
    vi.useFakeTimers();
    const answer = whyNotRecord(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(3000);
    expect(await answer).toBeNull();
  });
});

describe("kept recordings", () => {
  const page = new EventTarget();
  const recording = (classId: string) => ({
    classId,
    file: new File(["audio"], `${classId}.webm`),
    title: "Lecture",
    message: "Daily limit.",
    elapsedMs: 1000,
  });
  /** True when the browser would ask before closing the page. */
  const warnsOnClose = () => !page.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  beforeEach(() => vi.stubGlobal("window", page));
  afterEach(() => {
    [...keptRecordings()].forEach((r) => forgetRecording(r.file));
    vi.unstubAllGlobals();
  });

  it("warns before the page closes until every kept recording is dealt with", () => {
    const [a, b] = [recording("a"), recording("b")];
    expect(warnsOnClose()).toBe(false);
    keepRecording(a);
    keepRecording(b);
    expect(keptRecordings()).toEqual([a, b]);
    forgetRecording(a.file);
    expect(warnsOnClose()).toBe(true);
    forgetRecording(b.file);
    expect(warnsOnClose()).toBe(false);
  });

  it("keeps one copy of a recording that's refused twice", () => {
    const first = recording("a");
    keepRecording(first);
    keepRecording({ ...first, message: "Still over the limit." });
    expect(keptRecordings().map((r) => r.message)).toEqual(["Still over the limit."]);
  });

  it("tells whoever is listening when one is kept or dealt with", () => {
    const counts: number[] = [];
    const stop = onKeptRecordingsChange(() => counts.push(keptRecordings().length));
    const a = recording("a");
    keepRecording(a);
    forgetRecording(a.file);
    stop();
    keepRecording(a);
    expect(counts).toEqual([1, 0]);
  });
});
