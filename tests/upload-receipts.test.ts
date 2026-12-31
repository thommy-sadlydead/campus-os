import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { userId: string; status: string; currentPeriodEnd: Date };
const saved = new Map<string, Row>();
const key = (w: { source_externalId: { source: string; externalId: string } }) => `${w.source_externalId.source}:${w.source_externalId.externalId}`;
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findFirst: async () => ({ id: "u1" }), findUnique: async () => ({ id: "u1" }) },
    subscription: {
      findUnique: async ({ where }: { where: Parameters<typeof key>[0] }) => saved.get(key(where)) ?? null,
      upsert: async ({ where, create, update }: { where: Parameters<typeof key>[0]; create: Row; update: Partial<Row> }) => {
        const row = saved.get(key(where));
        saved.set(key(where), row ? { ...row, ...update } : create);
      },
    },
  },
}));
// Signatures have their own tests (apple-iap.test.ts); here a record is plain JSON.
vi.mock("@/lib/apple-iap", async (original) => ({
  ...(await original<typeof import("../src/lib/apple-iap")>()),
  verifyAppleJws: (jws: string) => JSON.parse(jws),
}));

import { POST as stripeWebhook } from "../src/app/api/stripe/webhook/route";
import { recordAppleTransaction } from "../src/lib/subscriptions";
import { isOwnBlob, isUploadedMaterial } from "../src/lib/uploaded-file";
import { isPublicAddress } from "../src/lib/lms/safe-fetch";
import { SchoologyClient, downloadSchoologyFile } from "../src/lib/lms/schoology";

const DAY = 86_400_000;
const NOW = Date.now();

beforeEach(() => saved.clear());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Apple records that arrive late or again", () => {
  const record = (over: object = {}) =>
    JSON.stringify({
      originalTransactionId: "1",
      transactionId: "1",
      productId: "com.reecebroderick.campusos.yearly",
      bundleId: "com.reecebroderick.campusos",
      appAccountToken: "t",
      expiresDate: NOW + 300 * DAY,
      signedDate: NOW - 10 * DAY,
      ...over,
    });
  const status = () => saved.get("apple:1")?.status;

  it("doesn't bring a refunded subscription back with a record from before the refund", async () => {
    const before = record();
    await recordAppleTransaction(before, { userId: "u1" });
    expect(status()).toBe("active");
    await recordAppleTransaction(record({ revocationDate: NOW - 5 * DAY, signedDate: NOW - 5 * DAY }));
    expect(status()).toBe("canceled");
    expect(await recordAppleTransaction(before, { userId: "u1" })).toBe("ignored");
    expect(status()).toBe("canceled");
  });

  it("does take a new purchase, or a refund that was taken back, after one", async () => {
    await recordAppleTransaction(record({ revocationDate: NOW - 5 * DAY }));
    await recordAppleTransaction(record({ transactionId: "2", signedDate: NOW }), { userId: "u1" });
    expect(status()).toBe("active");
  });

  it("keeps the current period when an earlier one is refunded", async () => {
    await recordAppleTransaction(record());
    await recordAppleTransaction(record({ expiresDate: NOW - 20 * DAY, revocationDate: NOW }));
    expect(status()).toBe("active");
  });

  it("takes renewals and lapses as before", async () => {
    await recordAppleTransaction(record({ expiresDate: NOW + DAY }));
    await recordAppleTransaction(record({ transactionId: "2", expiresDate: NOW + 31 * DAY, signedDate: NOW }));
    expect(saved.get("apple:1")?.currentPeriodEnd).toEqual(new Date(NOW + 31 * DAY));
    await recordAppleTransaction(record({ expiresDate: NOW - 1000, signedDate: NOW }));
    expect(status()).toBe("expired");
  });
});

