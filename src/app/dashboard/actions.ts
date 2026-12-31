"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { loadWorkItemsForUser, getAvailableMinutesToday } from "@/lib/workload";
import { whatShouldIDoRightNow, rankWorkItems, computeWorkloadSummary } from "@/lib/priority-engine";
import { assessRisk } from "@/lib/risk-engine";
import { askClaude, getAnthropicClient } from "@/lib/anthropic";
import { AI_LIMIT_MESSAGE, allowAiRequest } from "@/lib/rate-limit";
import { takeQuestion } from "@/lib/question-limit-server";
import { AI_CONSENT_MESSAGE, hasAiConsent } from "@/lib/ai-consent";
import { startOfTzDay } from "@/lib/time";
import { meetingTimeProblem } from "@/lib/meetings";
import { buildCrossAppPrompt } from "@/lib/cross-app-context";
import { runStudyAgent } from "@/lib/study-agent/agent";
import { HISTORY_MAX_QUESTION_CHARS, cleanHistory } from "@/lib/study-agent/text";
import { REPLY_FAILED, replyLater, type LaterReply } from "@/lib/assistant-reply";
import { isStudyGuideRequest } from "@/lib/study-guides";
import { saveStudyGuide, type SavedNote } from "@/lib/study-guides-server";
import { featuresFor } from "@/lib/features-server";
import { addSampleClasses, isDemoAccount } from "@/lib/sample-classes";
import { trialEndFrom } from "@/lib/billing";

/**
 * Marks a work item done, or not done.
 *
 * The page says which one the student meant; the stored value is never just
 * flipped. A page left open can be out of date (an LMS sync, another tab or
 * another phone already marked the work done), and flipping would then undo
 * it. Work that's already the way they want it is left alone, so "Graded"
 * stays "Graded" and a started assignment isn't reset.
 *
 * `done` defaults to true for pages still open from before it existed: on
 * Today, checking off is all they do.
 *
 * Note on `kind: "assignment"`: a bare assignment (no subtasks) has no
 * dedicated "done" state in the schema distinct from the LMS's own
 * SUBMITTED/GRADED — rather than add a parallel, possibly-conflicting
 * notion of "done," checking it off here sets status to SUBMITTED. That
 * means "no longer actionable," same as the LMS reporting it submitted; an
 * LMS sync keeps a mark made here unless the LMS reports otherwise (see
 * src/lib/lms/status.ts). Tasks (subtasks) have their own `completed`
 * boolean and don't share this ambiguity.
 */
export async function toggleWorkItemAction(kind: "assignment" | "task", id: string, done: boolean = true) {
  const user = await requireUser();
  let classId: string;

  // The current state is part of each update's `where`, so a sync that
  // finishes at the same moment isn't overwritten either.
  if (kind === "task") {
    const task = await prisma.task.findUnique({
      where: { id },
      include: { assignment: { include: { class: true } } },
    });
    if (!task || task.assignment.class.userId !== user.id) throw new Error("Not found.");
    classId = task.assignment.classId;
    await prisma.task.updateMany({
      where: { id, completed: !done },
      data: { completed: done, completedAt: done ? new Date() : null },
    });
  } else {
    const assignment = await prisma.assignment.findUnique({
      where: { id },
      include: { class: true },
    });
    if (!assignment || assignment.class.userId !== user.id) throw new Error("Not found.");
    classId = assignment.classId;
    const finished = ["SUBMITTED", "GRADED"];
    await prisma.assignment.updateMany({
      where: { id, status: done ? { notIn: finished } : { in: finished } },
      data: { status: done ? "SUBMITTED" : "NOT_STARTED" },
    });
  }

  revalidatePath("/dashboard");
  revalidatePath("/assignments");
  revalidatePath(`/classes/${classId}`);
}

export type WhatNowResult =
  | { found: false }
  | {
      found: true;
      title: string;
      className: string;
      reason: string;
      /** The reason in the AI's words, which arrives later: null without AI, or when it didn't answer. Never rejects on the server. */
      aiMessage: Promise<string | null>;
    };

/**
 * The pick and its plain reason, at once. The AI's wording is sent as a
 * promise, not awaited: the app runs one Server Action at a time, so
 * waiting for it here kept a check-off made meanwhile from being saved.
 */
export async function whatShouldIDoRightNowAction(): Promise<WhatNowResult> {
  const user = await requireUser();
  const now = new Date();
  const items = await loadWorkItemsForUser(user.id);
  const top = whatShouldIDoRightNow(items, now, user.timezone);
  if (!top) return { found: false };

  return {
    found: true,
    title: top.item.title,
    className: top.item.className,
    reason: top.reason,
    aiMessage: rewordPick(user, top, now).catch((err) => {
      console.error("Rewording the pick failed:", err);
      return null;
    }),
  };
}

