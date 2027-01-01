import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";

// Each check here keeps one way in closed. They're short and easy to drop
// while changing something else, so every one has a test that fails
// without it. No database: rows live in `db`.
type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const fake = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  cookies: new Map<string, { value: string; options?: Record<string, unknown> }>(),
  headers: {} as Record<string, string>,
  later: [] as (() => unknown)[],
}));

/** Enough of Prisma for the code under test: equals, null, gt, gte and lt. */
function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    const has = row[key] ?? null;
    if (want instanceof Date || want === null || typeof want !== "object") return has === want;
    const { gt, gte, lt, equals } = want as { gt?: Date; gte?: Date; lt?: Date; equals?: string };
    if (equals !== undefined) return String(has).toLowerCase() === equals.toLowerCase();
    return (!gt || (has as Date) > gt) && (!gte || (has as Date) >= gte) && (!lt || (has as Date) < lt);
  });
}

vi.mock("@/lib/prisma", () => {
  const table = (name: string) => {
    const rows = () => (fake.db[name] ??= []);
    const add = (data: Row) => {
      const given = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)); // as Prisma does
      const row = { id: `${name}-${rows().length + 1}`, createdAt: new Date(), ...given };
      rows().push(row);
      return row;
    };
    const find = async ({ where }: { where: Where }) => {
      const row = rows().find((r) => matches(r, where));
      return row ? { ...row } : null; // a copy, as from a real database
    };
    return {
      findUnique: find,
      findFirst: find,
      findMany: async ({ where }: { where?: Where } = {}) => rows().filter((r) => matches(r, where)),
      count: async ({ where }: { where?: Where } = {}) => rows().filter((r) => matches(r, where)).length,
      create: async ({ data }: { data: Row }) => add(data),
      createMany: async ({ data }: { data: Row[] }) => data.map(add),
      update: async ({ where, data }: { where: Where; data: Row }) => Object.assign(rows().find((r) => matches(r, where)) ?? {}, data),
      updateMany: async ({ where, data }: { where: Where; data: Row }) => {
        const hit = rows().filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
      deleteMany: async ({ where }: { where?: Where } = {}) => {
        fake.db[name] = rows().filter((r) => !matches(r, where));
        return { count: 0 };
      },
    };
  };
  const tables = new Map<string, ReturnType<typeof table>>();
  return {
    prisma: new Proxy({}, {
      get: (_, name: string) => tables.get(name) ?? tables.set(name, table(name)).get(name),
    }),
  };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(fake.headers),
  cookies: async () => ({
    get: (name: string) => fake.cookies.get(name),
    set: (name: string, value: string, options: Record<string, unknown>) => void fake.cookies.set(name, { value, options }),
    delete: (name: string) => void fake.cookies.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`goes to ${to}`);
  },
}));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (work: () => unknown) => void fake.later.push(work) }));
vi.mock("@/lib/billing-server", async (original) => ({
  ...(await original<object>()),
  paymentsEnabled: () => false,
  getAccess: async () => ({ kind: "basic" }),
}));
vi.mock("@/lib/lms/safe-fetch", async (original) => {
  const real = await original<typeof import("../src/lib/lms/safe-fetch")>();
  return { ...real, fetchPublic: vi.fn(real.fetchPublic) };
});

const { createSession, getCurrentUser, hashPassword, hashToken } = await import("../src/lib/auth");
const { assertPublicHost, fetchPublic } = await import("../src/lib/lms/safe-fetch");
const { readUploadedMaterial } = await import("../src/lib/uploaded-file");
const { exchangeCode, oauthOrigin, refreshTokens, verifyAccessToken } = await import("../src/lib/oauth/oauth-server");
const { pkceChallenge } = await import("../src/lib/oauth/oauth");
const { resetLinkOrigin } = await import("../src/lib/password-reset-server");
const { redeemPairingCode } = await import("../src/lib/lms/extension-auth");
const { loginAction, registerAction } = await import("../src/app/login/actions");
const { RATE_LIMITS } = await import("../src/lib/rate-limit");
const { verifyAppleJws } = await import("../src/lib/apple-iap");
const { runStudyAgent } = await import("../src/lib/study-agent/agent");
const transcribed = await import("../src/app/api/lecture-audio/transcribed/route");

