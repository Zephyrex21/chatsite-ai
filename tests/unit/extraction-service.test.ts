import { describe, it, expect } from 'vitest';
import { ExtractionService } from '@/lib/services/extraction/extraction.service';
import type { AiClient, ExtractStructuredDataParams } from '@/lib/ai/types';
import { EXTRACTION_PRESETS, findExtractionPreset } from '@/lib/ai/extraction-presets';

class FakeAiClient implements AiClient {
  public lastCall: ExtractStructuredDataParams | null = null;
  constructor(private readonly rows: Record<string, string>[]) {}

  async *streamAnswer(): AsyncGenerator<string> {
    // Not exercised by ExtractionService — present only to satisfy AiClient.
  }
  async suggestQuestions(): Promise<string[]> {
    return [];
  }
  async embedTexts(): Promise<number[][]> {
    return [];
  }
  async extractStructuredData(
    params: ExtractStructuredDataParams,
  ): Promise<Record<string, string>[]> {
    this.lastCall = params;
    return this.rows;
  }
}

describe('findExtractionPreset', () => {
  it('finds a preset by id', () => {
    expect(findExtractionPreset('pricing')?.label).toBe('Pricing plans');
  });

  it('returns undefined for an unknown id', () => {
    expect(findExtractionPreset('not-a-real-preset')).toBeUndefined();
  });
});

describe('ExtractionService.extract', () => {
  it('passes the preset schema/instructions and the page markdown through to the AI client', async () => {
    const client = new FakeAiClient([{ planName: 'Basic', price: '$9/mo' }]);
    const preset = findExtractionPreset('pricing')!;
    const service = new ExtractionService(client);

    const result = await service.extract(
      { url: 'https://example.com', title: 'Example', markdown: '# Pricing\n\nBasic: $9/mo' },
      preset,
    );

    expect(client.lastCall).toMatchObject({
      markdown: '# Pricing\n\nBasic: $9/mo',
      siteLabel: 'Example (https://example.com)',
      instructions: preset.instructions,
      schema: preset.schema,
    });
    expect(result).toEqual({
      presetId: 'pricing',
      presetLabel: 'Pricing plans',
      columns: preset.columns,
      rows: [{ planName: 'Basic', price: '$9/mo' }],
    });
  });

  it('falls back to the bare URL as the site label when there is no title', async () => {
    const client = new FakeAiClient([]);
    const preset = findExtractionPreset('contact')!;
    const service = new ExtractionService(client);

    await service.extract({ url: 'https://example.com', title: null, markdown: 'content' }, preset);

    expect(client.lastCall?.siteLabel).toBe('https://example.com');
  });

  it('returns an empty rows array when the page has nothing matching the preset', async () => {
    const client = new FakeAiClient([]);
    const preset = findExtractionPreset('products')!;
    const service = new ExtractionService(client);

    const result = await service.extract(
      { url: 'https://example.com', title: null, markdown: 'A page with no products at all.' },
      preset,
    );

    expect(result.rows).toEqual([]);
  });

  it('propagates an AI client failure rather than swallowing it', async () => {
    class ThrowingAiClient extends FakeAiClient {
      async extractStructuredData(): Promise<Record<string, string>[]> {
        throw new Error('gemini call failed');
      }
    }
    const client = new ThrowingAiClient([]);
    const preset = findExtractionPreset('pricing')!;
    const service = new ExtractionService(client);

    await expect(
      service.extract({ url: 'https://example.com', title: null, markdown: 'content' }, preset),
    ).rejects.toThrow('gemini call failed');
  });
});

describe('EXTRACTION_PRESETS', () => {
  it('every preset has a schema whose required properties match its declared columns', () => {
    for (const preset of EXTRACTION_PRESETS) {
      const schemaKeys = Object.keys(preset.schema.items.properties).sort();
      const columnKeys = preset.columns.map((c) => c.key).sort();
      expect(schemaKeys).toEqual(columnKeys);
      expect(preset.schema.items.required.slice().sort()).toEqual(columnKeys);
    }
  });
});
