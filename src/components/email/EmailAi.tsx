"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { setEmailAiSortingAction } from "@/app/email/actions";
import { MailIcon } from "@/components/icons";

/** Saves the choice; the page then shows it. `error` is what went wrong, or null. */
function useEmailAiChoice() {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function choose(allow: boolean) {
    setError(null);
    startTransition(async () => {
      try {
        setError((await setEmailAiSortingAction(allow)).error ?? null);
      } catch (e) {
        unstable_rethrow(e);
        setError("That didn't save. Check your connection and try again.");
      }
    });
  }
  return { pending, error, choose };
}

/** Asked once, on Today and the Email page (emailAiChoice in src/lib/ai-consent.ts). */
export function EmailAiAsk() {
  const { pending, error, choose } = useEmailAiChoice();
  return (
    <section aria-labelledby="email-ai-title" className="card card-pad mb-6">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-surface-2 text-ink-soft">
          <MailIcon className="h-[18px] w-[18px]" />
        </span>
        <h2 id="email-ai-title" className="text-base font-semibold text-ink">
          Let AI sort your email?
        </h2>
      </div>
      <div className="mt-3 flex flex-col gap-2 text-sm leading-relaxed text-ink-soft">
        <p>
          To find school messages, Campus OS sends Anthropic (Claude) the sender, subject and text of each new message in
          your Gmail inbox, <strong className="text-ink">including personal ones</strong>. When you turned on AI features,
          we only said &ldquo;your school emails&rdquo;, so we&apos;re asking again.
        </p>
        <p>
          Nothing more is sent unless you say yes. If you say no, simple rules on our side sort your email instead: they
          miss more, and won&apos;t spot changed dates. Your other AI features stay on either way. See the{" "}
          <Link href="/privacy" className="font-medium text-ink underline decoration-border underline-offset-2 hover:decoration-ink">
            privacy policy
          </Link>
          .
        </p>
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={() => choose(true)} disabled={pending} className="btn btn-secondary min-h-[44px]">
          Yes, use AI
        </button>
        <button type="button" onClick={() => choose(false)} disabled={pending} className="btn btn-secondary min-h-[44px]">
          No, sort without AI
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/** On the Email page: how the inbox is sorted now, and the switch. */
export function EmailAiStatus({ allowed }: { allowed: boolean }) {
  const { pending, error, choose } = useEmailAiChoice();
  return (
    <div className="mb-3 text-[13px] leading-relaxed text-ink-soft">
      <p>
        {allowed
          ? "Sorted by AI: Anthropic (Claude) gets each new inbox message, including personal ones."
          : "Sorted without AI. Turning it on sends Anthropic (Claude) each new inbox message, including personal ones."}{" "}
        <button
          type="button"
          onClick={() => choose(!allowed)}
          disabled={pending}
          className="font-medium text-ink underline decoration-border underline-offset-2 hover:decoration-ink"
        >
          {pending ? "Saving…" : allowed ? "Sort without AI" : "Sort with AI"}
        </button>
      </p>
      {error && (
        <p role="alert" className="mt-1 text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
