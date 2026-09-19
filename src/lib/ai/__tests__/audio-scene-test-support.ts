import { vi } from 'vitest'
export const USER = '11111111-1111-4111-8111-111111111111'
export const ID = '22222222-2222-4222-8222-222222222222'
export const GENERATION = '33333333-3333-4333-8333-333333333333'
export type TestRow = Record<string, unknown>
const voiceoverColumns = new Set(['id', 'publisher_id', 'status', 'input_text', 'storage_path', 'duration_sec'])
export function fakeStore() {
  const tables: Record<string, TestRow[]> = {}
  const objects = new Map<string, Buffer>()
  const signed: { bucket: string; path: string; ttl: number }[] = []
  const signedBatches: { bucket: string; paths: string[]; ttl: number }[] = []
  const removed: string[] = []
  const state = { user: USER as string | null, insertError: false, uploadErrorAt: -1, uploaded: 0, removeError: false }
  const service = {
    from(table: string) {
      const filters: ((row: TestRow) => boolean)[] = []
      const validateColumns = (columns: string[]) => {
        if (table === 'ai_voice_generations' && columns.some(column => !voiceoverColumns.has(column))) {
          throw new Error('Unknown ai_voice_generations column')
        }
      }
      let orderBy: string | null = null
      let ascending = true
      let selectedColumns: string[] | null = null
      let mode = 'read'; let patch: TestRow = {}; let inserted: TestRow | null = null; let max = Infinity
      const run = () => {
        if (inserted) {
          if (state.insertError) return { data: null, error: { message: 'private db detail' } }
          ;(tables[table] ??= []).push(inserted)
          return { data: inserted, error: null }
        }
        const rows = (tables[table] ?? []).filter(row => filters.every(filter => filter(row)))
        if (orderBy) rows.sort((a, b) => String(a[orderBy!]).localeCompare(String(b[orderBy!])) * (ascending ? 1 : -1))
        const limitedRows = rows.slice(0, max)
        if (mode === 'update') limitedRows.forEach(row => Object.assign(row, patch))
        if (mode === 'delete') tables[table] = (tables[table] ?? []).filter(row => !limitedRows.includes(row))
        const projectedRows = selectedColumns ? limitedRows.map(row => Object.fromEntries(selectedColumns!.map(column => [column, row[column]]))) : limitedRows
        return { data: projectedRows, error: null }
      }
      const query = {
        select: (columns?: string) => {
          selectedColumns = columns && columns !== '*' ? columns.split(',').map(column => column.trim()) : null
          if (selectedColumns) validateColumns(selectedColumns)
          return query
        },
        eq: (key: string, value: unknown) => { validateColumns([key]); filters.push(row => row[key] === value); return query },
        is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return query },
        order: (key: string, options?: { ascending: boolean }) => { validateColumns([key]); orderBy = key; ascending = options?.ascending ?? true; return query },
        ilike: (key: string, value: string) => { validateColumns([key]); const needle = value.slice(1, -1).replace(/\\/g, '').toLowerCase(); filters.push(row => String(row[key]).toLowerCase().includes(needle)); return query },
        limit: (n: number) => { max = n; return query },
        update: (value: TestRow) => { mode = 'update'; patch = value; return query },
        delete: () => { mode = 'delete'; return query },
        insert: (value: TestRow) => { inserted = { ...value }; return query },
        maybeSingle: async () => { const result = run(); return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data } },
        single: async () => { const result = run(); return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data } },
        then: (resolve: (result: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(resolve),
      }
      return query
    },
    storage: { from: (bucket: string) => ({
      list: async (prefix: string, options?: { limit?: number; offset?: number }) => {
        const entries = new Map<string, { name: string; id: string | null }>()
        for (const key of objects.keys()) {
          if (!key.startsWith(`${bucket}/${prefix}/`)) continue
          const suffix = key.slice(`${bucket}/${prefix}/`.length)
          const name = suffix.split('/')[0]
          entries.set(name, { name, id: suffix.includes('/') ? null : name })
        }
        return { data: [...entries.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.limit ?? 100)), error: null }
      },
      createSignedUrl: async (path: string, ttl: number) => {
        signed.push({ bucket, path, ttl })
        return objects.has(`${bucket}/${path}`)
          ? { data: { signedUrl: `https://storage.test/${bucket}/${path}` }, error: null }
          : { data: null, error: { message: 'missing' } }
      },
      createSignedUrls: async (paths: string[], ttl: number) => {
        signedBatches.push({ bucket, paths, ttl })
        return {
          data: paths.map(path => objects.has(`${bucket}/${path}`)
            ? { path, signedUrl: `https://storage.test/${bucket}/${path}` }
            : { path, signedUrl: null }),
          error: null,
        }
      },
      upload: async (path: string, bytes: Buffer, options: { upsert: boolean }) => {
        if (state.uploaded++ === state.uploadErrorAt || (!options.upsert && objects.has(`${bucket}/${path}`))) return { error: { message: 'upload failed' } }
        objects.set(`${bucket}/${path}`, bytes); return { error: null }
      },
      remove: async (paths: string[]) => {
        if (state.removeError) return { error: { message: 'private storage detail' } }
        paths.forEach(path => { removed.push(`${bucket}/${path}`); objects.delete(`${bucket}/${path}`) }); return { error: null }
      },
    }) },
  }
  const getUser = vi.fn(async () => ({ data: { user: state.user ? { id: state.user } : null }, error: null }))
  const client = { auth: { getUser } }
  const fetch = vi.fn(async (url: string | URL | Request) => {
    const bytes = objects.get(String(url).replace('https://storage.test/', ''))
    return new Response(bytes ? new Uint8Array(bytes) : null, { status: bytes ? 200 : 404 })
  })
  return { tables, objects, signed, signedBatches, removed, state, service, client, fetch, getUser }
}
