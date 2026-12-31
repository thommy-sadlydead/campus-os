"use client";

import { useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { whatShouldIDoRightNowAction, type WhatNowResult } from "@/app/dashboard/actions";
import { SparkIcon } from "@/components/icons";

/** One button under Today's headline; the pick opens below it. */
export function WhatNowPanel() {
  const [result, setResult] = useState<WhatNowResult | null>(null);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  // Until the AI's wording arrives. Not part of the transition, which would hold the plain reason back.
  const [rewording, setRewording] = useState(false);

  function ask() {
    setFailed(false);
    startTransition(async () => {
      try {
        const next = await whatShouldIDoRightNowAction();
        setResult(next);
        setAiMessage(null);
        if (!next.found) return;
        setRewording(true);
        // React's own promise from the server has a then() that returns
        // nothing, hence Promise.resolve. A connection lost halfway rejects
        // here; the plain reason stays.
        Promise.resolve(next.aiMessage)
          .then(setAiMessage, () => {})
          .finally(() => setRewording(false));
      } catch (err) {
        unstable_rethrow(err);
        setFailed(true);
      }
    });
  }

  return (
    <section>
      <button
        onClick={ask}
        disabled={pending || rewording}
        className="btn btn-primary w-full sm:w-auto"
      >
        <SparkIcon className="h-4 w-4" />
        {pending || rewording ? "Thinking…" : "What should I do now?"}
      </button>

      {failed && (
        <p role="alert" className="mt-2 text-sm text-danger">
          That didn&apos;t work. Check your connection and try again.
        </p>
      )}

      {result && (
        <div className="card mt-3 px-4 py-3.5">
          {!result.found ? (
            <p className="text-sm text-ink-soft">Nothing actionable on your list right now — you're caught up.</p>
          ) : (
            <>
              <p className="text-base font-semibold leading-snug text-ink">{result.title}</p>
              <p className="mt-0.5 text-[13px] text-ink-faint">{result.className}</p>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">{aiMessage ?? result.reason}</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
