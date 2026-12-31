import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadCanvasFile, fetchActiveCourses, type CanvasFile } from "../src/lib/canvas";
import { isUploadedLectureAudio } from "../src/lib/lecture-notes";
import { fetchPublicResponse, isPublicAddress } from "../src/lib/lms/safe-fetch";

// A server on this machine. LMS_ALLOW_LOCAL_URLS lets the tests that need an
// answer reach it; without that it stands for anything that isn't public.
const seen: { url: string; authorization: string | undefined }[] = [];
let port = 0;
const server = http.createServer((req, res) => {
  seen.push({ url: req.url ?? "", authorization: req.headers.authorization });
  if (req.url === "/same") return res.writeHead(302, { location: "/file" }).end();
  if (req.url === "/other-site") return res.writeHead(302, { location: `http://127.0.0.1:${port}/file` }).end();
  if (req.url === "/private") return res.writeHead(302, { location: "http://10.0.0.1/file" }).end();
  if (req.url === "/token-only") return res.writeHead(req.headers.authorization === "Bearer t" ? 200 : 401).end("file text");
  if (req.url === "/error") return res.writeHead(403, { link: '<https://x.example/2>; rel="next"' }).end('{"errors":[]}');
  if (req.url === "/big") return res.end("x".repeat(5000));
  res.end(req.url?.startsWith("/api/") ? "[]" : "file text");
});

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, done));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => void server.close());
beforeEach(() => void (seen.length = 0));
afterEach(() => vi.unstubAllEnvs());

const options = { maxBytes: 1000, timeoutMs: 5000, headers: { Authorization: "Bearer t" } };
const file = (url: string) => ({ id: 1, display_name: "a.txt", size: 10, url, updated_at: "" }) as CanvasFile;

describe("Canvas requests only reach public addresses", () => {
  it("refuses an API address or a file link that isn't public, without calling it", async () => {
    await expect(fetchActiveCourses({ baseUrl: `https://127.0.0.1:${port}`, token: "t" })).rejects.toMatchObject({ code: "not-public" });
    await expect(fetchActiveCourses({ baseUrl: `https://localhost:${port}`, token: "t" })).rejects.toMatchObject({ code: "not-public" });
    await expect(downloadCanvasFile({ baseUrl: `https://127.0.0.1:${port}`, token: "t" }, file(`https://127.0.0.1:${port}/file`))).rejects.toThrow("Couldn't download");
    await expect(downloadCanvasFile({ baseUrl: `https://127.0.0.1:${port}`, token: "t" }, file(`https://[::ffff:127.0.0.1]:${port}/file`))).rejects.toThrow("Couldn't download");
    await expect(downloadCanvasFile({ baseUrl: `https://127.0.0.1:${port}`, token: "t" }, file(`http://127.0.0.1:${port}/file`))).rejects.toThrow("Couldn't download");
    expect(seen).toEqual([]);
  });

  it("knows an IPv4 address written as IPv6", () => {
    expect(isPublicAddress("::ffff:7f00:1")).toBe(false);
    expect(isPublicAddress("::ffff:a9fe:a9fe")).toBe(false);
  });
});

describe("fetchPublicResponse", () => {
  beforeEach(() => vi.stubEnv("LMS_ALLOW_LOCAL_URLS", "1"));

  it("sends the token on, but not to another site a redirect leads to", async () => {
    expect(await (await fetchPublicResponse(`http://localhost:${port}/same`, options)).text()).toBe("file text");
    expect(seen.map((s) => s.authorization)).toEqual(["Bearer t", "Bearer t"]);
    seen.length = 0;
    await fetchPublicResponse(`http://localhost:${port}/other-site`, options);
    expect(seen.map((s) => s.authorization)).toEqual(["Bearer t", undefined]);
  });

  it("checks where a redirect leads", async () => {
    await expect(fetchPublicResponse(`http://localhost:${port}/private`, options)).rejects.toMatchObject({ name: "SafeFetchError" });
  });

  it("returns an error answer with its headers, and stops at the size limit", async () => {
    const res = await fetchPublicResponse(`http://localhost:${port}/error`, options);
    expect([res.status, res.headers.get("link")]).toEqual([403, '<https://x.example/2>; rel="next"']);
    await expect(fetchPublicResponse(`http://localhost:${port}/big`, options)).rejects.toMatchObject({ code: "too-large" });
  });
});

describe("downloadCanvasFile", () => {
  beforeEach(() => vi.stubEnv("LMS_ALLOW_LOCAL_URLS", "1"));
  const cfg = () => ({ baseUrl: `http://localhost:${port}/`, token: "t" });

  it("signs in to download from the student's own Canvas", async () => {
    expect((await downloadCanvasFile(cfg(), file(`http://localhost:${port}/token-only`))).toString()).toBe("file text");
  });

  it("never sends the token to a file link on another address", async () => {
    await downloadCanvasFile(cfg(), file(`http://127.0.0.1:${port}/file`));
    await downloadCanvasFile(cfg(), file(`http://localhost:${port}/other-site`));
    expect(seen.map((s) => s.authorization)).toEqual([undefined, "Bearer t", undefined]);
  });
});

describe("isUploadedLectureAudio", () => {
  const store = "https://abc123.public.blob.vercel-storage.com";
  it("accepts only audio in this class's folder of the app's storage", () => {
    expect(isUploadedLectureAudio(`${store}/lectures/class1/lecture-Xy12.webm`, "class1")).toBe(true);
    for (const url of [
      `${store}/lectures/class2/lecture-Xy12.webm`,
      `${store}/lectures/class1/../class2/lecture-Xy12.webm`,
      `${store}/lectures/class1/..%2fclass2/lecture-Xy12.webm`,
      `${store}/lectures/class1/..%5Cclass2/lecture-Xy12.webm`,
      `${store}/materials/class1/book.pdf`,
      "https://example.com/lectures/class1/a.mp3",
      "https://public.blob.vercel-storage.com.example.com/lectures/class1/a.mp3",
      `http://abc123.public.blob.vercel-storage.com/lectures/class1/a.mp3`,
      "not a link",
    ]) {
      expect(isUploadedLectureAudio(url, "class1"), url).toBe(false);
    }
  });
});
