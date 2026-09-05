import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { ApiKeyService, ApiKeyError } from '@/lib/services/api-keys/api-key.service';
import { PrismaApiKeyRepository } from '@/lib/repositories/api-key.repository';
import { logger } from '@/lib/logger';

const apiKeyService = new ApiKeyService(new PrismaApiKeyRepository());

/** Revokes a key immediately — any /api/v1 request using it fails with 401 from that point on. */
export async function DELETE(request: Request, { params }: { params: Promise<{ keyId: string }> }) {
  const { keyId } = await params;
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: 'Sign in to manage API keys.' }, { status: 401 });
  }

  try {
    await apiKeyService.revokeKey(userId, keyId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (err instanceof ApiKeyError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
    }
    logger.error('developer_key.revoke_unexpected_error', err, { userId, keyId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}
