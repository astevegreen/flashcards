import type { ReactNode } from 'react';

// Plain words and their explainers. Imported only by lazy screens (§8), and kept in one module so
// they cost the initial chunk's preload map one entry, not two.

/**
 * A "?" beside a technical term that opens a short explanation. A native `<details>`, so it works
 * by keyboard and screen reader with no script; open, it takes its own line in a wrapping row.
 */
export function Explain({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <details className="text-[11px] font-normal text-[var(--muted)] open:w-full">
      <summary
        aria-label={`What does "${term}" mean?`}
        title={`What does "${term}" mean?`}
        className="touch-expand inline-flex h-6 w-6 cursor-pointer list-none items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] font-semibold hover:text-[var(--fg)] [&::-webkit-details-marker]:hidden"
      >
        ?
      </summary>
      <p className="mt-1">{children}</p>
    </details>
  );
}

/**
 * Plain words on screen; the precise term in the tooltip and, since a `title` is not read out
 * reliably, in text only screen readers get.
 */
export function PlainTerm({ plain, precise }: Readonly<{ plain: string; precise: string }>) {
  return (
    <span title={precise}>
      {plain}
      <span className="sr-only"> ({precise})</span>
    </span>
  );
}
