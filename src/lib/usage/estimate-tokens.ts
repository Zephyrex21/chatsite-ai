// Roughly 4 characters per token for English text — a widely-used rule
// of thumb (OpenAI's own docs cite the same ratio), not Gemini's actual
// tokenizer. This exists because capturing Gemini's own reported token
// usage would require GeminiClient to accept a DB dependency it
// deliberately doesn't have (see UsageEvent's schema doc comment) — an
// honestly-labeled estimate beats a precise-looking number that isn't
// actually precise.
const CHARS_PER_TOKEN_ESTIMATE = 4;

/**
 * Estimates total token usage for one chat exchange from the raw
 * character counts involved. Always rounds up (a partial token still
 * costs a whole one) and never returns a value below 1 for any
 * non-empty input, so a very short exchange doesn't estimate to 0.
 */
export function estimateTokens(...texts: string[]): number {
  const totalChars = texts.reduce((sum, text) => sum + text.length, 0);
  if (totalChars === 0) return 0;
  return Math.max(1, Math.ceil(totalChars / CHARS_PER_TOKEN_ESTIMATE));
}
