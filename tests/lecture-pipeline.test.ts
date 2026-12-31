import { beforeEach, describe, expect, it, vi } from "vitest";

// The transcription half of src/lib/lecture-pipeline.ts, with a pretend
// database and a pretend AssemblyAI.
type Row = { id: string; classId: string; status: string; audioUrl: string; assemblyaiId: string | null; errorMessage: string | null; transcriptText?: string };
type Params = { audio_url: string; audio_end_at?: number };

const fake = vi.hoisted(() => ({
  row: {} as Row,
  submitted: [] as Params[],
  submit: (() => ({ id: "t" })) as (params: Params, n: number) => { id: string },
  transcript: {} as Record<string, unknown>,
  ageRangeHigh: null as number | null,
  deleted: [] as string[],
  askedForNotes: 0,
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    lecture: {
      findUnique: async () => ({ ...fake.row, class: { user: { ageRangeHigh: fake.ageRangeHigh } } }),
      update: async ({ data }: { data: Partial<Row> }) => Object.assign(fake.row, data),
      updateMany: async ({ where, data }: { where: Partial<Row>; data: Partial<Row> }) => {
        const matches = Object.entries(where).every(([key, value]) => fake.row[key as keyof Row] === value);
        if (matches) Object.assign(fake.row, data);
        return { count: matches ? 1 : 0 };
      },
    },
  },
}));
vi.mock("@/lib/assemblyai", () => ({
  deleteAssemblyAITranscripts: async (ids: string[]) => void fake.deleted.push(...ids),
  getAssemblyAIClient: () => ({
    transcripts: {
      submit: async (params: Params) => {
        fake.submitted.push(params);
        return fake.submit(params, fake.submitted.length);
      },
      get: async () => fake.transcript,
    },
  }),
}));

// Where writing notes starts. With no key it stops there.
vi.mock("@/lib/anthropic", () => ({
  askClaudeForJson: async () => null,
  requestText: async () => "",
  getAnthropicClient: () => {
    fake.askedForNotes++;
    return null;
  },
}));

const { advanceLecture, submitTranscription } = await import("@/lib/lecture-pipeline");
const FOUR_HOURS_MS = 14_400_000;
const AUDIO = "https://example.com/lecture.m4a";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.row = { id: "l1", classId: "c1", status: "UPLOADED", audioUrl: AUDIO, assemblyaiId: null, errorMessage: null };
  fake.submitted = [];
  fake.submit = (_params, n) => ({ id: `t${n}` });
  fake.transcript = {};
  fake.ageRangeHigh = null;
  fake.deleted = [];
  fake.askedForNotes = 0;
});

describe("submitTranscription", () => {
  it("asks for the first 4 hours of a recording only", async () => {
    await submitTranscription("l1", AUDIO);
    expect(fake.submitted).toMatchObject([{ audio_url: AUDIO, audio_end_at: FOUR_HOURS_MS }]);
    expect(fake.row).toMatchObject({ status: "TRANSCRIBING", assemblyaiId: "t1" });
  });

  it("sends the recording without the cap when AssemblyAI refuses the cap itself", async () => {
    fake.submit = (params, n) => {
      if (params.audio_end_at) throw new Error("audio_end_at is past the end of the file");
      return { id: `t${n}` };
    };
    await submitTranscription("l1", AUDIO);
    expect(fake.submitted[1]).not.toHaveProperty("audio_end_at");
    expect(fake.row).toMatchObject({ status: "TRANSCRIBING", assemblyaiId: "t2" });
  });

  it("doesn't drop the cap for any other refusal", async () => {
    fake.submit = () => {
      throw new Error("Too many requests");
    };
    await submitTranscription("l1", AUDIO);
    expect(fake.submitted).toHaveLength(1);
    expect(fake.row.status).toBe("FAILED");
  });
});

describe("advanceLecture when a transcript fails", () => {
  beforeEach(() => {
    Object.assign(fake.row, { status: "TRANSCRIBING", assemblyaiId: "capped" });
    fake.transcript = { status: "error", error: "Bad range", audio_end_at: FOUR_HOURS_MS };
  });

  it("tries once more without the cap, even when the webhook and the page both notice", async () => {
    await Promise.all([advanceLecture("l1"), advanceLecture("l1")]);
    expect(fake.submitted).toEqual([{ audio_url: AUDIO }]);
    expect(fake.row).toMatchObject({ status: "TRANSCRIBING", assemblyaiId: "t1" });
  });

  it("fails when the try without the cap fails too", async () => {
    fake.transcript = { status: "error", error: "Unreadable audio", audio_end_at: null };
    await advanceLecture("l1");
    expect(fake.submitted).toHaveLength(0);
    expect(fake.row).toMatchObject({ status: "FAILED", errorMessage: "Unreadable audio" });
  });

  it("never drops the cap for a recording known to be longer than it", async () => {
    fake.transcript.audio_duration = FOUR_HOURS_MS / 1000 + 1;
    await advanceLecture("l1");
    expect(fake.submitted).toHaveLength(0);
    expect(fake.row.status).toBe("FAILED");
  });
});

it("allows six new lectures a day", async () => {
  const { LECTURE_LIMIT_MESSAGE, RATE_LIMITS } = await import("@/lib/rate-limit");
  expect(RATE_LIMITS.lecture).toEqual({ limit: 6, windowMs: 86_400_000 });
  expect(LECTURE_LIMIT_MESSAGE).toContain("6 lectures");
});

describe("advanceLecture on a paused account", () => {
  beforeEach(() => {
    Object.assign(fake.row, { status: "TRANSCRIBING", assemblyaiId: "t1" });
    fake.ageRangeHigh = 13;
  });

  it("saves a finished transcript, deletes AssemblyAI's copy and writes no notes", async () => {
    fake.transcript = { status: "completed", text: "Hello class" };
    await advanceLecture("l1");
    expect(fake.row).toMatchObject({ status: "GENERATING_NOTES", transcriptText: "Hello class" });
    expect(fake.deleted).toEqual(["t1"]);
    await advanceLecture("l1");
    expect(fake.askedForNotes).toBe(0);
  });

  it("writes the notes on any other account", async () => {
    fake.ageRangeHigh = 16;
    fake.transcript = { status: "completed", text: "Hello class" };
    await advanceLecture("l1");
    expect(fake.askedForNotes).toBe(1);
  });

  it("never sends the recording a second time", async () => {
    fake.transcript = { status: "error", error: "Bad range", audio_end_at: FOUR_HOURS_MS };
    await advanceLecture("l1");
    expect(fake.submitted).toHaveLength(0);
    expect(fake.row.status).toBe("FAILED");
  });
});
