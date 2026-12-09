import type { ReactNode } from 'react';
import { SETTINGS_SECTIONS, type SettingsSectionId } from './sectionRequest.ts';
import type { SettingsSections } from './useSettingsSections.ts';

/** The short list at the top of Settings: each link opens its section and scrolls to it. */
export function SettingsJumpList({ jumpTo }: Readonly<Pick<SettingsSections, 'jumpTo'>>) {
  return (
    <nav aria-label="Jump to section" className="flex flex-wrap gap-2">
      {SETTINGS_SECTIONS.map(({ id, title }) => (
        <a
          key={id}
          href={`#settings-${id}`}
          data-testid={`settings-jump-${id}`}
          onClick={(e) => {
            e.preventDefault(); // no URL change: add-device links and sign-in own the hash
            jumpTo(id);
          }}
          className="inline-flex min-h-9 items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium hover:bg-[var(--surface-2)]"
        >
          {title}
        </a>
      ))}
    </nav>
  );
}

/**
 * One collapsible Settings section. Its content stays mounted while closed, so panels keep their
 * state and background work; `unmountClosed` loads it only once opened.
 */
export function SettingsSection({
  id,
  sections,
  testId = `settings-section-${id}`,
  toggleTestId = `settings-toggle-${id}`,
  unmountClosed = false,
  children,
}: Readonly<{
  id: SettingsSectionId;
  sections: SettingsSections;
  testId?: string;
  toggleTestId?: string;
  unmountClosed?: boolean;
  children: ReactNode;
}>) {
  const info = SETTINGS_SECTIONS.find((s) => s.id === id);
  const { title, hint } = info ?? { title: id, hint: '' };
  const open = sections.isOpen(id);
  const bodyId = `settings-${id}-body`;
  return (
    <section id={`settings-${id}`} data-testid={testId} className="flex scroll-mt-4 flex-col">
      <h2>
        <button
          type="button"
          data-testid={toggleTestId}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => sections.toggle(id)}
          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3 text-left text-base font-bold"
        >
          <span className="min-w-0">
            {title} <span className="block text-xs font-normal text-[var(--muted)]">{hint}</span>
          </span>
          <span aria-hidden="true" className="text-xs">
            {open ? '▲' : '▼'}
          </span>
        </button>
      </h2>
      <div id={bodyId} hidden={!open}>
        {(open || !unmountClosed) && <div className="flex flex-col gap-4 pt-3">{children}</div>}
      </div>
    </section>
  );
}
