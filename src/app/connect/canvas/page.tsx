import { requireUser } from "@/lib/auth";
import { formatPastMoment } from "@/lib/time";
import { prisma } from "@/lib/prisma";
import { AppShell } from "@/components/AppShell";
import { ConnectCanvasForm } from "@/components/connect/ConnectCanvasForm";
import { SyncButton } from "@/components/connect/SyncButton";
import { MaterialSyncPanel } from "@/components/connect/MaterialSyncPanel";
import { ConnectSteps, Ui } from "@/components/connect/ConnectSteps";
import { CalendarLinkOption } from "@/components/connect/CalendarLinkOption";
import { CanvasFeedConnected } from "@/components/connect/CanvasFeedConnected";
import { ConnectVideo } from "@/components/connect/ConnectVideo";
import { SyncReportCard } from "@/components/connect/SyncReportCard";
import {
  continueCanvasMaterialSyncAction,
  disconnectCanvasAction,
  startCanvasMaterialSyncAction,
  syncCanvasAction,
} from "@/app/connect/canvas/actions";
import { PageHeader } from "@/components/ui/PageHeader";
import { CardHeader } from "@/components/ui/CardHeader";
import { getLmsConnection } from "@/lib/lms/connections";
import { parseReport, type SyncReport } from "@/lib/lms/report";
import { AlertIcon, ExternalIcon, LayersIcon, LockIcon } from "@/components/icons";
import { BackToConnect } from "@/components/connect/BackToConnect";
import { RenewCanvasTokenForm } from "@/components/connect/RenewCanvasTokenForm";
import { SettingsRow } from "@/components/ui/SettingsRow";

// continueCanvasMaterialSyncAction (invoked from MaterialSyncPanel) can now
// process a scanned PDF via OCR mid-chunk — several sequential per-page
// Claude vision calls — which can comfortably exceed Vercel's default
// function duration. Matches the same need/pattern as
// src/app/classes/[id]/page.tsx's maxDuration for lecture note generation.
export const maxDuration = 300;

/**
 * Canvas refused the stored token on the last sync. Reports saved before
 * `needsNewToken` existed only carry the message, so that counts too.
 */
function needsNewToken(report: SyncReport | null): boolean {
  return !!report && (report.needsNewToken === true || !!report.error?.startsWith("Canvas stopped accepting your access token"));
}

/** How to make a new token, starting from a link straight to the student's own Canvas settings. */
function NewTokenSteps({ baseUrl }: { baseUrl: string }) {
  return (
    <ConnectSteps
      steps={[
        <>
          <a
            href={`${baseUrl}/profile/settings`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm -mt-1"
          >
            Open your Canvas settings
            <ExternalIcon className="h-3.5 w-3.5" />
          </a>
        </>,
        <>
          Scroll to <Ui>Approved Integrations</Ui>, click <Ui>+ New Access Token</Ui>, name it &quot;Campus OS&quot;, pick
          the latest expiration date Canvas allows, and click <Ui>Generate Token</Ui>.
        </>,
        <>Copy the token (Canvas shows it only once) and paste it here.</>,
      ]}
    />
  );
}

const CALENDAR_STEPS = [
  <>Open Canvas in your web browser (not the app) and go to <Ui>Calendar</Ui>.</>,
  <>
    Click <Ui>Calendar Feed</Ui>, near the bottom of the page.
  </>,
  <>Copy the whole link and paste it here.</>,
];

/** The access token form and how to get one: two cards, or plain inside a card that's already there. */
function TokenSetup({ card = "card card-pad" }: { card?: string }) {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className={card}>
        <CardHeader icon={<LayersIcon className="h-[18px] w-[18px]" />} title="Your Canvas" />
        <ConnectCanvasForm />
      </div>

      <div className={card}>
        <CardHeader title="Get an access token" />
        <ConnectVideo lms="canvas" lmsName="Canvas" />
        <ConnectSteps
          steps={[
            <>Open Canvas in your web browser and go to Account → Settings.</>,
            <>
              Scroll to <Ui>Approved Integrations</Ui> and click <Ui>+ New Access Token</Ui>.
            </>,
            <>
              Give it a purpose like &quot;Campus OS&quot;, pick an expiration date and time (Canvas allows up to 30
              days for students), and click <Ui>Generate Token</Ui>.
            </>,
            <>Copy it now — Canvas only shows it once.</>,
          ]}
        />
        <p className="mt-5 border-t border-border-soft pt-4 text-xs leading-relaxed text-ink-faint">
          Your token is encrypted before it&apos;s stored and is only used to read your courses. When it expires,
          this page asks for a new one: paste it in and your classes stay as they are. You can also delete the
          token in Canvas under Approved Integrations.
        </p>
      </div>
    </div>
  );
}

