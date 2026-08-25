/**
 * Shared helper for talking to the ChatSite API. Loaded by both
 * background.js (via importScripts, since MV3 service workers can't use
 * ES module imports the same way page scripts can) and popup.js (via a
 * plain <script> tag) — one copy of this logic instead of duplicating the
 * fetch calls in both places.
 *
 * These requests are cross-origin (extension -> chatsite-ai-indol.vercel.app),
 * which would normally be blocked by CORS from a webpage — but declaring
 * this domain in manifest.json's host_permissions grants the whole
 * extension an exemption, so no server-side CORS changes were needed to
 * make this work.
 */

const CHATSITE_ORIGIN = 'https://chatsite-ai-indol.vercel.app';

/**
 * Creates a new chat session for `url` and returns the sessionId plus the
 * full chat page URL to open. Throws on failure — callers show the error
 * message directly, since it's usually something actionable ("couldn't
 * read that page") rather than a generic failure.
 */
async function createChatSiteSession(url) {
  const response = await fetch(`${CHATSITE_ORIGIN}/api/chat/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // 'include' sends along the chatsite.ai session cookie if the person
    // is already signed in via a regular tab in this same browser
    // profile — the new session gets linked to their account for free,
    // with no separate sign-in step inside the extension.
    credentials: 'include',
    body: JSON.stringify({ url }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error ?? 'Could not start a chat for this page.');
  }

  return { sessionId: data.sessionId, chatUrl: `${CHATSITE_ORIGIN}/chat/${data.sessionId}` };
}

/**
 * Fetches the signed-in user's recent chat sessions for the popup's
 * history list. Returns [] (not a throw) for a signed-out visitor — an
 * empty list is the correct, expected result there, not an error.
 */
async function getRecentChatSiteSessions() {
  try {
    const response = await fetch(`${CHATSITE_ORIGIN}/api/chat/sessions`, {
      credentials: 'include',
    });
    if (!response.ok) return [];
    const data = await response.json();
    return data.sessions ?? [];
  } catch {
    return [];
  }
}
