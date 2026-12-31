import Link from "next/link";

/**
 * After a password change or reset, for a student with a calendar link: the
 * link keeps working on purpose (a new one would silently stop the calendar
 * on their phone), so this says so and where to replace it.
 */
export function CalendarLinkNote() {
  return (
    <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-soft">
      Your calendar link still works. If someone else may have it,{" "}
      <Link href="/schedule#calendar-link" className="font-medium text-ink underline underline-offset-4">
        make a new one
      </Link>
      .
    </p>
  );
}