describe("Stripe webhook", () => {
  it("saves the subscription as it is now, not as an old event described it", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test");
    vi.stubEnv("STRIPE_PRICE_MONTHLY", "price_m");
    const sub = (status: string) => ({
      id: "sub_1",
      status,
      customer: "cus_1",
      cancel_at_period_end: false,
      metadata: { userId: "u1" },
      items: { data: [{ price: { id: "price_m" }, current_period_end: Math.floor(NOW / 1000) + 1000 }] },
    });
    const asked = vi.fn(async () => new Response(JSON.stringify(sub("canceled"))));
    vi.stubGlobal("fetch", asked);
    const body = JSON.stringify({ type: "customer.subscription.updated", data: { object: sub("active") } });
    const t = Math.floor(Date.now() / 1000);
    const v1 = crypto.createHmac("sha256", "whsec_test").update(`${t}.${body}`).digest("hex");
    const send = (signature: string) =>
      stripeWebhook(new Request("https://x.test/", { method: "POST", body, headers: { "stripe-signature": signature } }));

    expect((await send(`t=${t},v1=${"0".repeat(64)}`)).status).toBe(400);
    expect(asked).not.toHaveBeenCalled();
    expect((await send(`t=${t},v1=${v1}`)).status).toBe(200);
    expect(asked).toHaveBeenCalledWith("https://api.stripe.com/v1/subscriptions/sub_1", expect.anything());
    expect(saved.get("stripe:sub_1")?.status).toBe("canceled");
  });
});

describe("uploaded files", () => {
  const ours = "https://ab12cd.public.blob.vercel-storage.com";

  it("are only ones in this app's own store and the class's own folder", () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_Ab12Cd_secret");
    expect(isUploadedMaterial(`${ours}/materials/c1/book-Xy.pdf`, "c1")).toBe(true);
    for (const url of [
      "https://other.public.blob.vercel-storage.com/materials/c1/book.pdf",
      `${ours}:8443/materials/c1/book.pdf`,
      `${ours}/materials/c2/book.pdf`,
      `${ours}/materials/c1/../c2/book.pdf`,
      `${ours}/materials/c1/..%2fc2/book.pdf`,
      `${ours}/lectures/c1/a.mp3`,
      `http://ab12cd.public.blob.vercel-storage.com/materials/c1/book.pdf`,
      "not a link",
    ]) {
      expect(isUploadedMaterial(url, "c1"), url).toBe(false);
    }
    expect(isOwnBlob(`${ours}/lectures/c1/a.mp3`)).toBe(true);
    expect(isOwnBlob("https://other.public.blob.vercel-storage.com/lectures/c1/a.mp3")).toBe(false);
  });

  it("still work when the store can't be read from the token", () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    expect(isUploadedMaterial(`${ours}/materials/c1/book-Xy.pdf`, "c1")).toBe(true);
    expect(isUploadedMaterial("https://example.com/materials/c1/book.pdf", "c1")).toBe(false);
  });
});

describe("Schoology files", () => {
  const client = () => new SchoologyClient({ consumerKey: "k", consumerSecret: "s", domain: "https://app.schoology.com" });
  const api = "https://api.schoology.com/v1/file/1";

  it("never come from an address inside a private network", async () => {
    const asked = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://127.0.0.1/x" } }));
    vi.stubGlobal("fetch", asked);
    await expect(downloadSchoologyFile(client(), api)).rejects.toThrow("public website");
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("are read whole up to the limit, and no further", async () => {
    vi.stubGlobal("fetch", async () => new Response("hello"));
    expect((await downloadSchoologyFile(client(), api)).toString()).toBe("hello");
    let sent = 0;
    const endless = new ReadableStream({ pull: (c) => (sent++, c.enqueue(new Uint8Array(1024 * 1024))) });
    vi.stubGlobal("fetch", async () => new Response(endless));
    await expect(downloadSchoologyFile(client(), api)).rejects.toThrow("too large");
    expect(sent).toBeLessThan(30);
  });
});

describe("isPublicAddress", () => {
  it("refuses IPv6 addresses that carry a private IPv4 one", () => {
    for (const a of ["::1", "::7f00:1", "::ffff:7f00:1", "::ffff:0:7f00:1", "64:ff9b:1::7f00:1", "2002:7f00:1::", "2001::1", "fec0::1"]) {
      expect(isPublicAddress(a), a).toBe(false);
    }
    for (const a of ["8.8.8.8", "::ffff:808:808", "2606:4700::1", "2001:4860:4860::8888", "2a00:1450::1"]) {
      expect(isPublicAddress(a), a).toBe(true);
    }
  });
});
