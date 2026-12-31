"use server";

import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { MATERIALS_WITH_TEXT, loadClassContext } from "@/lib/class-context";
import { runStudyAgent } from "@/lib/study-agent/agent";
import { cleanHistory } from "@/lib/study-agent/text";
import { askClaudeForJson, getAnthropicClient } from "@/lib/anthropic";
import { AI_LIMIT_MESSAGE, allowAiRequest } from "@/lib/rate-limit";
import { takeQuestion } from "@/lib/question-limit-server";
import { AI_CONSENT_MESSAGE, hasAiConsent } from "@/lib/ai-consent";
import { formatDueLabel } from "@/lib/time";
import { featuresFor } from "@/lib/features-server";
import { revalidatePath } from "next/cache";
import { SYLLABUS_HELP_SYSTEM, parseSyllabusHelp } from "@/lib/get-help";
import { REPLY_FAILED, replyLater, type LaterReply } from "@/lib/assistant-reply";
import { isStudyGuideRequest } from "@/lib/study-guides";
import { saveAssistantNote, saveStudyGuide, type SavedNote } from "@/lib/study-guides-server";

export interface ClassAssistantResult {
  answer: string;
  usedAi: boolean;
  /** What the assistant opened to answer (see src/lib/study-agent). */
  sources?: string[];
  /** The question as the assistant got it (a quick action's full wording), for the conversation's next request. */
  asked?: string;
  /** Questions left after this one (src/lib/question-limit.ts). */
  questionsLeft?: number;
  /**
   * Whether the conversation keeps this answer for follow-ups: true for
   * real answers, false for "AI is off", the daily limit and failures.
   */
  remember: boolean;
  /** Set when the answer was saved to the class's Notes (a study guide is, on its own). */
  savedNote?: SavedNote;
  /** The class "Save to Notes" would save this answer to. */
  noteClassId?: string;
}

const QUICK_PROMPTS: Record<string, string> = {
  "summarize-notes": "Summarize my notes for this class in a few short paragraphs, organized by topic.",
  "study-guide": "Make a study guide from my notes and assignments for this class, organized by topic with the most important points first.",
  "quiz-me": "Quiz me on this class's material. Ask 5 questions one at a time based only on my notes, starting with the first one now.",
  "whats-missing": "Based on my notes, assignments, and exams, what am I likely missing or should double check? Be specific and only point out real gaps you can see in the data — don't guess at things not shown here.",
  "whats-due-next": "What is due next for this class?",
  "prepare-exam": "Help me prepare for my next exam in this class — what should I focus on, based on my notes and any exam info on file?",
};

async function requireOwnedClass(classId: string, userId: string) {
  const cls = await prisma.class.findUnique({ where: { id: classId } });
  if (!cls || cls.userId !== userId) throw new Error("Not found.");
  return cls;
}

/**
 * Deterministic answer for "what's due next" — doesn't need AI, and giving
 * it a real answer even without an API key matters (per the "AI features
 * are optional, never block the app" pattern used everywhere else).
 */
async function whatsDueNextDeterministic(classId: string, tz: string): Promise<string> {
  const now = new Date();
  const [nextAssignment, nextExam] = await Promise.all([
    prisma.assignment.findFirst({
      where: { classId, dueAt: { gte: now }, status: { notIn: ["SUBMITTED", "GRADED"] } },
      orderBy: { dueAt: "asc" },
    }),
    prisma.exam.findFirst({ where: { classId, examAt: { gte: now } }, orderBy: { examAt: "asc" } }),
  ]);

  const parts: string[] = [];
  parts.push(
    nextAssignment
      ? `Next assignment: "${nextAssignment.name}" — ${formatDueLabel(nextAssignment.dueAt, now, tz)}.`
      : "No upcoming assignments on file."
  );
  parts.push(
    nextExam ? `Next exam: "${nextExam.name}" — ${formatDueLabel(nextExam.examAt, now, tz)}.` : "No upcoming exams on file."
  );
  return parts.join(" ");
}

/**
 * The class's assistant. The study assistant (src/lib/study-agent), pinned
 * to this one class, looks up what the question needs (the quiz or exam,
 * what it covers, the matching lecture notes and files) before answering.
 * `history` is the conversation so far, kept by the browser (nothing is
 * stored here); it's untrusted, so cleanHistory checks and caps it.
 */
export async function askClassAssistantAction(
  classId: string,
  input: { quickAction?: string; question?: string; history?: unknown }
): Promise<LaterReply<ClassAssistantResult>> {
  const user = await requireUser();
  const cls = await requireOwnedClass(classId, user.id);
  return replyLater(answerInClass(user, cls, input), REPLY_FAILED);
}

