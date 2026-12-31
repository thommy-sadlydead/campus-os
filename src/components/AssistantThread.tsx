"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AiMarkdown } from "@/components/AiMarkdown";
import { MARKDOWN_CLASSNAME } from "@/lib/markdown";
import { copyToClipboard } from "@/lib/clipboard";
import { HISTORY_MAX_TURNS, type ConversationTurn } from "@/lib/study-agent/text";
import { REPLY_FAILED, type LaterReply } from "@/lib/assistant-reply";
import { questionsLeftNote } from "@/lib/question-limit";
import type { SavedNote } from "@/lib/study-guides";
import { AnswerSources } from "@/components/AnswerSources";
import { CheckIcon, CopyIcon, PlusIcon, SparkIcon } from "@/components/icons";
import { useRouter } from "next/navigation";

// A conversation with the study assistant (Today's "Ask about everything"
// and each class's assistant). The browser holds it: each question goes to
// the server with the turns before it, so "make it shorter", "keep going"
// and a quiz answer reach the assistant with what it said before. Nothing
// is stored on the server; leaving the page ends the conversation.

/** What the assistant's server actions return (askClassAssistantAction, askCrossAppAction). */
export interface AssistantReply {
  answer: string;
  usedAi: boolean;
  sources?: string[];
  asked?: string;
  remember: boolean;
  /** Set once the answer is in the class's Notes (a study guide is saved on its own). */
  savedNote?: SavedNote;
  /** The class "Save to Notes" saves to; unset when there's no one class (Today, drawing on several). */
  noteClassId?: string;
  /** Questions left after this one; shown when there are only a few. */
  questionsLeft?: number;
}

export interface AssistantRequest {
  quickAction?: string;
  question?: string;
}

export interface AssistantTurn {
  id: number;
  /** What the student sees as their side (a quick action's label, or what they typed). */
  label: string;
  request: AssistantRequest;
  /** Null while the assistant is working on it. */
  reply: AssistantReply | null;
}

export interface AssistantConversation {
  turns: AssistantTurn[];
  pending: boolean;
  ask: (request: AssistantRequest, label: string) => Promise<void>;
  reset: () => void;
  /** Records that a turn's answer was saved to Notes, so it shows as saved from then on. */
  markSaved: (turnId: number, savedNote: SavedNote) => void;
}

export function useAssistantConversation(
  send: (request: AssistantRequest, history: ConversationTurn[]) => Promise<LaterReply<AssistantReply>>
): AssistantConversation {
  const router = useRouter();
  const [turns, setTurnsState] = useState<AssistantTurn[]>([]);
  // The latest turns, for an ask() that resolves after later renders.
  const current = useRef<AssistantTurn[]>([]);
  // Bumped by reset(), so an answer to a question asked before it is dropped.
  const generation = useRef(0);
  const nextId = useRef(1);
  const setTurns = (next: AssistantTurn[]) => {
    current.current = next;
    setTurnsState(next);
  };

  async function ask(request: AssistantRequest, label: string) {
    const before = current.current;
    if (before.some((t) => !t.reply)) return;
    // Only real answers go back as memory, never "AI is off" or a failure.
    const history = before
      .filter((t) => t.reply?.remember && t.reply.asked)
      .map((t) => ({ question: t.reply!.asked!, answer: t.reply!.answer }))
      .slice(-HISTORY_MAX_TURNS);
    const id = nextId.current++;
    const asked = generation.current;
    setTurns([...before, { id, label, request, reply: null }]);
    let reply: AssistantReply;
    try {
      // Two waits: the action ends at once, so other changes can be saved
      // while the answer is on its way. A lost connection fails either one.
      reply = await (await send(request, history)).reply;
    } catch {
      reply = REPLY_FAILED;
    }
    // A study guide was saved after the action ended: show it in Notes.
    if (reply.savedNote) router.refresh();
    if (asked !== generation.current) return;
    setTurns(current.current.map((t) => (t.id === id ? { ...t, reply } : t)));
  }

  function reset() {
    generation.current++;
    setTurns([]);
  }

  function markSaved(turnId: number, savedNote: SavedNote) {
    setTurns(current.current.map((t) => (t.id === turnId && t.reply ? { ...t, reply: { ...t.reply, savedNote } } : t)));
  }

  return { turns, pending: turns.some((t) => !t.reply), ask, reset, markSaved };
}