export default async function CanvasPage() {
  const user = await requireUser();
  const account = await prisma.canvasAccount.findUnique({ where: { userId: user.id } });

  if (!account) {
    const feed = await getLmsConnection(user.id, "canvas");
    if (feed) return <CanvasFeedConnected user={user} connection={feed} tokenCard={<div className="mt-5"><TokenSetup card="" /></div>} />;
    return (
      <AppShell active="/connect" userName={user.name ?? user.email}>
        <BackToConnect />
        <PageHeader
          title="Connect Canvas"
          description="Brings in your courses, assignments with their directions, due dates, what you've turned in, exams, and course files. Campus OS only reads from Canvas; it can't submit, change or delete anything there."
        />

        <div className="flex flex-col gap-6">
          <TokenSetup />
          <CalendarLinkOption
            provider="canvas"
            providerName="Canvas"
            title="Can't make an access token? Use your calendar link"
            description="Some schools don't let students make one. Your calendar link brings in your classes, due dates, directions and exams, but not grades, what you've turned in or course files."
            steps={CALENDAR_STEPS}
          />
        </div>
      </AppShell>
    );
  }

  const report = parseReport(account.lastSyncReport);
  const tokenRejected = needsNewToken(report);

  return (
    <AppShell active="/connect" userName={user.name ?? user.email}>
      <BackToConnect />
      <PageHeader
        title="Canvas"
        description={
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className={`dot ${tokenRejected ? "bg-danger" : "bg-ok"}`} />
            <span className="min-w-0 break-words">
              Connected to {account.baseUrl}
              {tokenRejected && " · needs a new token"}
            </span>
          </span>
        }
        actions={
          <>
            <SyncButton
              // A new token clears "Sync didn't finish" from before it was pasted.
              key={tokenRejected ? "token-rejected" : "token-ok"}
              action={syncCanvasAction}
              lastSyncedLabel={
                account.lastSyncedAt
                  ? `Last synced ${formatPastMoment(account.lastSyncedAt, new Date(), user.timezone)}`
                  : "Never synced yet"
              }
            />
            <form action={disconnectCanvasAction}>
              <button className="btn btn-ghost btn-sm hover:bg-danger-soft hover:text-danger">Disconnect</button>
            </form>
          </>
        }
      />

      {tokenRejected ? (
        // Replaces the failed sync's report: this says what happened and how to fix it in one place.
        <div className="card card-pad mb-6">
          <CardHeader
            icon={<AlertIcon className="h-[18px] w-[18px] text-danger" />}
            title="Canvas needs a new access token"
            description="Your token expired or was deleted, so Canvas stopped letting Campus OS in. Make a new one and paste it here. Your classes, notes and files stay as they are."
          />
          <NewTokenSteps baseUrl={account.baseUrl} />
          <RenewCanvasTokenForm />
          <p className="mt-4 text-xs leading-relaxed text-ink-faint">
            Can&apos;t make a new one? Disconnect above, then connect with your calendar link. Your classes stay as they are.
          </p>
        </div>
      ) : (
        <SyncReportCard report={report} lmsName="Canvas" tz={user.timezone} />
      )}

      <MaterialSyncPanel lmsName="Canvas" start={startCanvasMaterialSyncAction} advance={continueCanvasMaterialSyncAction} />

      {!tokenRejected && (
        <div className="card mt-6 overflow-hidden">
          <SettingsRow icon={<LockIcon className="h-[18px] w-[18px]" />} title="Access token" status="Replace">
            <p className="text-sm leading-relaxed text-ink-soft">
              Canvas tokens stop working on the expiration date picked when they were made. Paste a new one here
              any time; nothing else changes.
            </p>
            <NewTokenSteps baseUrl={account.baseUrl} />
            <RenewCanvasTokenForm />
          </SettingsRow>
        </div>
      )}
    </AppShell>
  );
}
