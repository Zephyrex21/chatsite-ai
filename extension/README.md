# ChatSite Chrome Extension (v1.1)

Right-click any page → opens a grounded AI chat about it on ChatSite.
Highlight text and right-click → asks specifically about that selection.
Click the toolbar icon for the same shortcuts plus a recent-chats list.
Keyboard shortcut (default Ctrl+Shift+Y / Cmd+Shift+Y on Mac) works too.

## What's new in v1.1

- **Bigger, dark-mode-aware popup** (380px, respects OS light/dark preference)
- **"Ask ChatSite about this selection"** — right-click highlighted text specifically,
  rather than only ever chatting about the whole page
- **Keyboard shortcut** — chat with the current page without touching the mouse
  (customizable at chrome://extensions/shortcuts)
- **Loading feedback** — a toolbar badge ("···") shows while a session is being
  created via the context menu or shortcut, since that can take a few seconds
  (scraping + suggestion generation + chunking/embedding all happen first)
- **Current-page preview** in the popup, so you can confirm what you're about
  to chat with before clicking
- **Guards against unsupported pages** (chrome://, extension pages, local files)
  in every entry point, not just the popup — right-clicking one of those now
  shows a clear notification instead of silently failing

## Files

- `manifest.json` — Manifest V3 config, including the `commands` (keyboard shortcut) block
- `background.js` — registers both context-menu items and the keyboard command,
  creates the session, opens the chat tab, shows badge/notification feedback
- `chatsite-api.js` — shared fetch helpers (session creation, recent-chats list)
- `popup.html` / `popup.css` / `popup.js` — the toolbar-icon popup UI
- `icons/` — 16/48/128px icons in the ChatSite brand color

## Requires a matching small change on the web app side

The "ask about this selection" feature opens `/chat/{id}?q=<question>` — the
chat page needs to auto-send that question on load. This was added to
`src/app/(main)/chat/[sessionId]/page.tsx` in the same delivery as this
extension update. If you're running an older deployed version of ChatSite
without that change, the `?q=` param will just be ignored (the chat opens
normally, with an empty composer) rather than erroring — but redeploy the
updated web app zip alongside this extension for the feature to actually work.

## One known, unverified thing (unchanged from v1.0)

`chatsite-api.js` sends `credentials: 'include'` on its fetch calls, intending
to reuse a signed-in user's existing ChatSite session cookie so new chats
link to their account and their recent chats show up in the popup — no
separate sign-in inside the extension.

This depends on the exact `SameSite` attribute Auth.js sets on that session
cookie, and hasn't been confirmed working or broken yet. The core
"chat with this page" flow doesn't depend on this at all and works regardless,
since guest sessions need no cookie.
