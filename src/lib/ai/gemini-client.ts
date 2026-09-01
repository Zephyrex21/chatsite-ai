import { GoogleGenAI } from '@google/genai';
import {
  AiError,
  type AiClient,
  type StreamAnswerParams,
  type SuggestQuestionsParams,
  type EmbedTextsParams,
  type ExtractStructuredDataParams,
} from './types';
import { buildSuggestedQuestionsPrompt, buildExtractionPrompt } from './prompt';

/**
 * Model choice, explained: the Gemini 3.x family has iterated fast (several
 * preview models shipped and were deprecated within weeks of each other).
 * Gemini 3.5 Flash is now the GA, most-capable Flash model, so it's the
 * primary call; Gemini 2.5 Flash — older, but proven stable over a long GA
 * window — is the fallback if the primary is ever unavailable. (Gemini 3.6
 * Flash has since reached GA too, cheaper than 3.5 Flash, but it's only
 * been out a few weeks as of this writing — not worth taking on as the
 * fallback path yet given how quickly this family has churned; worth
 * revisiting once it's had more time in production elsewhere.) Swapping
 * either is a one-line change here — nothing else in the codebase
 * references model names directly.
 */
const PRIMARY_MODEL = 'gemini-3.5-flash';
const FALLBACK_MODEL = 'gemini-2.5-flash';

/**
 * gemini-embedding-001 — the current stable, GA text embedding model.
 * text-embedding-004 (the older default many examples still show) was
 * deprecated January 14, 2026; embedding-001 (no "gemini-" prefix, an
 * even older model) was deprecated back in August 2025. Neither should be
 * used for new integrations.
 *
 * 768 output dimensions (truncated down from the model's native 3072 via
 * Matryoshka representation learning, which Google's docs confirm is
 * lossless enough to recommend as one of three supported truncation
 * points — the others being 1536 and the full 3072) — plenty of quality
 * for retrieval over a single site's worth of chunks, at a quarter the
 * storage/compute cost of the full dimensionality.
 */
const EMBEDDING_MODEL = 'gemini-embedding-001';
const EMBEDDING_DIMENSIONS = 768;

type GeminiContent = { role: 'user' | 'model'; parts: [{ text: string }] };

export class GeminiClient implements AiClient {
  private readonly ai: GoogleGenAI;

  constructor(private readonly apiKey: string) {
    // The SDK throws lazily on first real call if the key is bad rather
    // than at construction time — the explicit empty-string check in
    // streamAnswer() below covers the "not set at all" case up front;
    // a key that's present but *invalid* still surfaces as an AiError
    // from the SDK call itself, same as before.
    this.ai = new GoogleGenAI({ apiKey });
  }

  /**
   * Never throws — a suggestion failure (bad JSON, model error, empty
   * key) should never surface as a user-facing error or block a chat
   * session from being created. Returns [] on any failure; the caller
   * (SuggestionService) treats an empty array as "no chips to show",
   * nothing more dramatic than that.
   */
  async suggestQuestions(params: SuggestQuestionsParams): Promise<string[]> {
    if (this.apiKey.length === 0) return [];

    try {
      const response = await this.ai.models.generateContent({
        model: PRIMARY_MODEL,
        contents: [{ role: 'user', parts: [{ text: buildSuggestedQuestionsPrompt(params) }] }],
      });

      return parseSuggestedQuestions(response.text);
    } catch {
      return [];
    }
  }

  /**
   * Never throws — same fail-soft contract as suggestQuestions(). A
   * failed embedding call means RetrievalService falls back to the
   * pre-RAG full-page prompt rather than breaking chat entirely (see
   * ChatService.ask()).
   *
   * Batches the whole request into one API call (Gemini's embedContent
   * accepts a list of texts) rather than one call per chunk — meaningful
   * for a page with several dozen chunks, both for latency and for
   * staying well under any per-minute request-count rate limit.
   */
  async embedTexts(params: EmbedTextsParams): Promise<number[][]> {
    if (this.apiKey.length === 0 || params.texts.length === 0) return [];

    try {
      const response = await this.ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: params.texts,
        config: { taskType: params.taskType, outputDimensionality: EMBEDDING_DIMENSIONS },
      });

      const embeddings = response.embeddings;
      if (!embeddings || embeddings.length !== params.texts.length) return [];

