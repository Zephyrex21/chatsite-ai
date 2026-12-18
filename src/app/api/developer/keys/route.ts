import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { ApiKeyService, ApiKeyError } from '@/lib/services/api-keys/api-key.service';
import { PrismaApiKeyRepository } from '@/lib/repositories/api-key.repository';
import { apiRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';
import { logger } from '@/lib/logger';

const apiKeyService = new ApiKeyService(new PrismaApiKeyRepository());

/**
 * Manages developer API keys from the signed-in web app — distinct from
 * /api/v1/*, which the keys created here are *for*. This route is
 * cookie-authenticated like any other page-facing route; /api/v1/* is
 * bearer-token-authenticated and has no session cookie involved at all.
 */
export async function GET(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: 'Sign in to manage API keys.' }, { status: 401 });
  }

  const identifier = resolveRateLimitIdentifier({
    userId,
    ip: request.headers.get('x-forwarded-for'),
  });
  const { success, unavailable } = await checkBudget(apiRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  const keys = await apiKeyService.listKeys(userId);
  return NextResponse.json({
    keys: keys.map((key) => ({
      id: key.id,
      label: key.label,
      keyPreview: key.keyPreview,
      isActive: key.isActive,
      createdAt: key.createdAt,
      lastUsedAt: key.lastUsedAt,
    })),
  });
}

/** Creates a new key. Body: { label: string }. Returns the plaintext key exactly once. */
export async function POST(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: 'Sign in to manage API keys.' }, { status: 401 });
  }

  const identifier = resolveRateLimitIdentifier({
    userId,
    ip: request.headers.get('x-forwarded-for'),
  });
  const { success, unavailable } = await checkBudget(apiRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const label =
    typeof body === 'object' && body !== null && 'label' in body
      ? (body as Record<string, unknown>).label
      : null;
  if (typeof label !== 'string') {
    return NextResponse.json({ error: 'A "label" string field is required.' }, { status: 400 });
  }

  try {
    const { key, plaintext } = await apiKeyService.createKey(userId, label);
    logger.info('developer_key.created', { userId, keyId: key.id });
    return NextResponse.json({
      key: {
        id: key.id,
        label: key.label,
        keyPreview: key.keyPreview,
        isActive: key.isActive,
        createdAt: key.createdAt,
        lastUsedAt: key.lastUsedAt,
      },
      plaintext,
    });
  } catch (err) {
    if (err instanceof ApiKeyError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }
    logger.error('developer_key.create_unexpected_error', err, { userId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}
