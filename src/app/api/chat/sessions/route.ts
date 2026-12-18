import { loadPreferences, updatePreference } from '@/lib/repositories/history-preferences';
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
async function history(request: Request) {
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

  const owner = session.user.id;
  if (request.method === 'PATCH') {
    const body = await request.json().catch(() => null);
    if (typeof body?.id !== 'string' || !body.id || body.id.length > 128)
      return NextResponse.json({ error: 'Invalid chat.' }, { status: 400 });
    const change =
      typeof body.name === 'string' && body.name.length <= 80
        ? { name: body.name.trim() }
        : typeof body.pinned === 'boolean'
          ? { pinned: body.pinned }
          : null;
    if (!change) return NextResponse.json({ error: 'Invalid preference.' }, { status: 400 });
    try {
      if (!(await updatePreference(owner, body.id, change)))
        return NextResponse.json({ error: 'Chat unavailable.' }, { status: 404 });
      return new Response(null, { status: 204 });
    } catch {
      return NextResponse.json({ error: 'Could not save changes.' }, { status: 503 });
    }
  }
  const preferences = await loadPreferences(owner).catch(() => undefined);
  const params = new URL(request.url).searchParams;
  const limit = Math.min(50, Math.max(1, parseInt(params.get('limit') || '20', 10) || 20));
  const result = await new PrismaChatSessionRepository().summaries(
    session.user.id,
    limit,
    params.get('cursor'),
    params.get('q')?.trim().slice(0, 200) ?? '',
    preferences,
  );
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
}

export { history as GET, history as PATCH };
