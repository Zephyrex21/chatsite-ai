'use client';

import { forwardRef } from 'react';
import type { InputHTMLAttributes } from 'react';
import { cx } from '@/lib/cx';

type TextInputProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  /** Visually hides the label while keeping it in the accessibility tree. */
  hideLabel?: boolean;
  error?: string;
};

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { label, hideLabel, error, id, className, ...props },
  ref,
) {
  const inputId = id ?? props.name ?? label.toLowerCase().replace(/\s+/g, '-');
  const errorId = error ? `${inputId}-error` : undefined;

  return (
    <div className="flex w-full flex-col gap-2">
      <label htmlFor={inputId} className={hideLabel ? 'sr-only' : 'text-sm font-medium'}>
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={Boolean(error)}
        aria-describedby={errorId}
        className={cx(
          'h-12 w-full rounded-(--clay-radius-sm) border border-(--ui-line) bg-(--ui-field) px-3.5 text-base text-(--clay-text) placeholder:text-(--clay-text-muted)',
          error && 'border-(--clay-danger)',
          className,
        )}
        {...props}
      />
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-(--clay-danger)">
          {error}
        </p>
      ) : null}
    </div>
  );
});
