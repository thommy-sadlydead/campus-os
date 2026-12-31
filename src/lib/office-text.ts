import { withoutNulls } from "./null-characters";
import JSZip from "jszip";
import { getDocumentProxy } from "unpdf";
import { MAX_MATERIAL_CONTENT_LENGTH } from "./lecture-notes";
import { ENTITY_MAP, htmlToReadableText } from "./text";

/**
 * The most text one document may unpack to. A zip can hold a thousand times
 * its own size, so a small file could otherwise fill the server's memory.
 * The text of a long textbook is a few MB.
 */
export const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;

/** Opens a zip-based document. All the files read from it share one MAX_UNPACKED_BYTES. */
async function openZip(buffer: Buffer) {
  const zip = await JSZip.loadAsync(buffer);
  let left = MAX_UNPACKED_BYTES;
  return {
    names: Object.keys(zip.files),
    /** A file's text, or null when the zip doesn't have it. Stops unpacking at the limit. */
    async read(name: string): Promise<string | null> {
      const file = zip.file(name);
      if (!file) return null;
      return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        const stream = file.nodeStream("nodebuffer");
        stream.on("data", (chunk: Buffer) => {
          left -= chunk.length;
          if (left >= 0) return void chunks.push(chunk);
          stream.pause();
          chunks.length = 0;
          reject(new Error("The document unpacks to more than can be read."));
        });
        stream.on("error", reject);
        stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      });
    },
  };
}

/**
 * What's inside each <tag>…</tag>, in order, ending at the first closing tag.
 * Goes through the text once; a pattern for this searches to the end again
 * for every tag that never closes.
 */
function insideTags(xml: string, tag: string): string[] {
  const found: string[] = [];
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let from = 0;
  for (;;) {
    const start = xml.indexOf(open, from);
    if (start === -1) return found;
    from = start + open.length;
    // "<w:tab/>" isn't a "<w:t>".
    if (!/[\s>]/.test(xml[from] ?? "")) continue;
    const tagEnd = xml.indexOf(">", from);
    if (tagEnd === -1) return found;
    from = tagEnd + 1;
    if (xml[tagEnd - 1] === "/") continue;
    const end = xml.indexOf(close, from);
    if (end === -1) return found;
    found.push(xml.slice(from, end));
    from = end + close.length;
  }
}

/**
 * pptx/docx are both zip archives of XML (Office Open XML). Rather than add
 * a full XML-parser dependency, this pulls out paragraph elements, then the
 * text runs inside each. Runs within one paragraph are joined with "" (a
 * single word is often split across runs mid-formatting-change, e.g. bold
 * starting partway through — joining with a space would wrongly split
 * words), while paragraphs are joined with "\n" to keep line structure.
 */
function extractOoxmlText(xml: string, paragraphTag: string, textTag: string): string {
  const paragraphs = insideTags(xml, paragraphTag);
  const lines: string[] = [];
  for (const paragraph of paragraphs.length > 0 ? paragraphs : [xml]) {
    const line = insideTags(paragraph, textTag)
      .join("")
      .replace(/&[a-z#0-9]+;/gi, (m) => ENTITY_MAP[m.toLowerCase()] ?? m)
      .trim();
    if (line) lines.push(line);
  }
  return lines.join("\n");
}

export async function extractPptxText(buffer: Buffer): Promise<string> {
  const zip = await openZip(buffer);
  const slideFiles = zip.names
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/(\d+)/)![1]) - Number(b.match(/(\d+)/)![1]));

  const slides: string[] = [];
  for (const name of slideFiles) {
    const text = extractOoxmlText((await zip.read(name)) ?? "", "a:p", "a:t");
    if (text) slides.push(text);
  }
  return slides.join("\n\n");
}

export async function extractDocxText(buffer: Buffer): Promise<string> {
  const zip = await openZip(buffer);
  const xml = await zip.read("word/document.xml");
  return xml === null ? "" : extractOoxmlText(xml, "w:p", "w:t");
}

/** How long reading one PDF may go on. What was read by then is kept. */
const PDF_TIME_LIMIT_MS = 60_000;

/**
 * The start of a PDF's text: whole pages, until there's as much as a material
 * keeps. Reading every page first (unpdf's extractText) held up everyone else
 * on the server for seconds with a long book, only for the rest to be cut off.
 * One page at a time also lets other requests in between.
 */
export async function extractPdfText(buffer: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const deadline = Date.now() + PDF_TIME_LIMIT_MS;
  try {
    const pages: string[] = [];
    let chars = 0; // not counting spaces, which are squeezed below
    for (let n = 1; n <= pdf.numPages && chars < MAX_MATERIAL_CONTENT_LENGTH && Date.now() < deadline; n++) {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      const text = items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
      page.cleanup();
      pages.push(text);
      chars += text.replace(/\s+/g, "").length;
      await new Promise((resolve) => setImmediate(resolve));
    }
    // The same tidying as unpdf's extractText.
    return pages.join("\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n");
  } finally {
    await pdf.loadingTask.destroy().catch(() => {});
  }
}

