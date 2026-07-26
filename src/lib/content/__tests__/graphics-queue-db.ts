/**
 * A small in-memory stand-in for the Supabase client, for the graphics-queue tests.
 *
 * Written as a real (tiny) database rather than a chain of hand-stubbed return values on purpose:
 * the property under test is a COMPARE-AND-SET, and a stub that returns a canned "claimed" row would
 * pass every claim test while the production predicate did nothing. Here the `.eq('status', …)`
 * filter genuinely gates the update, so a claim against a row another tick already moved genuinely
 * returns null — which is the only way the double-render test can mean anything.
 */

export interface FakeRow {
  [column: string]: unknown
}

export interface FakeDb {
  runs: FakeRow[]
  artifacts: FakeRow[]
  content_outputs: FakeRow[]
  agent_messages: FakeRow[]
  automations: FakeRow[]
  /** Every RPC the code under test called — the billing guard reads this. */
  rpcCalls: { fn: string; args: unknown }[]
}

export function emptyDb(): FakeDb {
  return { runs: [], artifacts: [], content_outputs: [], agent_messages: [], automations: [], rpcCalls: [] }
}

type Filter = { column: string; value: unknown }

class Query implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private filters: Filter[] = []
  private mode: 'select' | 'update' | 'insert' = 'select'
  private payload: FakeRow | null = null
  private limitN: number | null = null
  private orderColumn: string | null = null
  private orderAsc = true
  private returning = false

  constructor(private db: FakeDb, private table: keyof Omit<FakeDb, 'rpcCalls'>) {}

  select(_cols?: string) {
    if (this.mode === 'select') this.mode = 'select'
    // On an update/insert, `.select()` means "return the affected rows".
    this.returning = true
    return this
  }
  eq(column: string, value: unknown) {
    this.filters.push({ column, value })
    return this
  }
  gte() {
    return this
  }
  lt() {
    return this
  }
  order(column: string, opts?: { ascending?: boolean }) {
    this.orderColumn = column
    this.orderAsc = opts?.ascending !== false
    return this
  }
  limit(n: number) {
    this.limitN = n
    return this
  }
  update(payload: FakeRow) {
    this.mode = 'update'
    this.payload = payload
    return this
  }
  insert(payload: FakeRow) {
    this.mode = 'insert'
    this.payload = payload
    return this
  }

  private rows(): FakeRow[] {
    return this.db[this.table] as FakeRow[]
  }

  private matched(): FakeRow[] {
    let out = this.rows().filter((r) => this.filters.every((f) => r[f.column] === f.value))
    if (this.orderColumn) {
      const col = this.orderColumn
      out = [...out].sort((a, b) => {
        const av = String(a[col] ?? '')
        const bv = String(b[col] ?? '')
        return this.orderAsc ? av.localeCompare(bv) : bv.localeCompare(av)
      })
    }
    if (this.limitN !== null) out = out.slice(0, this.limitN)
    return out
  }

  /** Apply the operation. Synchronous inside one microtask — exactly like a single SQL statement,
   *  which is what makes the CAS meaningful when two ticks race. */
  private run(): { data: unknown; error: { message: string } | null } {
    if (this.mode === 'insert') {
      const row = { ...(this.payload as FakeRow) }
      this.rows().push(row)
      return { data: this.returning ? [row] : null, error: null }
    }
    const hits = this.matched()
    if (this.mode === 'update') {
      for (const row of hits) Object.assign(row, this.payload)
      return { data: hits, error: null }
    }
    return { data: hits, error: null }
  }

  async single() {
    const { data, error } = this.run()
    const rows = (data ?? []) as FakeRow[]
    if (error) return { data: null, error }
    if (rows.length !== 1) return { data: null, error: { message: 'no rows / multiple rows' } }
    return { data: rows[0], error: null }
  }

  async maybeSingle() {
    const { data, error } = this.run()
    const rows = (data ?? []) as FakeRow[]
    if (error) return { data: null, error }
    return { data: rows[0] ?? null, error: null }
  }

  then<TResult1 = { data: unknown; error: { message: string } | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected)
  }
}

/** A Supabase-shaped client over `db`. Cast at the call site — it implements only what is used. */
export function makeClient(db: FakeDb): any {
  return {
    from(table: string) {
      if (!(table in db)) throw new Error(`fake db has no table "${table}"`)
      return new Query(db, table as keyof Omit<FakeDb, 'rpcCalls'>)
    },
    async rpc(fn: string, args: unknown) {
      db.rpcCalls.push({ fn, args })
      return { data: null, error: null }
    },
  }
}
