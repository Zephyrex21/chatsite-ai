/**
 * ChatSite embeddable widget. Loaded via:
 *   <script src="https://your-chatsite-deployment/widget.js" data-widget="PUBLIC_KEY" async></script>
 *
 * Deliberately plain, dependency-free JS (no bundler, no framework) —
 * this runs on someone else's website with an unknown build setup, so
 * it needs to work standing entirely on its own. Everything is scoped
 * inside a Shadow DOM specifically so the host page's own CSS can never
 * leak in and break the widget's layout (and vice versa).
 *
 * Conversation state lives only in this script's memory for the current
 * page view — nothing is persisted server-side (see WidgetService's doc
 * comment for why) and nothing is persisted here either. Reloading the
 * host page starts a fresh conversation.
 */
(function () {
  'use strict';

  var currentScript = document.currentScript;
  if (!currentScript) return;

  var publicKey = currentScript.getAttribute('data-widget');
  if (!publicKey) {
    console.error('[ChatSite widget] Missing required data-widget attribute.');
    return;
  }

  var apiBase = new URL(currentScript.src).origin;
  var history = []; // { role: 'user' | 'assistant', content: string }[]
  var isOpen = false;
  var isSending = false;

  var host = document.createElement('div');
  host.style.all = 'initial';
  host.setAttribute('aria-hidden', 'false');
  document.body.appendChild(host);
  var root = host.attachShadow({ mode: 'open' });

  root.innerHTML =
    '<style>' +
    ':host { all: initial; }' +
    '* { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }' +
    '.bubble {' +
    '  position: fixed; bottom: 20px; right: 20px; width: 56px; height: 56px; border-radius: 9999px;' +
    '  background: #4f46e5; color: #fff; border: none; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,0.25);' +
    '  display: flex; align-items: center; justify-content: center; font-size: 24px; z-index: 2147483000;' +
    '}' +
    '.panel {' +
    '  position: fixed; bottom: 88px; right: 20px; width: 340px; max-width: calc(100vw - 40px); height: 480px;' +
    '  max-height: calc(100vh - 120px); background: #fff; border-radius: 12px; box-shadow: 0 10px 40px rgba(0,0,0,0.25);' +
    '  display: none; flex-direction: column; overflow: hidden; z-index: 2147483000;' +
    '}' +
    '.panel.open { display: flex; }' +
    '.header {' +
    '  padding: 12px 14px; background: #4f46e5; color: #fff; font-size: 14px; font-weight: 600;' +
    '  display: flex; align-items: center; justify-content: space-between;' +
    '}' +
    '.header button { background: none; border: none; color: #fff; font-size: 18px; cursor: pointer; line-height: 1; }' +
    '.messages { flex: 1; overflow-y: auto; padding: 12px; font-size: 13px; line-height: 1.5; color: #1f2937; }' +
    '.msg { margin-bottom: 10px; white-space: pre-wrap; }' +
    '.msg.user { text-align: right; }' +
    '.msg.user .bubble-text { display: inline-block; background: #4f46e5; color: #fff; border-radius: 10px 10px 2px 10px; padding: 6px 10px; max-width: 85%; }' +
    '.msg.assistant .bubble-text { display: inline-block; background: #f3f4f6; color: #1f2937; border-radius: 10px 10px 10px 2px; padding: 6px 10px; max-width: 85%; }' +
    '.empty { color: #9ca3af; font-size: 13px; padding: 20px 4px; text-align: center; }' +
    '.composer { display: flex; border-top: 1px solid #e5e7eb; padding: 8px; gap: 6px; }' +
    '.composer input {' +
    '  flex: 1; border: 1px solid #d1d5db; border-radius: 8px; padding: 8px 10px; font-size: 13px; outline: none;' +
    '}' +
    '.composer input:focus { border-color: #4f46e5; }' +
    '.composer button {' +
    '  background: #4f46e5; color: #fff; border: none; border-radius: 8px; padding: 0 14px; font-size: 13px; cursor: pointer;' +
    '}' +
    '.composer button:disabled { opacity: 0.5; cursor: default; }' +
    '.footer { padding: 6px 12px; font-size: 10px; color: #9ca3af; text-align: center; border-top: 1px solid #f3f4f6; }' +
    '</style>' +
    '<button class="bubble" aria-label="Open chat" type="button">\u{1F4AC}</button>' +
    '<div class="panel">' +
    '  <div class="header"><span>Ask a question</span><button type="button" aria-label="Close chat">\u2715</button></div>' +
    '  <div class="messages"><div class="empty">Ask anything about this page.</div></div>' +
    '  <form class="composer">' +
    '    <input type="text" placeholder="Type your question…" autocomplete="off" />' +
    '    <button type="submit">Send</button>' +
    '  </form>' +
    '  <div class="footer">Powered by ChatSite</div>' +
    '</div>';

  var bubbleButton = root.querySelector('.bubble');
  var panel = root.querySelector('.panel');
  var closeButton = root.querySelector('.header button');
  var messagesEl = root.querySelector('.messages');
  var form = root.querySelector('.composer');
  var input = root.querySelector('.composer input');
  var sendButton = root.querySelector('.composer button[type="submit"]');

  function setOpen(next) {
    isOpen = next;
    panel.classList.toggle('open', isOpen);
    if (isOpen) input.focus();
  }

  bubbleButton.addEventListener('click', function () {
    setOpen(!isOpen);
  });
  closeButton.addEventListener('click', function () {
    setOpen(false);
  });

  function clearEmptyState() {
    var empty = messagesEl.querySelector('.empty');
    if (empty) empty.remove();
  }

  function appendMessage(role, text) {
    clearEmptyState();
    var row = document.createElement('div');
    row.className = 'msg ' + role;
    var bubbleText = document.createElement('span');
    bubbleText.className = 'bubble-text';
    bubbleText.textContent = text;
    row.appendChild(bubbleText);
    messagesEl.appendChild(row);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return bubbleText;
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var question = input.value.trim();
    if (!question || isSending) return;

    input.value = '';
    appendMessage('user', question);
    var answerEl = appendMessage('assistant', '');
    isSending = true;
    sendButton.disabled = true;

    var requestHistory = history.slice();

    fetch(apiBase + '/api/widget/' + encodeURIComponent(publicKey) + '/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: question, history: requestHistory }),
    })
      .then(function (response) {
        if (!response.ok || !response.body) {
          return response
            .json()
            .catch(function () {
              return { error: 'Something went wrong.' };
            })
            .then(function (data) {
              throw new Error(data.error || 'Something went wrong.');
            });
        }

        var reader = response.body.getReader();
        var decoder = new TextDecoder();
        var fullText = '';

        function readChunk() {
          return reader.read().then(function (result) {
            if (result.done) return;
            var chunkText = decoder.decode(result.value, { stream: true });
            fullText += chunkText;
            // Strip the trailing NUL-prefixed citation payload (if any)
            // before displaying — the widget shows plain answers only,
            // it doesn't render a citation panel.
            var nulIndex = fullText.indexOf('\u0000');
            answerEl.textContent = nulIndex === -1 ? fullText : fullText.slice(0, nulIndex);
            messagesEl.scrollTop = messagesEl.scrollHeight;
            return readChunk();
          });
        }

        return readChunk().then(function () {
          var nulIndex = fullText.indexOf('\u0000');
          var visibleAnswer = nulIndex === -1 ? fullText : fullText.slice(0, nulIndex);
          history.push({ role: 'user', content: question });
          history.push({ role: 'assistant', content: visibleAnswer });
        });
      })
      .catch(function (err) {
        answerEl.textContent =
          'Sorry, something went wrong: ' + (err && err.message ? err.message : 'unknown error');
      })
      .finally(function () {
        isSending = false;
        sendButton.disabled = false;
      });
  });
})();