/**
 * The AI wording is a polish layer over the deterministic pick: the pick
 * itself never depends on the model being available or working (or on the
 * daily AI limit; past it, the deterministic reason stays).
 */
async function rewordPick(
  user: Awaited<ReturnType<typeof requireUser>>,
  top: NonNullable<ReturnType<typeof whatShouldIDoRightNow>>,
  now: Date
): Promise<string | null> {
  if (!hasAiConsent(user) || !(await allowAiRequest(user.id))) return null;
  const availableMinutes = await getAvailableMinutesToday(user.id, now, user.timezone);
  return askClaude({
    job: "short",
    system:
      "You are a calm, direct academic productivity assistant. Given one recommended task and light context, write 1-2 sentences telling the student what to do right now and why. No fluff, no emoji, no bullet points — plain sentences. Never invent facts (deadlines, minutes, class names) beyond what's given.",
    prompt: `Recommended task: "${top.item.title}" for ${top.item.className}.\nUrgency: ${top.bucket}.\nDeterministic reason: ${top.reason}.\nEstimated time: ${top.item.estimatedMinutes ?? "unknown"} minutes.\n${availableMinutes != null ? `Student has ${availableMinutes} minutes of free time logged today.` : "No free-time data logged today."}`,
    maxTokens: 150,
  });
}

const timeString = z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM.");
const availabilitySchema = z.object({
  start: timeString,
  end: timeString,
  label: z.string().max(60).optional(),
});

function timeStringToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Free time for today. What's wrong comes back as `error`: a thrown one would replace the whole page. */
export async function addAvailabilityBlockAction(formData: FormData): Promise<{ error?: string }> {
  const user = await requireUser();
  const parsed = availabilitySchema.safeParse({
    start: formData.get("start"),
    end: formData.get("end"),
    label: formData.get("label") || undefined,
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return { error: field === "label" ? "Keep the label under 60 characters." : "Add a start and end time." };
  }
  const startMinute = timeStringToMinutes(parsed.data.start);
  const endMinute = timeStringToMinutes(parsed.data.end);
  const problem = meetingTimeProblem({ startMinute, endMinute, startsOn: null, endsOn: null });
  if (problem) return { error: problem };

  const today = startOfTzDay(new Date(), user.timezone);
  await prisma.availabilityBlock.create({
    data: {
      userId: user.id,
      date: today,
      startMinute,
      endMinute,
      label: parsed.data.label,
    },
  });

  revalidatePath("/dashboard");
  revalidatePath("/schedule");
  return {};
}

export interface AskResult {
  answer: string;
  usedAi: boolean;
  /** What the assistant opened to answer (see src/lib/study-agent). */
  sources?: string[];
  /** The question as the assistant got it, for the conversation's next request. */
  asked?: string;
  /** Whether the conversation keeps this answer for follow-ups (not "AI is off", the limit or a failure). */
  remember: boolean;
  /** Set when the answer was saved to a class's Notes (a study guide drawn from one class is, on its own). */
  savedNote?: SavedNote;
  /** The one class the answer drew on, which "Save to Notes" saves to; unset when it drew on several or none. */
  noteClassId?: string;
  /** Questions left after this one (src/lib/question-limit.ts). */
  questionsLeft?: number;
}

/**
 * Free-form cross-class Q&A ("What should I do tonight?", "Help me study
 * for my quiz tomorrow"). The study assistant (src/lib/study-agent) looks
 * up what the question needs across every class (the quiz, what it
 * covers, the lecture notes and files for those topics) before answering.
 * Without an API key the honest fallback is the same real, computed
 * workload summary already on this page, in sentence form, rather than a
 * fabricated conversational answer. `history` is the conversation so far,
 * kept by the browser; it's untrusted, so cleanHistory checks and caps it.
 */
export async function askCrossAppAction(question: string, history?: unknown): Promise<LaterReply<AskResult>> {
  const user = await requireUser();
  return replyLater(answerAcrossClasses(user, question, history), REPLY_FAILED);
}

/** The answer itself. Runs after the action has ended: see src/lib/assistant-reply.ts. */
async function answerAcrossClasses(
  user: Awaited<ReturnType<typeof requireUser>>,
  question: string,
  history: unknown
): Promise<AskResult> {
  const trimmed = question.trim().slice(0, HISTORY_MAX_QUESTION_CHARS);
  if (!trimmed) return { answer: "Ask a question first.", usedAi: false, remember: false };

  const { deterministicSummary } = await buildCrossAppPrompt(user.id, user.timezone);
  if (!hasAiConsent(user)) {
    return { answer: `${AI_CONSENT_MESSAGE} Here's what's on your plate: ${deterministicSummary}`, usedAi: false, remember: false };
  }
  const taken = await takeQuestion(user);
  if (!taken.ok) {
    return { answer: `${taken.message} Here's what's on your plate: ${deterministicSummary}`, usedAi: false, remember: false };
  }
  const features = await featuresFor(user);
  const result = await runStudyAgent(trimmed, {
    userId: user.id,
    tz: user.timezone,
    now: new Date(),
    tutorMode: features.has("tutor-mode"),
    history: cleanHistory(history),
  });

  if (result) {
    // Notes belong to a class, so only an answer drawn from one class can be saved.
    const noteClassId = result.classIds.length === 1 ? result.classIds[0] : undefined;
    const savedNote =
      noteClassId && isStudyGuideRequest({ question: trimmed }) ? await saveStudyGuide(user.id, noteClassId, result.answer, user.timezone) : null;
    return {
      answer: result.answer,
      usedAi: true,
      sources: result.sources,
      asked: trimmed,
      questionsLeft: taken.left,
      remember: true,
      ...(noteClassId ? { noteClassId } : {}),
      ...(savedNote ? { savedNote } : {}),
    };
  }
  await taken.giveBack();
  return {
    answer: getAnthropicClient()
      ? `The assistant didn't answer just now. Try again in a moment. Here's what's on your plate meanwhile: ${deterministicSummary}`
      : `The AI assistant isn't set up on this site. Here's what's on your plate: ${deterministicSummary}`,
    usedAi: false,
    remember: false,
  };
}

export async function removeAvailabilityBlockAction(id: string) {
  const user = await requireUser();
  // Already removed (a second tap, another tab) is what the student wanted.
  await prisma.availabilityBlock.deleteMany({ where: { id, userId: user.id } });
  revalidatePath("/dashboard");
  revalidatePath("/schedule");
}

export interface ExplainRiskResult {
  narrative: string;
  usedAi: boolean;
}

/**
 * On-demand AI polish over the deterministic Behind/At-Risk status
 * (src/lib/risk-engine.ts) — same pattern as whatShouldIDoRightNowAction:
 * the status itself (level, headline, reasons, recommendations) is
 * already computed and shown without any AI call; this just asks the
 * model to turn those facts into 2-3 natural sentences. Recomputes the
 * assessment itself rather than trusting a client-supplied one, and the
 * model is instructed to rephrase only — never to add facts beyond what's
 * already in the deterministic assessment.
 */
export async function explainRiskAction(): Promise<ExplainRiskResult> {
  const user = await requireUser();
  const now = new Date();
  const items = await loadWorkItemsForUser(user.id);
  const availableMinutes = await getAvailableMinutesToday(user.id, now, user.timezone);
  const ranked = rankWorkItems(items, now, user.timezone);
  const summary = computeWorkloadSummary(items, now, user.timezone, availableMinutes);
  const risk = assessRisk(ranked, summary, now, user.timezone);

  const fallback = [risk.headline, ...risk.reasons, ...risk.recommendations].join(" ");
  if (!hasAiConsent(user)) {
    return { narrative: fallback, usedAi: false };
  }
  if (!(await allowAiRequest(user.id))) {
    return { narrative: `${fallback} (${AI_LIMIT_MESSAGE})`, usedAi: false };
  }

  const aiNarrative = await askClaude({
    job: "short",
    system:
      "You are a calm, direct academic productivity assistant. Rewrite the given workload status into 2-3 short, natural sentences a student would actually want to read — plain language, no bullet points, no headers, no emoji. Never invent facts (deadlines, counts, minutes, assignment or class names) beyond what's given here; only rephrase them into flowing prose.",
    prompt: `Status: ${risk.level}\nHeadline: ${risk.headline}\nReasons: ${risk.reasons.join(" | ") || "none"}\nRecommendations: ${risk.recommendations.join(" | ") || "none"}`,
    maxTokens: 200,
  });

  // The plain version says the same thing; no need to call out that the
  // rewording step didn't happen.
  if (aiNarrative) return { narrative: aiNarrative, usedAi: true };
  return { narrative: fallback, usedAi: false };
}

/**
 * Fills a demo account (DEMO_ACCOUNT_EMAILS) with made-up classes, or
 * replaces them with fresh ones, for App Store review, and restarts its
 * free trial: a review can come days after the account was set up, and
 * a reviewer should land in the app, not on the trial-ended screen, while
 * still being able to try subscribing. Reachable after the trial ends for
 * that reason. Any other account gets an error: this is a public endpoint.
 */
export async function addSampleClassesAction(): Promise<{ error?: string }> {
  const user = await requireUser({ allowWithoutAccess: true });
  if (!isDemoAccount(user.email)) return { error: "Sample classes are only for the App Store review account." };
  await addSampleClasses(prisma, user.id, user.timezone);
  await prisma.user.update({ where: { id: user.id }, data: { trialEndsAt: trialEndFrom(new Date()) } });
  revalidatePath("/", "layout");
  return {};
}
