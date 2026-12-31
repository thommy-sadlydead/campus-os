import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The buttons call server actions, which need Next.js.
vi.mock("@/app/subscribe/actions", () => ({ openBillingPortalAction: vi.fn() }));
vi.mock("@/app/account/actions", () => ({ redeemFreeAccessCodeAction: vi.fn() }));

import { accessFor, websiteSubscriptionFor, type SubscriptionLike } from "@/lib/billing";
import { PlanSection } from "@/components/billing/PlanSection";

const NOW = new Date("2026-12-30T17:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const sub = (over: Partial<SubscriptionLike> = {}): SubscriptionLike => ({
  source: "stripe",
  plan: "monthly",
  status: "active",
  currentPeriodEnd: new Date(NOW.getTime() + 10 * DAY),
  cancelAtPeriodEnd: false,
  ...over,
});

function planCard(subscriptions: SubscriptionLike[], { code = false, inApp = false } = {}) {
  const access = accessFor({ trialEndsAt: new Date("2026-10-01"), freeAccessAt: code ? NOW : null, subscriptions }, NOW);
  return renderToStaticMarkup(
    createElement(PlanSection, {
      access,
      websiteSubscription: websiteSubscriptionFor(subscriptions),
      now: NOW,
      inApp,
      timezone: "America/New_York",
      justSubscribed: false,
    })
  );
}
const buttons = (html: string) => html.split("Manage billing</button>").length - 1;

describe("Plan card with a website subscription", () => {
  it("shows Manage billing once for an ordinary subscriber", () => {
    const html = planCard([sub()]);
    expect(buttons(html)).toBe(1);
    expect(html).not.toContain("still on");
  });

  it("keeps Manage billing after a free-access code, and says it still charges", () => {
    const html = planCard([sub()], { code: true });
    expect(html).toContain("Free access");
    expect(html).toContain("still on");
    expect(html).toContain("charged again on Jan 9, 2027");
    expect(buttons(html)).toBe(1);
  });

  it("keeps it next to an App Store subscription that runs longer", () => {
    const html = planCard([sub(), sub({ source: "apple", currentPeriodEnd: new Date(NOW.getTime() + 300 * DAY) })]);
    expect(html).toContain("the App Store");
    expect(buttons(html)).toBe(1);
  });

  it("keeps it when a failed payment has outlasted the paid period", () => {
    const html = planCard([sub({ status: "past_due", currentPeriodEnd: new Date(NOW.getTime() - DAY) })]);
    expect(html).toContain("Trial ended");
    expect(html).toContain("may be charged again");
    expect(buttons(html)).toBe(1);
  });

  it("doesn't warn of another charge once it's canceled", () => {
    const html = planCard([sub({ cancelAtPeriodEnd: true })], { code: true });
    expect(html).toContain("won&#x27;t be charged again");
    expect(html).not.toContain("still on");
  });

  it("doesn't promise that while a failed payment is still being tried", () => {
    const html = planCard([sub({ cancelAtPeriodEnd: true, status: "past_due" })], { code: true });
    expect(html).not.toContain("won&#x27;t be charged");
    expect(buttons(html)).toBe(1);
  });

  it("shows nothing extra without one, or after it ended", () => {
    for (const subs of [[], [sub({ status: "canceled" })], [sub({ source: "apple" })]]) {
      expect(planCard(subs, { code: true })).not.toContain("website subscription");
    }
  });

  it("never offers Stripe's page inside the app", () => {
    const html = planCard([sub()], { code: true, inApp: true });
    expect(buttons(html)).toBe(0);
    expect(html).toContain("on the Campus OS website");
  });
});

describe("websiteSubscriptionFor", () => {
  it("picks the one that will charge again over a canceled one", () => {
    const ending = sub({ cancelAtPeriodEnd: true, currentPeriodEnd: new Date(NOW.getTime() + 300 * DAY) });
    const renewing = sub();
    expect(websiteSubscriptionFor([ending, renewing])).toBe(renewing);
  });
});
