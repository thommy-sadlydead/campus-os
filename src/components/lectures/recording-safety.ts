/** A browser recording that didn't get added, kept while Campus OS stays open. */
export interface KeptRecording {
  classId: string;
  file: File;
  title: string;
  /** Why it wasn't added, shown with it. */
  message: string;
  elapsedMs: number;
  /** It stopped because the student opened another page, so nothing has gone wrong and adding it is the first try. */
  leftPage?: boolean;
}

// Kept here rather than in the recorder, which forgets everything when the
// student opens another page or tab of the app. Closing the browser tab still
// loses these, so the browser asks first.
let kept: KeptRecording[] = [];
const listeners = new Set<() => void>();

function warnBeforeClosing(e: Event) {
  e.preventDefault();
  (e as BeforeUnloadEvent).returnValue = "";
}

export function keptRecordings(): readonly KeptRecording[] {
  return kept;
}

/** Calls back whenever a recording is kept or forgotten; returns how to stop. For useSyncExternalStore. */
export function onKeptRecordingsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function keepRecording(recording: KeptRecording): void {
  kept = [...kept.filter((r) => r.file !== recording.file), recording];
  window.addEventListener("beforeunload", warnBeforeClosing);
  listeners.forEach((listener) => listener());
}

export function forgetRecording(file: File): void {
  kept = kept.filter((r) => r.file !== file);
  if (kept.length === 0) window.removeEventListener("beforeunload", warnBeforeClosing);
  listeners.forEach((listener) => listener());
}

const CHECK_TIMEOUT_MS = 3000;

/**
 * The reason a recording made now would be refused, or null. A check that
 * fails or is slow never stops anyone: the lecture won't wait for the Wi-Fi.
 */
export async function whyNotRecord(check: () => Promise<{ error?: string }>): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ error?: string }>((resolve) => {
    timer = setTimeout(() => resolve({}), CHECK_TIMEOUT_MS);
  });
  try {
    return (await Promise.race([check(), timeout])).error ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
