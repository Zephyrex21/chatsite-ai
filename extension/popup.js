const chatButton = document.getElementById('chat-with-page');
const chatButtonLabel = document.getElementById('chat-button-label');
const statusEl = document.getElementById('status');
const recentListEl = document.getElementById('recent-list');
const currentFaviconEl = document.getElementById('current-favicon');
const currentTitleEl = document.getElementById('current-title');
const shortcutHintEl = document.getElementById('shortcut-hint');

function showStatus(message, kind) {
  statusEl.textContent = message;
  statusEl.hidden = false;
  statusEl.className = `status ${kind}`;
}

function setButtonLoading(isLoading) {
  chatButton.disabled = isLoading;
  chatButton.querySelector('.icon')?.remove();
  chatButton.querySelector('.spinner')?.remove();
  const marker = document.createElement('span');
  marker.className = isLoading ? 'spinner' : 'icon';
  if (!isLoading) marker.textContent = '💬';
  chatButton.insertBefore(marker, chatButtonLabel);
  chatButtonLabel.textContent = isLoading ? 'Reading the page…' : 'Chat with this page';
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

function isSupportedUrl(url) {
  return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
}

async function renderCurrentPage() {
  const tab = await getActiveTab();
  if (!tab || !isSupportedUrl(tab.url)) {
    currentTitleEl.textContent = "This page can't be chatted with";
    chatButton.disabled = true;
    return null;
  }

  currentTitleEl.textContent = tab.title || tab.url;
  if (tab.favIconUrl) {
    currentFaviconEl.src = tab.favIconUrl;
  } else {
    currentFaviconEl.remove();
  }
  return tab;
}

async function renderShortcutHint() {
  const commands = await chrome.commands.getAll();
  const command = commands.find((c) => c.name === 'chat-with-page');
  if (command?.shortcut) {
    shortcutHintEl.textContent = command.shortcut;
    shortcutHintEl.hidden = false;
  }
}

chatButton.addEventListener('click', async () => {
  setButtonLoading(true);
  statusEl.hidden = true;

  const tab = await getActiveTab();
  if (!tab || !isSupportedUrl(tab.url)) {
    showStatus("Can't chat with this page (not a regular website).", 'error');
    setButtonLoading(false);
    return;
  }

  try {
    const { chatUrl } = await createChatSiteSession(tab.url);
    await chrome.tabs.create({ url: chatUrl });
    window.close();
  } catch (err) {
    showStatus(err instanceof Error ? err.message : 'Something went wrong.', 'error');
    setButtonLoading(false);
  }
});

async function renderRecentChats() {
  const sessions = await getRecentChatSiteSessions();

  if (sessions.length === 0) {
    // Covers both "signed out" and "signed in with no history yet" —
    // deliberately the same gentle message either way rather than a
    // scary "you're not logged in" error, since guest use is a fully
    // supported, intentional mode for this product, not a broken state.
    recentListEl.innerHTML = `
      <p class="muted sign-in-note">
        Sign in on <a href="https://chatsite-ai-indol.vercel.app" target="_blank" rel="noopener">chatsite-ai-indol.vercel.app</a>
        to see your chat history here.
      </p>
    `;
    return;
  }

  recentListEl.innerHTML = '';
  for (const session of sessions.slice(0, 5)) {
    const link = document.createElement('a');
    link.className = 'recent-item';
    link.href = `https://chatsite-ai-indol.vercel.app/chat/${session.id}`;
    link.target = '_blank';
    link.rel = 'noopener';

    const dot = document.createElement('span');
    dot.className = 'dot';
    const label = document.createElement('span');
    label.textContent = session.site.title ?? session.site.url;

    link.appendChild(dot);
    link.appendChild(label);
    recentListEl.appendChild(link);
  }
}

renderCurrentPage();
renderShortcutHint();
renderRecentChats();
