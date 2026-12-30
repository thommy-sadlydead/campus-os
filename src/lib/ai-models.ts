// Which Claude model each kind of job uses, and the request settings that
// go with it. Pure; tested in tests/ai-models.test.ts. (The study assistant
// picks its own model: STUDY_AGENT_MODEL in study-agent/agent.ts.)
import type Anthropic from "@anthropic-ai/sdk";

/**
 * "short": a sentence or a small piece of JSON (what now, risk wording,
 * steps, matching materials to a lecture, sorting an email).
 * "writing": reading or writing something long, where quality shows
 * (lecture notes, flashcards, syllabus help, scanned PDFs).
 */
export type AiJob = "short" | "writing";

/** The newer models count the same text as about 30% more tokens than the one the limits were first set for. */
const TOKEN_MARGIN = 1.35;
/** Thinking counts toward max_tokens, so a model that thinks needs room on top of the answer. */
const THINKING_ROOM = 4000;

type AiRequest = Pick<
  Anthropic.Beta.MessageCreateParamsNonStreaming,
  "model" | "max_tokens" | "thinking" | "output_config" | "betas" | "fallbacks"
>;

/**
 * Model and settings for one request whose answer needs up to
 * `answerTokens`. ANTHROPIC_MODEL, when set, replaces the model for every
 * job; it's sent without extra settings, since models differ on which they
 * accept (Sonnet 5.6 rejects turning thinking off, for one).
 */
export function aiRequest(job: AiJob, answerTokens: number, env: { ANTHROPIC_MODEL?: string }): AiRequest {
  const answer = Math.ceil(answerTokens * TOKEN_MARGIN);
  if (env.ANTHROPIC_MODEL) return { model: env.ANTHROPIC_MODEL, max_tokens: answer + THINKING_ROOM };
  if (job === "short") return { model: "claude-haiku-5-5", max_tokens: answer, thinking: { type: "disabled" } };
  return {
    model: "claude-sonnet-5-6",
    max_tokens: answer + THINKING_ROOM,
    output_config: { effort: "low" },
    // Safety checks sometimes decline harmless coursework (biology, say).
    // Anthropic then retries on its default fallback model in the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };
}
