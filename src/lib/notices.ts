// Notices about changes students have to know about before they apply: a new
// price, or an important change to the terms or privacy policy. The terms
// promise both ("you'll be told before it applies to you", "important
// changes are announced in the app"). Every page shows one until the
// student presses "Got it", which is kept with the date (NoticeSeen).
// Pure; tested in tests/notices.test.ts.
//
// To announce something, add it to NOTICES and deploy. Rules:
// - Say what changes, when, and what the student can do about it. For a
//   price: the old and new price, and how to cancel.
// - Announce it well before `appliesOn`. A student who doesn't open Campus
//   OS in between won't see it, so a price change also needs an email.
// - Never change a published notice's id, or remove one that still matters.
// - The iPhone app shows these too, so never link to a way to pay.

export interface Notice {
  /** Stored when a student presses "Got it": never reuse or change it. */
  id: string;
  /** When it was published. Accounts made later already joined under the change, so they don't see it. */
  announcedAt: string;
  /** The day it takes effect, "2027-02-01". Left out when it already applies. */
  appliesOn?: string;
  /** "subscribers": only students with a paid plan now, for a price change. */
  audience: "everyone" | "subscribers";
  title: string;
  body: string;
  /** A page in Campus OS with the details. */
  link?: { href: "/terms" | "/privacy" | "/support" | "/account#plan"; label: string };
}

export const NOTICES: Notice[] = [];

export interface NoticeReader {
  createdAt: Date;
  subscribed: boolean;
  /** Ids of the notices they've pressed "Got it" on. */
  seen: string[];
}

/** The notice to show now: the oldest one that's for this student and that they haven't dismissed. */
export function nextNotice(notices: Notice[], reader: NoticeReader, now: Date): Notice | null {
  const waiting = notices.filter((n) => {
    const announced = new Date(n.announcedAt);
    return (
      announced <= now &&
      reader.createdAt < announced &&
      (n.audience === "everyone" || reader.subscribed) &&
      !reader.seen.includes(n.id)
    );
  });
  return waiting.sort((a, b) => Date.parse(a.announcedAt) - Date.parse(b.announcedAt))[0] ?? null;
}

/** "Starts February 1, 2027.", or "Started …" once the day has come where the student is. */
export function appliesLabel(notice: Notice, today: string): string | null {
  if (!notice.appliesOn) return null;
  const date = new Date(`${notice.appliesOn}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  return `${today < notice.appliesOn ? "Starts" : "Started"} ${date}.`;
}
