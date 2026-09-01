import type { ExtractionSchema } from './types';

export interface ExtractionColumn {
  key: string;
  label: string;
}

export interface ExtractionPreset {
  id: string;
  label: string;
  description: string;
  columns: ExtractionColumn[];
  schema: ExtractionSchema;
  /** Preset-specific instructions layered onto the shared extraction prompt — see buildExtractionPrompt. */
  instructions: string;
}

/**
 * Presets over a free-form schema builder, deliberately: three fixed
 * shapes cover the large majority of "pull structured data out of a
 * page" requests (a plan, an item, a way to reach the company) while
 * keeping the schema every one produces flat and string-only — every
 * result is directly a table, directly a CSV, with no nested-value
 * flattening step. A v2 with a custom schema builder is a natural
 * follow-up if a fixed set of three turns out to be limiting in
 * practice, but starting there would mean building schema validation UI
 * before knowing whether anyone needs it.
 */
export const EXTRACTION_PRESETS: ExtractionPreset[] = [
  {
    id: 'pricing',
    label: 'Pricing plans',
    description: 'Plan names, prices, billing periods, and key features.',
    columns: [
      { key: 'planName', label: 'Plan' },
      { key: 'price', label: 'Price' },
      { key: 'billingPeriod', label: 'Billing' },
      { key: 'keyFeatures', label: 'Key features' },
    ],
    instructions:
      'Extract every pricing plan or tier mentioned on the page. For each plan, capture its name, its price exactly as shown (including currency symbol), its billing period (e.g. "per month", "per year", "one-time" — write "not specified" if the page genuinely does not say), and its most important features joined into a single string separated by "; ". If the page has no pricing information at all, return an empty array rather than guessing.',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          planName: { type: 'string', description: 'The name of the pricing plan or tier.' },
          price: { type: 'string', description: 'The price exactly as displayed on the page.' },
          billingPeriod: {
            type: 'string',
            description: 'How often the price is billed (e.g. "per month", "one-time").',
          },
          keyFeatures: {
            type: 'string',
            description: 'The plan\'s most important features, joined into one string with "; ".',
          },
        },
        required: ['planName', 'price', 'billingPeriod', 'keyFeatures'],
      },
    },
  },
  {
    id: 'products',
    label: 'Product list',
    description: 'Product or service names, prices, and short descriptions.',
    columns: [
      { key: 'name', label: 'Name' },
      { key: 'price', label: 'Price' },
      { key: 'description', label: 'Description' },
    ],
    instructions:
      "Extract every distinct product or service listed on the page. For each one, capture its name, its price exactly as shown (\"not specified\" if the page doesn't list one), and a one-sentence description drawn from the page's own wording. If the page doesn't list any products or services, return an empty array rather than guessing.",
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The product or service name.' },
          price: { type: 'string', description: 'The price exactly as displayed on the page.' },
          description: { type: 'string', description: 'A one-sentence description of the item.' },
        },
        required: ['name', 'price', 'description'],
      },
    },
  },
  {
    id: 'contact',
    label: 'Contact & company info',
    description: 'Emails, phone numbers, addresses, and social links.',
    columns: [
      { key: 'field', label: 'Field' },
      { key: 'value', label: 'Value' },
    ],
    instructions:
      'Extract contact and company information from the page as a flat list of field/value pairs — for example field "Email" value "support@example.com", field "Phone" value "+1 555-0100", field "Address" value the full mailing address, field "Twitter"/"LinkedIn"/etc. value the handle or URL for any social links found, field "Company name" value the company\'s name if stated. Include only fields the page actually states — do not invent placeholder rows for information that isn\'t there. If the page has no contact or company information, return an empty array.',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: {
            type: 'string',
            description:
              'What kind of contact detail this is (e.g. "Email", "Phone", "Address", "Twitter").',
          },
          value: { type: 'string', description: 'The actual value for that field.' },
        },
        required: ['field', 'value'],
      },
    },
  },
];

export function findExtractionPreset(id: string): ExtractionPreset | undefined {
  return EXTRACTION_PRESETS.find((preset) => preset.id === id);
}