/** The answer itself. Runs after the action has ended: see src/lib/assistant-reply.ts. */
async function answerInClass(
  user: Awaited<ReturnType<typeof requireUser>>,
  cls: Awaited<ReturnType<typeof requireOwnedClass>>,
  input: { quickAction?: string; question?: string; history?: unknown }
): Promise<ClassAssistantResult> {
  const classId = cls.id;
  const question = input.quickAction ? QUICK_PROMPTS[input.quickAction] : input.question?.trim();
  if (!question) {
    return { answer: "Ask a question or pick one of the quick actions.", usedAi: false, remember: false };
  }

  // "What's due next?" is fully answerable from real data alone — always
  // compute it deterministically first so it's correct even without an
  // API key, then let the AI phrase it nicely if available.
  if (input.quickAction === "whats-due-next") {
    const deterministic = await whatsDueNextDeterministic(classId, user.timezone);
    return { answer: deterministic, usedAi: false, asked: question, remember: true };
  }

  if (!hasAiConsent(user)) {
    return { answer: AI_CONSENT_MESSAGE, usedAi: false, remember: false };
  }
  const taken = await takeQuestion(user);
  if (!taken.ok) {
    return { answer: taken.message, usedAi: false, remember: false };
  }

  const features = await featuresFor(user);
  const result = await runStudyAgent(question, {
    userId: user.id,
    tz: user.timezone,
    now: new Date(),
    classId,
    className: cls.name,
    tutorMode: features.has("tutor-mode"),
    history: cleanHistory(input.history),
  });

  if (result) {
    // A study guide goes to the class's Notes too, apart from the student's own notes.
    const savedNote = isStudyGuideRequest(input) ? await saveStudyGuide(user.id, classId, result.answer, user.timezone) : null;
    return {
      answer: result.answer,
      usedAi: true,
      sources: result.sources,
      asked: question,
      questionsLeft: taken.left,
      remember: true,
      noteClassId: classId,
      ...(savedNote ? { savedNote } : {}),
    };
  }

  await taken.giveBack();

  // With a key configured, a null answer means the call failed (timeout,
  // overload): say so and suggest a retry. Never fabricate a summary or
  // quiz. Without a key (a local copy), hand back the real data on file
  // instead, so the feature still returns something true.
  if (getAnthropicClient()) {
    return { answer: "The assistant didn't answer just now. Try again in a moment.", usedAi: false, remember: false };
  }
  const ctx = await loadClassContext(classId, user.id, user.timezone);
  if (!ctx.hasAnyContent) {
    return {
      answer:
        "The AI assistant isn't set up on this site, and this class doesn't have any notes, assignments, exams, lectures or materials on file yet.",
      usedAi: false,
      remember: false,
    };
  }
  return {
    remember: false,
    answer: [
      "The AI assistant isn't set up on this site, so here's what's on file for this class:",
      "",
      "Notes:",
      ctx.notesText,
      "",
      "Assignments:",
      ctx.assignmentsText,
      "",
      "Exams:",
      ctx.examsText,
      "",
      "Lecture notes:",
      ctx.lecturesText,
      "",
      "Books & slides:",
      ctx.materialsText,
    ].join("\n"),
    usedAi: false,
  };
}

/**
 * "Save to Notes" under an assistant's answer: saves it in the class's
 * study guides, marked as the assistant's. Used by both the class assistant
 * and Today's (whose answers name the one class they drew on). Everything
 * here comes from the browser, so the class must be the student's and the
 * text is just text (they can write any note they like anyway).
 */
export async function saveAnswerAsNoteAction(
  classId: string,
  input: { question?: string; answer?: string }
): Promise<{ savedNote?: SavedNote; error?: string }> {
  const user = await requireUser();
  const answer = typeof input?.answer === "string" ? input.answer : "";
  const question = typeof input?.question === "string" ? input.question : "";
  try {
    const savedNote = await saveAssistantNote(user.id, String(classId), answer, {
      fallbackTitle: isStudyGuideRequest({ question }) ? "Study guide" : "From the assistant",
      now: new Date(),
      tz: user.timezone,
    });
    if (savedNote) revalidatePath(`/classes/${savedNote.classId}`);
    return savedNote ? { savedNote } : { error: "Couldn't save that to Notes." };
  } catch (err) {
    console.error("Saving an answer to Notes failed:", err);
    return { error: "Couldn't save it just now. Try again in a moment." };
  }
}

export type SyllabusHelpResult = { error?: string; found?: { professorEmail: string | null; officeHours: string | null } };

/**
 * Getting help: reads the class's syllabus for the professor's email and
 * office hours, and fills in whichever of the two isn't set yet.
 */
export async function findHelpInSyllabusAction(classId: string): Promise<SyllabusHelpResult> {
  const user = await requireUser();
  const cls = await requireOwnedClass(classId, user.id);
  if (!hasAiConsent(user)) return { error: AI_CONSENT_MESSAGE };

  const syllabi = await prisma.classMaterial.findMany({
    where: { classId, type: "SYLLABUS", ...MATERIALS_WITH_TEXT },
    orderBy: { createdAt: "desc" },
    take: 2,
  });
  const text = syllabi.map((m) => m.content).join("\n\n").slice(0, 30_000);
  if (!text.trim()) {
    return { error: "There's no syllabus on file for this class. Add it under Resources, or type these in." };
  }
  if (!(await allowAiRequest(user.id))) return { error: AI_LIMIT_MESSAGE };

  const json = await askClaudeForJson<unknown>({ job: "writing", system: SYLLABUS_HELP_SYSTEM, prompt: `Syllabus for ${cls.name}:\n\n${text}`, maxTokens: 300 });
  if (json === null) return { error: "Couldn't read the syllabus just now. Try again in a moment." };
  const found = parseSyllabusHelp(json);
  await prisma.class.update({
    where: { id: classId },
    data: {
      ...(found.professorEmail && !cls.professorEmail ? { professorEmail: found.professorEmail } : {}),
      ...(found.officeHours && !cls.officeHours ? { officeHours: found.officeHours } : {}),
    },
  });
  revalidatePath(`/classes/${classId}`);
  return { found };
}
