"use client";

import { useState, type FormEvent } from "react";
import { chatgptFollowUpPrompt, chatgptUrl } from "@/lib/flashcards";
import { ChatIcon, ExternalIcon, SparkIcon } from "@/components/icons";
import type { ChatGptStudyInfo } from "@/components/study/study-types";
import { useFeature } from "@/components/FeaturesProvider";
import { AssistantThread, type AssistantConversation, type AssistantTurn } from "@/components/AssistantThread";
import { saveAnswerAsNoteAction } from "@/app/classes/[id]/ai-actions";

const QUICK_ACTIONS: Array<{ key: string; label: string }> = [
  { key: "whats-due-next", label: "What is due next?" },
  { key: "summarize-notes", label: "Summarize my notes" },
  { key: "study-guide", label: "Make a study guide" },
  { key: "quiz-me", label: "Quiz me" },
  { key: "whats-missing", label: "What am I missing?" },
  { key: "prepare-exam", label: "Prepare me for my next exam" },
];

/**
 * A class's assistant. The conversation comes from ClassTabs
 * (useAssistantConversation there), so it survives switching tabs, which
 * moves this card between the Study tab and the bottom of the others.
 */
export function ClassAssistant({
  className,
  chatgpt,
  conversation,
  onOpenNote,
}: {
  className: string;
  /** For "Study this with ChatGPT" under an answer (see ChatGptStudyCard). */
  chatgpt?: ChatGptStudyInfo;
  conversation: AssistantConversation;
  /** Opens a saved study guide in the Notes tab. */
  onOpenNote: (noteId: string) => void;
}) {
  const tutorMode = useFeature("tutor-mode");
  const [question, setQuestion] = useState("");
  const { turns, pending, ask, reset, markSaved } = conversation;

  async function saveToNotes(turn: AssistantTurn) {
    const reply = turn.reply;
    if (!reply?.noteClassId) return "Couldn't save that to Notes.";
    const result = await saveAnswerAsNoteAction(reply.noteClassId, { question: reply.asked ?? turn.label, answer: reply.answer });
    if (result.savedNote) markSaved(turn.id, result.savedNote);
    return result.error;
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || pending) return;
    setQuestion("");
    void ask({ question: q }, q);
  }

  // Only under a real AI answer (not "AI is off" or an error), and only when
  // ChatGPT can use it: connected, or a link to connect once it's published.
  function followUp(turn: AssistantTurn) {
    if (!turn.reply?.usedAi || !chatgpt || !(chatgpt.connected || chatgpt.connectUrl)) return null;
    const link = chatgpt.connected
      ? { href: chatgptUrl(chatgptFollowUpPrompt({ className, ...turn.request })), label: "Study this with ChatGPT" }
      : { href: chatgpt.connectUrl!, label: "Connect ChatGPT to study this there" };
    return (
      <a href={link.href} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm mr-auto">
        <ChatIcon className="h-4 w-4" />
        {link.label}
        <ExternalIcon className="h-3.5 w-3.5 text-ink-faint" />
      </a>
    );
  }

  return (
    <section className="card card-pad relative overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-28"
        style={{
          background:
            "radial-gradient(60% 100% at 0% 0%, var(--glow-1), transparent 70%), radial-gradient(50% 100% at 100% 0%, var(--glow-2), transparent 70%)",
        }}
      />
      <div className="relative flex items-start gap-3">
        <span
          className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-ink text-surface"
        >
          <SparkIcon className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold leading-snug text-ink">Ask about {className}</h2>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-faint">
            Scoped to this class only — your notes, assignments, exams, resources, lecture notes, books/slides, and any
            relevant emails.
          </p>
          {tutorMode && (
            <p className="mt-1.5 text-[13px] leading-snug text-ink-soft">
              <span className="font-medium text-ink">Tutor mode is on:</span> for homework questions you&apos;ll get hints and
              questions, not finished answers.
            </p>
          )}
        </div>
      </div>

      <div className="relative mt-4 flex flex-wrap gap-1.5">
        {QUICK_ACTIONS.map((a) => (
          <button
            key={a.key}
            onClick={() => void ask({ quickAction: a.key }, a.label)}
            disabled={pending}
            className="chip"
          >
            {a.label}
          </button>
        ))}
      </div>

      <AssistantThread
        turns={turns}
        workingText="Looking through this class's notes and files… a study guide or quiz can take a minute or two."
        answerClassName="rounded-lg bg-surface-2 p-4"
        copyable
        extraAction={followUp}
        onSave={saveToNotes}
        openNote={(saved) => (
          <button type="button" onClick={() => onOpenNote(saved.id)} className="font-medium text-ink underline underline-offset-2">
            Open
          </button>
        )}
      />

      <form onSubmit={onSubmit} className="relative mt-3 flex gap-2">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={turns.length ? "Ask a follow-up, like “make it shorter”…" : "Or ask anything else about this class…"}
          aria-label="Your question"
          className="field w-full"
        />
        <button
          type="submit"
          disabled={pending}
          className="btn btn-primary flex-none"
        >
          {pending ? "…" : "Ask"}
        </button>
      </form>
      {turns.length > 0 && (
        <div className="relative mt-2 flex justify-end">
          <button type="button" onClick={reset} className="btn btn-ghost btn-sm">
            New conversation
          </button>
        </div>
      )}
    </section>
  );
}
