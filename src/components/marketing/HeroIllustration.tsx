'use client';

import { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  FileText,
  Globe2,
  Link2,
  RotateCcw,
  ScanLine,
  Sparkles,
} from 'lucide-react';

const STAGES = ['Link', 'Read', 'Answer'];
const LAST_STAGE = STAGES.length - 1;

export function HeroIllustration() {
  const reducedMotion = useReducedMotion();
  const [stage, setStage] = useState(0);
  const [playing, setPlaying] = useState(true);
  const activeStage = reducedMotion && playing ? LAST_STAGE : stage;

  useEffect(() => {
    if (!playing || reducedMotion || stage === LAST_STAGE) return;
    const timer = window.setTimeout(() => setStage(stage + 1), 1350);
    return () => window.clearTimeout(timer);
  }, [playing, reducedMotion, stage]);

  return (
    <section className="product-demo" aria-label="ChatSite product demo" data-stage={activeStage}>
      <div className="demo-toolbar">
        <div className="demo-window-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <span>Product demo</span>
        <button
          type="button"
          className="demo-replay"
          aria-label="Replay product demo"
          title="Replay product demo"
          onClick={() => {
            setStage(0);
            setPlaying(!reducedMotion);
          }}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
        </button>
      </div>

      <div className="demo-content">
        <div className="demo-address">
          <Globe2 className="size-4 shrink-0" aria-hidden="true" />
          <span>developer.mozilla.org / CSS grid layout</span>
          <Link2 className="ml-auto size-4 shrink-0" aria-hidden="true" />
        </div>

        <div className="demo-flow" aria-hidden="true">
          <span />
          <ArrowDown className="size-3.5" />
          <span />
        </div>

        <div className="demo-document">
          <div className="demo-document-icon" aria-hidden="true">
            <FileText className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p>CSS grid layout</p>
            <small>MDN Web Docs</small>
          </div>
          <span className="demo-status">
            {activeStage === 0 ? (
              <Link2 size={13} aria-hidden="true" />
            ) : activeStage === 1 ? (
              <ScanLine size={13} aria-hidden="true" />
            ) : (
              <Check size={13} aria-hidden="true" />
            )}
            {['URL added', 'Reading', 'Indexed'][activeStage]}
          </span>
          <span className="demo-scan" aria-hidden="true" />
        </div>

        <div className="demo-conversation">
          <p className="demo-question">What can CSS Grid do?</p>
          <div className="demo-answer" data-pending={activeStage < LAST_STAGE}>
            <Sparkles className="demo-answer-icon size-4 shrink-0" aria-hidden="true" />
            <div className="demo-answer-content">
              <p>
                CSS Grid arranges content in two dimensions, so you can control rows and columns
                together. <sup>1</sup>
              </p>
              <a
                href="https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout"
                className="demo-source"
                target="_blank"
                rel="noopener noreferrer"
              >
                <FileText className="size-3" aria-hidden="true" />
                MDN · CSS grid layout
                <ArrowUpRight className="size-3" aria-hidden="true" />
              </a>
            </div>
            {activeStage < LAST_STAGE && (
              <div className="demo-answer-placeholder" aria-hidden="true">
                <span />
                <span />
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="demo-stages" role="group" aria-label="Demo stages">
        {STAGES.map((label, index) => (
          <button
            key={label}
            className="demo-stage"
            type="button"
            aria-pressed={activeStage === index}
            onClick={() => {
              setPlaying(false);
              setStage(index);
            }}
          >
            <span aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
