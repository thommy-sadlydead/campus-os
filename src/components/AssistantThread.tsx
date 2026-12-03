"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { MARKDOWN_CLASSNAME } from "@/lib/markdown";
import { copyToClipboard } from "@/lib/clipboard";
import { HISTORY_MAX_TURNS, type ConversationTurn } from "@/lib/study-agent/text";
import { AnswerSources } from "@/components/AnswerSources";
import { CheckIcon, CopyIcon, SparkIcon } from "@/components/icons";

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
}

export function useAssistantConversation(
  send: (request: AssistantRequest, history: ConversationTurn[]) => Promise<AssistantReply>
): AssistantConversation {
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
      reply = await send(request, history);
    } catch {
      reply = { answer: "Something went wrong. Try again in a moment.", usedAi: false, remember: false };
    }
    if (asked !== generation.current) return;
    setTurns(current.current.map((t) => (t.id === id ? { ...t, reply } : t)));
  }

  function reset() {
    generation.current++;
    setTurns([]);
  }

  return { turns, pending: turns.some((t) => !t.reply), ask, reset };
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
}: {
  turns: AssistantTurn[];
  /** Shown while an answer is on its way. */
  workingText: string;
  /** The answer block's box (background, radius, padding). */
  answerClassName: string;
  copyable?: boolean;
  /** One more button under the latest answer (e.g. "Study this with ChatGPT"). */
  extraAction?: (turn: AssistantTurn) => ReactNode;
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
              <Answer reply={turn.reply} className={answerClassName} copyable={copyable} extra={last ? extraAction?.(turn) : null} />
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

function Answer({ reply, className, copyable, extra }: { reply: AssistantReply; className: string; copyable: boolean; extra: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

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
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{reply.answer}</ReactMarkdown>
      </div>
      <AnswerSources sources={reply.sources} />
      {(copyable || extra) && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-border-soft pt-3">
          {extra}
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
