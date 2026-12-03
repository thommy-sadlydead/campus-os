// Study guides (and other answers) the study assistant saves to a class's
// Notes tab. Pure rules here, tested in tests/study-guides.test.ts; the
// saving itself is in src/lib/study-guides-server.ts.

import { formatInTimeZone } from "date-fns-tz";
import { CUT_OFF_NOTE } from "@/lib/study-agent/text";

/**
 * Note.source (see the comment above the model in prisma/schema.prisma):
 * null for the student's own notes and lecture notes, "ASSISTANT" for a
 * note the study assistant wrote.
 */
export type NoteSource = "ASSISTANT";
export const ASSISTANT_NOTE_SOURCE: NoteSource = "ASSISTANT";

/** A note the assistant's answer was saved as. */
export interface SavedNote {
  id: string;
  title: string;
  classId: string;
}

/** The section saved guides go in, unless the student renamed it (study-guides-server.ts finds it by what's in it). */
export const STUDY_GUIDES_SECTION_NAME = "Study guides";

const MAX_TITLE_CHARS = 100;

/**
 * Whether a request asks for a study guide, which is saved to Notes on its
 * own: the "Make a study guide" quick action, or a question that says
 * "study guide". Anything else can still be saved with "Save to Notes".
 */
export function isStudyGuideRequest(input: { quickAction?: string | null; question?: string | null }): boolean {
  if (input.quickAction === "study-guide") return true;
  return /\bstudy[\s-]?guides?\b/i.test(input.question ?? "");
}

/**
 * A title for the saved note: the answer's first heading ("## Quiz 4 study
 * guide"), else `fallback` with today's date ("Study guide · Dec 3").
 */
export function savedNoteTitle(answer: string, fallback: string, now: Date, tz: string): string {
  for (const line of answer.split("\n")) {
    const heading = /^\s{0,3}#{1,3}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!heading) continue;
    const text = heading[1].replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim();
    if (text) return text.length > MAX_TITLE_CHARS ? `${text.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…` : text;
  }
  return `${fallback} · ${formatInTimeZone(now, tz, "MMM d")}`;
}

/** The note's text: the answer without the "this got cut off" line, which only makes sense in the conversation. */
export function savedNoteBody(answer: string): string {
  const trimmed = answer.trim();
  return (trimmed.endsWith(CUT_OFF_NOTE.trim()) ? trimmed.slice(0, -CUT_OFF_NOTE.trim().length) : trimmed).trim();
}
