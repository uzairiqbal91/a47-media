/**
 * ENG-531 — an in-memory stand-in for the PostgREST client, for the plan-store tests.
 *
 * ── Why a real little database and not `vi.fn()` returning canned rows ──
 * Everything `confirmPlan` promises is a COMPARE-AND-SET. "A second confirm loses", "an item write
 * only lands while the item is pending", "a backup can be claimed once" — none of those are
 * assertions about the arguments a mock was called with, they are assertions about what happens
 * when two writers race over one row. A mock that returns whatever it was told to would agree with
 * an implementation that dropped every `.eq()` in the file.
 *
 * So this applies filters for real, enforces the two UNIQUE constraints the migration declares, and
 * returns `{ code: '23505' }` when one is violated. What it does NOT do is validate CHECK
 * constraints or types — the migration-source test covers the constraints, and a fake that
 * type-checked would only be re-testing Postgres.
 *
 * NOT a test file itself: vitest's `include` is `*.{test,spec}.ts`, so this is a helper module.
 */

export type FakeRow = Record<string, unknown>

/** `(columns…)` that must be unique together, per table. Mirrors the migration's constraints. */

/**
 * `time` and `time[]` columns, as POSTGRES stores them.
 *
 * Postgres reads a `time` back WITH seconds whatever was written: `'08:30'` in becomes `'08:30:00'`
 * out, and `time[]` the same. Verified against production — `10:00:00`,
 * `{13:00:00,17:00:00,21:00:00}`.
 *
 * The fake used to keep the literal it was handed, which is the one difference that mattered for
 * ENG-560: `upsertRoutine`'s create path writes `ROUTINE_DEFAULTS.morning_time` (`'08:30'`), so a
 * test comparing a stored value against a re-submitted one compared `'08:30'` with `'08:30'` and
 * agreed. Against a real row it would have been `'08:30:00'` against `'08:30'` — three bogus
 * "changed" rows on every save, which is exactly what the no-op test claimed could not happen.
 *
 * A fake that is easier to satisfy than the database is a fake that certifies bugs.
 */
const TIME_COLUMNS: Record<string, string[]> = {
  editorial_routines: ['morning_time', 'deadline_time', 'slot_times'],
}

function withSeconds(value: unknown): unknown {
  if (typeof value === 'string') return /^\d{2}:\d{2}$/.test(value) ? `${value}:00` : value
  if (Array.isArray(value)) return value.map(withSeconds)
  return value
}

function normalizeTimeColumns(table: string, row: FakeRow): FakeRow {
  const columns = TIME_COLUMNS[table]
  if (!columns) return row
  const out = { ...row }
  for (const column of columns) {
    if (column in out) out[column] = withSeconds(out[column]) as FakeRow[string]
  }
  return out
}

const UNIQUE_KEYS: Record<string, string[][]> = {
  editorial_routines: [['client_workspace_id']],
  daily_plans: [['routine_id', 'plan_date']],
  editorial_weekly_reviews: [['routine_id', 'week_start']],
}

/** Column defaults the database would apply. Only the ones the store relies on reading back. */
const DEFAULTS: Record<string, FakeRow> = {
  // ENG-560. `payload` has a NOT NULL DEFAULT '{}' in the migration, so a store that omits it must
  // read back `{}` here too — otherwise a test passes against a row the database would reject.
  editorial_routine_events: {
    field: null,
    before: null,
    after: null,
    actor_user_id: null,
    payload: {},
  },
  editorial_routines: {
    status: 'active',
    timezone: 'Asia/Dubai',
    morning_time: '08:30:00',
    deadline_time: '11:00:00',
    slot_times: ['13:00:00', '17:00:00', '21:00:00'],
    max_pieces: 3,
    silence_cap: 3,
    deadline_silence_action: 'publish',
    weekend_max_pieces: 2,
    publish_enabled: true,
    platforms: ['instagram'],
    scan_platforms: ['x', 'reddit'],
    format_preferences: { prefer_clip_reel: true },
    off_limits: {},
    cleared_footage_accounts: [],
    paused_at: null,
    paused_by: null,
    pause_reason: null,
    created_by: null,
    updated_by: null,
    last_morning_run_date: null,
    last_weekly_review_week: null,
  },
  daily_plans: {
    status: 'planning',
    thin_day: false,
    thin_day_reason: null,
    confirmation_kind: null,
    confirmed_by: null,
    confirmed_at: null,
    proposed_at: null,
    completed_at: null,
    context: {},
    failure_reason: null,
  },
  daily_plan_items: {
    angle: null,
    bucket: null,
    format: null,
    slide_count: null,
    slot_time: null,
    slot_at: null,
    sources: [],
    scores: null,
    risk_flag: false,
    risk_note: null,
    material: {},
    rejection_gate: null,
    rejection_reason: null,
    decision: null,
    swapped_with_item_id: null,
    swapped_from_item_id: null,
    decided_by: null,
    decided_at: null,
    auto_approved: false,
    execution_status: 'pending',
    held_reason: null,
    content_output_id: null,
    agent_task_id: null,
    format_delivered: null,
    made_at: null,
    publish_scheduled_at: null,
    published_at: null,
    post_id: null,
    published_url: null,
    failure_reason: null,
  },
  daily_plan_events: {
    item_id: null,
    actor_user_id: null,
    payload: {},
  },
  // ENG-532. `editorial_routine_runs` has no `updated_at` in the migration, but the insert helper
  // stamps one for every table; that extra key is harmless (nothing reads it) and modelling it away
  // would mean special-casing one table in the writer.
  editorial_routine_runs: {
    plan_id: null,
    status: 'running',
    finished_at: null,
    summary: {},
    error: null,
    cost: null,
  },
}