const MINUTE = 60_000;
const soon = () => new Date(Date.now() + 5 * MINUTE);
const ago = () => new Date(Date.now() - MINUTE);

beforeEach(() => {
  Object.assign(fake, { db: {}, cookies: new Map(), headers: {}, later: [] });
  vi.stubEnv("AUTH_SECRET", "only-for-this-test");
  vi.stubEnv("APP_URL", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(Math, "random").mockReturnValue(0.5); // no clean-up of old rows, which runs one time in fifty
  vi.mocked(fetchPublic).mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("signing in", () => {
  it("keeps the cookie from scripts, and sends it only over https on the live site", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await createSession("sam");
    expect([...fake.cookies.values()][0].options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });
  });

  it("ends when it runs out", async () => {
    fake.cookies.set("campusos_session", { value: "key" });
    fake.db.session = [{ id: "s", tokenHash: hashToken("key"), expiresAt: soon(), user: { id: "sam" } }];
    expect(await getCurrentUser()).toEqual({ id: "sam" });
    fake.db.session[0].expiresAt = ago();
    expect(await getCurrentUser()).toBeNull();
  });

  const logIn = (password: string, next = "") => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ email: "sam@example.edu", password, next })) form.set(k, v);
    return loginAction(undefined, form);
  };

  it("refuses the right password too after too many wrong ones, for the address or the network", async () => {
    fake.headers = { "x-forwarded-for": "192.0.2.7" };
    fake.db.user = [{ id: "sam", email: "sam@example.edu", passwordHash: await hashPassword("right-password") }];
    const used = (key: string, n: number) => (fake.db.rateLimitEvent = Array.from({ length: n }, (_, i) => ({ id: `e${i}`, key, createdAt: new Date() })));
    for (const [key, { limit }] of [["login-email:sam@example.edu", RATE_LIMITS.loginEmail], ["login-ip:192.0.2.7", RATE_LIMITS.loginIp]] as const) {
      used(key, limit - 1);
      await expect(logIn("right-password"), key).rejects.toThrow("goes to /dashboard");
      used(key, limit);
      expect((await logIn("right-password"))?.error, key).toMatch("Too many failed attempts");
    }
  });

  it("goes only to a page of ours afterwards", async () => {
    fake.db.user = [{ id: "sam", email: "sam@example.edu", passwordHash: await hashPassword("right-password") }];
    await expect(logIn("right-password", "/schedule")).rejects.toThrow("goes to /schedule");
    for (const next of ["https://example.com", "//example.com", "/\\example.com"]) {
      await expect(logIn("right-password", next), next).rejects.toThrow("goes to /dashboard");
    }
  });

  it("goes only to a page of ours after signing up too", async () => {
    vi.stubEnv("SIGNUP_INVITE_CODE", "code");
    const signUp = (email: string, next: string) => {
      const form = new FormData();
      const password = "quiet-otter-lantern-42";
      for (const [k, v] of Object.entries({ email, password, confirmPassword: password, inviteCode: "code", next })) form.set(k, v);
      return registerAction(undefined, form);
    };
    await expect(signUp("a@example.edu", "/schedule")).rejects.toThrow("goes to /schedule");
    await expect(signUp("b@example.edu", "https://example.com")).rejects.toThrow(/goes to \/(welcome\?new=1|dashboard)$/);
    await expect(signUp("c@example.edu", "//example.com")).rejects.toThrow(/goes to \/(welcome\?new=1|dashboard)$/);
  });

  it("limits sign-ups from one network", async () => {
    vi.stubEnv("SIGNUP_INVITE_CODE", "code");
    fake.headers = { "x-forwarded-for": "192.0.2.7" };
    fake.db.rateLimitEvent = Array.from({ length: RATE_LIMITS.register.limit }, (_, i) => ({ id: `e${i}`, key: "register-ip:192.0.2.7", createdAt: new Date() }));
    expect((await registerAction(undefined, new FormData()))?.error).toMatch("Too many sign-up attempts");
  });
});

