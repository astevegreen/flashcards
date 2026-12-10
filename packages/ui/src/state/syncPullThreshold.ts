/**
 * A pull smaller than this is applied on the main thread while the replay worker isn't hydrated,
 * and the worker stays un-hydrated. Hydrating costs the main thread a serialize and a postMessage
 * clone of the whole collection (~130 + ~470 ms at 20k cards on a desktop, 3-5x on phones), while
 * applying 2,000 reviews on the main thread is ~40-50 ms at any collection size, about what the
 * worker route costs the main thread from 2k cards up (hydrate, patch clone and merge, ~47 ms).
 * It matches `LOCAL_SNAPSHOT_MAX_EVERY_EVENTS`, the most a boot replays on the main thread.
 *
 * Its own import-free module so the e2e suite (`tests/e2e/sync.spec.ts`) can size its pulls by it.
 */
export const MAIN_THREAD_PULL_MAX_EVENTS = 2000;