      const vectors: number[][] = [];
      for (const embedding of embeddings) {
        if (!embedding.values || embedding.values.length === 0) return [];
        vectors.push(embedding.values);
      }
      return vectors;
    } catch {
      return [];
    }
  }

  /**
   * Uses Gemini's schema-constrained JSON mode (responseMimeType +
   * responseSchema — a real structured-output contract enforced by the
   * model provider, not a "please return JSON" prompt instruction that
   * relies on the model following formatting directions) so the result
   * is directly usable as table rows without the defensive fence-
   * stripping parseSuggestedQuestions() needs below.
   *
   * Throws AiError on failure — see the interface doc comment on why
   * this method doesn't fail soft like suggestQuestions/embedTexts.
   * Retries once against the fallback model on a primary failure, same
   * as streamAnswer, since this is a single non-streaming call where a
   * full retry is cheap and safe (nothing has been shown to the user
   * yet, unlike a stream already in progress).
   */
  async extractStructuredData(
    params: ExtractStructuredDataParams,
  ): Promise<Record<string, string>[]> {
    if (this.apiKey.length === 0) {
      throw new AiError('GEMINI_API_KEY is not configured.');
    }

    const prompt = buildExtractionPrompt(
      { url: params.siteLabel, title: null, markdown: params.markdown },
      params.instructions,
    );
    const config = {
      responseMimeType: 'application/json' as const,
      responseSchema: params.schema,
    };

    let text: string | undefined;
    try {
      const response = await this.ai.models.generateContent({
        model: PRIMARY_MODEL,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config,
      });
      text = response.text;
    } catch (primaryErr) {
      try {
        const response = await this.ai.models.generateContent({
          model: FALLBACK_MODEL,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config,
        });
        text = response.text;
      } catch (fallbackErr) {
        throw new AiError(
          `Both Gemini models (${PRIMARY_MODEL}, ${FALLBACK_MODEL}) failed to extract data.`,
          fallbackErr ?? primaryErr,
        );
      }
    }

    return parseExtractedRows(text);
  }

  async *streamAnswer(params: StreamAnswerParams): AsyncGenerator<string> {
    if (this.apiKey.length === 0) {
      // Fails fast with an explicit message instead of letting both the
      // primary and fallback calls hit Google's servers and come back
      // with an opaque auth error each — a missing key is a
      // configuration problem, not something a model swap ever fixes.
      throw new AiError('GEMINI_API_KEY is not configured.');
    }

    const contents = buildContents(params);

    let stream: AsyncGenerator<{ text?: string }>;
    try {
      stream = await this.ai.models.generateContentStream({
        model: PRIMARY_MODEL,
        contents,
        config: { systemInstruction: params.systemInstruction },
      });
    } catch (primaryErr) {
      try {
        stream = await this.ai.models.generateContentStream({
          model: FALLBACK_MODEL,
          contents,
          config: { systemInstruction: params.systemInstruction },
        });
      } catch (fallbackErr) {
        throw new AiError(
          `Both Gemini models (${PRIMARY_MODEL}, ${FALLBACK_MODEL}) failed to start a response.`,
          fallbackErr ?? primaryErr,
        );
      }
    }

    try {
      for await (const chunk of stream) {
        if (chunk.text) yield chunk.text;
      }
    } catch (streamErr) {
      // Once streaming has begun and content may already be visible to the
      // user, we deliberately do NOT silently retry with the fallback model
      // — that risks duplicating or contradicting content already shown.
      // The caller decides how to end the response gracefully instead.
      throw new AiError('The Gemini response was interrupted mid-stream.', streamErr);
    }
  }
}

const MAX_EXTRACTED_ROWS = 200; // guards against a runaway response, not a realistic real-world table

/**
 * Structured-output mode makes a malformed response far less likely than
 * parseSuggestedQuestions() has to guard against, but "far less likely"
 * isn't "impossible" — this still validates the parsed value is really
 * an array of flat string-keyed-string-valued objects before trusting it,
 * rather than assuming the schema constraint was honored perfectly.
 */
export function parseExtractedRows(text: string | undefined): Record<string, string>[] {
  if (!text) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const rows: Record<string, string>[] = [];
  for (const item of parsed.slice(0, MAX_EXTRACTED_ROWS)) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;

    const row: Record<string, string> = {};
    for (const [key, value] of Object.entries(item)) {
      row[key] = typeof value === 'string' ? value : String(value);
    }
    rows.push(row);
  }
  return rows;
}

function buildContents(params: StreamAnswerParams): GeminiContent[] {
  const history: GeminiContent[] = params.history.map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.content }],
  }));

  return [...history, { role: 'user', parts: [{ text: params.question }] }];
}

const MAX_SUGGESTED_QUESTIONS = 4;
const MAX_SUGGESTED_QUESTION_LENGTH = 200; // guards against a malformed/huge response, not a real question

/**
 * Gemini is instructed to return only a bare JSON array, but models don't
 * always follow formatting instructions exactly — this defensively
 * strips a markdown code fence if one shows up anyway, then validates the
 * parsed value really is an array of reasonably-sized strings before
 * trusting it, rather than assuming the prompt was obeyed.
 */
export function parseSuggestedQuestions(text: string | undefined): string[] {
  if (!text) return [];

  const stripped = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, MAX_SUGGESTED_QUESTION_LENGTH))
    .slice(0, MAX_SUGGESTED_QUESTIONS);
}
