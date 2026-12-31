import { describe, expect, it, vi } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { htmlEmailText } from "../src/lib/gmail";
import { markdownPreview } from "../src/lib/markdown";
import { extractPdfText } from "../src/lib/office-text";
import { cleanCourseName } from "../src/lib/lms/course-name";
import { analyzeFeeds } from "../src/lib/lms/feed-courses";
import { FeedError, feedCourseInputs, loadFeeds, previewCourses } from "../src/lib/lms/feed-sync";
import { MAX_ICS_EVENTS, parseIcs } from "../src/lib/lms/ics";
import { MAX_MATERIAL_CONTENT_LENGTH } from "../src/lib/lecture-notes";

const feedText = vi.hoisted(() => new Map<string, string>());
vi.mock("../src/lib/lms/safe-fetch", async (original) => ({
  ...(await original<typeof import("../src/lib/lms/safe-fetch")>()),
  fetchPublicText: async (url: string) => feedText.get(url) ?? "",
}));

// Text long or odd enough to hold the server up for everyone. Before the
// limits, each of the timed ones here took from seconds to hours.
const QUICK_MS = 1500;
function timed<T>(run: () => T): T {
  const start = performance.now();
  const result = run();
  expect(performance.now() - start).toBeLessThan(QUICK_MS);
  return result;
}

const TZ = "America/New_York";
function calendar(count: number, lines: (i: number) => string[]): string {
  const events = Array.from({ length: count }, (_, i) => ["BEGIN:VEVENT", ...lines(i), "END:VEVENT"].join("\r\n"));
  return ["BEGIN:VCALENDAR", ...events, "END:VCALENDAR"].join("\r\n");
}

/** A PDF with one line of text a page, in tiny type: text past the edge of the page is not read. */
function pdf(lines: string[]): Buffer {
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Count ${lines.length}/Kids[${lines.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}]>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ...lines.flatMap((line, i) => {
      const content = `BT /F1 0.5 Tf 20 700 Td (${line}) Tj ET`;
      return [
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`,
        `<</Length ${content.length}>>stream\n${content}\nendstream`,
      ];
    }),
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  return Buffer.from(`${out}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
}

describe("note previews", () => {
  it.each(["\n", "\n ", " ", "![", "[", " *a", "```", "| "])("stay quick for a full-length note of %j", (piece) => {
    timed(() => markdownPreview(piece.repeat(100_000 / piece.length)));
  });

  it("read the same with blank lines between paragraphs", () => {
    expect(markdownPreview("# Unit 1\n\n\n**Key idea:** God's covenant\n\n- one\n- two")).toBe(
      "Unit 1 Key idea: God's covenant one two"
    );
  });
});

describe("course names", () => {
  it("are tidied quickly however long they are", () => {
    expect(timed(() => cleanCourseName(`Biology ${"- ".repeat(50_000)}x`)).length).toBeLessThanOrEqual(300);
    expect(cleanCourseName("US History to 1877 (01) 2026FA")).toBe("US History to 1877");
  });
});

describe("HTML emails", () => {
  it.each(["<", "<style", "<style>", "</style><"])("are read quickly when made of %j", (piece) => {
    timed(() => htmlEmailText(piece.repeat(1_000_000 / piece.length)));
  });

  it("lose their styles and tags, and keep the words", () => {
    expect(htmlEmailText("<style>p{color:red}</style><p>It&#39;s due <b>Friday</b></p><STYLE>x</STYLE> 3 < 4")).toBe(
      "It's due Friday 3 < 4"
    );
  });
});

describe("calendar links", () => {
  const url = (n: number) => `https://school.test/${n}.ics`;
  const due = (i: number) => [`UID:${i}`, `SUMMARY:Essay ${i} - Due`, "DTSTART:20270115T045900Z"];

  it("are refused, with a reason, when they hold too much", async () => {
    expect(parseIcs(calendar(MAX_ICS_EVENTS, due), TZ).tooMany).toBeUndefined();
    feedText.set(url(1), calendar(MAX_ICS_EVENTS + 1, due));
    await expect(loadFeeds([url(1)], TZ)).rejects.toThrow(/more in it than Campus OS can read/);
  });

  it("share one limit, and those within it still come in", async () => {
    feedText.set(url(1), calendar(MAX_ICS_EVENTS - 10, due));
    feedText.set(url(2), calendar(11, due));
    feedText.set(url(3), calendar(10, due));
    const { feeds, problems } = await loadFeeds([url(1), url(2), url(3)], TZ);
    expect(feeds.map((f) => f.calendar.events.length)).toEqual([MAX_ICS_EVENTS - 10, 10]);
    expect(problems.map((p) => p.index)).toEqual([1]);
  });

  it("can't make more than 200 classes", () => {
    const analysis = (courses: number) =>
      analyzeFeeds("brightspace", [
        { key: "k", calendar: parseIcs(calendar(courses, (i) => [...due(i), `CATEGORIES:Course ${i}`]), TZ) },
      ]);
    expect(previewCourses(analysis(200))).toHaveLength(200);
    expect(feedCourseInputs("brightspace", analysis(200), { courses: {} })).toHaveLength(200);
    expect(() => previewCourses(analysis(201))).toThrow(FeedError);
    expect(() => feedCourseInputs("brightspace", analysis(201), { courses: {} })).toThrow(FeedError);
  });
});

describe("PDFs", () => {
  it("read the same as before when they're short", async () => {
    const file = pdf(["Chapter  one", "", "Chapter two"]);
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(file)), { mergePages: true });
    expect(await extractPdfText(file)).toBe(text);
    expect(text).toContain("Chapter two");
  });

  it("are read only as far as a material keeps", async () => {
    const file = pdf(Array.from({ length: 60 }, (_, i) => `page${i} ${"word ".repeat(200)}`));
    const { text: all } = await extractText(await getDocumentProxy(new Uint8Array(file)), { mergePages: true });
    const text = await extractPdfText(file);
    expect(text.length).toBeLessThan(all.length / 2);
    expect(text.slice(0, MAX_MATERIAL_CONTENT_LENGTH)).toBe(all.slice(0, MAX_MATERIAL_CONTENT_LENGTH));
  });
});
