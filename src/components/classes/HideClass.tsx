"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { setClassHiddenAction } from "@/app/classes/[id]/actions";
import { ChevronDownIcon } from "@/components/icons";

// Putting a finished class away: "Hide this class" on the class page, and
// "Hidden classes" with "Bring back" at the bottom of Classes. Hiding asks
// nothing first, since nothing is deleted and one tap undoes it.

/** Hides or brings back a class. Resolves to what went wrong, or null. */
async function setHidden(classId: string, hidden: boolean): Promise<string | null> {
  try {
    return (await setClassHiddenAction(classId, hidden))?.error ?? null;
  } catch (e) {
    // A redirect (logged out meanwhile) arrives as a throw too.
    unstable_rethrow(e);
    return `Couldn't ${hidden ? "hide this class" : "bring this class back"}. Check your connection and try again.`;
  }
}

/** On the class page: at the end of Overview, or at the top when the class is hidden. */
export function HideClassCard({ classId, hidden }: { classId: string; hidden: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle() {
    setError(null);
    startTransition(async () => {
      const problem = await setHidden(classId, !hidden);
      setError(problem);
      // Back to the list, where the class now sits under "Hidden classes".
      if (!problem && !hidden) router.push("/classes");
    });
  }

  return (
    <div className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="text-[15px] font-semibold text-ink">{hidden ? "This class is hidden" : "Finished with this class?"}</h2>
        <p className="mt-0.5 text-[13px] leading-relaxed text-ink-soft">
          {hidden
            ? "It's left out of Today, Schedule and your class list. Everything in it is still here."
            : "Hide it from Today, Schedule and your class list. Nothing is deleted, and you can bring it back."}
        </p>
        {error && (
          <p role="alert" className="mt-2 text-[13px] text-danger">
            {error}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={toggle}
        disabled={pending}
        className={`btn ${hidden ? "btn-primary" : "btn-secondary"} min-h-[44px] flex-none self-start sm:self-auto`}
      >
        {hidden ? (pending ? "Bringing back…" : "Bring back") : pending ? "Hiding…" : "Hide this class"}
      </button>
    </div>
  );
}

/** At the bottom of Classes: the hidden ones, folded away. */
export function HiddenClasses({ classes }: { classes: { id: string; name: string; code: string }[] }) {
  const [pending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const statusRef = useRef<HTMLParagraphElement>(null);

  // The button that was pressed is gone with its row, so keyboard focus moves
  // to the message instead of back to the top of the page.
  useEffect(() => {
    if (status) statusRef.current?.focus();
  }, [status]);

  function bringBack(id: string, name: string) {
    setBusyId(id);
    setError(null);
    setStatus("");
    startTransition(async () => {
      const problem = await setHidden(id, false);
      setError(problem);
      if (!problem) setStatus(`${name} is back in your classes.`);
    });
  }

  return (
    <div className="mt-6">
      {classes.length > 0 && (
        <details className="card group overflow-hidden">
          <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
            <span className="flex-1 text-[15px] font-semibold text-ink">Hidden classes</span>
            <span className="text-[13px] tabular-nums text-ink-soft">{classes.length}</span>
            <ChevronDownIcon className="h-4 w-4 flex-none text-ink-faint transition-transform duration-200 group-open:rotate-180" />
          </summary>
          <ul className="border-t border-border-soft">
            {classes.map((c) => (
              <li key={c.id} className="flex items-center gap-3 border-b border-border-soft px-5 py-2.5 last:border-b-0">
                <Link href={`/classes/${c.id}`} className="min-w-0 flex-1 py-1.5 hover:underline">
                  <span className="block text-sm font-medium text-ink">{c.name}</span>
                  {c.code && <span className="block text-[13px] text-ink-faint">{c.code}</span>}
                </Link>
                <button
                  type="button"
                  onClick={() => bringBack(c.id, c.name)}
                  disabled={pending}
                  aria-label={`Bring back ${c.name}`}
                  className="btn btn-secondary min-h-[44px] flex-none"
                >
                  {pending && busyId === c.id ? "Bringing back…" : "Bring back"}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && (
        <p role="alert" className="mt-3 text-[13px] text-danger">
          {error}
        </p>
      )}
      {/* Always here, so a screen reader announces the change. */}
      <p ref={statusRef} role="status" tabIndex={-1} className={status ? "mt-3 text-[13px] text-ink-soft outline-none" : ""}>
        {status}
      </p>
    </div>
  );
}
