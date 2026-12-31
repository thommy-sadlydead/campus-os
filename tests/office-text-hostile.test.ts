import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { MAX_UNPACKED_BYTES, extractDocxText, extractEpubText, extractPptxText } from "../src/lib/office-text";
import { extractHtmlTitle, hasHtmlTag, htmlToReadableText, stripHtml } from "../src/lib/text";

// Files made to keep the server busy or fill its memory. Everything here
// took minutes, or grew with the square of the file's size, before the
// readers went through the text once.

function zipOf(files: Record<string, string | Buffer>): Promise<Buffer> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

const MB = 1024 * 1024;
const fill = (piece: string, size = MB) => piece.repeat(Math.floor(size / piece.length));

/** Far above what one pass needs (tens of ms), far below what the old patterns took at this size. */
async function quickly(run: () => unknown) {
  const start = performance.now();
  await run();
  expect(performance.now() - start).toBeLessThan(3000);
}

describe("documents made to be slow", () => {
  it.each(["<w:p>", "<w:t>", "<w:p ", "<w:p><w:t>"])("reads a Word file of nothing but %j in one pass", async (piece) => {
    const file = await zipOf({ "word/document.xml": fill(piece) });
    await quickly(() => extractDocxText(file));
  });

  it("reads an EPUB whose list of pages never closes a tag in one pass", async () => {
    const container = '<rootfile full-path="a.opf"/>';
    for (const piece of ["<item ", "<itemref "]) {
      const file = await zipOf({ "META-INF/container.xml": container, "a.opf": fill(piece) });
      await quickly(() => extractEpubText(file));
    }
  });

  it.each(["<", "<br", "<li ", "<!--", "<style ", "<script>", '<a href="', "<title>", "<title "])(
    "reads a web page of nothing but %j in one pass",
    async (piece) => {
      const html = fill(piece);
      await quickly(() => htmlToReadableText(html));
      await quickly(() => stripHtml(html));
      await quickly(() => extractHtmlTitle(html));
      await quickly(() => hasHtmlTag(html));
    }
  );
});

describe("documents that unpack to far more than their size", () => {
  const big = Buffer.alloc(MAX_UNPACKED_BYTES + MB, 32);

  it("stops at the limit in one file", async () => {
    const file = await zipOf({ "word/document.xml": big });
    expect(file.length).toBeLessThan(MB);
    await expect(extractDocxText(file)).rejects.toThrow(/more than can be read/);
  });

  it("counts every slide toward the same limit", async () => {
    const third = big.subarray(0, Math.ceil(big.length / 3));
    const file = await zipOf({ "ppt/slides/slide1.xml": third, "ppt/slides/slide2.xml": third, "ppt/slides/slide3.xml": third });
    await expect(extractPptxText(file)).rejects.toThrow(/more than can be read/);
  });

  it("reads a page an EPUB lists again and again only once", async () => {
    const file = await zipOf({
      "META-INF/container.xml": '<rootfile full-path="OEBPS/a.opf"/>',
      "OEBPS/a.opf": '<item id="p" href="p.html" media-type="application/xhtml+xml"/>' + '<itemref idref="p"/>'.repeat(500),
      "OEBPS/p.html": "<p>Chapter one</p>",
    });
    expect(await extractEpubText(file)).toBe("Chapter one");
  });
});

describe("the same text as before", () => {
  it("keeps tabs and self-closing tags out of a Word file's text", async () => {
    const file = await zipOf({
      "word/document.xml":
        '<w:p><w:pPr/><w:r><w:t>Week 1: </w:t><w:tab/><w:t xml:space="preserve">Read Genesis</w:t></w:r></w:p><w:p/><w:p w:rsidR="1"><w:t/><w:t>Due Friday</w:t></w:p>',
    });
    expect(await extractDocxText(file)).toBe("Week 1: Read Genesis\nDue Friday");
  });

  it("keeps letters that take more than one byte whole across a long file", async () => {
    const text = "Λόγος “α” ".repeat(20_000).trim();
    const file = await zipOf({ "word/document.xml": `<w:p><w:t>${text}</w:t></w:p>` });
    expect(await extractDocxText(file)).toBe(text);
  });

  it("removes blocks that close, in any case, and keeps the text of one that doesn't", () => {
    expect(htmlToReadableText("<p>One</p><SCRIPT>x()</script ><script>y()</Script><p>Two</p><nav>Three")).toBe("One\nTwo\nThree");
    expect(htmlToReadableText("<nav><script>a</nav>b</script>c")).toBe("bc");
  });

  it("keeps a stray < after the last tag", () => {
    expect(stripHtml("<p>if a</p> is < b")).toBe("if a\nis < b");
  });

  it("finds titles", () => {
    expect(extractHtmlTitle('<head><TITLE lang="en"> Genesis &amp; Exodus </Title></head>')).toBe("Genesis & Exodus");
    expect(extractHtmlTitle("<title>never closed")).toBeNull();
    expect(extractHtmlTitle("no title")).toBeNull();
  });
});