/**
 * Resolves an EPUB manifest href (relative to the OPF package file's own
 * directory, not the zip root) into a path usable with JSZip's flat file
 * map. EPUB manifests don't typically use "../", but this handles it
 * defensively rather than assuming.
 */
function resolveEpubPath(opfPath: string, href: string): string {
  const baseDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const parts = (baseDir + href).split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === "..") resolved.pop();
    else if (part !== ".") resolved.push(part);
  }
  return resolved.join("/");
}

/**
 * EPUB is a zip of XHTML (same shape as pptx/docx), but reading order
 * isn't "files in some natural order" — it's defined by the OPF package
 * document's <spine>, which references <manifest> items by id. Container
 * -> OPF -> manifest (id -> href) -> spine (reading order of ids) -> read
 * each XHTML file in that order and reuse htmlToReadableText on each,
 * same as any other web page.
 */
export async function extractEpubText(buffer: Buffer): Promise<string> {
  const zip = await openZip(buffer);

  const containerXml = await zip.read("META-INF/container.xml");
  if (containerXml === null) return "";
  const opfPath = containerXml.match(/full-path="([^"]+)"/)?.[1];
  if (!opfPath) return "";

  const opf = await zip.read(opfPath);
  if (opf === null) return "";
  // Up to the last complete tag, so the patterns below never search past it.
  const opfXml = opf.slice(0, opf.lastIndexOf(">") + 1);

  const manifest = new Map<string, string>();
  const itemPattern = /<item\b[^>]*>/g;
  let itemMatch: RegExpExecArray | null;
  while ((itemMatch = itemPattern.exec(opfXml)) !== null) {
    const tag = itemMatch[0];
    const id = tag.match(/\bid="([^"]+)"/)?.[1];
    const href = tag.match(/\bhref="([^"]+)"/)?.[1];
    const mediaType = tag.match(/\bmedia-type="([^"]+)"/)?.[1];
    if (id && href && mediaType && /html/i.test(mediaType)) {
      manifest.set(id, resolveEpubPath(opfPath, href));
    }
  }

  const spineIds = new Set<string>();
  const itemrefPattern = /<itemref\b[^>]*>/g;
  let refMatch: RegExpExecArray | null;
  while ((refMatch = itemrefPattern.exec(opfXml)) !== null) {
    const idref = refMatch[0].match(/\bidref="([^"]+)"/)?.[1];
    if (idref) spineIds.add(idref);
  }

  const sections: string[] = [];
  for (const id of spineIds) {
    const path = manifest.get(id);
    const html = path && (await zip.read(path));
    if (!html) continue;
    const text = htmlToReadableText(html);
    if (text) sections.push(text);
  }

  return sections.join("\n\n");
}

/** A text file's text. The ones Windows calls "Unicode" are UTF-16, marked by their first two bytes. */
function decodeTextFile(buffer: Buffer): string {
  const encoding = buffer[0] === 0xff && buffer[1] === 0xfe ? "utf-16le" : buffer[0] === 0xfe && buffer[1] === 0xff ? "utf-16be" : "utf-8";
  return withoutNulls(new TextDecoder(encoding).decode(buffer));
}

const EXTENSION_BY_TYPE: Array<{
  test: (contentType: string, filename: string) => boolean;
  kind: "pdf" | "pptx" | "docx" | "epub" | "text" | "html";
}> = [
  { test: (t, f) => t.includes("pdf") || f.endsWith(".pdf"), kind: "pdf" },
  { test: (t, f) => t.includes("presentationml") || f.endsWith(".pptx"), kind: "pptx" },
  { test: (t, f) => t.includes("wordprocessingml") || f.endsWith(".docx"), kind: "docx" },
  { test: (t, f) => t.includes("epub") || f.endsWith(".epub"), kind: "epub" },
  { test: (t, f) => t.includes("text/html") || f.endsWith(".html") || f.endsWith(".htm"), kind: "html" },
  { test: (t, f) => t.includes("text/plain") || f.endsWith(".txt"), kind: "text" },
];

/**
 * Best-effort text extraction across the document types Canvas-hosted
 * lecture materials actually show up as. Returns null for anything not
 * recognized (old .ppt/.doc binary formats, images, zips, etc.) so the
 * caller can give an honest "can't read this yet" error instead of storing
 * garbage or a misleading empty result.
 */
export async function extractDocumentText(buffer: Buffer, contentType: string, filename: string): Promise<string | null> {
  const type = contentType.toLowerCase();
  const name = filename.toLowerCase();
  const match = EXTENSION_BY_TYPE.find((entry) => entry.test(type, name));
  if (!match) return null;

  switch (match.kind) {
    case "pdf":
      return withoutNulls(await extractPdfText(buffer));
    case "pptx":
      return extractPptxText(buffer);
    case "docx":
      return extractDocxText(buffer);
    case "epub":
      return extractEpubText(buffer);
    case "html":
      return htmlToReadableText(decodeTextFile(buffer));
    case "text":
      return decodeTextFile(buffer);
  }
}
