// @vitest-environment happy-dom
import { EXAMPLE_COURSE_ID } from '@flash/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADVANCED_FEATURES_KEY,
  resetAdvancedFeaturesCache,
} from '../src/library/advancedFeatures.ts';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { flush, mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
beforeEach(() => {
  localStorage.clear();
  resetAdvancedFeaturesCache();
  localStorage.setItem(ADVANCED_FEATURES_KEY, '1');
});
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.clear();
  resetAdvancedFeaturesCache();
});

describe('Courses & Lesson Pages empty states and example loader', () => {
  it('loads the built-in example course and lesson pages from the empty state', async () => {
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, { initialEvents: [] });
    const m = mounted;
    await vi.waitFor(async () => {
      await flush(1);
      expect(byTestId(m, 'load-example-course-btn')).not.toBeNull();
      expect(byTestId(m, 'load-example-page-btn')).not.toBeNull();
    });

    await click(must(byTestId(m, 'load-example-course-btn')));
    await flush(2);

    expect(byTestId(m, `course-card-${EXAMPLE_COURSE_ID}`)).not.toBeNull();
    expect(byTestId(m, 'course-item-locked-1')).not.toBeNull();
    expect(byTestId(m, 'page-row-example-how-lesson-pages-work')).not.toBeNull();
    expect(byTestId(m, 'page-row-example-putting-it-together')).not.toBeNull();
  });
});
