import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { aiRequest, type AiJob } from "@/lib/ai-models";
import { parseJsonLoose } from "@/lib/json-text";

let client: Anthropic | null | undefined;

/** Null when ANTHROPIC_API_KEY isn't configured — callers must have a non-AI fallback. */
export function getAnthropicClient(): Anthropic | null {
  if (client !== undefined) return client;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  client = apiKey ? new Anthropic({ apiKey }) : null;
  return client;
}

/**
 * One request, on the model that suits the job (src/lib/ai-models.ts).
 * Returns the answer's text: "" when there was none, or when the model
 * declined partway (a partial answer is never kept). Throws on an API error.
 */
export async function requestText(
  anthropic: Anthropic,
  opts: { job: AiJob; system: string; content: Anthropic.Beta.BetaMessageContentParam; maxTokens: number },
  options?: Anthropic.RequestOptions
): Promise<string> {
  const res = await anthropic.beta.messages.create(
    {
      ...aiRequest(opts.job, opts.maxTokens, { ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL }),
      system: opts.system,
      messages: [{ role: "user", content: opts.content }],
    },
    options
  );
  if (res.stop_reason === "refusal") {
    console.error("Claude declined a request:", res.stop_details?.category ?? "no category");
    return "";
  }
  return res.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("") // more than one block only when a fallback model picked up mid-answer
    .trim();
}

/**
 * One-shot text completion with a system prompt. Returns null on any
 * failure (missing key, API error) rather than throwing — every caller in
 * this app is expected to have a deterministic fallback, per the "don't
 * fabricate, don't break if AI is unavailable" requirement.
 */
export async function askClaude(opts: {
  job: AiJob;
  system: string;
  prompt: string;
  maxTokens?: number;
}): Promise<string | null> {
  const anthropic = getAnthropicClient();
  if (!anthropic) return null;
  try {
    const { job, system, prompt, maxTokens = 500 } = opts;
    return (await requestText(anthropic, { job, system, content: prompt, maxTokens })) || null;
  } catch (err) {
    console.error("askClaude failed:", err);
    return null;
  }
}

/**
 * Same as askClaude but requires the model to return one JSON object
 * matching the caller's expected shape (assignment breakdown, email
 * extraction, etc). Returns null on any failure or parse error — callers
 * must fall back to heuristics, never surface a broken AI response as if
 * it were real data.
 */
export async function askClaudeForJson<T>(opts: {
  job: AiJob;
  system: string;
  prompt: string;
  maxTokens?: number;
}): Promise<T | null> {
  const text = await askClaude({
    ...opts,
    system: `${opts.system}\n\nRespond with ONLY a single valid JSON value — no prose, no markdown code fences.`,
  });
  if (!text) return null;
  try {
    // Models occasionally wrap JSON in a fenced block or add a sentence around it despite instructions.
    return parseJsonLoose(text) as T;
  } catch {
    // Not the error itself: it quotes the answer, which can be about a student's email.
    console.error("askClaudeForJson: the answer wasn't valid JSON");
    return null;
  }
}
