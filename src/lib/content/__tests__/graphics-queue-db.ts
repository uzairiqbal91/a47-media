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
  /** The worker checks a conversation belongs to the run's workspace before posting into it. */
  agent_conversations: FakeRow[]
  automations: FakeRow[]
  /** Every RPC the code under test called — the billing guard reads this. */
  rpcCalls: { fn: string; args: unknown }[]
  /**
   * Optional write-failure injection: return a message to make a write fail, or null to let it land.
   *
   * Without this, no write in this database could ever fail, which quietly made a whole class of
   * behaviour untestable — every "what happens when the terminal write is lost?" path (the
   * `unresolved` counter, the completion write living outside the render's try, the double-spend a
   * requeued-but-already-rendered graphic would cause) was asserted by argument only. A test double
   * that can only succeed cannot exercise the error handling built for the case it cannot produce.
   */
  failWrites?: (table: string, payload: FakeRow) => string | null
}

export function emptyDb(): FakeDb {
  return {
    runs: [],
    artifacts: [],
    content_outputs: [],
    agent_messages: [],
    agent_conversations: [],
    automations: [],
    rpcCalls: [],
  }
}

type Filter = { column: string; value: unknown } | { column: string; anyOf: readonly unknown[] }

function matches(row: FakeRow, f: Filter): boolean {
  return 'anyOf' in f ? f.anyOf.includes(row[f.column]) : row[f.column] === f.value
}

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
  /**
   * Modelled, not stubbed away, because the approval void depends on it being evaluated AT WRITE
   * TIME. That is the whole reason the void is `.in(...)` rather than a decision made from a row
   * read minutes earlier, before the render: an `.in()` that quietly matched everything would make
   * the race test pass while production skipped the void.
   */
  in(column: string, anyOf: readonly unknown[]) {
    this.filters.push({ column, anyOf })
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
    let out = this.rows().filter((r) => this.filters.every((f) => matches(r, f)))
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

  /**
   * A read returns a SNAPSHOT, never the stored row.
   *
   * This is not tidiness — it is the difference between a test that can catch a time-of-check /
   * time-of-use bug and one that cannot. Handing back the live object made every read implicitly
   * current: code that read a row, awaited a three-minute render, and then branched on that old
   * value saw the NEW value in the test, so a stale-snapshot decision passed here and skipped its
   * write in production. A database hands you the row as it was; so does this.
   */
  private snapshot(rows: FakeRow[]): FakeRow[] {
    return rows.map((r) => structuredClone(r))
  }

  /** Apply the operation. Synchronous inside one microtask — exactly like a single SQL statement,
   *  which is what makes the CAS meaningful when two ticks race. */
  private run(): { data: unknown; error: { message: string } | null } {
    if (this.mode === 'insert') {
      const row = { ...(this.payload as FakeRow) }
      this.rows().push(row)
      return { data: this.returning ? this.snapshot([row]) : null, error: null }
    }
    const hits = this.matched()
    if (this.mode === 'update') {
      const injected = this.db.failWrites?.(this.table, this.payload as FakeRow) ?? null
      // A failed write changes NOTHING — that is the property under test. A double that logged an
      // error but still mutated the row would make every "the write was lost" assertion vacuous.
      if (injected) return { data: null, error: { message: injected } }
      // The WRITE still lands on the stored rows; only what we hand back is a copy.
      for (const row of hits) Object.assign(row, this.payload)
      return { data: this.snapshot(hits), error: null }
    }
    return { data: this.snapshot(hits), error: null }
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
