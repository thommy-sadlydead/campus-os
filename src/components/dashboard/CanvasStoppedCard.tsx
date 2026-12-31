import Link from "next/link";
import { AlertIcon } from "@/components/icons";

/** Today's notice that Canvas refused the access token, shown until a working one is pasted. */
export function CanvasStoppedCard() {
  return (
    <section className="card card-pad">
      <div className="flex items-start gap-3">
        <AlertIcon className="mt-0.5 h-[18px] w-[18px] flex-none text-danger" />
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold leading-snug text-ink">Canvas stopped updating</h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            Your access token expired or was turned off, so new work and due dates aren&apos;t coming in.
          </p>
          <Link href="/connect/canvas" className="btn btn-primary btn-sm mt-4">
            Paste a new token
          </Link>
        </div>
      </div>
    </section>
  );
}
