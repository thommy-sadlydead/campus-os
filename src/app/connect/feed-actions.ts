"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { consumeRateLimit, RATE_LIMITS, SYNC_LIMIT_MESSAGE } from "@/lib/rate-limit";
import {
  getLmsConnection,
  readCredentials,
  readSettings,
  runLmsSync,
  saveLmsConnection,
  unreadableMessage,
  UnreadableCredentialsError,
} from "@/lib/lms/connections";
import { mergeCourseChoices, type FeedCourseSettings } from "@/lib/lms/feed-courses";
import { analyzeFeedsForUser, FeedError, loadFeeds, MAX_FEEDS, previewCourses, type FeedCoursePreview, type FeedCredentials } from "@/lib/lms/feed-sync";
import { isFeedProvider, LMS_PROVIDER_INFO, type FeedProvider } from "@/lib/lms/providers";
import { summarizeReport } from "@/lib/lms/report";
import { normalizeFeedUrl, SafeFetchError } from "@/lib/lms/safe-fetch";

// Brightspace, Blackboard and Canvas connect through the student's calendar feed:
// paste the link, see the classes it found (rename or leave any out), then
// connect. Every export here is a public endpoint: the provider, links and
// choices are all checked, never trusted.

export interface FeedPreviewResult {
  error?: string;
  courses?: FeedCoursePreview[];
  /** Links that couldn't be read, by position. */
  problems?: { index: number; message: string }[];
  /** Items that weren't work ("opens" markers, ordinary events). */
  ignored?: number;
  /** The student's saved choices, when editing an existing connection. */
  choices?: FeedCourseSettings["courses"];
}

type CourseChoices = FeedCourseSettings["courses"];

function cleanUrls(urls: unknown): string[] | string {
  if (!Array.isArray(urls)) return "Paste your calendar link.";
  const cleaned = [
    ...new Set(urls.filter((u): u is string => typeof u === "string" && u.trim() !== "").map((u) => normalizeFeedUrl(u))),
  ];
  if (cleaned.length === 0) return "Paste your calendar link.";
  if (cleaned.some((u) => u === null)) return "One of those isn't a web link. Copy the whole link from your calendar's settings.";
  if (cleaned.length > MAX_FEEDS) return `You can add up to ${MAX_FEEDS} calendar links.`;
  return cleaned as string[];
}

/** Only known course keys, short names, and a skip flag. An included course with no new name keeps an empty choice. */
function cleanChoices(choices: unknown): CourseChoices {
  const result: CourseChoices = {};
  if (!choices || typeof choices !== "object") return result;
  for (const [key, value] of Object.entries(choices as Record<string, unknown>).slice(0, 200)) {
    if (key.length > 300 || !value || typeof value !== "object") continue;
    const { name, skip } = value as { name?: unknown; skip?: unknown };
    const entry: { name?: string; skip?: boolean } = {};
    if (typeof name === "string" && name.trim()) entry.name = name.trim().slice(0, 120);
    if (skip === true) entry.skip = true;
    result[key] = entry;
  }
  return result;
}

/**
 * Hides the classes left unticked and brings back the ticked ones. Only
 * courses that were in the preview: a hidden class the calendar no longer
 * lists (last term's) wasn't there to tick, so it stays hidden.
 */
async function showChosenClasses(userId: string, provider: FeedProvider, choices: CourseChoices): Promise<void> {
  const set = (archived: boolean) =>
    prisma.class.updateMany({
      where: { userId, lmsProvider: provider, archived: !archived, lmsCourseId: { in: Object.keys(choices).filter((key) => Boolean(choices[key].skip) === archived) } },
      data: { archived },
    });
  await set(true);
  await set(false);
}

function describe(err: unknown): string {
  if (err instanceof FeedError || err instanceof SafeFetchError) return err.message;
  console.error("Calendar feed preview failed:", err);
  return "Couldn't read that calendar. Check the link and try again.";
}

async function preview(userId: string, provider: FeedProvider, urls: string[], timeZone: string): Promise<FeedPreviewResult> {
  const loaded = await loadFeeds(urls, timeZone);
  const analysis = await analyzeFeedsForUser(prisma, userId, provider, loaded.feeds);
  if (analysis.items.length === 0) {
    return {
      error: `That calendar doesn't have any due dates in it yet. Check that it's your ${LMS_PROVIDER_INFO[provider].name} calendar for all your courses.`,
    };
  }
  const classes = await prisma.class.findMany({ where: { userId, lmsProvider: provider }, select: { lmsCourseId: true, archived: true } });
  return { courses: previewCourses(analysis, new Date(), classes), problems: loaded.problems, ignored: analysis.ignored };
}

