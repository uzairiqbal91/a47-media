/**
 * Tests for `src/lib/db/query-in-chunks.ts` (#267).
 *
 * Covers:
 *   - Batch counts for id counts 0/1/50/51/200 → 0/1/1/2/4 chunks.
 *   - Merged result equals an un-chunked query over the same id set.
 *   - Empty input issues no query call and resolves to an empty array.
 *   - chunkSize default (50) and respect for honest chunk boundaries.
 */
import { describe, it, expect, vi } from 'vitest';
import { queryInChunks, DEFAULT_IN_CHUNK_SIZE } from '@/lib/db/query-in-chunks';

const makeIds = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);

describe('queryInChunks', () => {
  it.each([
    [0, 0],
    [1, 1],
    [50, 1],
    [51, 2],
    [200, 4],
  ])('id count %i → %i chunk calls (default chunkSize 50)', async (count, expectedCalls) => {
    const ids = makeIds(count);
    // Each row mirrors its id so the merged result is comparable to an un-chunked query.
    const fn = vi.fn(async (chunk: string[]) => chunk.map((id) => ({ id })));

    const result = await queryInChunks(ids, fn);

    expect(fn).toHaveBeenCalledTimes(expectedCalls);
    // Merged result === un-chunked query over the same set.
    expect(result).toEqual(ids.map((id) => ({ id })));
    // No chunk exceeds the default size.
    for (const call of fn.mock.calls) {
      expect(call[0].length).toBeLessThanOrEqual(DEFAULT_IN_CHUNK_SIZE);
    }
  });

  it('issues no query for an empty id set', async () => {
    const fn = vi.fn(async (chunk: string[]) => chunk.map((id) => ({ id })));
    const result = await queryInChunks([], fn);
    expect(fn).not.toHaveBeenCalled();
    expect(result).toEqual([]);
  });

  it('preserves id order across chunk boundaries', async () => {
    const ids = makeIds(120);
    const fn = async (chunk: string[]) => chunk.map((id) => ({ id }));
    const result = await queryInChunks(ids, fn);
    expect(result.map((r) => r.id)).toEqual(ids);
  });

  it('honors a custom chunkSize', async () => {
    const ids = makeIds(10);
    const fn = vi.fn(async (chunk: string[]) => chunk.map((id) => ({ id })));
    await queryInChunks(ids, fn, 3);
    // 10 ids / 3 per chunk → 4 calls (3,3,3,1).
    expect(fn).toHaveBeenCalledTimes(4);
    expect(fn.mock.calls.map((c) => c[0].length)).toEqual([3, 3, 3, 1]);
  });

  it('drops empty chunk results without breaking the merge', async () => {
    const ids = makeIds(60); // 2 chunks
    // First chunk returns rows, second returns nothing.
    const fn = vi.fn(async (chunk: string[]) =>
      chunk[0] === 'id-0' ? chunk.map((id) => ({ id })) : [],
    );
    const result = await queryInChunks(ids, fn);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(result).toEqual(makeIds(50).map((id) => ({ id })));
  });
});
