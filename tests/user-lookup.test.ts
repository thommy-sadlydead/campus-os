import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findMany } } }));

import { findUserByEmail } from "../src/lib/user-lookup";

describe("findUserByEmail", () => {
  beforeEach(() => findMany.mockReset());

  it("finds an account whatever the capitals", async () => {
    findMany.mockResolvedValue([{ id: "1", email: "Jane@school.edu" }]);
    expect((await findUserByEmail("jane@school.edu"))?.id).toBe("1");
  });

  it("prefers the address typed exactly, then the oldest", async () => {
    findMany.mockResolvedValue([{ id: "old", email: "Jane@school.edu" }, { id: "new", email: "jane@school.edu" }]);
    expect((await findUserByEmail("jane@school.edu"))?.id).toBe("new");
    expect((await findUserByEmail("JANE@school.edu"))?.id).toBe("old");
  });

  it("ignores a different address the database's wildcards let through", async () => {
    findMany.mockResolvedValue([{ id: "1", email: "aXb@school.edu" }]);
    expect(await findUserByEmail("a_b@school.edu")).toBeNull();
  });
});
