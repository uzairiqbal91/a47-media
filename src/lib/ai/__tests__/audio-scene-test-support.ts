import { vi } from 'vitest'
export const USER = '11111111-1111-4111-8111-111111111111'
export const ID = '22222222-2222-4222-8222-222222222222'
export const GENERATION = '33333333-3333-4333-8333-333333333333'
export type TestRow = Record<string, unknown>
export function fakeStore() {
  const tables: Record<string, TestRow[]> = {}
  const objects = new Map<string, Buffer>()
  const signed: { bucket: string; path: string; ttl: number }[] = []
  const removed: string[] = []
  const state = { user: USER as string | null, insertError: false, uploadErrorAt: -1, uploaded: 0 }
  const service = {
    from(table: string) {
      const filters: ((row: TestRow) => boolean)[] = []
      let mode = 'read'; let patch: TestRow = {}; let inserted: TestRow | null = null; let max = Infinity
      const run = () => {
        if (inserted) {
          if (state.insertError) return { data: null, error: { message: 'private db detail' } }
          ;(tables[table] ??= []).push(inserted)
          return { data: inserted, error: null }
        }
        const rows = (tables[table] ?? []).filter(row => filters.every(filter => filter(row))).slice(0, max)
        if (mode === 'update') rows.forEach(row => Object.assign(row, patch))
        return { data: rows, error: null }
      }
      const query = {
        select: (_columns?: string) => query,
        eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
        is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return query },
        order: () => query,
        ilike: (key: string, value: string) => { const needle = value.slice(1, -1).replace(/\\/g, '').toLowerCase(); filters.push(row => String(row[key]).toLowerCase().includes(needle)); return query },
        limit: (n: number) => { max = n; return query },
        update: (value: TestRow) => { mode = 'update'; patch = value; return query },
        insert: (value: TestRow) => { inserted = { ...value }; return query },
        maybeSingle: async () => { const result = run(); return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data } },
        single: async () => { const result = run(); return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data } },
        then: (resolve: (result: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(resolve),
      }
      return query
    },
    storage: { from: (bucket: string) => ({
      createSignedUrl: async (path: string, ttl: number) => {
        signed.push({ bucket, path, ttl })
        return objects.has(`${bucket}/${path}`)
          ? { data: { signedUrl: `https://storage.test/${bucket}/${path}` }, error: null }
          : { data: null, error: { message: 'missing' } }
      },
      upload: async (path: string, bytes: Buffer, options: { upsert: boolean }) => {
        if (state.uploaded++ === state.uploadErrorAt || (!options.upsert && objects.has(`${bucket}/${path}`))) return { error: { message: 'upload failed' } }
        objects.set(`${bucket}/${path}`, bytes); return { error: null }
      },
      remove: async (paths: string[]) => { paths.forEach(path => { removed.push(`${bucket}/${path}`); objects.delete(`${bucket}/${path}`) }); return { error: null } },
    }) },
  }
  const client = { auth: { getUser: async () => ({ data: { user: state.user ? { id: state.user } : null }, error: null }) } }
  const fetch = vi.fn(async (url: string | URL | Request) => {
    const bytes = objects.get(String(url).replace('https://storage.test/', ''))
    return new Response(bytes ? new Uint8Array(bytes) : null, { status: bytes ? 200 : 404 })
  })
  return { tables, objects, signed, removed, state, service, client, fetch }
}
