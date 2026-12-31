/**
 * Text without null characters (U+0000), which Postgres can't store: saving
 * one fails the whole row. PDFs with a badly made font give them, and so do
 * text files saved as UTF-16.
 */
export function withoutNulls(text: string): string {
  return text.replaceAll("\u0000", "");
}
