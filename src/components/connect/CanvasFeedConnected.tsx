import type { LmsConnection } from "@prisma/client";
import { AppShell } from "@/components/AppShell";
import { BackToConnect } from "@/components/connect/BackToConnect";
import { FeedConnect } from "@/components/connect/FeedConnect";
import { SyncButton } from "@/components/connect/SyncButton";
import { SyncReportCard } from "@/components/connect/SyncReportCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { CardHeader } from "@/components/ui/CardHeader";
import { CalendarIcon, LayersIcon } from "@/components/icons";
import { parseReport } from "@/lib/lms/report";
import { formatPastMoment } from "@/lib/time";
import { disconnectLmsAction, syncLmsAction } from "@/app/connect/actions";

/** The Canvas page for a student connected by calendar link. `tokenCard` is the form for moving to an access token. */
export function CanvasFeedConnected({
  user,
  connection,
  tokenCard,
}: {
  user: { name: string | null; email: string; timezone: string };
  connection: LmsConnection;
  tokenCard: React.ReactNode;
}) {
  return (
    <AppShell active="/connect" userName={user.name ?? user.email}>
      <BackToConnect />
      <PageHeader
        title="Canvas"
        description={
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="dot bg-ok" />
            <span className="min-w-0 break-words">
              Connected by calendar link to {connection.baseUrl.replace(/^https?:\/\//, "")}
            </span>
          </span>
        }
        actions={
          <>
            <SyncButton
              action={syncLmsAction.bind(null, "canvas")}
              lastSyncedLabel={
                connection.lastSyncedAt ? `Last synced ${formatPastMoment(connection.lastSyncedAt, new Date(), user.timezone)}` : "Never synced yet"
              }
            />
            <form action={disconnectLmsAction.bind(null, "canvas")}>
              <button className="btn btn-ghost btn-sm hover:bg-danger-soft hover:text-danger">Disconnect</button>
            </form>
          </>
        }
      />
      <div className="flex flex-col gap-6">
        <SyncReportCard
          report={parseReport(connection.lastSyncReport)}
          lmsName="Canvas"
          tz={user.timezone}
          footnote="Your calendar link brings in due dates, directions and exams. It doesn't have grades, what you've turned in or course files, so check work off here as you finish it."
        />
        <div className="card card-pad">
          <CardHeader
            icon={<CalendarIcon className="h-[18px] w-[18px]" />}
            title="Classes from your calendar"
            description="Rename a class, or leave one out (it's hidden, not deleted, and comes back if you include it again)."
          />
          <FeedConnect provider="canvas" providerName="Canvas" mode="edit" />
        </div>
        <details className="card card-pad">
          <summary className="flex cursor-pointer list-none items-start gap-3">
            <span className="flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-surface-2 text-ink-soft">
              <LayersIcon className="h-[18px] w-[18px]" />
            </span>
            <span className="pt-0.5">
              <span className="block text-[15px] font-semibold text-ink">Get course files too, with an access token</span>
              <span className="mt-0.5 block text-sm text-ink-soft">
                If your school lets you make one, it also brings in what you&apos;ve turned in. It takes over from your calendar
                link, and your classes stay as they are.
              </span>
            </span>
          </summary>
          {tokenCard}
        </details>
      </div>
    </AppShell>
  );
}
