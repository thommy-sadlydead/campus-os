import "server-only";
import { prisma } from "@/lib/prisma";
import { ASSISTANT_NOTE_SOURCE, STUDY_GUIDES_SECTION_NAME, savedNoteBody, savedNoteTitle, type SavedNote } from "@/lib/study-guides";

export type { SavedNote };

// Saves what the study assistant wrote (a study guide, or any answer the
// student saves) as a note in the class's Notes tab, marked as the
// assistant's (Note.source), in its own "Study guides" section so it's
// apart from the student's own notes. Rules in src/lib/study-guides.ts.

// A long study guide is ~60,000 characters; anything past this isn't one.
const MAX_NOTE_CHARS = 100_000;

/**
 * The section saved guides go in: whichever section already holds one (so
 * the student can rename it), else one named "Study guides", else a new
 * one at the top of the Notes tab.
 */
async function studyGuidesSectionId(classId: string): Promise<string> {
  const existing = await prisma.note.findFirst({
    where: { source: ASSISTANT_NOTE_SOURCE, section: { classId } },
    select: { sectionId: true },
    orderBy: { createdAt: "desc" },
  });
  if (existing) return existing.sectionId;
  const named = await prisma.noteSection.findFirst({ where: { classId, name: STUDY_GUIDES_SECTION_NAME } });
  if (named) return named.id;
  const first = await prisma.noteSection.aggregate({ where: { classId }, _min: { order: true } });
  const section = await prisma.noteSection.create({
    data: { classId, name: STUDY_GUIDES_SECTION_NAME, order: (first._min.order ?? 1) - 1 },
  });
  return section.id;
}

/**
 * Saves `answer` at the top of the class's study guides. Returns null when
 * the class isn't this student's (the class id can come from the browser,
 * or from the assistant's lookups) or there's nothing to save. Throws if
 * the database does; callers catch it, and refresh the class's page
 * themselves (a study guide is saved where revalidatePath isn't allowed).
 */
export async function saveAssistantNote(
  userId: string,
  classId: string,
  answer: string,
  options: { fallbackTitle: string; now: Date; tz: string }
): Promise<SavedNote | null> {
  const owned = await prisma.class.findFirst({ where: { id: classId, userId }, select: { id: true } });
  if (!owned) return null;
  const body = savedNoteBody(answer).slice(0, MAX_NOTE_CHARS);
  if (!body) return null;
  const sectionId = await studyGuidesSectionId(classId);
  const first = await prisma.note.aggregate({ where: { sectionId }, _min: { order: true } });
  const created = await prisma.note.create({
    data: {
      sectionId,
      source: ASSISTANT_NOTE_SOURCE,
      title: savedNoteTitle(body, options.fallbackTitle, options.now, options.tz),
      bodyMarkdown: body,
      order: (first._min.order ?? 1) - 1,
    },
    select: { id: true, title: true },
  });
  return { ...created, classId };
}

/** The same, for a study guide the student asked for: never throws, since the answer matters more than the copy. */
export async function saveStudyGuide(userId: string, classId: string, answer: string, tz: string): Promise<SavedNote | null> {
  try {
    return await saveAssistantNote(userId, classId, answer, { fallbackTitle: "Study guide", now: new Date(), tz });
  } catch (err) {
    console.error("Saving a study guide to Notes failed:", err);
    return null;
  }
}
