/**
 * A small in-memory stand-in for the service client: `.from(t).select(cols).eq/.is(...).maybeSingle()`,
 * `update(...).eq/.is(...).select()`, `rpc` and `storage.createSignedUrls`. Filters really filter, so
 * a query that forgot its owner or id filter returns the wrong row (or several) and the test fails.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

type Row = Record<string, unknown>
type Filter = (row: Row) => boolean

export type FakeService = {
  client: SupabaseClient
  tables: Record<string, Row[]>
  /** Every `select(...)` column list, per table. */
  selects: Array<{ table: string; columns: string }>
  /** Every signed path, per bucket. */
  signed: Array<{ bucket: string; path: string; ttl: number }>
  failSigning: boolean
  /** Paths storage answers "not found" for. */
  missing: Set<string>
  failTable: string | null
  rpc: (fn: string, args: Record<string, unknown>) => { data: unknown; error: { message: string } | null }
}

export function fakeService(tables: Record<string, Row[]>): FakeService {
  const state: FakeService = {
    client: null as unknown as SupabaseClient,
    tables,
    selects: [],
    signed: [],
    failSigning: false,
    missing: new Set(),
    failTable: null,
    rpc: () => ({ data: null, error: { message: 'no rpc' } }),
  }

  function query(table: string) {
    const filters: Filter[] = []
    let patch: Row | null = null
    let head = false
    const rows = () => (state.tables[table] ?? []).filter((row) => filters.every((f) => f(row)))
    const failed = () => (state.failTable === table ? { message: `${table} unavailable` } : null)
    const builder = {
      select(columns: string, options?: { count?: string; head?: boolean }) {
        state.selects.push({ table, columns })
        head = Boolean(options?.head)
        return builder
      },
      update(values: Row) {
        patch = values
        return builder
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value)
        return builder
      },
      in(column: string, values: unknown[]) {
        filters.push((row) => values.includes(row[column]))
        return builder
      },
      not(column: string, op: string, value: unknown) {
        if (op !== 'is' || value !== null) throw new Error('fake: only not(col, is, null)')
        filters.push((row) => (row[column] ?? null) !== null)
        return builder
      },
      is(column: string, value: unknown) {
        filters.push((row) => (row[column] ?? null) === value)
        return builder
      },
      async maybeSingle() {
        const error = failed()
        if (error) return { data: null, error }
        const found = rows()
        if (found.length > 1) return { data: null, error: { message: 'more than one row' } }
        return { data: found[0] ? { ...found[0] } : null, error: null }
      },
      then(resolve: (value: unknown) => void) {
        const error = failed()
        if (error) return resolve({ data: null, error, count: null })
        const found = rows()
        if (patch) for (const row of found) Object.assign(row, patch)
        resolve({ data: head ? null : found.map((row) => ({ ...row })), error: null, count: found.length })
      },
    }
    return builder
  }

  state.client = {
    from: (table: string) => query(table),
    rpc: async (fn: string, args: Record<string, unknown>) => state.rpc(fn, args),
    storage: {
      from: (bucket: string) => ({
        async createSignedUrls(paths: string[], ttl: number) {
          if (state.failSigning) return { data: null, error: { message: 'storage down' } }
          for (const path of paths) state.signed.push({ bucket, path, ttl })
          return {
            data: paths.map((path) => state.missing.has(path)
              ? { path, error: 'Object not found', signedUrl: '' }
              : { path, error: null, signedUrl: `https://storage.test/sign/${bucket}/${path}?token=t&ttl=${ttl}` }),
            error: null,
          }
        },
      }),
    },
  } as unknown as SupabaseClient

  return state
}
