import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { extractEpubText } from "../src/lib/office-text";

/** An EPUB whose list of files is at `opfPath`. `before` files are listed ahead of its two chapters. */
function epub(opfPath: string, before = 0): Promise<Buffer> {
  const folder = opfPath.slice(0, opfPath.lastIndexOf("/") + 1);
  const zip = new JSZip();
  const add = (name: string, text: string) => zip.file(name, text, { createFolders: false });
  add("META-INF/container.xml", `<rootfile full-path="${opfPath}"/>`);
  add(
    opfPath,
    `<manifest>${Array.from({ length: before }, (_, i) => `<item id="p${i}" href="p${i}.png" media-type="image/png"/>`).join("")}
    <item id="two" href="text/two.xhtml" media-type="application/xhtml+xml"/>
    <item id="one" href="./text/../text/one.xhtml" media-type="application/xhtml+xml"/></manifest>
    <spine><itemref idref="one"/><itemref idref="two"/></spine>`
  );
  add(`${folder}text/one.xhtml`, "<p>In the beginning</p>");
  add(`${folder}text/two.xhtml`, "<p>The end</p>");
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

describe("an EPUB's list of files", () => {
  it("is read in order, also with thousands of pictures listed first", async () => {
    for (const file of [await epub("content.opf"), await epub("OEBPS/deep/er/content.opf"), await epub("OEBPS/content.opf", 5000)]) {
      expect(await extractEpubText(file)).toBe("In the beginning\n\nThe end");
    }
  });

  it("is left alone in a folder with an impossibly long name", async () => {
    expect(await extractEpubText(await epub("a/".repeat(1000) + "content.opf"))).toBe("");
  });

  it("is read only up to a limit", async () => {
    expect(await extractEpubText(await epub("OEBPS/content.opf", 20_000))).toBe("");
  });
});
