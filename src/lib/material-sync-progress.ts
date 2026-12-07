// What the Course materials panel shows for each class
// (CourseSyncProgress.status in materials-sync.ts): the class's
// MaterialSyncState status (PENDING, DISCOVERING, DOWNLOADING, READY,
// PARTIAL, FAILED), or NOT_FETCHED when it has no state row at all. That's
// a class a later sync brought in: only connecting and "Go fetch
// materials" queue classes, so nothing will scan it until the student
// presses the button. It used to show as PENDING ("Queued"), and the panel
// polled it every few seconds for as long as the page stayed open.
// NOT_FETCHED is never stored. Pure, so the client panel and the server
// share it (materials-sync.ts itself is server-only).

export const NOT_FETCHED = "NOT_FETCHED";

const SETTLED = new Set(["READY", "PARTIAL", "FAILED", NOT_FETCHED]);

/** Nothing more happens to this class until "Go fetch materials", so the panel stops polling for it. */
export function isSettled(status: string): boolean {
  return SETTLED.has(status);
}
