'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Command,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { Signal } from './Signal';

export const EXAMPLES = [
  {
    label: 'NASA',
    url: 'https://science.nasa.gov/mars/facts/',
    source: 'NASA Science · Mars Facts',
    question: 'How long is a year on Mars?',
    answer:
      'A year on Mars lasts 687 Earth days. That’s about 1.9 times as long as a year on Earth.',
  },
  {
    label: 'MDN CSS Grid',
    url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout',
    source: 'MDN · CSS grid layout',
    question: 'What can CSS Grid do?',
    answer:
      'CSS Grid arranges content in two dimensions, so you can control rows and columns together.',
  },
  {
    label: 'ECHO',
    url: 'https://echo-ai-portfolio.vercel.app/',
    source: 'ECHO · Saurabh Raj Shekhar',
    question: 'What can I ask ECHO?',
    answer:
      'Ask about Saurabh’s projects, see how he uses a skill in code, or compare his work with a job description.',
  },
] as const;

const STAGES = ['Link', 'Read', 'Answer'];

export function HeroIllustration({
  example,
  onAdvance,
}: {
  example: (typeof EXAMPLES)[number];
  onAdvance?: () => void;
}) {
  const reduced = useReducedMotion();
  const [stage, setStage] = useState(0);
  const [paused, setPaused] = useState(false);
  const [replay, setReplay] = useState(0);
  const [visible, setVisible] = useState(true);
  const terminal = useRef<HTMLElement>(null);
  const active = reduced && !paused ? 2 : stage;
  const playing = visible && !paused && !reduced;

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry?.isIntersecting ?? false),
    );
    if (terminal.current) observer.observe(terminal.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || stage === 2) return;
    const timer = window.setTimeout(() => setStage(stage + 1), stage === 0 ? 1250 : 1400);
    return () => window.clearTimeout(timer);
  }, [playing, stage, replay]);

  useEffect(() => {
    if (!playing || stage !== 2 || !onAdvance) return;
    const timeout = window.setTimeout(() => {
      if (!document.hidden && !terminal.current?.contains(document.activeElement)) onAdvance();
    }, 7000);
    return () => clearTimeout(timeout);
  }, [playing, stage, onAdvance]);

  return (
    <section
      ref={terminal}
      aria-label="ChatSite product demo"
      className="terminal-frame"
      data-paused={!playing}
    >
      <div className="terminal">
        <div className="terminal-bar">
          <div className="window-lights" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <span className="inline-flex items-center gap-2">
            <Command size={13} aria-hidden="true" /> ChatSite Demo
          </span>
          <div className="flex justify-end">
            {!reduced && (
              <button
                type="button"
                aria-label={paused ? 'Play demo' : 'Pause demo'}
                onClick={() => setPaused(!paused)}
              >
                {paused ? <Play size={15} /> : <Pause size={15} />}
              </button>
            )}
            <button
              type="button"
              aria-label="Replay product demo"
              onClick={() => {
                setStage(0);
                setPaused(false);
                setReplay((count) => count + 1);
              }}
            >
              <RotateCcw size={15} />
            </button>
          </div>
        </div>
        <div key={replay} className="terminal-body">
          <div className="command-line">
            <ChevronRight size={18} aria-hidden="true" />
            <span>read</span>
            <span className="command-url">{example.url.replace('https://', '')}</span>
          </div>
          <div className="command-status">
            {active === 2 ? <Check size={14} /> : <i aria-hidden="true" />}
            {['Opening page…', 'Reading the page…', 'Page indexed'][active]}
          </div>
          <Signal playing={playing} />
          <div className="command-line question-line">
            <ChevronRight size={18} aria-hidden="true" />
            <span>{example.question}</span>
          </div>
          <div className="terminal-answer">
            <Sparkles size={17} aria-hidden="true" />
            <div>
              {active === 2 ? (
                <p className="answer-words">
                  {example.answer.split(' ').map((word, index) => (
                    <span key={index} style={{ animationDelay: index * 38 + 'ms' }}>
                      {word}{' '}
                    </span>
                  ))}
                </p>
              ) : (
                <div aria-hidden="true" className="terminal-loading">
                  <i />
                  <i />
                </div>
              )}
              <a
                className="source-link"
                href={example.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>1</span> {example.source} <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
        <div className="terminal-stages" role="group" aria-label="Demo stages">
          {STAGES.map((label, index) => (
            <button
              type="button"
              key={label}
              aria-pressed={active === index}
              onClick={() => {
                setStage(index);
                setPaused(true);
              }}
            >
              <span />
              {label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
