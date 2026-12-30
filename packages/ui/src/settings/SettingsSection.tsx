import type { ReactNode } from 'react';
import { SectionValue } from './SectionValue.tsx';
import { SETTINGS_SECTIONS, type SettingsSectionId } from './sectionRequest.ts';
import type { SettingsSections } from './useSettingsSections.ts';

/**
 * One collapsible Settings section; its row shows what it is set to. Its content stays mounted while closed, so panels keep their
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
  const title = SETTINGS_SECTIONS.find((s) => s.id === id)?.title ?? id;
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
            {title} <SectionValue id={id} />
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
