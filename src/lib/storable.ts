/**
 * What's about to be saved, without the two things the database refuses,
 * either of which fails the whole save: null characters (badly made PDFs,
 * some emails), and half an emoji, left when text is cut at a fixed length
 * in the middle of one. Only plain objects and lists are looked into; dates,
 * numbers and Prisma's own values are passed on as they are.
 */
export function storable<T>(value: T): T {
  if (typeof value === "string") return value.replace(/[\0\p{Surrogate}]/gu, "") as T;
  if (Array.isArray(value)) return value.map(storable) as T;
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, storable(inner)])) as T;
  }
  return value;
}

/** A query's arguments with what it writes made storable. What it looks for is left alone. */
export function storableArgs<T>(args: T): T {
  if (args === null || typeof args !== "object") return args;
  const cleaned = { ...args } as Record<string, unknown>;
  for (const key of ["data", "create", "update"]) if (key in cleaned) cleaned[key] = storable(cleaned[key]);
  return cleaned as T;
}
