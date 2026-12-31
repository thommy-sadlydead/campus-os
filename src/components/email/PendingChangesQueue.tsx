import { resolvePendingChangeAction } from "@/app/email/actions";
import { AlertIcon } from "@/components/icons";
import { formatInTimeZone } from "date-fns-tz";
import { isDateField, parseEmailDate } from "@/lib/change-rules";

export interface PendingChangeRow {
  id: string;
  entityType: string;
  entityId: string | null;
  field: string;
  oldValueText: string | null;
  newValueText: string | null;
  reason: string | null;
  className: string | null;
  /** The exam or assignment it's about. */
  recordName: string | null;
  sourceSubject: string | null;
  /** The real address, because anyone can write any name on an email. */
  sourceAddress: string | null;
  sourceGmailId: string | null;
}

function formatValue(field: string, value: string | null, tz: string): string {
  if (!value) return "(nothing on file)";
  // Read the same way as when it's saved, so the time shown is the time saved.
  const at = isDateField(field) ? parseEmailDate(value, tz) : null;
  if (at) return formatInTimeZone(at, tz, "EEE, MMM d, h:mm a");
  return value;
}

const FIELD_LABEL: Record<string, string> = {
  examAt: "exam date/time",
  dueAt: "due date",
  location: "location",
  weight: "grade weight",
  name: "name",
  description: "description",
  pointsPossible: "points possible",
  professor: "professor",
  room: "room",
  currentGrade: "current grade",
};

export function PendingChangesQueue({ changes, timeZone }: { changes: PendingChangeRow[]; timeZone: string }) {
  if (changes.length === 0) return null;

  return (
    <section className="card mb-8 overflow-hidden">
      <header className="flex items-start gap-3 border-b border-border-soft bg-warn-soft px-4 py-4 sm:px-5">
        <AlertIcon className="mt-0.5 h-5 w-5 flex-none text-warn" />
        <div>
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            Needs your decision
            <span className="badge bg-surface tabular-nums text-warn">{changes.length}</span>
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-soft">
            Email never changes your schedule on its own. Check who sent each one before you use it.
          </p>
        </div>
      </header>
      <ul className="divide-y divide-border-soft">
        {changes.map((c) => {
          const emailLink = c.sourceGmailId ? (
            <a
              href={`https://mail.google.com/mail/u/0/#all/${c.sourceGmailId}`}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-accent-ink underline underline-offset-2"
            >
              an email
            </a>
          ) : (
            "an email"
          );
          const isNewRecord = c.entityId === null;
          return (
            <li key={c.id} className="px-4 py-4 sm:px-5">
              {isNewRecord ? (
                <p className="text-sm leading-relaxed text-ink-soft">
                  {c.className && <span className="font-semibold text-ink">{c.className}: </span>}
                  {c.reason} {emailLink} proposed: <span className="font-semibold text-ink">{formatValue(c.field, c.newValueText, timeZone)}</span>.
                </p>
              ) : (
                <p className="text-sm leading-relaxed text-ink-soft">
                  {c.className && <span className="font-semibold text-ink">{c.className}: </span>}
                  {c.oldValueText ? "Your" : "There's no"} {FIELD_LABEL[c.field] ?? c.field}
                  {!c.oldValueText && " on file"}
                  {c.recordName && (
                    <>
                      {" "}
                      for <span className="font-semibold text-ink">{c.recordName}</span>
                    </>
                  )}
                  {c.oldValueText && (
                    <>
                      {" "}
                      says <span className="font-semibold text-ink">{formatValue(c.field, c.oldValueText, timeZone)}</span>
                    </>
                  )}
                  , but {emailLink} says{" "}
                  <span className="font-semibold text-ink">{formatValue(c.field, c.newValueText, timeZone)}</span>. {c.oldValueText ? "Which should I use?" : "Add it?"}
                </p>
              )}
              {c.sourceAddress && <p className="mt-1 break-all text-[13px] text-ink-soft">Sent by {c.sourceAddress}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <form action={resolvePendingChangeAction.bind(null, c.id, "accept")}>
                  <button className="btn btn-primary btn-sm">
                    {c.oldValueText ? "Use the email's version" : "Add it"}
                  </button>
                </form>
                <form action={resolvePendingChangeAction.bind(null, c.id, "reject")}>
                  <button className="btn btn-secondary btn-sm">
                    {c.oldValueText ? "Keep what I have" : "Ignore"}
                  </button>
                </form>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
