import type { AiClient } from '@/lib/ai/types';
import type { ExtractionColumn, ExtractionPreset } from '@/lib/ai/extraction-presets';

export interface ExtractionTarget {
  url: string;
  title: string | null;
  markdown: string;
}

export interface ExtractionResult {
  presetId: string;
  presetLabel: string;
  columns: ExtractionColumn[];
  rows: Record<string, string>[];
}

/**
 * Thin orchestration layer between a preset definition (lib/ai/
 * extraction-presets.ts) and the AI client — exists mainly so the API
 * route doesn't need to know how a preset's instructions/schema become
 * an AiClient call, and so this is unit-testable against a fake AiClient
 * the same way ChatService and CrawlService already are.
 */
export class ExtractionService {
  constructor(private readonly aiClient: AiClient) {}

  async extract(site: ExtractionTarget, preset: ExtractionPreset): Promise<ExtractionResult> {
    const siteLabel = site.title ? `${site.title} (${site.url})` : site.url;

    const rows = await this.aiClient.extractStructuredData({
      markdown: site.markdown,
      siteLabel,
      instructions: preset.instructions,
      schema: preset.schema,
    });

    return {
      presetId: preset.id,
      presetLabel: preset.label,
      columns: preset.columns,
      rows,
    };
  }
}
