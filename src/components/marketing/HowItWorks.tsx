import { Link2, ScanSearch, MessagesSquare } from 'lucide-react';

const STEPS = [
  {
    icon: Link2,
    title: 'Paste a link',
    description: 'Start with a public article, documentation page, or product site.',
  },
  {
    icon: ScanSearch,
    title: 'Find relevant passages',
    description: 'ChatSite finds the passages that relate to your question.',
  },
  {
    icon: MessagesSquare,
    title: 'Check the answer',
    description: 'Follow the answer as it appears. Open any citation to read the original passage.',
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="marketing-section marketing-wrap">
      <h2>How it works</h2>
      <ol className="workflow-list">
        {STEPS.map(({ icon: Icon, title, description }) => (
          <li key={title} className="workflow-step">
            <span className="feature-icon">
              <Icon className="size-5" aria-hidden="true" />
            </span>

            <h3>{title}</h3>
            <p>{description}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
