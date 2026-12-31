import { CalendarIcon } from "@/components/icons";
import { ConnectSteps } from "@/components/connect/ConnectSteps";
import { ConnectVideo } from "@/components/connect/ConnectVideo";
import { FeedConnect } from "@/components/connect/FeedConnect";
import type { FeedProvider } from "@/lib/lms/providers";

/** The second way to connect: a card that opens to the calendar link form and its steps. */
export function CalendarLinkOption({
  provider,
  providerName,
  title,
  description,
  steps,
  video = false,
}: {
  provider: FeedProvider;
  providerName: string;
  title: string;
  description: string;
  steps: React.ReactNode[];
  /** Whether this LMS's how-to video shows the calendar link (Canvas's shows the access token). */
  video?: boolean;
}) {
  return (
    <details className="card card-pad group">
      <summary className="flex cursor-pointer list-none items-start gap-3">
        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-surface-2 text-ink-soft">
          <CalendarIcon className="h-[18px] w-[18px]" />
        </span>
        <span className="pt-0.5">
          <span className="block text-[15px] font-semibold text-ink">{title}</span>
          <span className="mt-0.5 block text-sm text-ink-soft">{description}</span>
        </span>
      </summary>
      <div className="mt-5 grid gap-6 md:grid-cols-2">
        {/* min-w-0: or a long assignment title in the preview makes the column wider than a phone. */}
        <div className="min-w-0">
          <FeedConnect provider={provider} providerName={providerName} mode="connect" />
        </div>
        <div className="min-w-0">
          {video && <ConnectVideo lms={provider} lmsName={providerName} />}
          <ConnectSteps steps={steps} />
          <p className="mt-3 text-xs leading-relaxed text-ink-faint">
            The link works like a password for your calendar, so it&apos;s encrypted before it&apos;s stored. You can disconnect any time.
          </p>
        </div>
      </div>
    </details>
  );
}
