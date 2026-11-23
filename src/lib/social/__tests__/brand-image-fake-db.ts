/**
 * A small in-memory Supabase stand-in for the ENG-2202 brand picture tests: equality filters (including
 * `content->>key`), `in`, `insert` with a unique check, `update`, `delete`. Every write is recorded.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type Row = Record<string, unknown>

function valueAt(row: Row, column: string): unknown {
  const [field, key] = column.split('->>')
  const base = row[field!]
  if (key === undefined) return base ?? null
  const inner = base && typeof base === 'object' ? (base as Row)[key] : undefined
  return inner === undefined || inner === null ? null : String(inner)
}

export type FakeDb = {
  client: SupabaseClient
  tables: Record<string, Row[]>
  writes: Array<{ table: string; op: 'insert' | 'update' | 'delete'; value: unknown; filters: string[] }>
}

export function fakeDb(
  tables: Record<string, Row[]>,
  options: { unique?: (table: string, row: Row, rows: Row[]) => boolean; failInsert?: (table: string) => { message: string } | null } = {},
): FakeDb {
  const writes: FakeDb['writes'] = []
  let nextId = 1
  const client = {
    from(name: string) {
      const rows = (tables[name] ??= [])
      const filters: Array<(row: Row) => boolean> = []
      const described: string[] = []
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
      let patch: Row | null = null
      let inserted: Row | null = null
      let insertError: { message: string; code?: string } | null = null
      const matches = () => rows.filter((row) => filters.every((fn) => fn(row)))
      const run = (): { data: unknown; error: unknown } => {
        if (op === 'insert') return { data: inserted ? [structuredClone(inserted)] : null, error: insertError }
        const found = matches()
        if (op === 'update' && patch) {
          for (const row of found) Object.assign(row, patch)
          writes.push({ table: name, op: 'update', value: patch, filters: described })
        }
        if (op === 'delete') {
          for (const row of found) rows.splice(rows.indexOf(row), 1)
          writes.push({ table: name, op: 'delete', value: null, filters: described })
        }
        return { data: found.map((row) => structuredClone(row)), error: null }
      }
      const query = {
        select() { return query },
        eq(column: string, value: unknown) { described.push(`${column}=${String(value)}`); filters.push((row) => valueAt(row, column) === value); return query },
        is(column: string, value: unknown) { filters.push((row) => valueAt(row, column) === value); return query },
        in(column: string, values: unknown[]) { described.push(`${column} in ${values.join(',')}`); filters.push((row) => values.includes(valueAt(row, column))); return query },
        order() { return query },
        limit() { return query },
        range() { return query },
        not(column: string) { filters.push((row) => valueAt(row, column) !== null); return query },
        or() { return query },
        update(next: Row) { op = 'update'; patch = next; return query },
        delete() { op = 'delete'; return query },
        insert(next: Row) {
          op = 'insert'
          const failed = options.failInsert?.(name)
          if (failed) { insertError = failed; return query }
          const row = { id: `${name}-${nextId++}`, created_at: new Date().toISOString(), ...next }
          if (options.unique?.(name, row, rows)) { insertError = { message: 'duplicate key', code: '23505' }; return query }
          rows.push(row)
          inserted = row
          writes.push({ table: name, op: 'insert', value: next, filters: [] })
          return query
        },
        single() {
          const result = run()
          const data = Array.isArray(result.data) ? result.data[0] ?? null : result.data
          return Promise.resolve({ data, error: result.error ?? (data ? null : { message: 'no row' }) })
        },
        maybeSingle() {
          const result = run()
          const data = Array.isArray(result.data) ? result.data[0] ?? null : result.data
          return Promise.resolve({ data, error: result.error })
        },
        then(resolve: (value: { data: unknown; error: unknown }) => unknown) {
          return Promise.resolve(run()).then(resolve)
        },
      }
      return query
    },
  }
  return { client: client as unknown as SupabaseClient, tables, writes }
}
