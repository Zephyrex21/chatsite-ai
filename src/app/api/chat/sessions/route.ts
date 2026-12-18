import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { apiRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';

/**
 * Session history is only meaningful for signed-in users — a guest
 * session has no account to attach history to, so this route requires
 * auth rather than silently returning an empty list (which could look
 * like a bug rather than an intentional guest-mode limitation).
 */
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Sign in to view your chat history.' }, { status: 401 });
  }

  const identifier = resolveRateLimitIdentifier({
    userId: session.user.id,
    ip: request.headers.get('x-forwarded-for'),
  });
  const { success, unavailable } = await checkBudget(apiRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  const params = new URL(request.url).searchParams;
  const limit = Math.min(50, Math.max(1, parseInt(params.get('limit') || '20', 10) || 20));
  const result = await new PrismaChatSessionRepository().summaries(
    session.user.id,
    limit,
    params.get('cursor'),
    params.get('q')?.trim().slice(0, 200) ?? '',
  );
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
}
