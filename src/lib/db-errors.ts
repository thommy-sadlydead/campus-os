// When a query has a wrong value in it (a date that isn't one, say),
// Prisma's error repeats the whole query, a student's own text included, and
// errors end up in the server's log. src/lib/prisma.ts passes every error
// through here in production. Only that kind repeats the query; the others
// name columns.

/** The same error, keeping only its last paragraph: which value was wrong, and why. */
export function withoutQueryText(err: unknown): unknown {
  if (!(err instanceof Error) || err.name !== "PrismaClientValidationError") return err;
  const full = err.message;
  const lines = (err.stack ?? "").split("\n"); // Read first: it can be put together from the message when asked for.
  const reason = full.trim().split(/\n\s*\n/).at(-1) ?? "";
  // Some have no such paragraph; then the end of the query would be left.
  err.message = /^(Argument|Invalid value|Unknown|Unable|Please|The `)/.test(reason) ? reason : "The query had a wrong value in it.";
  // Where it happened: only the lines at the very end, since the message could have some like them.
  const from = lines.findLastIndex((line) => !/^\s+at /.test(line)) + 1;
  err.stack = [`${err.name}: ${err.message}`, ...lines.slice(from)].join("\n");
  return err;
}
