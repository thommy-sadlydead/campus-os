"use client";

import { useState } from "react";
import { MISSING_TIMES_HIDDEN_COOKIE } from "@/lib/class-times";
import { ScheduleAddForm } from "@/components/schedule/ScheduleAddForm";
import type { MeetingDates } from "@/lib/meetings";

/**
 * Schedule's list of classes that have no meeting time, each a button that
 * opens the add form on that class. "Hide" keeps it away for four months
 * (about a term), for classes that never meet, such as online ones.
 */
export function MissingTimesCard({
  missing,
  noneHaveTimes,
  classes,
  semester,
}: {
  missing: Array<{ id: string; name: string }>;
  noneHaveTimes: boolean;
  classes: Array<{ id: string; name: string; color: number }>;
  semester: MeetingDates | null;
}) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;

  function hide() {
    setHidden(true);
    document.cookie = `${MISSING_TIMES_HIDDEN_COOKIE}=1; path=/; max-age=${120 * 24 * 60 * 60}; samesite=lax`;
  }

  return (
    <section className="card card-pad">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold leading-snug text-ink">
            {noneHaveTimes ? "When do your classes meet?" : "Still no meeting time"}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">Tap a class to add the days and times it meets.</p>
        </div>
        <button type="button" onClick={hide} className="btn btn-ghost btn-sm flex-none">
          Hide
        </button>
      </div>
      <ul className="mt-4 flex flex-wrap gap-2">
        {missing.map((c) => (
          <li key={c.id} className="min-w-0 max-w-full">
            <ScheduleAddForm classes={classes} semester={semester} forClass={c} />
          </li>
        ))}
      </ul>
    </section>
  );
}