interface Filter {
  apply: (row: FakeRow) => boolean
}

interface PgError {
  code?: string
  message: string
}

interface Result {
  data: unknown
  error: PgError | null
}

/**
 * `.not('col', 'in', '("a","b")')` — PostgREST's own wire form, which `cancelUnexecutedItems`
 * writes literally. Parsed rather than special-cased so a typo in the production string fails the
 * test instead of matching nothing and cancelling everything.
 */
function parseInList(raw: string): string[] {
  return raw
    .replace(/^\(/, '')
    .replace(/\)$/, '')
    .split(',')
    .map((part) => part.trim().replace(/^"|"$/g, ''))
    .filter((part) => part.length > 0)
}

export class FakeSupabase {
  readonly tables: Record<string, FakeRow[]> = {}
  private seq = 0
  /** Every write the client made, in order. Lets a test assert what was NOT written. */
  readonly writeLog: { table: string; op: 'insert' | 'update' | 'delete'; count: number }[] = []

  constructor(seed: Record<string, FakeRow[]> = {}) {
    for (const [table, rows] of Object.entries(seed)) {
      this.tables[table] = rows.map((row) => ({ ...row }))
    }
  }

  private nextId(prefix: string): string {
    this.seq += 1
    return `${prefix}-${String(this.seq).padStart(4, '0')}`
  }

  rows(table: string): FakeRow[] {
    return (this.tables[table] ??= [])
  }

  row(table: string, id: string): FakeRow | undefined {
    return this.rows(table).find((r) => r.id === id)
  }

  /**
   * ENG-1072 — Postgres functions a test registers by name (`db.rpcs.name = (db, args) => …`). A
   * function the test did not register is an error, not an empty answer: the SQL itself is tested
   * against a real database, so a fake standing in for it must be stated by the test that uses it.
   */
  readonly rpcs: Record<string, (db: FakeSupabase, args: Record<string, unknown>) => Result> = {}

  async rpc(name: string, args: Record<string, unknown> = {}): Promise<Result> {
    const handler = this.rpcs[name]
    if (!handler) return { data: null, error: { code: 'PGRST202', message: `FakeSupabase: no rpc "${name}"` } }
    return handler(this, args)
  }

  from(table: string) {
    return new FakeQuery(this, table)
  }

