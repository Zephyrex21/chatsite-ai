import Link from 'next/link';
export const metadata = {
  title: 'Privacy and sharing | ChatSite',
  alternates: { canonical: '/privacy' },
};
export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-6 py-14 leading-7">
      <Link href="/" className="text-(--ui-link)">
        ← ChatSite
      </Link>
      <h1 className="text-4xl font-bold tracking-tight">Privacy and sharing</h1>
      <h2 className="text-xl font-bold">Public pages only</h2>
      <p>
        ChatSite sends URLs to a scraping provider and uses an AI provider to process page content,
        questions and relevant conversation history. Avoid private links, access tokens and
        confidential information. Extracted pages and their search indexes can be reused across
        chats.
      </p>
      <h2 className="text-xl font-bold">Conversations</h2>
      <p>
        Messages are saved on the server. Signed-in chats are linked to your account. Anyone with a
        guest chat URL can access that chat. Keep the URL private and delete sensitive conversations
        using the trash button before leaving. Guest chats have no guaranteed automatic deletion
        date.
      </p>
      <p>
        Signed-in users’ chat names and pins are stored in Redis for account history across devices.
        These labels are excluded from shared links. A shared link includes future messages. Choose
        Revoke link to disable it. Revocation cannot recall copies already downloaded. Deleting a
        chat can leave cached public page text until cleanup.
      </p>
      <h2 className="text-xl font-bold">Browser storage</h2>
      <p>
        Drafts and newly saved personal keys use tab storage by default. Keys saved with Remember or
        earlier versions remain in browser storage until cleared or saved again in tab mode. Keys
        are sent to the server for provider requests. Clear them in key settings before leaving a
        shared device.
      </p>
      <h2 className="text-xl font-bold">Operations</h2>
      <p>
        ChatSite uses authentication cookies, rate limits, usage counts, hosting analytics and error
        monitoring to operate the service.
      </p>
    </main>
  );
}
