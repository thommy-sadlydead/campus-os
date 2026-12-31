// Fetches a link a student pasted (a calendar feed, a web page to save as
// class material) without letting it reach anything that isn't on the
// public internet. Every address a name resolves to is checked at connect
// time (so a DNS answer can't change between the check and the request),
// every redirect is checked again, and the response is capped in size and
// time.

import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

export type SafeFetchErrorCode = "not-public" | "insecure" | "too-large" | "timeout" | "unreachable" | "http-error" | "redirects" | "bad-url";

export class SafeFetchError extends Error {
  constructor(
    message: string,
    readonly code: SafeFetchErrorCode,
    /** The HTTP status, for "http-error". */
    readonly status?: number
  ) {
    super(message);
    this.name = "SafeFetchError";
  }
}

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 96], // unspecified, loopback, and old addresses that carry an IPv4 one
  ["::ffff:0:0:0", 96], // the next four can carry a private IPv4 address too
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["2002::", 16],
  ["2001::", 32],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/** Whether an IP address is on the public internet (not private, loopback, link-local, reserved...). */
export function isPublicAddress(address: string): boolean {
  const mapped = address.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) return isPublicAddress(mapped[1]);
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return !blocked.check(address, "ipv6");
  return false;
}

/** Local addresses are allowed only in development, with LMS_ALLOW_LOCAL_URLS=1, for testing against a local server. */
function localAllowed(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.LMS_ALLOW_LOCAL_URLS === "1";
}

const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const list = Array.isArray(addresses) ? addresses : [];
    if (list.length === 0 || (!localAllowed() && !list.every((a) => isPublicAddress(a.address)))) {
      return callback(new SafeFetchError("That link doesn't point to a public website.", "not-public"), "", 0);
    }
    if ((options as { all?: boolean }).all) {
      (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    } else {
      callback(null, list[0].address, list[0].family);
    }
  });
};

