import { Hero } from '@/components/marketing/Hero';
import { RecentChats } from '@/components/marketing/RecentChats';
import { HowItWorks } from '@/components/marketing/HowItWorks';
import { FeaturesSection } from '@/components/marketing/FeaturesSection';

export const metadata = { alternates: { canonical: '/' } };
export default function Home() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'WebApplication',
            name: 'ChatSite',
            url: 'https://chatsite-ai-indol.vercel.app',
            applicationCategory: 'ProductivityApplication',
            operatingSystem: 'Web',
            softwareVersion: '3.0',
          }),
        }}
      />
      <Hero />
      <RecentChats />
      <HowItWorks />
      <FeaturesSection />
      <section
        className="marketing-section marketing-wrap faq"
        id="faq"
        aria-labelledby="faq-title"
      >
        <h2 id="faq-title">Questions, answered.</h2>
        {[
          [
            'Which pages can I chat with?',
            'Paste a public article, product page or documentation link. Pages behind a login, paywall or access restriction may be unavailable.',
          ],
          [
            'How do I check an answer?',
            'Open a numbered citation to see the passage and visit its source. Use Sources to see all linked pages and the excerpts cited so far.',
          ],
          [
            'Can I compare two websites?',
            'Open Tools and choose Compare with another page. Add a second URL, then ask about the differences.',
          ],
          [
            'Who can see my chat?',
            'Signed-in chats belong to your account. Keep guest chat URLs private. A shared link lets anyone who has it read the conversation and future messages until you revoke it.',
          ],
        ].map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </section>
    </>
  );
}
