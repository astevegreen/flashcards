import { describe, expect, it } from 'vitest';
import { readBodyCapped, readTextCapped, streamBodyCapped } from '../src/net/read-capped.ts';

class TooLarge extends Error {
  constructor(readonly declared?: number) {
    super('too large');
  }
}
const tooLarge = (declared?: number) => new TooLarge(declared);

/** A body that hands out `chunks` one by one and records how many were pulled. */
function streamed(chunks: number[], headers?: Record<string, string>) {
  let pulled = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const size = chunks[pulled];
      if (size === undefined) {
        controller.close();
        return;
      }
      pulled += 1;
      controller.enqueue(new Uint8Array(size).fill(pulled));
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    res: new Response(body, headers ? { headers } : {}),
    pulled: () => pulled,
    cancelled: () => cancelled,
  };
}

describe('readBodyCapped (P8)', () => {
  it('returns the whole body when it fits', async () => {
    const { res } = streamed([3, 4]);
    const bytes = await readBodyCapped(res, 10, { tooLarge });
    expect([...bytes]).toEqual([1, 1, 1, 2, 2, 2, 2]);
  });

  it('refuses a declared Content-Length over the cap before reading', async () => {
    const s = streamed([1], { 'content-length': '11' });
    const err = await readBodyCapped(s.res, 10, { tooLarge }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TooLarge);
    expect((err as TooLarge).declared).toBe(11);
    // A ReadableStream may pre-pull one chunk on its own; the reader takes none.
    expect(s.pulled()).toBeLessThanOrEqual(1);
  });

  it('stops pulling and cancels the stream as soon as the cap is passed', async () => {
    const s = streamed([6, 6, 6, 6, 6]);
    const err = await readBodyCapped(s.res, 10, { tooLarge }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TooLarge);
    expect((err as TooLarge).declared).toBeUndefined();
    expect(s.pulled()).toBeLessThanOrEqual(3);
    expect(s.cancelled()).toBe(true);
  });

  it('ignores a lying Content-Length that is under the cap', async () => {
    const s = streamed([8, 8], { 'content-length': '4' });
    await expect(readBodyCapped(s.res, 10, { tooLarge })).rejects.toBeInstanceOf(TooLarge);
  });

  it('reports progress', async () => {
    const progress: Array<[number, number | undefined]> = [];
    await readBodyCapped(streamed([2, 3], { 'content-length': '5' }).res, 10, {
      tooLarge,
      onProgress: (loaded, total) => progress.push([loaded, total]),
    });
    expect(progress).toEqual([
      [2, 5],
      [5, 5],
    ]);
  });

  it('caps a body without a stream reader', async () => {
    const fake = {
      headers: new Headers(),
      body: null,
      arrayBuffer: async () => new Uint8Array(12).buffer,
    } as unknown as Response;
    await expect(readBodyCapped(fake, 10, { tooLarge })).rejects.toBeInstanceOf(TooLarge);
  });

  it('decodes text', async () => {
    await expect(readTextCapped(new Response('한글'), 100, { tooLarge })).resolves.toBe('한글');
  });
});

async function drain(stream: AsyncIterable<Uint8Array>): Promise<number[]> {
  const out: number[] = [];
  for await (const chunk of stream) out.push(...chunk);
  return out;
}

describe('streamBodyCapped', () => {
  it('yields the chunks of a body that fits, the same bytes readBodyCapped returns', async () => {
    expect(await drain(streamBodyCapped(streamed([3, 4]).res, 10, { tooLarge }))).toEqual([
      1, 1, 1, 2, 2, 2, 2,
    ]);
  });

  it('throws on a declared Content-Length over the cap before yielding anything', () => {
    const s = streamed([1], { 'content-length': '11' });
    let err: unknown;
    try {
      streamBodyCapped(s.res, 10, { tooLarge });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TooLarge);
    expect((err as TooLarge).declared).toBe(11);
    expect(s.pulled()).toBeLessThanOrEqual(1);
  });

  it('fails the iteration and cancels once the cap is passed', async () => {
    const s = streamed([6, 6, 6, 6, 6]);
    const err = await drain(streamBodyCapped(s.res, 10, { tooLarge })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TooLarge);
    expect(s.pulled()).toBeLessThanOrEqual(3);
    expect(s.cancelled()).toBe(true);
  });

  it('cancels the body when the reader stops early', async () => {
    const s = streamed([2, 2, 2, 2]);
    for await (const chunk of streamBodyCapped(s.res, 100, { tooLarge })) {
      expect(chunk.byteLength).toBe(2);
      break;
    }
    expect(s.cancelled()).toBe(true);
  });

  it('does not cancel a body read to the end', async () => {
    const s = streamed([2, 2]);
    await drain(streamBodyCapped(s.res, 100, { tooLarge }));
    expect(s.cancelled()).toBe(false);
  });

  it('caps a body without a stream reader', async () => {
    const fake = (size: number) =>
      ({
        headers: new Headers(),
        body: null,
        arrayBuffer: async () => new Uint8Array(size).buffer,
      }) as unknown as Response;
    await expect(drain(streamBodyCapped(fake(12), 10, { tooLarge }))).rejects.toBeInstanceOf(
      TooLarge,
    );
    expect(await drain(streamBodyCapped(fake(3), 10, { tooLarge }))).toEqual([0, 0, 0]);
    expect(await drain(streamBodyCapped(fake(0), 10, { tooLarge }))).toEqual([]);
  });
});
