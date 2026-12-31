import Link from "next/link";
import { SampleClassesButton } from "@/components/demo/SampleClassesButton";
import { ChevronRightIcon } from "@/components/icons";
import { AllHiddenCard } from "@/components/dashboard/FinishedClassesCard";
import { LMS_PROVIDERS, LMS_PROVIDER_INFO, howToConnect, type LmsProvider } from "@/lib/lms/providers";

const LINK = "font-medium text-ink underline decoration-border underline-offset-2 hover:decoration-ink";

/**
 * Today for an account with no classes. A new student picks their school's
 * site right here instead of on the Connect page first. One who already
 * connected but got no classes (a term that isn't published yet, a sync
 * that failed) is told so and sent to that site's page, which has the last
 * sync's report, instead of being asked to connect all over again. One who
 * hid every class is told that, not welcomed as new.
 */
export function FirstClassesCard({
  connected,
  extensionReady,
  emailOpen,
  pickFeatures,
  demo,
  hiddenCount,
}: {
  connected: LmsProvider[];
  extensionReady: boolean;
  emailOpen: boolean;
  pickFeatures: boolean;
  demo: boolean;
  hiddenCount: number;
}) {
  if (hiddenCount > 0) return <AllHiddenCard count={hiddenCount} />;

  const waiting = connected.length > 0;
  const names = connected.map((p) => LMS_PROVIDER_INFO[p].name).join(" and ");

  return (
    <div className="mx-auto max-w-xl pt-2 sm:pt-6">
      <div className="card card-pad sm:p-8">
        <p className="eyebrow">{waiting ? "No classes yet" : "Welcome to Campus OS"}</p>
        <h1 className="mt-1.5 font-display text-2xl font-semibold text-ink sm:text-[28px]">
          {waiting ? `${names} ${connected.length === 1 ? "is" : "are"} connected, but there are no classes here` : "Where do your professors post assignments?"}
        </h1>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-soft">
          {waiting
            ? "Between terms, your new classes may not be open to students yet. Open the page below to see what the last sync found, and sync again once your classes show up there."
            : "Pick your school's site and follow the steps. Your classes and due dates come in, and this page shows what's due and what to work on next."}
        </p>

        <ul className="mt-6 flex flex-col divide-y divide-border-soft rounded-xl2 border border-border-soft">
          {(waiting ? connected : LMS_PROVIDERS).map((provider) => (
            <li key={provider}>
              <Link href={`/connect/${provider}`} className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-surface-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-ink">{LMS_PROVIDER_INFO[provider].fullName}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-ink-soft">
                    {waiting ? "See the last sync" : howToConnect(provider, extensionReady)}
                  </span>
                </span>
                <ChevronRightIcon className="h-4 w-4 flex-none text-ink-faint" />
              </Link>
            </li>
          ))}
        </ul>

        <p className="mt-4 text-[13px] leading-relaxed text-ink-soft">
          {waiting ? (
            <>
              Does your school use a different site?{" "}
              <Link href="/connect" className={LINK}>
                Connect another one
              </Link>
              .
            </>
          ) : (
            "Campus OS only reads from it. It can't submit, change or delete anything there."
          )}
        </p>

        {!waiting && emailOpen && (
          <p className="mt-3 text-[13px] leading-relaxed text-ink-soft">
            Optional, later: connect your school email to catch due-date and room changes your professors send.
          </p>
        )}
        {pickFeatures && (
          <p className="mt-4 text-sm text-ink-soft">
            <Link href="/welcome?new=1" className={LINK}>
              Pick which features you want
            </Link>{" "}
            so Campus OS shows only what you&apos;ll use.
          </p>
        )}
        {demo && (
          <div className="mt-6 border-t border-border-soft pt-5">
            <p className="mb-3 text-sm text-ink-soft">
              This is the App Store review account. Fill it with made-up classes to try everything without a school login.
            </p>
            <SampleClassesButton label="Add sample classes" />
          </div>
        )}
      </div>
    </div>
  );
}
