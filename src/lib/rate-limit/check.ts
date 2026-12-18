type Limiter = { limit: (key: string) => Promise<{ success: boolean; reason?: string }> };
export async function checkBudget(limiter: Limiter, key: string) {
  try {
    const result = await limiter.limit(key);
    if (result.reason !== 'timeout') return { ...result, unavailable: false };
  } catch {
    // Fail closed without exposing Redis credentials or misreporting quota use.
  }
  return { success: false, unavailable: true };
}
export function budgetUnavailable() {
  return Response.json(
    { error: 'Usage checks are temporarily unavailable. Please retry in 30 seconds.' },
    { status: 503, headers: { 'Retry-After': '30', 'Cache-Control': 'no-store' } },
  );
}
