importScripts('chatsite-api.js');

const PAGE_MENU_ID = 'chatsite-chat-with-page';
const SELECTION_MENU_ID = 'chatsite-chat-with-selection';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: PAGE_MENU_ID,
    title: 'Chat with this page in ChatSite',
    contexts: ['page'],
  });
  chrome.contextMenus.create({
    id: SELECTION_MENU_ID,
    title: 'Ask ChatSite about "%s"',
    contexts: ['selection'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.url || !isSupportedUrl(tab.url)) {
    notifyUnsupportedPage();
    return;
  }

  if (info.menuItemId === PAGE_MENU_ID) {
    await openChatForUrl(tab.url);
  } else if (info.menuItemId === SELECTION_MENU_ID && info.selectionText) {
    await openChatForUrl(tab.url, buildSelectionQuestion(info.selectionText));
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'chat-with-page') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !isSupportedUrl(tab.url)) {
    notifyUnsupportedPage();
    return;
  }
  await openChatForUrl(tab.url);
});

function isSupportedUrl(url) {
  return url.startsWith('http://') || url.startsWith('https://');
}

function notifyUnsupportedPage() {
  chrome.notifications?.create({
    type: 'basic',
    iconUrl: 'icons/icon-128.png',
    title: 'ChatSite',
    message: "This page can't be chatted with — it's not a regular website.",
  });
}

/**
 * A selection gets phrased as an explicit question rather than passed
 * through as raw quoted text — "Explain this: ..." gives Gemini a clear
 * instruction instead of a bare fragment it has to guess the intent of.
 * Truncated well under the question-length limit ChatService enforces
 * (4000 chars) — a highlighted selection is realistically a sentence or
 * two, and a much shorter cap here keeps the auto-sent question readable
 * in the chat history rather than a wall of pasted text.
 */
const MAX_SELECTION_CHARS = 500;

function buildSelectionQuestion(selectionText) {
  const trimmed = selectionText.trim().slice(0, MAX_SELECTION_CHARS);
  return `Explain this: "${trimmed}"`;
}

/**
 * Shared by the context-menu handlers above, the keyboard command, and
 * popup.js (via chrome.runtime.sendMessage) — one place that creates a
 * session and opens the resulting chat, rather than several slightly
 * different copies of the same few lines.
 *
 * Shows progress on the toolbar badge while the request is in flight —
 * the context-menu and keyboard-shortcut flows have no popup UI open to
 * show a spinner in, so without this there'd be several seconds of
 * complete silence after clicking (scraping + suggestion generation +
 * chunking/embedding all happen before the new tab opens).
 */
async function openChatForUrl(url, initialQuestion) {
  chrome.action.setBadgeText({ text: '···' });
  chrome.action.setBadgeBackgroundColor({ color: '#5347D9' });

  try {
    const { sessionId } = await createChatSiteSession(url);
    const chatUrl = initialQuestion
      ? `https://chatsite-ai-indol.vercel.app/chat/${sessionId}?q=${encodeURIComponent(initialQuestion)}`
      : `https://chatsite-ai-indol.vercel.app/chat/${sessionId}`;
    await chrome.tabs.create({ url: chatUrl });
  } catch (err) {
    chrome.notifications?.create({
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title: 'ChatSite',
      message: err instanceof Error ? err.message : 'Could not start a chat for this page.',
    });
    console.error('ChatSite extension: failed to create session', err);
  } finally {
    chrome.action.setBadgeText({ text: '' });
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'CHATSITE_OPEN_CHAT') {
    openChatForUrl(message.url, message.initialQuestion).then(
      () => sendResponse({ ok: true }),
      (err) => sendResponse({ ok: false, error: String(err) }),
    );
    return true; // keep the message channel open for the async response
  }
});
