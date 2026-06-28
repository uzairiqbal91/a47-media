/**
 * `queryInChunks` — batch a large ID array into chunks and concatenate the per-chunk results.
 *
 * PostgREST builds `.in(col, ids)` filters into the request URL, so a large ID set overflows the
 * URL length limit (~50 IDs is a safe ceiling). Use this to split the set, run the supplied query
 * per chunk, and merge the rows back together.
 *
 *   const rows = await queryInChunks(ids, async (chunk) => {
 *     const { data } = await service.from('publishers').select('id, name').in('id', chunk);
 *     return data ?? [];
 *   });
 *
 * `chunkSize` defaults to 50. Empty input issues no query and resolves to an empty array. The
 * merged result preserves the order in which chunks are processed (i.e. the order of `ids`); the
 * caller is responsible for any cross-chunk sorting it needs.
 */
/** Default chunk size that keeps a PostgREST `.in()` filter under the URL length limit. */
export const DEFAULT_IN_CHUNK_SIZE = 50;

export async function queryInChunks<T>(
  ids: string[],
  fn: (chunk: string[]) => Promise<T[]>,
  chunkSize: number = DEFAULT_IN_CHUNK_SIZE,
): Promise<T[]> {
  if (ids.length === 0) return [];
  const size = chunkSize > 0 ? chunkSize : DEFAULT_IN_CHUNK_SIZE;
  const results: T[] = [];
  for (let i = 0; i < ids.length; i += size) {
    const chunk = ids.slice(i, i + size);
    const rows = await fn(chunk);
    if (rows.length) results.push(...rows);
  }
  return results;
}
