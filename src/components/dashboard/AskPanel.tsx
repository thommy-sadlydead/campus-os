"use client";

import { useState, type FormEvent } from "react";
import { askCrossAppAction } from "@/app/dashboard/actions";
import { ArrowRightIcon, SparkIcon } from "@/components/icons";
import { AssistantThread, useAssistantConversation, type AssistantTurn } from "@/components/AssistantThread";
import { ShellLink } from "@/components/ShellLink";
import { saveAnswerAsNoteAction } from "@/app/classes/[id]/ai-actions";

const SUGGESTIONS = ["What should I do tonight?", "Help me study for my next quiz", "What's due this week?"];

export function AskPanel() {
  const [question, setQuestion] = useState("");
  const { turns, pending, ask, reset, markSaved } = useAssistantConversation((request, history) =>
    askCrossAppAction(request.question ?? "", history)
  );

  // Only offered when the answer drew on one class (noteClassId): notes belong to a class.
  async function saveToNotes(turn: AssistantTurn) {
    const reply = turn.reply;
    if (!reply?.noteClassId) return "Couldn't save that to Notes.";
    const result = await saveAnswerAsNoteAction(reply.noteClassId, { question: reply.asked ?? turn.label, answer: reply.answer });
    if (result.savedNote) markSaved(turn.id, result.savedNote);
    return result.error;
  }

  function send(q: string) {
    const text = q.trim();
    if (!text || pending) return;
    setQuestion("");
    void ask({ question: text }, text);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(question);
  }

  return (
    // The black card (white in dark mode): everything inside reads the inverted palette.
    <section className="card theme-inverse card-pad flex flex-col">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-ink text-surface">
          <SparkIcon className="h-[18px] w-[18px]" />
        </span>
        <div>
          <h2 className="font-display text-[19px] font-semibold leading-tight text-ink">Ask about everything</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">
            Looks through your classes, notes and course files first. Real data only, nothing invented.
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            onClick={() => send(s)}
            disabled={pending}
            className="chip border-ink-faint/60 text-ink hover:border-ink"
          >
            {s}
          </button>
        ))}
      </div>

      <AssistantThread
        turns={turns}
        workingText="Looking through your classes, notes and files… a study guide can take a minute or two."
        answerClassName="rounded-xl bg-surface-2 p-3.5"
        onSave={saveToNotes}
        openNote={(saved) => (
          <ShellLink
            href={`/classes/${encodeURIComponent(saved.classId)}?tab=Notes&note=${encodeURIComponent(saved.id)}`}
            className="font-medium text-ink underline underline-offset-2"
          >
            Open
          </ShellLink>
        )}
      />

      {/* The question box sits at the bottom, with a round send button. */}
      <form onSubmit={onSubmit} className="mt-5 flex items-center gap-2 rounded-full border border-border bg-surface-2 p-1.5 pl-4">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={turns.length ? "Ask a follow-up, like “make it shorter”" : "Ask anything, like “help me study for my quiz tomorrow”"}
          aria-label="Your question"
          className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint focus-visible:shadow-none"
        />
        <button
          type="submit"
          disabled={pending || !question.trim()}
          aria-label="Ask"
          className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-ink text-surface transition-opacity disabled:opacity-40"
        >
          <ArrowRightIcon className="h-[18px] w-[18px]" />
        </button>
      </form>
      {turns.length > 0 && (
        <div className="mt-2 flex justify-end">
          <button type="button" onClick={reset} className="btn btn-ghost btn-sm">
            New conversation
          </button>
        </div>
      )}
    </section>
  );
}
