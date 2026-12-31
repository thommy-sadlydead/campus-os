import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isPaused, MINIMUM_AGE } from "@/lib/age-range";
import { isAppRequest } from "@/lib/billing-server";
import { logoutAction } from "@/app/login/actions";
import { DeleteAccountForm } from "@/components/account/AccountForms";
import { ManageBillingButton } from "@/components/billing/BillingButtons";
import { StopReminders } from "@/components/StopReminders";
import { AuthCard } from "@/components/ui/AuthCard";

export const metadata: Metadata = { title: "Account paused · Campus OS" };

const LINK = "font-medium text-ink underline decoration-border underline-offset-2 hover:decoration-ink";

// Where requireUser sends an account whose age range is under 13. Everything
// else is off for it, so this page has all that's left: why, Support, a way
// out of a subscription, deleting the account, and logging out.
export default async function PausedPage() {
  const user = await requireUser({ allowWithoutAccess: true, allowPaused: true });
  if (!isPaused(user)) redirect("/dashboard");

  const [subscriptions, inApp] = await Promise.all([
    prisma.subscription.findMany({
      where: { userId: user.id, status: { in: ["active", "past_due"] } },
      select: { source: true },
    }),
    isAppRequest(),
  ]);
  const website = subscriptions.some((sub) => sub.source === "stripe");
  const apple = subscriptions.some((sub) => sub.source === "apple");

  return (
    <AuthCard
      title="Your account is paused"
      footer={
        <form action={logoutAction} className="mt-6 text-center">
          <button className="btn btn-ghost btn-sm">Log out</button>
        </form>
      }
    >
      <StopReminders />
      <div className="mt-4 flex flex-col gap-3 text-sm leading-relaxed text-ink-soft">
        <p>
          You need to be at least {MINIMUM_AGE} to use Campus OS, and the age range Apple shared with the app is
          younger than that.
        </p>
        <p>
          While it&apos;s paused, Campus OS doesn&apos;t sync your classes, read your email, use AI, or share anything
          with apps you connected. Nothing has been deleted.
        </p>
        <p>
          Is this a mistake? You or a parent can reach us from{" "}
          <Link href="/support" className={LINK}>
            Support
          </Link>
          .
        </p>
        <p className="break-words text-xs text-ink-faint">Signed in as {user.email}</p>
      </div>

      {(website || apple) && (
        <div className="mt-6 border-t border-border-soft pt-5 text-sm leading-relaxed text-ink-soft">
          <h2 className="font-medium text-ink">Your subscription is still on</h2>
          {website && (
            <div className="mt-1.5">
              {inApp ? (
                <p>Cancel it on the Campus OS website, or delete your account below.</p>
              ) : (
                <>
                  <p className="mb-3">Cancel it here, or delete your account below.</p>
                  <ManageBillingButton />
                </>
              )}
            </div>
          )}
          {apple && (
            <p className="mt-3">
              Apple bills the one bought in the app, so cancel it there: on an iPhone or iPad, Settings → your name →
              Subscriptions; on a Mac, the App Store → your name → Account Settings → Subscriptions.
            </p>
          )}
        </div>
      )}

      <div className="mt-6 border-t border-border-soft pt-5">
        <h2 className="text-sm font-medium text-ink">Delete your account</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
          Permanently deletes your account and everything in it. This can&apos;t be undone.
        </p>
        <DeleteAccountForm />
      </div>
    </AuthCard>
  );
}
