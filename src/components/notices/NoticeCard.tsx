"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { acknowledgeNoticeAction } from "@/app/account/notice-actions";
import { AlertIcon } from "@/components/icons";

export function NoticeCard({
  id,
  title,
  body,
  applies,
  link,
}: {
  id: string;
  title: string;
  body: string;
  applies: string | null;
  link?: { href: string; label: string };
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // The action refreshes the page's frame, which takes this card away.
  const gotIt = () =>
    startTransition(async () => {
      try {
        setError((await acknowledgeNoticeAction(id)).error ?? null);
      } catch (e) {
        // A redirect (logged out meanwhile) arrives as a throw too.
        unstable_rethrow(e);
        setError("Couldn't reach Campus OS. Check your connection and try again.");
      }
    });

  return (
    <section aria-labelledby={`notice-${id}`} className="card card-pad mb-5">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-surface-2 text-ink-soft">
          <AlertIcon className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`notice-${id}`} className="pt-0.5 text-[15px] font-semibold leading-snug text-ink">
            {title}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            {applies && <strong className="font-semibold text-ink">{applies} </strong>}
            {body}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={gotIt} disabled={pending} className="btn btn-primary btn-sm">
              {pending ? "Saving…" : "Got it"}
            </button>
            {link && (
              <Link href={link.href} className="btn btn-ghost btn-sm">
                {link.label}
              </Link>
            )}
          </div>
          {error && (
            <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
