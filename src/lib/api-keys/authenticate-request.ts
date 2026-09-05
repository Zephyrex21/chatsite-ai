import { ApiKeyService } from '@/lib/services/api-keys/api-key.service';
import { PrismaApiKeyRepository } from '@/lib/repositories/api-key.repository';

const apiKeyService = new ApiKeyService(new PrismaApiKeyRepository());

/**
 * Authenticates a `/api/v1/*` request from its Authorization header.
 * Shared by every v1 route so the "how is a request authenticated"
 * logic exists in exactly one place — not because any individual route
 * would have been complex on its own, but because getting this
 * subtly wrong (e.g. one route accidentally accepting an expired/
 * malformed token another correctly rejects) is exactly the kind of
 * inconsistency worth structurally preventing rather than trusting
 * every route to reimplement identically.
 */
export async function authenticateApiRequest(request: Request): Promise<string | null> {
  return apiKeyService.authenticate(request.headers.get('authorization'));
}
