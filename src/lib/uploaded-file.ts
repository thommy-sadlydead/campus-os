import { fetchPublic } from "@/lib/lms/safe-fetch";
import { MAX_DOCUMENT_FILE_BYTES } from "@/lib/lecture-notes";

// Files the browser put in the app's Blob storage. Their addresses come back
// from the browser, so they're checked before anything is read, transcribed
// or deleted.

const BLOB_HOST = ".public.blob.vercel-storage.com";

/**
 * The host of this app's own Blob store. Anyone can have a store of their
 * own under the same domain, so the domain alone doesn't make a file ours.
 * The store's id is the fourth part of its token
 * (vercel_blob_rw_<store>_<secret>), as @vercel/blob reads it.
 */
function ownBlobHost(token = process.env.BLOB_READ_WRITE_TOKEN): string | null {
  const store = token?.trim().split("_")[3];
  return store ? `${store.toLowerCase()}${BLOB_HOST}` : null;
}

/** Whether this address is a file in this app's own store (any store when the app's isn't known from its token). */
export function isOwnBlob(rawUrl: string): boolean {
  if (!URL.canParse(rawUrl)) return false;
  const { protocol, host } = new URL(rawUrl);
  const own = ownBlobHost();
  return protocol === "https:" && (own ? host === own : host.endsWith(BLOB_HOST));
}

/** Whether this is a book or slide file the class uploaded through /api/material-upload. */
export function isUploadedMaterial(rawUrl: string, classId: string): boolean {
  if (!isOwnBlob(rawUrl)) return false;
  const { pathname } = new URL(rawUrl);
  // An encoded slash, backslash or dot could mean another folder to whoever decodes it.
  return pathname.startsWith(`/materials/${classId}/`) && !/%(2f|5c|2e)/i.test(pathname);
}

/** Reads an uploaded file, stopping as soon as it's over the size limit. */
export function readUploadedMaterial(url: string) {
  return fetchPublic(url, { maxBytes: MAX_DOCUMENT_FILE_BYTES, timeoutMs: 60_000, maxRedirects: 0 });
}
