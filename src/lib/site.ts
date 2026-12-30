// How Campus OS describes itself in search results, on link previews and when
// it's installed. Only what the app really does, in words a student would use.

export const SITE_NAME = "Campus OS";

export const HOME_TITLE = "Campus OS: student planner for classes, assignments and exams";

export const SITE_DESCRIPTION =
  "See what's due and what to work on next. Campus OS brings in your classes, assignments and due dates from Canvas, Schoology, Brightspace or Blackboard.";

/**
 * The site's own address (APP_URL), which preview images and the home page's
 * canonical link are built from. Undefined when it's unset or not a web
 * address, so a bad value can't stop every page from loading; Next.js then
 * uses Vercel's address.
 */
export function siteUrl(value = process.env.APP_URL): URL | undefined {
  try {
    const url = new URL(value?.trim() ?? "");
    return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
}