describe("our own address", () => {
  it("never comes from the request on the live site, in reset links or for connected apps", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RESEND_API_KEY", "key");
    vi.stubEnv("EMAIL_FROM", "Campus OS <hello@example.edu>");
    fake.headers = { host: "someone-else.example" };
    expect(await resetLinkOrigin()).toBeNull();
    expect(await oauthOrigin()).toBeNull();
    vi.stubEnv("APP_URL", "https://ours.example/");
    expect(await resetLinkOrigin()).toBe("https://ours.example"); // so the null above wasn't "email isn't set up"
  });
});

describe("addresses a student gives", () => {
  it("must be https and public", async () => {
    await expect(assertPublicHost("https://93.184.215.14")).resolves.toBeUndefined();
    await expect(assertPublicHost("http://93.184.215.14")).rejects.toMatchObject({ code: "insecure" });
    for (const host of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "[::1]", "[::ffff:127.0.0.1]"]) {
      await expect(assertPublicHost(`https://${host}`), host).rejects.toMatchObject({ code: "not-public" });
    }
  });

  it("can't be local on the live site, whatever the testing switch says", async () => {
    vi.stubEnv("LMS_ALLOW_LOCAL_URLS", "1");
    await expect(assertPublicHost("http://127.0.0.1")).resolves.toBeUndefined();
    vi.stubEnv("NODE_ENV", "production");
    await expect(assertPublicHost("https://127.0.0.1")).rejects.toMatchObject({ code: "not-public" });
  });

  it("aren't followed anywhere else when reading an uploaded file", async () => {
    vi.mocked(fetchPublic).mockResolvedValueOnce({ contentType: "", body: Buffer.alloc(0) });
    await readUploadedMaterial("https://store.example/materials/c1/book.pdf");
    expect(vi.mocked(fetchPublic).mock.calls[0][1]).toMatchObject({ maxRedirects: 0, maxBytes: expect.any(Number) });
  });
});

