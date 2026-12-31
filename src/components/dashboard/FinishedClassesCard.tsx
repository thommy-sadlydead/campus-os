"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { hideClassesAction } from "@/app/classes/[id]/actions";
import { KEEP_FINISHED_COOKIE, keepClasses } from "@/lib/finished-classes";

/**
 * Asks, once, whether to hide the classes Canvas says are finished, so last
 * term's work doesn't sit on Today. Nothing is deleted either way.
 */
export function FinishedClassesCard({ classes }: { classes: { id: string; name: string }[] }) {
  const [pending, startTransition] = useTransition();
  const [kept, setKept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const statusRef = useRef<HTMLParagraphElement>(null);

  // The pressed button is gone with the card, so keyboard focus moves to the message.
  useEffect(() => {
    if (status) statusRef.current?.focus();
  }, [status]);

  function hide() {
    setError(null);
    startTransition(async () => {
      try {
        const problem = (await hideClassesAction(classes.map((c) => c.id)))?.error;
        if (problem) setError(problem);
        else setStatus("Hidden. You can bring a class back at the bottom of Classes.");
      } catch (e) {
        // A redirect (logged out meanwhile) arrives as a throw too.
        unstable_rethrow(e);
        setError("Couldn't hide them. Check your connection and try again.");
      }
    });
  }

  function keep() {
    const current = document.cookie.match(new RegExp(`(?:^|; )${KEEP_FINISHED_COOKIE}=([^;]*)`))?.[1];
    const value = keepClasses(current, classes.map((c) => c.id));
    document.cookie = `${KEEP_FINISHED_COOKIE}=${value}; path=/; max-age=${365 * 24 * 60 * 60}; samesite=lax`;
    setKept(true);
    setStatus("Kept. You can still hide a class from its own page.");
  }

  const one = classes.length === 1;
  return (
    <>
      {classes.length > 0 && !kept && (
        <section className="card card-pad" aria-labelledby="finished-classes">
          <h2 id="finished-classes" className="text-[15px] font-semibold leading-snug text-ink">
            {one ? "Canvas says a class is finished" : `Canvas says ${classes.length} classes are finished`}
          </h2>
          <ul className="mt-2 text-sm leading-relaxed text-ink [overflow-wrap:anywhere]">
            {classes.map((c) => (
              <li key={c.id}>{c.name}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            Hide {one ? "it" : "them"} from Today, Schedule and your class list? Nothing is deleted.
          </p>
          {error && (
            <p role="alert" className="mt-2 text-[13px] text-danger">
              {error}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={hide} disabled={pending} className="btn btn-secondary min-h-[44px]">
              {pending ? "Hiding…" : one ? "Hide it" : "Hide them"}
            </button>
            <button type="button" onClick={keep} disabled={pending} className="btn btn-secondary min-h-[44px]">
              {one ? "Keep it" : "Keep them"}
            </button>
          </div>
        </section>
      )}
      {/* Always here, so a screen reader announces the change. */}
      <p ref={statusRef} role="status" tabIndex={-1} className={status ? "px-1 text-[13px] text-ink-soft outline-none" : "sr-only"}>
        {status}
      </p>
    </>
  );
}

/** Today when every class is hidden: not the new-student welcome. */
export function AllHiddenCard({ count }: { count: number }) {
  return (
    <section className="card card-pad mx-auto max-w-xl">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">All your classes are hidden</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        {count === 1 ? "Your class is" : `All ${count} are`} still saved. New classes show up here after a sync.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href="/classes" className="btn btn-primary min-h-[44px]">
          Go to Classes
        </Link>
        <Link href="/connect" className="btn btn-secondary min-h-[44px]">
          Sync or connect
        </Link>
      </div>
    </section>
  );
}
