"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { CourseSyncProgress } from "@/lib/materials-sync";
import { isSettled, NOT_FETCHED } from "@/lib/material-sync-progress";
import { CardHeader } from "@/components/ui/CardHeader";
import { FileIcon } from "@/components/icons";

const POLL_INTERVAL_MS = 3000;

const STATUS_LABEL: Record<string, string> = {
  [NOT_FETCHED]: "Not fetched yet",
  PENDING: "Queued",
  DISCOVERING: "Scanning materials…",
  DOWNLOADING: "Importing materials…",
  READY: "Synced",
  PARTIAL: "Partially synced",
  FAILED: "Sync failed",
};

const STATUS_TONE: Record<string, string> = {
  [NOT_FETCHED]: "bg-surface-2 text-ink-faint",
  PENDING: "bg-surface-2 text-ink-soft",
  DISCOVERING: "bg-warn-soft text-warn",
  DOWNLOADING: "bg-warn-soft text-warn",
  READY: "bg-ok-soft text-ok",
  PARTIAL: "bg-warn-soft text-warn",
  FAILED: "bg-danger-soft text-danger",
};

/**
 * Self-contained, like SyncButton — fetches its own status via the LMS's
 * server actions (`start` queues every course, `advance` does one chunk
 * and returns progress) rather than taking server-rendered props, so this
 * can just be dropped onto a Connect page. Polls automatically whenever
 * any course isn't in a terminal state yet: right after a fresh connect
 * (the connect action queues every course before this ever mounts), and
 * also on every later page visit, so a sync interrupted by a closed tab
 * picks back up instead of staying stuck. A class that was never queued
 * (NOT_FETCHED) doesn't keep it polling: it waits for the button.
 */
export function MaterialSyncPanel({
  lmsName,
  start,
  advance,
}: {
  /** "Canvas" */
  lmsName: string;
  start: () => Promise<{ error?: string }>;
  advance: () => Promise<CourseSyncProgress[]>;
}) {
  const [courses, setCourses] = useState<CourseSyncProgress[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout>;

    // Self-scheduling, not setInterval — one tick can take a while (a file
    // download + text extraction), and firing the next tick before the
    // previous one resolves would let ticks overlap and each grab their
    // own course chunk concurrently, uncoordinated. Waiting for one poll
    // to fully resolve before scheduling the next guarantees only one
    // chunk of work is ever in flight. Same pattern as LecturesPanel's
    // lecture-status polling.
    async function pollOnce() {
      let result: CourseSyncProgress[];
      try {
        result = await advance();
      } catch (err) {
        // A single tick can fail transiently (e.g. a momentary database
        // connection hiccup — confirmed live under sustained load) without
        // the underlying sync actually being broken; the next tick's fresh
        // discovery-and-plan picks up exactly where the last one left off
        // either way. Retrying after the normal interval, instead of
        // letting the poll loop die here, is what makes that self-healing
        // actually reach the UI instead of leaving it stuck on "Syncing…"
        // forever with no further progress.
        console.error("Materials sync poll failed, will retry:", err);
        if (cancelled) return;
        timeoutId = setTimeout(pollOnce, POLL_INTERVAL_MS);
        return;
      }
      if (cancelled) return;
      setCourses(result);
      if (result.some((c) => !isSettled(c.status))) {
        timeoutId = setTimeout(pollOnce, POLL_INTERVAL_MS);
      }
    }

    pollOnce();
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
    // `advance` is a Server Action reference, stable for the page's life.
  }, [generation]);

  async function handleStart() {
    setStarting(true);
    setStartError(null);
    try {
      const { error } = await start();
      if (error) {
        setStartError(error);
        return; // nothing was queued, so the list stays as it was
      }
      // Show every course as queued right away. Otherwise the list keeps its
      // old finished statuses (and the button reads "Go fetch materials"
      // again) until the first chunk of work comes back, which looks like
      // the click did nothing.
      setCourses((prev) => prev?.map((c) => ({ ...c, status: "PENDING" })) ?? prev);
      setGeneration((g) => g + 1); // re-enters the effect above, restarting polling
    } finally {
      setStarting(false);
    }
  }

  const polling = courses !== null && courses.some((c) => !isSettled(c.status));

  return (
    <div className="card card-pad">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <CardHeader
          icon={<FileIcon className="h-[18px] w-[18px]" />}
          title="Course materials"
          description={`Automatically finds and imports books, slides, syllabi, and other documents from each course in ${lmsName}.`}
        />
        <button onClick={handleStart} disabled={starting || polling} className="btn btn-secondary flex-none">
          {polling ? "Syncing…" : starting ? "Starting…" : "Go fetch materials"}
        </button>
      </div>

      {startError && (
        <p role="alert" className="mt-4 text-xs text-danger">
          {startError}
        </p>
      )}

      {courses === null ? (
        <p className="mt-4 text-xs text-ink-faint">Checking sync status…</p>
      ) : courses.length === 0 ? (
        <p className="mt-4 text-xs text-ink-faint">No {lmsName} courses to sync yet.</p>
      ) : (
        <ul className="mt-5 flex flex-col divide-y divide-border-soft border-t border-border-soft">
          {courses.map((c) => (
            <li key={c.classId} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-ink">{c.className}</div>

                {(c.status === "PENDING" || c.status === "DISCOVERING" || c.status === "DOWNLOADING") && (
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: c.resourcesFound > 0 ? `${Math.round((c.resourcesDone / c.resourcesFound) * 100)}%` : "8%",
                        backgroundImage: "linear-gradient(90deg, var(--grad-from), var(--grad-to))",
                      }}
                    />
                  </div>
                )}

                {c.resourcesFound > 0 && c.status !== "PENDING" && c.status !== "DISCOVERING" && (
                  <p className="mt-0.5 text-xs text-ink-faint">
                    {c.resourcesDone} / {c.resourcesFound} materials
                    {c.resourcesFailed > 0 && (
                      <>
                        {" · "}
                        <Link href={`/classes/${c.classId}?tab=resources`} className="text-warn underline hover:opacity-80">
                          {c.resourcesFailed} couldn&apos;t be imported
                        </Link>
                      </>
                    )}
                  </p>
                )}

                {(c.status === "FAILED" || c.status === "PARTIAL") && c.errorMessage && (
                  <p className={`mt-0.5 text-xs ${c.status === "FAILED" ? "text-danger" : "text-ink-soft"}`}>{c.errorMessage}</p>
                )}
              </div>
              <span className={`badge flex-none ${STATUS_TONE[c.status] ?? "bg-surface-2 text-ink-soft"}`}>
                {STATUS_LABEL[c.status] ?? c.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
