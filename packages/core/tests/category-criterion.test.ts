import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { matchesCategoryCriterion, type CategoryMatchMode } from '../src/study/filter.ts';

/** The rule written out plainly: a wanted tag matches itself and its `::` children. */
function naive(tags: string[], mode: CategoryMatchMode, wanted: string[]): boolean {
  const has = (w: string) => {
    const key = w.normalize('NFC').trim().toLowerCase();
    return tags.some((t) => t === key || t.startsWith(`${key}::`));
  };
  if (wanted.length === 0) return true;
  if (mode === 'any') return wanted.some(has);
  if (mode === 'all') return wanted.every(has);
  return !wanted.some(has);
}

// Few letters and many colons, so nesting, `:::` runs and repeated tags come up often.
const tag = fc
  .array(fc.constantFrom('a', 'b', ':', '::', ' ', 'A'), { maxLength: 6 })
  .map((p) => p.join(''));

describe('matchesCategoryCriterion', () => {
  it('matches a tag and its parents, as written out plainly', () => {
    void fc.assert(
      fc.property(
        fc.array(tag, { maxLength: 5 }),
        fc.constantFrom<CategoryMatchMode>('any', 'all', 'none'),
        fc.array(tag, { maxLength: 4 }),
        (tags, mode, wanted) => {
          const tagsLower = tags.map((t) => t.toLowerCase());
          expect(matchesCategoryCriterion(tagsLower, { mode, tags: wanted })).toBe(
            naive(tagsLower, mode, wanted),
          );
        },
      ),
      { numRuns: 2000 },
    );
  });
});
