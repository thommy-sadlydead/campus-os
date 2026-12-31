// Pure decision rules behind the email -> PendingChange conflict system —
// no Prisma, no Next.js, so it's unit-testable the same way
// priority-engine.ts is (see tests/change-rules.test.ts). The Prisma-backed
// read/write/apply layer lives in src/lib/pending-changes.ts, which is to
// this file what src/lib/workload.ts is to priority-engine.ts.

import { fromZonedTime } from "date-fns-tz";

export type EntityType = "Exam" | "Assignment" | "ScheduleEvent" | "Class";

export const ENTITY_FIELDS: Record<EntityType, string[]> = {
  Exam: ["examAt", "location", "weight", "name"],
  Assignment: ["dueAt", "name", "description", "pointsPossible"],
  ScheduleEvent: ["location"],
  Class: ["professor", "room", "currentGrade"],
};

const DATE_FIELDS = new Set(["examAt", "dueAt"]);
const NUMBER_FIELDS = new Set(["weight", "pointsPossible"]);

export function isDateField(field: string): boolean {
  return DATE_FIELDS.has(field);
}

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether an email's date is just a day, with no time. */
export function isDayOnly(value: string): boolean {
  return DAY_ONLY.test(value.trim());
}

/**
 * The moment an email's date means. "2027-01-20T14:00:00" is 2:00 PM where
 * the student is, never the server's 2:00 PM, and a day with no time ends at
 * 11:59 PM, as in examDateFromName. Null when it isn't an ISO date.
 */
export function parseEmailDate(value: string, tz: string): Date | null {
  const text = value.trim();
  const iso = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(text);
  if (!iso) return null;
  const d = iso[1] ? new Date(text) : fromZonedTime(isDayOnly(text) ? `${text}T23:59:00` : text, tz);
  return isNaN(d.getTime()) ? null : d;
}

/** Canonicalizes a field's text value so date/number formatting differences don't look like real conflicts. */
export function normalizeForCompare(field: string, value: string | null): string {
  if (value == null) return "";
  if (DATE_FIELDS.has(field)) {
    const d = new Date(value);
    return isNaN(d.getTime()) ? value.trim().toLowerCase() : d.toISOString();
  }
  if (NUMBER_FIELDS.has(field)) {
    const n = Number(value);
    return isNaN(n) ? value.trim().toLowerCase() : String(n);
  }
  return value.trim().toLowerCase();
}

export type ChangeOutcome = "same" | "auto-apply" | "conflict";

/**
 * The heart of "email never silently overwrites your schedule": given
 * what's currently on file and what an email proposes, decide whether
 * this is nothing new (same), safe to apply automatically (auto-apply —
 * the field was empty, so there's nothing to conflict with), or a real
 * conflict that must be shown to the student (conflict).
 */
export function decideChangeOutcome(oldValueText: string | null, newValueText: string, field: string): ChangeOutcome {
  if (normalizeForCompare(field, oldValueText) === normalizeForCompare(field, newValueText)) return "same";
  if (oldValueText == null || oldValueText === "") return "auto-apply";
  return "conflict";
}

export function isAllowedField(entityType: EntityType, field: string): boolean {
  return ENTITY_FIELDS[entityType]?.includes(field) ?? false;
}
