import { BookOpen, FolderClock, Globe2, Share2 } from 'lucide-react';

const FEATURES = [
  {
    icon: BookOpen,
    title: 'Check the source',
    description:
      'Open a citation to read the passage behind an answer and visit the original page.',
  },
  {
    icon: Globe2,
    title: 'Work across pages',
    description: 'Add more sources to a conversation or explore pages on the same site.',
  },
  {
    icon: FolderClock,
    title: 'Pick up where you left off',
    description: 'Sign in to save conversations and search them by page title or URL.',
  },
  {
    icon: Share2,
    title: 'Share or export a conversation',
    description:
      'Copy an answer with its sources, send a read-only link, or download the chat as Markdown.',
  },
];

export function FeaturesSection() {
  return (
    <section id="features" className="feature-section">
      <div className="marketing-section marketing-wrap">
        <h2>What you can do with a chat</h2>
        <div className="feature-grid">
          {FEATURES.map(({ icon: Icon, title, description }) => (
            <article key={title} className="feature-card">
              <span className="feature-icon">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <div>
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
