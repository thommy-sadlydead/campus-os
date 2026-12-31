import { describe, expect, it } from "vitest";
import { extractDocumentText } from "../src/lib/office-text";
import { storable, storableArgs } from "../src/lib/storable";

/** A one-page PDF whose font says the letter A is a null character, as badly made fonts do. */
function pdfWithNulls(): Buffer {
  const map = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def
1 begincodespacerange <00> <FF> endcodespacerange
2 beginbfchar <41> <0000> <20> <0020> endbfchar
1 beginbfrange <42> <7A> <0042> endbfrange endcmap end end`;
  const page = "BT /F1 12 Tf 50 700 Td (Enzymes speed up reactionsA in every cell) Tj ET";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${page.length}>>stream\n${page}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding/ToUnicode 6 0 R>>",
    `<</Length ${map.length}>>stream\n${map}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj${object}endobj\n`;
    return `${String(at).padStart(10, "0")} 00000 n \n`;
  });
  const start = pdf.length;
  pdf += `xref\n0 7\n0000000000 65535 f \n${offsets.join("")}trailer<</Size 7/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}

describe("null characters in a course file", () => {
  it("are left out of a PDF's text", async () => {
    expect(await extractDocumentText(pdfWithNulls(), "application/pdf", "a.pdf")).toBe("Enzymes speed up reactions in every cell");
  });

  it("are left out of text and web page files, so one saved as UTF-16 reads normally", async () => {
    const utf16 = (text: string) => Buffer.from(text, "utf16le");
    expect(await extractDocumentText(utf16("Office hours: Monday"), "text/plain", "a.txt")).toBe("Office hours: Monday");
    expect(await extractDocumentText(utf16("<p>Office hours</p>"), "text/html", "a.html")).toBe("Office hours");
  });

  it("doesn't turn a UTF-16 file's accents, Greek or curly quotes into garbage", async () => {
    const text = "Café, λόγος, “quoted”";
    const little = Buffer.from("\uFEFF" + text, "utf16le");
    const big = Buffer.from(little).swap16();
    for (const file of [little, big, Buffer.from(text), Buffer.from("\uFEFF" + text)]) {
      expect(await extractDocumentText(file, "text/plain", "a.txt")).toBe(text);
    }
    expect(await extractDocumentText(Buffer.from("\uFEFF<p>λόγος</p>", "utf16le"), "text/html", "a.html")).toBe("λόγος");
  });
});

describe("what the database can't store", () => {
  it("is taken out of everything that's written, however deep", () => {
    const when = new Date();
    const cut = ("x".repeat(9) + "😀").slice(0, 10);
    expect(
      storableArgs({ where: { id: "a\u0000" }, data: { title: "Exam\u0000 2 😀", content: cut, when, n: 3, none: null, parts: { create: [{ t: cut }] } } })
    ).toEqual({
      where: { id: "a\u0000" },
      data: { title: "Exam 2 😀", content: "x".repeat(9), when, n: 3, none: null, parts: { create: [{ t: "x".repeat(9) }] } },
    });
    expect(storableArgs({ create: { a: cut }, update: { a: cut } })).toEqual({ create: { a: "xxxxxxxxx" }, update: { a: "xxxxxxxxx" } });
    expect(storableArgs(undefined)).toBeUndefined();
  });

  it("leaves dates and other special values as they are", () => {
    const bytes = Buffer.from([0, 1]);
    const when = new Date();
    expect(storable({ when, bytes }).when).toBe(when);
    expect(storable({ when, bytes }).bytes).toBe(bytes);
  });
});