/** A pasted feed link as a fetchable URL: webcal:// becomes https://, and http:// is upgraded. Null if it isn't a link. */
export function normalizeFeedUrl(input: string): string | null {
  let value = input.trim();
  if (!value) return null;
  value = value.replace(/^webcals?:\/\//i, "https://");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  try {
    const url = new URL(value);
    if (url.protocol === "http:" && !(localAllowed() && isLocalHost(url.hostname))) url.protocol = "https:";
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * Checks an address the server will call later (a school's Canvas URL):
 * https, and every address its name resolves to is public. Throws a
 * SafeFetchError meant for the student otherwise.
 */
export async function assertPublicHost(rawUrl: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SafeFetchError("That doesn't look like a web address.", "bad-url");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (localAllowed() && isLocalHost(url.hostname)) return;
  if (url.protocol !== "https:") throw new SafeFetchError("Use your school's secure (https://) address.", "insecure");
  const addresses = isIP(host)
    ? [host]
    : await dns.promises
        .lookup(host, { all: true })
        .then((list) => list.map((a) => a.address))
        .catch(() => {
          throw new SafeFetchError("Couldn't find that address. Check it and try again.", "unreachable");
        });
  if (addresses.length === 0 || !addresses.every(isPublicAddress)) {
    throw new SafeFetchError("That address isn't a public website.", "not-public");
  }
}

interface FetchOptions {
  maxBytes: number;
  timeoutMs: number;
  maxRedirects?: number;
  /** Allow http:// as well as https:// (web pages; never for links that carry a token). */
  allowHttp?: boolean;
  accept?: string;
  userAgent?: string;
  /** Sent as well as the two above. Authorization is dropped when a redirect leaves the site, like fetch(). */
  headers?: Record<string, string>;
}

export interface PublicResponse {
  contentType: string;
  body: Buffer;
}

function requestOnce(
  url: URL,
  options: FetchOptions,
  deadline: number
): Promise<{ status: number; location: string | null; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const remaining = Math.max(1, deadline - Date.now());
    const req = lib.request(
      url,
      {
        method: "GET",
        lookup: publicOnlyLookup,
        timeout: remaining,
        headers: {
          "User-Agent": options.userAgent ?? "CampusOS/1.0",
          Accept: options.accept ?? "*/*",
          ...options.headers,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({ status, location: res.headers.location ?? null, headers: res.headers, body: Buffer.alloc(0) });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > options.maxBytes) {
            // Rejected here, and destroyed without the error: once the answer has arrived in full,
            // Node throws an error given to destroy() where nothing can catch it.
            reject(new SafeFetchError("That's too large to read.", "too-large"));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve({ status, location: null, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on("error", reject);
      }
    );
    req.on("timeout", () => req.destroy(new SafeFetchError("That link took too long to answer.", "timeout")));
    req.on("error", reject);
    setTimeout(() => req.destroy(new SafeFetchError("That link took too long to answer.", "timeout")), remaining).unref();
    req.end();
  });
}

/** GETs a public URL, following up to `maxRedirects` redirects, each checked again. Any other status is returned as it is. */
async function getFollowing(rawUrl: string, options: FetchOptions) {
  const deadline = Date.now() + options.timeoutMs;
  let url = new URL(rawUrl);
  let headers = options.headers;
  for (let hop = 0; hop <= (options.maxRedirects ?? 5); hop++) {
    const local = localAllowed() && isLocalHost(url.hostname);
    const allowed = url.protocol === "https:" || (url.protocol === "http:" && (local || options.allowHttp));
    if (!allowed) throw new SafeFetchError("Only secure (https) links can be used.", "insecure");
    if (isIP(url.hostname.replace(/^\[|\]$/g, "")) && !local && !isPublicAddress(url.hostname.replace(/^\[|\]$/g, ""))) {
      throw new SafeFetchError("That link doesn't point to a public website.", "not-public");
    }
    let result;
    try {
      result = await requestOnce(url, { ...options, headers }, deadline);
    } catch (err) {
      if (err instanceof SafeFetchError) throw err;
      throw new SafeFetchError("Couldn't reach that link. Check it and try again.", "unreachable");
    }
    if (result.status >= 300 && result.status < 400) {
      if (!result.location) throw new SafeFetchError("That link redirected nowhere.", "redirects");
      const next = redirectTarget(result.location, url);
      if (next.origin !== url.origin) headers = withoutAuthorization(headers);
      url = next;
      continue;
    }
    return result;
  }
  throw new SafeFetchError("That link redirected too many times.", "redirects");
}

/** Node's own error for a bad address repeats both addresses, and a calendar link is a secret. */
function redirectTarget(location: string, from: URL): URL {
  try {
    return new URL(location, from);
  } catch {
    throw new SafeFetchError("That link redirected to a broken address.", "redirects");
  }
}

function withoutAuthorization(headers: Record<string, string> | undefined) {
  return headers && Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== "authorization"));
}

/** GETs a public URL. Throws a SafeFetchError unless it answered with a 2xx. */
export async function fetchPublic(rawUrl: string, options: FetchOptions): Promise<PublicResponse> {
  const result = await getFollowing(rawUrl, options);
  if (result.status < 200 || result.status >= 300) {
    throw new SafeFetchError(`That link answered with an error (${result.status}).`, "http-error", result.status);
  }
  return { contentType: String(result.headers["content-type"] ?? ""), body: result.body };
}

/**
 * fetchPublic for an API client: the same checks, but like fetch() it
 * resolves to a Response whatever the status, so the caller can read error
 * bodies, paging and retry headers.
 */
export async function fetchPublicResponse(rawUrl: string, options: FetchOptions): Promise<Response> {
  const { status, headers, body } = await getFollowing(rawUrl, options);
  const sent = Object.entries(headers).filter((h): h is [string, string] => typeof h[1] === "string");
  const noBody = status === 204 || status === 205 || status === 304;
  return new Response(noBody ? null : new Uint8Array(body), { status, headers: sent });
}

/** fetchPublic's body as UTF-8 text. */
export async function fetchPublicText(rawUrl: string, options: FetchOptions): Promise<string> {
  return (await fetchPublic(rawUrl, options)).body.toString("utf8");
}