describe("keys for connected apps", () => {
  const VERIFIER = "v".repeat(50);
  const grant = { id: "g", userId: "sam", clientId: "app", resource: "https://ours.example/mcp", scope: "read", revokedAt: null, lastUsedAt: new Date() };
  const key = (kind: string, over: Row = {}) => ({ id: kind, grantId: "g", kind, tokenHash: hashToken(kind), usedAt: null, expiresAt: soon(), grant, ...over });
  const codeInput = { code: "code", clientId: "app", redirectUri: "https://app.example/back", codeVerifier: VERIFIER, resource: null };
  const invalid = { error: "invalid_grant" };

  beforeEach(() => {
    fake.db.oAuthGrant = [grant];
    fake.db.oAuthToken = [key("access"), key("refresh")];
    fake.db.oAuthCode = [
      { id: "c", grantId: "g", codeHash: hashToken("code"), redirectUri: codeInput.redirectUri, codeChallenge: pkceChallenge(VERIFIER), usedAt: null, expiresAt: soon(), grant },
    ];
  });

  it("come only to the app that asked, at the address it gave, once", async () => {
    for (const wrong of [{ codeVerifier: "w".repeat(50) }, { redirectUri: "https://elsewhere.example" }, { clientId: "other" }]) {
      await expect(exchangeCode({ ...codeInput, ...wrong }), JSON.stringify(wrong)).rejects.toMatchObject(invalid);
    }
    const both = await Promise.allSettled([exchangeCode(codeInput), exchangeCode(codeInput)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("are renewed only by their own app", async () => {
    await expect(refreshTokens({ refreshToken: "refresh", clientId: "other", resource: null })).rejects.toMatchObject(invalid);
    await expect(refreshTokens({ refreshToken: "access", clientId: "app", resource: null })).rejects.toMatchObject(invalid);
    expect(await refreshTokens({ refreshToken: "refresh", clientId: "app", resource: null })).toMatchObject({ scope: "read" });
  });

  it("read data only as an access key, in time, at the address they were made for", async () => {
    expect(await verifyAccessToken("access", grant.resource)).toEqual({ userId: "sam", grantId: "g" });
    expect(await verifyAccessToken("refresh", grant.resource)).toBeNull();
    expect(await verifyAccessToken("access", "https://elsewhere.example/mcp")).toBeNull();
    fake.db.oAuthToken[0].expiresAt = ago();
    expect(await verifyAccessToken("access", grant.resource)).toBeNull();
  });
});

describe("the Chrome extension", () => {
  const pairing = (over: Row = {}) => (fake.db.extensionPairing = [{ id: "p", userId: "sam", codeHash: hashToken("cosp_code"), usedAt: null, expiresAt: soon(), user: { email: "sam@example.edu" }, ...over }]);

  it("is connected by a code that works once, for ten minutes", async () => {
    pairing();
    const both = await Promise.all([redeemPairingCode("cosp_code"), redeemPairingCode("cosp_code")]);
    expect(both.filter(Boolean)).toHaveLength(1);
    pairing({ expiresAt: ago() });
    expect(await redeemPairingCode("cosp_code")).toBeNull();
  });
});

describe("messages and costs", () => {
  it("takes an App Store purchase only when Apple's root signed the chain, not when it's just attached", () => {
    const pem = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures/apple-test-chain", name), "utf8");
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const signedWith = (root: string) => {
      const x5c = ["leaf.pem", "intermediate.pem", root].map((name) => new crypto.X509Certificate(pem(name)).raw.toString("base64"));
      const head = `${encode({ alg: "ES256", x5c })}.${encode({ signedDate: Date.now() })}`;
      return `${head}.${crypto.sign("sha256", Buffer.from(head), { key: pem("leaf.key"), dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
    };
    expect(verifyAppleJws(signedWith("root.pem"), { rootPem: pem("root.pem") })).toBeTruthy();
    // The trusted certificate is in the chain, but it didn't sign the next one.
    expect(() => verifyAppleJws(signedWith("leaf.pem"), { rootPem: pem("leaf.pem") })).toThrow("Broken certificate chain.");
  });

  it("takes 'the transcript is ready' only from someone with our secret", async () => {
    fake.db.lecture = [{ id: "l1", assemblyaiId: "t1" }];
    const tell = (headers: Record<string, string>) =>
      transcribed.POST(new Request("https://ours.example", { method: "POST", headers, body: JSON.stringify({ transcript_id: "t1" }) }));
    expect((await tell({})).status).toBe(401);
    expect((await tell({ "x-campus-os-webhook": "0".repeat(64) })).status).toBe(401);
    expect(fake.later).toHaveLength(0);
    const ours = crypto.createHmac("sha256", "only-for-this-test").update("assemblyai-transcript-webhook").digest("hex");
    expect((await tell({ "x-campus-os-webhook": ours })).status).toBe(200);
    expect(fake.later).toHaveLength(1);
  });

  it("stops the assistant after 8 rounds of lookups", async () => {
    let asked = 0;
    const create = async (params: { tool_choice?: unknown }) => {
      if (++asked > 20) throw new Error("never stops");
      return params.tool_choice
        ? { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] }
        : { stop_reason: "tool_use", content: [{ type: "tool_use", id: `u${asked}`, name: "list_upcoming_work", input: {} }] };
    };
    const client = { beta: { messages: { create } } } as unknown as Anthropic;
    const result = await runStudyAgent("What's due?", { userId: "sam", tz: "America/New_York", now: new Date() }, { client, runTool: async () => "{}", now: () => 0 });
    expect(result).toMatchObject({ answer: "Done." });
    expect(asked).toBe(9);
  });
});
