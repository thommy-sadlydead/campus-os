import "server-only";
import { cache } from "react";
import { prisma } from "@/lib/prisma";
import { encryptSecret, tryDecryptSecret } from "@/lib/crypto";
import { failedReport, needsNewToken, parseReport, type SyncReport } from "@/lib/lms/report";
import { LMS_PROVIDER_INFO, type LmsProvider } from "@/lib/lms/providers";
import { describeSchoologyConnectError, SchoologyApiError, SchoologyClient } from "@/lib/lms/schoology";
import { syncSchoologyForUser, type SchoologySettings } from "@/lib/lms/schoology-sync";
import { syncFeedForUser, FeedError, type FeedCredentials } from "@/lib/lms/feed-sync";
import type { FeedCourseSettings } from "@/lib/lms/feed-courses";
import { SafeFetchError } from "@/lib/lms/safe-fetch";

// The student's LMS connections, and running a sync for the ones in
// LmsConnection. Canvas by access token lives in CanvasAccount; the rest,
// and Canvas by calendar link, in LmsConnection. An account has one or the
// other for Canvas, never both.

export interface SchoologyCredentials {
  consumerKey: string;
  consumerSecret: string;
}

export interface ConnectionSummary {
  provider: LmsProvider;
  /** "extension" for Brightspace or Blackboard through the Chrome extension, "feed" for Canvas by calendar link; null otherwise. */
  method: string | null;
  connectedAt: Date;
  lastSyncedAt: Date | null;
  /** Canvas only: it refused the stored token, so nothing updates until the student pastes a new one. */
  tokenRefused?: boolean;
}

/** Every LMS the account is connected to. Once per request. */
export const getConnections = cache(async (userId: string): Promise<ConnectionSummary[]> => {
  const [canvas, others] = await Promise.all([
    prisma.canvasAccount.findUnique({ where: { userId }, select: { connectedAt: true, lastSyncedAt: true, lastSyncReport: true } }),
    prisma.lmsConnection.findMany({ where: { userId }, select: { provider: true, method: true, connectedAt: true, lastSyncedAt: true } }),
  ]);
  const list: ConnectionSummary[] = [];
  if (canvas) list.push({ provider: "canvas", method: null, connectedAt: canvas.connectedAt, lastSyncedAt: canvas.lastSyncedAt, tokenRefused: needsNewToken(parseReport(canvas.lastSyncReport)) });
  for (const c of others) {
    if (c.provider in LMS_PROVIDER_INFO) {
      list.push({ provider: c.provider as LmsProvider, method: c.provider === "canvas" ? "feed" : c.method, connectedAt: c.connectedAt, lastSyncedAt: c.lastSyncedAt });
    }
  }
  return list;
});

/** The navigation entry: the connected LMS's own name, or a way to connect one. */
export async function lmsNavItem(userId: string): Promise<{ href: string; label: string }> {
  const connections = await getConnections(userId);
  if (connections.length === 1) {
    const provider = connections[0].provider;
    return { href: `/connect/${provider}`, label: LMS_PROVIDER_INFO[provider].name };
  }
  return { href: "/connect", label: connections.length === 0 ? "Connect classes" : "Class sync" };
}

export function getLmsConnection(userId: string, provider: LmsProvider) {
  return prisma.lmsConnection.findUnique({ where: { userId_provider: { userId, provider } } });
}

/** What was saved can't be read any more (see tryDecryptSecret). Syncing again won't help; connecting again will. */
export class UnreadableCredentialsError extends Error {}

export function readCredentials<T>(credentialsEnc: string): T {
  const saved = tryDecryptSecret(credentialsEnc);
  if (!saved) throw new UnreadableCredentialsError();
  return JSON.parse(saved) as T;
}

export function readSettings<T>(settings: string | null, fallback: T): T {
  if (!settings) return fallback;
  try {
    return JSON.parse(settings) as T;
  } catch {
    return fallback;
  }
}

export async function saveLmsConnection(
  userId: string,
  provider: LmsProvider,
  data: { baseUrl: string; credentials: unknown; settings: unknown }
): Promise<void> {
  const fields = {
    baseUrl: data.baseUrl,
    credentialsEnc: encryptSecret(JSON.stringify(data.credentials)),
    settings: JSON.stringify(data.settings),
  };
  await prisma.lmsConnection.upsert({
    where: { userId_provider: { userId, provider } },
    create: { userId, provider, ...fields },
    update: fields,
  });
}

export function unreadableMessage(provider: LmsProvider): string {
  return `Campus OS can't read your saved ${LMS_PROVIDER_INFO[provider].name} connection any more. Disconnect, then connect again. Your classes stay.`;
}

/** Why a whole sync failed, for its report. */
function describeSyncError(provider: LmsProvider, baseUrl: string, err: unknown): string {
  if (err instanceof UnreadableCredentialsError) return unreadableMessage(provider);
  if (provider === "schoology") {
    if (err instanceof SchoologyApiError && err.status === 401) {
      return "Schoology stopped accepting your API key (it may have been reset). Disconnect, then connect again with your current key.";
    }
    if (err instanceof SchoologyApiError) return describeSchoologyConnectError(err, baseUrl);
  }
  if (err instanceof FeedError || err instanceof SafeFetchError) return err.message;
  if (err instanceof Error && (err instanceof TypeError || err.name === "TimeoutError" || err.name === "AbortError")) {
    return `Couldn't reach ${LMS_PROVIDER_INFO[provider].name}. Check your connection and sync again.`;
  }
  return "The sync stopped partway through. Sync again to finish it.";
}

/**
 * Syncs one connection and saves its report. Never throws: a failed sync
 * is a report with an error, and the last good sync time stays.
 */
export async function runLmsSync(userId: string, provider: LmsProvider, timeZone: string): Promise<SyncReport> {
  const connection = await getLmsConnection(userId, provider);
  if (!connection) return failedReport(provider, new Date(), `${LMS_PROVIDER_INFO[provider].name} isn't connected.`);
  // The extension syncs from the student's browser; there's nothing for the server to fetch.
  if (connection.method === "extension") {
    return failedReport(provider, new Date(), `${LMS_PROVIDER_INFO[provider].name} syncs through the Campus OS extension. Use Sync now on its Connect page.`);
  }

  let report: SyncReport;
  try {
    if (provider === "schoology") {
      const credentials = readCredentials<SchoologyCredentials>(connection.credentialsEnc);
      const settings = readSettings<SchoologySettings | null>(connection.settings, null);
      if (!settings) throw new Error("Missing Schoology account details.");
      const client = new SchoologyClient({ ...credentials, domain: connection.baseUrl });
      report = await syncSchoologyForUser(prisma, userId, client, settings);
    } else {
      const credentials = readCredentials<FeedCredentials>(connection.credentialsEnc);
      const settings = readSettings<FeedCourseSettings>(connection.settings, { courses: {} });
      report = await syncFeedForUser(prisma, userId, provider, credentials, settings, timeZone);
    }
  } catch (err) {
    console.error(`${provider} sync failed for user ${userId}:`, err);
    report = failedReport(provider, new Date(), describeSyncError(provider, connection.baseUrl, err));
  }

  await prisma.lmsConnection.update({
    where: { id: connection.id },
    data: { lastSyncReport: JSON.stringify(report), ...(report.error ? {} : { lastSyncedAt: new Date() }) },
  });
  return report;
}
