import "server-only";
import { prisma } from "@/lib/prisma";
import { encryptSecret, decryptSecret, tryDecryptSecret } from "@/lib/crypto";
import { refreshAccessToken } from "@/lib/google-oauth";
import { decodeHtmlEntities } from "@/lib/text";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

/**
 * Returns a valid (non-expired) access token for the user's linked Gmail
 * account, refreshing and re-encrypting it in the database first if
 * needed. Throws a clearly-labeled error if the account was disconnected
 * on Google's side (revoked) — callers should surface that as "reconnect
 * Gmail" rather than a generic failure.
 */
export async function getValidAccessToken(userId: string): Promise<string> {
  const account = await prisma.emailAccount.findUnique({ where: { userId } });
  if (!account) throw new Error("No Gmail account connected.");

  const bufferMs = 60_000;
  const stillValid = account.expiresAt && account.expiresAt.getTime() - bufferMs > Date.now();
  // One that can't be read is refreshed, which says to reconnect if that can't be read either.
  const saved = stillValid ? tryDecryptSecret(account.accessTokenEnc) : null;
  if (saved) return saved;

  try {
    const refreshToken = decryptSecret(account.refreshTokenEnc);
    const refreshed = await refreshAccessToken(refreshToken);
    const expiresAt = new Date(Date.now() + refreshed.expires_in * 1000);
    await prisma.emailAccount.update({
      where: { userId },
      data: { accessTokenEnc: encryptSecret(refreshed.access_token), expiresAt },
    });
    return refreshed.access_token;
  } catch (err) {
    throw new Error(
      "Couldn't refresh your Gmail access — the connection may have been revoked. Disconnect Gmail on the Email page, then connect it again."
    );
  }
}

export interface GmailMessageSummary {
  id: string;
  fromAddress: string;
  fromName: string | null;
  subject: string;
  snippet: string;
  bodyText: string;
  receivedAt: Date;
  /** Sent to a mailing list: it has an unsubscribe or list header, or says it's bulk mail. */
  isBulk: boolean;
}

interface GmailApiHeader {
  name: string;
  value: string;
}
interface GmailApiPart {
  mimeType: string;
  body?: { data?: string; size?: number };
  parts?: GmailApiPart[];
}
interface GmailApiMessage {
  id: string;
  snippet?: string;
  internalDate?: string;
  payload?: { headers?: GmailApiHeader[] } & GmailApiPart;
}

function decodeBase64Url(data: string): string {
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

/**
 * An HTML email as plain text. Each pattern runs only up to the last place it
 * can match: past that, it would search the rest of the email again at every
 * "<", and anyone can send an email made to be slow that way.
 */
export function htmlEmailText(html: string): string {
  const styles = [...html.matchAll(/<\/style>/gi)];
  const stylesEnd = styles.length > 0 ? styles[styles.length - 1].index + "</style>".length : 0;
  const unstyled = html.slice(0, stylesEnd).replace(/<style[\s\S]*?<\/style>/gi, "") + html.slice(stylesEnd);
  const tagsEnd = unstyled.lastIndexOf(">") + 1;
  return decodeHtmlEntities(unstyled.slice(0, tagsEnd).replace(/<[^>]+>/g, " ") + unstyled.slice(tagsEnd))
    .replace(/\s+/g, " ")
    .trim();
}

/** Walks the (possibly nested, multipart) MIME tree for the first text/plain part. */
function extractPlainText(part?: GmailApiPart): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) {
    return decodeBase64Url(part.body.data);
  }
  if (part.parts) {
    for (const child of part.parts) {
      const found = extractPlainText(child);
      if (found) return found;
    }
  }
  // Fall back to text/html, stripped of tags, if no plain part exists.
  if (part.mimeType === "text/html" && part.body?.data) return htmlEmailText(decodeBase64Url(part.body.data));
  return "";
}

function parseFromHeader(value: string | undefined): { name: string | null; address: string } {
  if (!value) return { name: null, address: "" };
  const match = value.match(/^(.*?)\s*<(.+)>$/);
  if (match) {
    const name = match[1].replace(/^"|"$/g, "").trim();
    return { name: name || null, address: match[2].trim() };
  }
  return { name: null, address: value.trim() };
}

async function gmailGet(accessToken: string, path: string): Promise<any> {
  const res = await fetch(`${GMAIL_API}${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    throw new Error(`Gmail API ${path} failed: ${res.status} ${await res.text().catch(() => "")}`);
  }
  return res.json();
}

/**
 * IDs of the messages matching `query` (Gmail's normal search syntax),
 * newest first, following Gmail's pages until `limit`. Listing is cheap
 * (ids only); the caller skips the ones it already has, so a sync catches
 * everything new instead of only the newest few.
 */
export async function listMessageIds(accessToken: string, query: string, limit: number): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ q: query, maxResults: String(Math.min(500, limit - ids.length)) });
    if (pageToken) params.set("pageToken", pageToken);
    const data = await gmailGet(accessToken, `/messages?${params.toString()}`);
    for (const m of (data.messages ?? []) as Array<{ id: string }>) ids.push(m.id);
    pageToken = data.nextPageToken;
  } while (pageToken && ids.length < limit);
  return ids;
}

export async function getMessage(accessToken: string, id: string): Promise<GmailMessageSummary> {
  const data: GmailApiMessage = await gmailGet(accessToken, `/messages/${id}?format=full`);
  const headers = data.payload?.headers ?? [];
  const get = (name: string) => headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;

  const { name, address } = parseFromHeader(get("From"));
  const bodyText = extractPlainText(data.payload).slice(0, 8000); // cap — we only need enough for classification, not the whole thread

  return {
    id: data.id,
    fromAddress: address,
    fromName: name,
    subject: get("Subject") ?? "(no subject)",
    // Gmail escapes snippets ("It&#39;s"); store them as plain text.
    snippet: decodeHtmlEntities(data.snippet ?? ""),
    bodyText,
    receivedAt: data.internalDate ? new Date(Number(data.internalDate)) : new Date(),
    isBulk: !!(get("List-Unsubscribe") || get("List-Id")) || /^(bulk|list|junk)$/i.test(get("Precedence")?.trim() ?? ""),
  };
}