  /** @internal */
  _insert(table: string, payload: FakeRow | FakeRow[]): Result {
    const incoming = Array.isArray(payload) ? payload : [payload]
    const existing = this.rows(table)
    const staged: FakeRow[] = []

    for (const raw of incoming) {
      const now = new Date(Date.now() + staged.length).toISOString()
      const row: FakeRow = normalizeTimeColumns(table, {
        ...(DEFAULTS[table] ?? {}),
        id: this.nextId(table),
        created_at: now,
        updated_at: now,
        ...raw,
      })
      for (const key of UNIQUE_KEYS[table] ?? []) {
        const clash = [...existing, ...staged].some((other) =>
          key.every((column) => other[column] === row[column]),
        )
        if (clash) {
          return { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint on ${key.join(',')}` } }
        }
      }
      staged.push(row)
    }

    existing.push(...staged)
    this.writeLog.push({ table, op: 'insert', count: staged.length })
    return { data: staged.map((row) => ({ ...row })), error: null }
  }

  /** @internal */
  _update(table: string, patch: FakeRow, filters: Filter[]): Result {
    const matched = this.rows(table).filter((row) => filters.every((f) => f.apply(row)))
    for (const row of matched) {
      Object.assign(row, patch, { updated_at: new Date().toISOString() })
    }
    this.writeLog.push({ table, op: 'update', count: matched.length })
    return { data: matched.map((row) => ({ ...row })), error: null }
  }

  /** @internal */
  _delete(table: string, filters: Filter[]): Result {
    const rows = this.rows(table)
    const kept: FakeRow[] = []
    const removed: FakeRow[] = []
    for (const row of rows) {
      if (filters.every((f) => f.apply(row))) removed.push(row)
      else kept.push(row)
    }
    this.tables[table] = kept
    this.writeLog.push({ table, op: 'delete', count: removed.length })
    return { data: removed.map((row) => ({ ...row })), error: null }
  }

  /** @internal */
  _select(table: string, filters: Filter[], embeds: string[] = []): Result {
    let rows = this.rows(table).map((row) => ({ ...row }))

    // `client_workspaces!inner(archived_at)` is an INNER join and therefore a FILTER: a routine
    // whose workspace is missing drops out. Modelled for real because `listActiveRoutines` leans
    // on exactly that, and a fake that attached nothing would let `.is('client_workspaces.archived_at',
    // null)` match every row through an undefined lookup — a test that could never fail.
    for (const embed of embeds) {
      const fkColumn = `${embed.replace(/s$/, '')}_id`
      rows = rows.flatMap((row) => {
        const parent = this.rows(embed).find((p) => p.id === row[fkColumn])
        return parent ? [{ ...row, [embed]: { ...parent } }] : []
      })
    }

    return { data: rows.filter((row) => filters.every((f) => f.apply(row))), error: null }
  }
}

/**
 * `a.b` reads through an embedded join object; `a->>b` reads a jsonb key AS TEXT; a bare name reads
 * the column.
 *
 * The `->>` form is PostgREST's own jsonb accessor and the settlement watch writes it literally
 * (`.eq('metadata->>agent_task_id', taskId)`), so it is parsed here rather than special-cased: a
 * fake that treated the whole string as a column name would read `undefined` for every row and the
 * filter would match nothing — a test that could never fail for the right reason.
 *
 * `->>` casts to text in Postgres, so the comparison is stringified to match. `->` (which keeps the
 * jsonb type) is deliberately NOT supported: nothing in this repo writes it, and guessing at its
 * comparison semantics would be a fake that agrees with code Postgres would refuse.
 */
function readPath(row: FakeRow, column: string): unknown {
  if (column.includes('->>')) {
    const [head, key] = column.split('->>')
    const container = readPath(row, head)
    if (container === null || typeof container !== 'object') return undefined
    const value = (container as FakeRow)[key]
    return value === null || value === undefined ? undefined : String(value)
  }
  if (!column.includes('.')) return row[column]
  const [head, ...rest] = column.split('.')
  let current: unknown = row[head]
  for (const key of rest) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as FakeRow)[key]
  }
  return current
}

type Op = 'select' | 'insert' | 'update' | 'delete'

class FakeQuery implements PromiseLike<Result> {
  private op: Op = 'select'
  private payload: FakeRow | FakeRow[] = {}
  private readonly filters: Filter[] = []
  private readonly embeds: string[] = []
  private orderBy: { column: string; ascending: boolean }[] = []
  private limitTo: number | null = null
  private rangeFrom = 0

  constructor(private readonly db: FakeSupabase, private readonly table: string) {}

  /**
   * Records `<table>!inner(...)` embeds so the select can apply them as inner joins. Column lists
   * are otherwise ignored — the stores name every column and PostgREST returns what it is asked
   * for; a fake that projected them would test the string, not the behaviour.
   */
  select(columns?: string) {
    for (const match of (columns ?? '').matchAll(/(\w+)!inner\s*\(/g)) this.embeds.push(match[1])
    return this
  }

  insert(payload: FakeRow | FakeRow[]) {
    this.op = 'insert'
    this.payload = payload
    return this
  }

  update(payload: FakeRow) {
    this.op = 'update'
    this.payload = payload
    return this
  }

  delete() {
    this.op = 'delete'
    return this
  }

  eq(column: string, value: unknown) {
    this.filters.push({ apply: (row) => readPath(row, column) === value })
    return this
  }

  neq(column: string, value: unknown) {
    this.filters.push({ apply: (row) => readPath(row, column) !== value })
    return this
  }

  is(column: string, value: unknown) {
    this.filters.push({ apply: (row) => (readPath(row, column) ?? null) === value })
    return this
  }

  in(column: string, values: unknown[]) {
    this.filters.push({ apply: (row) => values.includes(readPath(row, column)) })
    return this
  }

  lt(column: string, value: unknown) {
    return this.compare(column, value, (a, b) => a < b)
  }

  lte(column: string, value: unknown) {
    return this.compare(column, value, (a, b) => a <= b)
  }

  gt(column: string, value: unknown) {
    return this.compare(column, value, (a, b) => a > b)
  }

  gte(column: string, value: unknown) {
    return this.compare(column, value, (a, b) => a >= b)
  }

  /**
   * The four ordered comparisons, on ONE definition (ENG-534 added three of them for the sweeps).
   *
   * NULL never matches, in either direction — Postgres compares nothing to NULL and answers
   * unknown, which is not a match. Spelling that out matters here: `slot_at <= now` must not sweep
   * up an item with no slot, and a fake that stringified `null` to `"null"` would sort it BEFORE
   * every ISO timestamp and hand the publisher a piece with no slot time at all.
   */
  private compare(column: string, value: unknown, test: (a: string, b: string) => boolean) {
    this.filters.push({
      apply: (row) => {
        const left = readPath(row, column)
        if (left === null || left === undefined || value === null || value === undefined) return false
        return test(String(left), String(value))
      },
    })
    return this
  }

  /**
   * PostgREST's `.or('a.is.null,a.lt.X')` — ENG-1072's stale-lock take. Only `is.null`, `eq` and
   * `lt` are understood; anything else throws rather than matching by accident.
   */
  or(expression: string) {
    const tests = expression.split(',').map((part) => {
      const [column, operator, ...rest] = part.split('.')
      const value = rest.join('.')
      if (operator === 'is' && value === 'null') return (row: FakeRow) => (readPath(row, column) ?? null) === null
      if (operator === 'eq') return (row: FakeRow) => String(readPath(row, column)) === value
      if (operator === 'lt') {
        return (row: FakeRow) => {
          const left = readPath(row, column)
          return left !== null && left !== undefined && String(left) < value
        }
      }
      throw new Error(`FakeSupabase: unsupported .or() term "${part}"`)
    })
    this.filters.push({ apply: (row) => tests.some((test) => test(row)) })
    return this
  }

  not(column: string, operator: string, value: unknown) {
    if (operator === 'is') {
      this.filters.push({ apply: (row) => (readPath(row, column) ?? null) !== value })
      return this
    }
    if (operator !== 'in') throw new Error(`FakeSupabase: unsupported .not() operator "${operator}"`)
    const excluded = parseInList(String(value))
    this.filters.push({ apply: (row) => !excluded.includes(String(readPath(row, column))) })
    return this
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orderBy.push({ column, ascending: options?.ascending !== false })
    return this
  }

  limit(count: number) {
    this.limitTo = count
    return this
  }

  /** PostgREST's inclusive `range(from, to)`, for readers that page. */
  range(from: number, to: number) {
    this.rangeFrom = from
    this.limitTo = to - from + 1
    return this
  }

  private run(): Result {
    switch (this.op) {
      case 'insert':
        return this.db._insert(this.table, this.payload)
      case 'update':
        return this.db._update(this.table, this.payload as FakeRow, this.filters)
      case 'delete':
        return this.db._delete(this.table, this.filters)
      default: {
        const result = this.db._select(this.table, this.filters, this.embeds)
        let rows = result.data as FakeRow[]
        for (const { column, ascending } of [...this.orderBy].reverse()) {
          rows = rows.slice().sort((a, b) => {
            const av = a[column] as never
            const bv = b[column] as never
            if (av === bv) return 0
            return (av < bv ? -1 : 1) * (ascending ? 1 : -1)
          })
        }
        if (this.rangeFrom > 0) rows = rows.slice(this.rangeFrom)
        if (this.limitTo !== null) rows = rows.slice(0, this.limitTo)
        return { data: rows, error: null }
      }
    }
  }

  async single(): Promise<Result> {
    const result = this.run()
    if (result.error) return result
    const rows = result.data as FakeRow[]
    if (rows.length !== 1) {
      return { data: null, error: { code: 'PGRST116', message: `expected 1 row, got ${rows.length}` } }
    }
    return { data: rows[0], error: null }
  }

  async maybeSingle(): Promise<Result> {
    const result = this.run()
    if (result.error) return result
    const rows = result.data as FakeRow[]
    if (rows.length > 1) {
      return { data: null, error: { code: 'PGRST116', message: `expected 0..1 rows, got ${rows.length}` } }
    }
    return { data: rows[0] ?? null, error: null }
  }

  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected)
  }
}

/** Cast to the shape the stores take. They only ever call `.from()`. */
export function fakeClient(db: FakeSupabase): never {
  return db as never
}
