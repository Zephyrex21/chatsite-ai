import { Link2, ScanSearch, MessagesSquare } from 'lucide-react';

const STEPS = [
  {
    icon: Link2,
    title: 'Paste a link',
    description: 'Start with a public article, documentation page, or product site.',
  },
  {
    icon: ScanSearch,
    title: 'Read the page',
    description:
      'ChatSite extracts and indexes the page so it can find the passages relevant to your question.',
  },
  {
    icon: MessagesSquare,
    title: 'Ask a question',
    description: 'Get an answer as it streams and open its citations to check the original text.',
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="marketing-section marketing-wrap">
      <h2>How it works</h2>
      <ol className="workflow-list">
        {STEPS.map(({ icon: Icon, title, description }, index) => (
          <li key={title} className="workflow-step">
            <div className="flex items-center justify-between">
              <span className="feature-icon">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <span className="workflow-number" aria-hidden="true">
                0{index + 1}
              </span>
            </div>
            <h3>{title}</h3>
            <p>{description}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
