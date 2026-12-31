import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { COMMON_PASSWORD_HASHES } from "@/lib/common-passwords";
import { COMMON_PASSWORD_MESSAGE, LONG_PASSWORD_MESSAGE, MAX_PASSWORD_BYTES, newPasswordProblem } from "@/lib/password-rules";

const EMAIL = "Sam.Student@school.edu";
const problem = (p: string) => newPasswordProblem(p, EMAIL);

describe("new passwords", () => {
  it.each(["password", "Password1", "12345678", "qwertyuiop", "iloveyou", "aaaaaaaaaaaa", "1212121212"])("refuses %s", (p) =>
    expect(problem(p)).toBe(COMMON_PASSWORD_MESSAGE)
  );

  it.each(["sam.student@school.edu", "sam.student", "CampusOS1", "campus-os-2027"])("refuses the address or our name: %s", (p) =>
    expect(problem(p)).toBe(COMMON_PASSWORD_MESSAGE)
  );

  it.each(["lamp river cactus", "tuba-orbit-fig", "k3Vq!x9Lm2", "samstudentlikestea", "campus oscillator", "ünïcödé wörds"])(
    "takes %s, with no rule about capitals, numbers or signs",
    (p) => expect(problem(p)).toBeNull()
  );

  it("has the whole list", () => expect(COMMON_PASSWORD_HASHES.size).toBeGreaterThan(2990));

  it("refuses what bcrypt would silently cut off, counted in bytes", async () => {
    const longest = "correct horse battery staple ".repeat(3).slice(0, MAX_PASSWORD_BYTES);
    expect(problem(longest)).toBeNull();
    expect(problem(longest + "x")).toBe(LONG_PASSWORD_MESSAGE);
    expect(problem("éàüö".repeat(10))).toBe(LONG_PASSWORD_MESSAGE); // 40 letters, 80 bytes
    // Why: the end doesn't count.
    expect(await bcrypt.compare(longest + "y", await bcrypt.hash(longest + "x", 4))).toBe(true);
  });
});
