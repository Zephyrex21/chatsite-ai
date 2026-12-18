/**
 * Shared types for the AI layer. Kept framework-agnostic so ChatService can
 * be unit-tested against a fake AiClient instead of a real Gemini call.
 */

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export class AiError extends Error {
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'AiError';
    this.cause = cause;
  }
}

export interface StreamAnswerParams {
  signal?: AbortSignal;
  systemInstruction: string;
  history: ChatTurn[];
  question: string;
}

export interface SuggestQuestionsParams {
  url: string;
  title: string | null;
  markdown: string;
}

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export interface EmbedTextsParams {
  texts: string[];
  /**
   * Gemini's embedding model produces meaningfully better retrieval
   * quality when told whether a text is something being indexed
   * (RETRIEVAL_DOCUMENT) versus a search query being matched against that
   * index (RETRIEVAL_QUERY) — the same text embedded with the "wrong"
   * task type still works, just less accurately, so this is a required
   * param rather than an easy-to-forget optional one.
   */
  taskType: EmbeddingTaskType;
}

/**
 * A Gemini structured-output schema, restricted to the flat "array of
 * flat objects" shape every extraction preset uses (see
 * lib/ai/extraction-presets.ts) — every column value is a plain string,
 * which keeps every preset's result renderable as a table and
 * exportable as CSV without a nested-value flattening step.
 */
export interface ExtractionSchema {
  type: 'array';
  items: {
    type: 'object';
    properties: Record<string, { type: 'string'; description: string }>;
    required: string[];
  };
}

export interface ExtractStructuredDataParams {
  markdown: string;
  siteLabel: string;
  /** Preset-specific instructions on exactly what to pull out and how (see ExtractionPreset.instructions). */
  instructions: string;
  schema: ExtractionSchema;
}

/**
 * Anything that can turn (system instruction + history + question) into a
 * streamed answer. Gemini is the only implementation today; the interface
 * exists so ChatService never imports the Gemini SDK directly.
 */
export interface AiClient {
  streamAnswer(params: StreamAnswerParams): AsyncGenerator<string>;
  /**
   * Generates a handful of natural starter questions for a scraped page.
   * Deliberately a *separate* method from streamAnswer rather than piggy-
   * backing on it — this is a single non-streaming call with its own
   * (much smaller) prompt and its own failure mode (returns [] rather than
   * throwing; see GeminiClient's implementation for why suggestions are
   * treated as a best-effort nicety, never something that can block chat
   * creation).
   */
  suggestQuestions(params: SuggestQuestionsParams): Promise<string[]>;
  /**
   * Batch-embeds text for RAG indexing/retrieval. One entry in, one
   * embedding vector out, same order — never throws (mirrors
   * suggestQuestions' fail-soft contract): a failed embedding call means
   * ChatService falls back to the pre-RAG full-page-context prompt rather
   * than breaking the chat entirely. See RetrievalService for how an
   * empty result is handled.
   */
  embedTexts(params: EmbedTextsParams): Promise<number[][]>;
  /**
   * Pulls structured tabular data out of a page's markdown using Gemini's
   * JSON-mode structured output (a schema-constrained response, not a
   * "please return JSON" prompt instruction) — the mechanism behind
   * Phase 13's "Extract as data" feature. Unlike suggestQuestions/
   * embedTexts, this throws AiError on failure: extraction is a
   * deliberate, single user-initiated action (someone clicked "Extract
   * pricing"), so a failure should surface as an error state, not
   * silently degrade to an empty table that looks like "this page has no
   * pricing" when it actually means "the call failed".
   */
  extractStructuredData(params: ExtractStructuredDataParams): Promise<Record<string, string>[]>;
}
