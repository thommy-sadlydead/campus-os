"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRightIcon, MicIcon } from "@/components/icons";
import { keptRecordings, onKeptRecordingsChange } from "./recording-safety";

const NONE = [] as const;

/**
 * On every page while a browser recording still has to be added to its class
 * (recording-safety.ts): the student may have opened another page without
 * noticing that it stopped the recording. The Record page shows the recording
 * itself. The app keeps its own recordings and has its own bar
 * (NativeAppBridge).
 */
export function KeptRecordingBar() {
  const pathname = usePathname();
  const kept = useSyncExternalStore(onKeptRecordingsChange, keptRecordings, () => NONE);
  if (kept.length === 0 || pathname === "/record") return null;
  return (
    <div role="status">
      <Link
        href="/record"
        className="mb-5 flex items-center gap-3 rounded-xl2 bg-danger-soft px-4 py-3 text-sm text-danger"
      >
        <MicIcon className="h-[18px] w-[18px] flex-none" />
        <span className="flex-1 font-medium">
          {kept.length === 1
            ? `${kept[0].leftPage ? "Recording stopped. It" : "A recording"} isn't added to your class yet.`
            : `${kept.length} recordings aren't added to your classes yet.`}{" "}
          Add {kept.length === 1 ? "it" : "them"} before you close Campus OS.
        </span>
        <ChevronRightIcon className="h-4 w-4 flex-none" />
      </Link>
    </div>
  );
}
