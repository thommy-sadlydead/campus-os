"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ClassSuggestion, ScheduleSlot } from "@/lib/record-class";
import { LectureRecorder } from "./LectureRecorder";
import { AudioUpload } from "./AudioUpload";
import { NativeInbox } from "./NativeInbox";
import { keptRecordings } from "./recording-safety";

export interface RecordableClass {
  id: string;
  name: string;
  code: string;
  color: number;
}

const SUGGESTION_LABEL: Record<ClassSuggestion["reason"], string> = {
  "in-session": "in session now",
  "starting-soon": "starting soon",
  "just-ended": "just ended",
};

/**
 * The Record page: pick a class (chosen for you from your schedule when one
 * is meeting now), then record, or upload a recording such as a Voice
 * Memo. When it's saved, you land on that class's Lectures tab, where the
 * transcript and notes appear.
 */
export function RecordLecture({
  classes,
  suggestion,
  defaultTitle,
  slots,
  timezone,
}: {
  classes: RecordableClass[];
  suggestion: ClassSuggestion | null;
  defaultTitle: string;
  /** The weekly schedule, for picking the class of a recording shared into the app. */
  slots: ScheduleSlot[];
  timezone: string;
}) {
  const router = useRouter();
  const [classId, setClassId] = useState<string>(() => {
    // A recording that still has to be added comes first. (There's never one
    // on a fresh page load, so this matches what the server drew.)
    const waiting = keptRecordings().find((r) => classes.some((c) => c.id === r.classId));
    return waiting?.classId ?? suggestion?.classId ?? "";
  });
  const [mode, setMode] = useState<"record" | "upload">("record");
  const [busy, setBusy] = useState(false);

  if (classes.length === 0) {
    return (
      <div className="empty">
        Recordings are saved to a class, and you don&apos;t have any yet.{" "}
        <Link href="/connect" className="font-semibold text-ink underline decoration-border underline-offset-4">
          Connect your classes
        </Link>{" "}
        to bring them in.
      </div>
    );
  }

  const suggested = suggestion && classes.find((c) => c.id === suggestion.classId);
  const onSaved = (savedClassId: string) => router.push(`/classes/${savedClassId}?tab=lectures`);

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <NativeInbox classes={classes} slots={slots} timezone={timezone} />
      <div className="flex flex-col">
        <label htmlFor="record-class" className="field-label">
          Class
        </label>
        <select
          id="record-class"
          value={classId}
          onChange={(e) => setClassId(e.target.value)}
          // A recording brought back after Campus OS closed has no class
          // yet, so the class can still be picked then.
          disabled={busy && !!classId}
          className="field"
        >
          <option value="" disabled>
            Choose a class…
          </option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {suggested && c.id === suggested.id ? ` (${SUGGESTION_LABEL[suggestion.reason]})` : ""}
            </option>
          ))}
        </select>
        {suggested ? (
          <p className="mt-1.5 text-xs leading-relaxed text-ink-faint">
            {classId === suggested.id ? "Picked from your schedule" : "On your schedule"}: {suggested.name} is {SUGGESTION_LABEL[suggestion.reason]}.
          </p>
        ) : (
          <p className="mt-1.5 text-xs leading-relaxed text-ink-faint">
            No class is on your schedule right now. Add meeting times on the Schedule page and Campus OS will pick
            the class for you.
          </p>
        )}
      </div>

      <div className="card card-pad">
        {/* A segmented control: the chosen side is the black pill. */}
        <div className="flex rounded-full border border-border-soft bg-surface p-1" role="tablist" aria-label="Record or upload">
          {(["record", "upload"] as const).map((value) => (
            <button
              key={value}
              role="tab"
              aria-selected={mode === value}
              onClick={() => setMode(value)}
              disabled={busy}
              className={`flex-1 rounded-full px-3 py-2 text-[13px] font-semibold transition-colors duration-200 disabled:opacity-50 ${
                mode === value ? "bg-ink text-surface" : "text-ink-soft hover:text-ink"
              }`}
            >
              {value === "record" ? "Record now" : "Upload"}
            </button>
          ))}
        </div>
        <div className="mt-4">
          {mode === "record" ? (
            <LectureRecorder
              classId={classId || null}
              defaultTitle={defaultTitle}
              onSaved={onSaved}
              onBusyChange={setBusy}
            />
          ) : (
            <AudioUpload classId={classId || null} onSaved={onSaved} />
          )}
        </div>
      </div>
    </div>
  );
}