/** Step one: read the links and show what's in them. Nothing is saved. */
export async function previewFeedAction(provider: string, urls: unknown): Promise<FeedPreviewResult> {
  const user = await requireUser();
  if (!isFeedProvider(provider)) return { error: "Unknown connection." };
  const cleaned = cleanUrls(urls);
  if (typeof cleaned === "string") return { error: cleaned };
  if (!(await consumeRateLimit(`lms-connect:${user.id}`, RATE_LIMITS.lmsConnect))) {
    return { error: "That's a lot of tries in a short time. Wait a bit and try again." };
  }
  try {
    return await preview(user.id, provider, cleaned, user.timezone);
  } catch (err) {
    return { error: describe(err) };
  }
}

/** Step two: save the links and the student's choices, then sync. */
export async function connectFeedAction(provider: string, urls: unknown, choices: unknown): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!isFeedProvider(provider)) return { error: "Unknown connection." };
  const cleaned = cleanUrls(urls);
  if (typeof cleaned === "string") return { error: cleaned };
  if (!(await consumeRateLimit(`lms-connect:${user.id}`, RATE_LIMITS.lmsConnect))) {
    return { error: "That's a lot of tries in a short time. Wait a bit and try again." };
  }
  // One Canvas connection at a time: the token brings in more, so the link never replaces it silently.
  if (provider === "canvas" && (await prisma.canvasAccount.count({ where: { userId: user.id } })) > 0) {
    return { error: "Canvas is already connected with an access token. Disconnect it first to use your calendar link." };
  }
  try {
    await loadFeeds(cleaned, user.timezone);
  } catch (err) {
    return { error: describe(err) };
  }

  const credentials: FeedCredentials = { feedUrls: cleaned };
  const made = cleanChoices(choices);
  await saveLmsConnection(user.id, provider, {
    baseUrl: new URL(cleaned[0]).origin,
    credentials,
    settings: mergeCourseChoices({ courses: {} }, made),
  });
  await showChosenClasses(user.id, provider, made);
  await runLmsSync(user.id, provider, user.timezone);
  // The navigation names the connected LMS, so every page changes.
  revalidatePath("/", "layout");
  return {};
}

/** For "Edit classes": what the saved links have now, with the choices already made. */
export async function previewSavedFeedAction(provider: string): Promise<FeedPreviewResult> {
  const user = await requireUser();
  if (!isFeedProvider(provider)) return { error: "Unknown connection." };
  const connection = await getLmsConnection(user.id, provider);
  if (!connection) return { error: `${LMS_PROVIDER_INFO[provider].name} isn't connected.` };
  if (!(await consumeRateLimit(`lms-sync:${user.id}`, RATE_LIMITS.lmsSync))) return { error: SYNC_LIMIT_MESSAGE };
  try {
    const { feedUrls } = readCredentials<FeedCredentials>(connection.credentialsEnc);
    const result = await preview(user.id, provider, feedUrls, user.timezone);
    return { ...result, choices: readSettings<FeedCourseSettings>(connection.settings, { courses: {} }).courses };
  } catch (err) {
    if (err instanceof UnreadableCredentialsError) return { error: unreadableMessage(provider) };
    return { error: describe(err) };
  }
}

/**
 * Saves new names and choices, then syncs. A class left out now is hidden
 * (archived) rather than deleted, with everything in it, and comes back if
 * it's included again.
 */
export async function saveFeedCoursesAction(provider: string, choices: unknown): Promise<{ error?: string; message?: string }> {
  const user = await requireUser();
  if (!isFeedProvider(provider)) return { error: "Unknown connection." };
  const connection = await getLmsConnection(user.id, provider);
  if (!connection) return { error: `${LMS_PROVIDER_INFO[provider].name} isn't connected.` };
  if (!(await consumeRateLimit(`lms-sync:${user.id}`, RATE_LIMITS.lmsSync))) return { error: SYNC_LIMIT_MESSAGE };
  const made = cleanChoices(choices);
  const settings = mergeCourseChoices(readSettings<FeedCourseSettings>(connection.settings, { courses: {} }), made);
  await prisma.lmsConnection.update({ where: { id: connection.id }, data: { settings: JSON.stringify(settings) } });
  await showChosenClasses(user.id, provider, made);
  const report = await runLmsSync(user.id, provider, user.timezone);
  revalidatePath("/", "layout");
  return report.error ? { error: report.error } : { message: summarizeReport(report) };
}