/**
 * The conversation: each question, then its answer (or a working note
 * while it's pending). A new question scrolls into view when it's asked.
 */
export function AssistantThread({
  turns,
  workingText,
  answerClassName,
  copyable = false,
  extraAction,
  onSave,
  openNote,
}: {
  turns: AssistantTurn[];
  /** Shown while an answer is on its way. */
  workingText: string;
  /** The answer block's box (background, radius, padding). */
  answerClassName: string;
  copyable?: boolean;
  /** One more button under the latest answer (e.g. "Study this with ChatGPT"). */
  extraAction?: (turn: AssistantTurn) => ReactNode;
  /** "Save to Notes" under a real answer that isn't saved yet; resolves to an error message, if any. */
  onSave?: (turn: AssistantTurn) => Promise<string | undefined>;
  /** The "Open" link or button after "Saved to Notes". */
  openNote?: (saved: SavedNote) => ReactNode;
}) {
  const lastRef = useRef<HTMLDivElement>(null);
  // Turns already on screen when this mounted (switching class tabs remounts
  // it) aren't new: only scroll for questions asked after that.
  const seen = useRef(turns.length);
  useEffect(() => {
    if (turns.length > seen.current) lastRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    seen.current = turns.length;
  }, [turns.length]);

  if (!turns.length) return null;
  return (
    <div className="relative mt-4 flex flex-col gap-4">
      {turns.map((turn, i) => {
        const last = i === turns.length - 1;
        return (
          <div key={turn.id} ref={last ? lastRef : undefined} className="flex scroll-mt-24 flex-col gap-2">
            <p className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-2xl bg-ink px-3.5 py-2 text-sm text-surface">
              {turn.label}
            </p>
            {turn.reply ? (
              <Answer
                reply={turn.reply}
                className={answerClassName}
                copyable={copyable}
                extra={last ? extraAction?.(turn) : null}
                onSave={onSave && turn.reply.usedAi && turn.reply.noteClassId && !turn.reply.savedNote ? () => onSave(turn) : undefined}
                openNote={openNote}
              />
            ) : (
              <div className={`flex items-center gap-2.5 text-sm text-ink-soft ${answerClassName}`} role="status">
                <SparkIcon className="h-4 w-4 flex-none animate-pulse text-ink motion-reduce:animate-none" />
                {workingText}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Answer({
  reply,
  className,
  copyable,
  extra,
  onSave,
  openNote,
}: {
  reply: AssistantReply;
  className: string;
  copyable: boolean;
  extra: ReactNode;
  onSave?: () => Promise<string | undefined>;
  openNote?: (saved: SavedNote) => ReactNode;
}) {
  const leftNote = questionsLeftNote(reply.questionsLeft);
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function save() {
    if (!onSave || saving) return;
    setSaving(true);
    setSaveError(null);
    const error = await onSave().catch(() => "Couldn't save it just now. Try again in a moment.");
    setSaving(false);
    if (error) setSaveError(error);
  }

  async function copy() {
    const el = ref.current;
    if (!el) return;
    if (await copyToClipboard({ text: el.innerText.trim() || reply.answer, element: el })) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className={className}>
      <div ref={ref} className={MARKDOWN_CLASSNAME}>
        <AiMarkdown>{reply.answer}</AiMarkdown>
      </div>
      <AnswerSources sources={reply.sources} />
      {reply.savedNote && (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft">
          <CheckIcon className="h-3.5 w-3.5 flex-none text-ok" />
          <span>
            Saved to Notes as <span className="font-medium text-ink">“{reply.savedNote.title}”</span>, in Study guides
          </span>
          {openNote?.(reply.savedNote)}
        </p>
      )}
      {leftNote && <p className="mt-3 text-xs text-ink-soft">{leftNote}</p>}
      {saveError && <p className="mt-3 text-xs text-danger">{saveError}</p>}
      {(copyable || extra || onSave) && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-border-soft pt-3">
          {extra}
          {onSave && (
            <button type="button" onClick={save} disabled={saving} className="btn btn-secondary btn-sm">
              <PlusIcon className="h-4 w-4" />
              {saving ? "Saving…" : "Save to Notes"}
            </button>
          )}
          {copyable && (
            <button type="button" onClick={copy} className="btn btn-secondary btn-sm">
              {copied ? <CheckIcon className="h-4 w-4 text-ok" /> : <CopyIcon className="h-4 w-4" />}
              {copied ? "Copied" : "Copy"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
