// Small text-cleanup helpers. Currently just one job: Canvas's assignment
// `description` field comes back as raw HTML (Canvas is a rich-text editor
// under the hood), and we don't want to either (a) pull in an HTML
// sanitizer dependency just to render it safely, or (b) risk
// dangerouslySetInnerHTML on content we don't control. So we strip tags
// down to plain text for display. It loses rich formatting (bold, links,
// bullet lists), but it's safe and dependency-free, consistent with the
// rest of this codebase's minimal-dependency approach (see canvas.ts,
// google-oauth.ts).

// Exported so office-text.ts can decode the same entities in OOXML
// (pptx/docx) text runs without duplicating this table.
export const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

/**
 * Decodes HTML entities in text: the named ones above plus any numeric one
 * ("&#8217;", "&#x2019;"). Gmail's snippets come back escaped this way, so
 * "It's due Friday" arrives as "It&#39;s due Friday".
 */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] !== "#") return ENTITY_MAP[m.toLowerCase()] ?? m;
    const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
}

/**
 * Runs `edit` on the part of the text that can hold tags: everything up to
 * the last ">". A pattern like /<[^>]+>/ looks through the whole rest of the
 * text at every "<" when no ">" is left, so a file made of nothing but "<"
 * would take minutes to read. What's after the last ">" has no tags in it.
 */
function onTags(text: string, edit: (tagged: string) => string): string {
  const end = text.lastIndexOf(">") + 1;
  return edit(text.slice(0, end)) + text.slice(end);
}

/** Whether there's any HTML tag in the text. */
export function hasHtmlTag(text: string): boolean {
  return /<[a-z]/i.test(text.slice(0, text.lastIndexOf(">") + 1));
}

export function stripHtml(html: string): string {
  return onTags(html, (tagged) =>
    tagged
      // Block-level tags become line breaks so paragraphs/list items don't
      // run together into one wall of text.
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/&[a-z#0-9]+;/gi, decodeHtmlEntities)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
}

// Full web pages (unlike Canvas's controlled rich-text HTML) carry real
// structural noise — scripts, styles, nav bars, headers/footers — that
// stripHtml alone would leave as garbage text (it only removes tags, not
// the content of things like <script>). Used for class materials added by
// link (see addClassMaterialFromUrlAction): strips those blocks entirely
// first, then reuses stripHtml for the rest.
const NOISE_OPENING = /<(script|style|noscript|nav|header|footer|aside|form)/gi;

/**
 * Replaces each of those blocks, from its opening tag to the first closing
 * tag of the same name, with a space. One that never closes is left alone.
 * Walks the text once instead of using one pattern, which would search to
 * the end again for every tag that never closes.
 */
function withoutNoiseBlocks(html: string): string {
  const closings = new Map<string, { pattern: RegExp; at: number }>();
  /** Where the next closing tag of this name after `from` starts, or Infinity. */
  const closingAfter = (name: string, from: number) => {
    let closing = closings.get(name);
    if (!closing) closings.set(name, (closing = { pattern: new RegExp(`</${name}>`, "gi"), at: -1 }));
    if (closing.at < from) {
      closing.pattern.lastIndex = from;
      closing.at = closing.pattern.exec(html)?.index ?? Infinity;
    }
    return closing.at;
  };

  let kept = "";
  let copiedTo = 0;
  let tagEnd = -1;
  for (const opening of html.matchAll(NOISE_OPENING)) {
    if (opening.index < copiedTo) continue;
    if (tagEnd < opening.index) tagEnd = html.indexOf(">", opening.index);
    if (tagEnd === -1) break;
    const name = opening[1].toLowerCase();
    const closing = closingAfter(name, tagEnd + 1);
    if (closing === Infinity) continue;
    kept += html.slice(copiedTo, opening.index) + " ";
    copiedTo = closing + `</${name}>`.length;
  }
  return kept + html.slice(copiedTo);
}

export function htmlToReadableText(html: string): string {
  // Real pages nest content much deeper than Canvas's flat rich-text HTML
  // (Wikipedia's sidebar/nav chrome alone is dozens of empty <li>/<div>
  // levels), which stripHtml turns into lines that are individually
  // non-empty (e.g. a lone space) when it collapses 3+ blank lines, but
  // become empty only after its later per-line trim — so runs of blank
  // lines survive. One more collapse pass after stripHtml cleans those up
  // without changing stripHtml's existing Canvas-description behavior.
  return stripHtml(withoutNoiseBlocks(html))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractHtmlTitle(html: string): string | null {
  const opening = html.search(/<title/i);
  const start = opening === -1 ? 0 : html.indexOf(">", opening) + 1;
  if (start === 0) return null;
  const rest = html.slice(start);
  const end = rest.search(/<\/title>/i);
  if (end === -1) return null;
  const decoded = decodeHtmlEntities(rest.slice(0, end)).trim();
  return decoded || null;
}
