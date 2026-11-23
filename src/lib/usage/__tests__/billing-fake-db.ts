/**
 * ENG-1144 — a small in-memory PostgREST stand-in for the workspace-billing tests. Filters are
 * applied for real and `upsert(..., { onConflict, ignoreDuplicates })` honours the unique key, so a
 * "send once per week" test is a test of the key, not of a mock's return value. `deduct_credits`
 * is modelled with its dedupe guard (-1 on a repeat) and its "Insufficient credits" refusal.
 *
 * NOT a test file itself (vitest only collects *.test.ts).
 */
type Row = Record<string, unknown>

interface Filter {
  kind: 'eq' | 'in' | 'like' | 'is' | 'gte' | 'gt' | 'lt'
  column: string
  value: unknown
}

function matches(row: Row, filter: Filter): boolean {
  // `charge->>attempt`: a JSON field read as text, as PostgREST filters it.
  const [column, field] = filter.column.split('->>')
  const raw = row[column]
  const value = field === undefined ? raw : (raw && typeof raw === 'object' ? String((raw as Row)[field] ?? '') : undefined)
  switch (filter.kind) {
    case 'eq': return value === filter.value
    case 'in': return (filter.value as unknown[]).includes(value)
    case 'is': return (value ?? null) === filter.value
    case 'like': {
      const pattern = String(filter.value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')
      return new RegExp(`^${pattern}$`).test(String(value ?? ''))
    }
    case 'gte': return String(value ?? '') >= String(filter.value ?? '')
    case 'lt': return String(value ?? '') < String(filter.value ?? '')
    case 'gt': return Number(value) > Number(filter.value)
  }
}

export interface DeductCall {
  publisherId: string
  amount: number
  dedupeId: string | null
  description: string
}

export class BillingFakeDb {
  tables: Record<string, Row[]> = {}
  deducts: DeductCall[] = []
  refunds: Array<{ fn: string; args: Record<string, unknown> }> = []
  /** Usage left per publisher; deduct_credits refuses past it (staff never decrement). */
  left: Record<string, number> = {}
  staff = new Set<string>()
  emails: Record<string, string> = {}
  private seenDedupe = new Set<string>()

  constructor(tables: Record<string, Row[]> = {}) {
    this.tables = tables
  }

  rows(table: string): Row[] {
    this.tables[table] ??= []
    return this.tables[table]
  }

  rpc = async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'deduct_credits') {
      const publisherId = String(args.p_publisher_id)
      const amount = Number(args.p_amount)
      const dedupeId = (args.p_dedupe_id as string | null) ?? null
      const key = `${publisherId}:${dedupeId}`
      if (dedupeId && this.seenDedupe.has(key)) return { data: -1, error: null }
      if (!this.staff.has(publisherId)) {
        const left = this.left[publisherId] ?? 0
        if (amount > left) return { data: null, error: { message: 'Insufficient credits' } }
        this.left[publisherId] = left - amount
      }
      if (dedupeId) this.seenDedupe.add(key)
      this.deducts.push({ publisherId, amount, dedupeId, description: String(args.p_description) })
      return { data: this.left[publisherId] ?? 0, error: null }
    }
    this.refunds.push({ fn, args })
    if (fn === 'refund_credits' || fn === 'refund_usage_difference') {
      const publisherId = String(args.p_publisher_id)
      if (!this.staff.has(publisherId)) this.left[publisherId] = (this.left[publisherId] ?? 0) + Number(args.p_amount)
    }
    return { data: 1, error: null }
  }

  auth = {
    admin: {
      getUserById: async (id: string) => ({ data: { user: this.emails[id] ? { id, email: this.emails[id] } : null }, error: null }),
    },
  }

  from = (table: string) => new Query(this, table)
}

class Query implements PromiseLike<{ data: unknown; error: unknown; count?: number }> {
  private filters: Filter[] = []
  private op: 'select' | 'upsert' | 'update' | 'insert' = 'select'
  private payload: Row | Row[] | null = null
  private upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } = {}
  private written: Row[] = []
  private single = false
  private from = 0
  private to = Number.POSITIVE_INFINITY

  constructor(private db: BillingFakeDb, private table: string) {}

  select() { return this }
  eq(column: string, value: unknown) { this.filters.push({ kind: 'eq', column, value }); return this }
  in(column: string, value: unknown[]) { this.filters.push({ kind: 'in', column, value }); return this }
  like(column: string, value: string) { this.filters.push({ kind: 'like', column, value }); return this }
  is(column: string, value: unknown) { this.filters.push({ kind: 'is', column, value }); return this }
  gte(column: string, value: unknown) { this.filters.push({ kind: 'gte', column, value }); return this }
  lt(column: string, value: unknown) { this.filters.push({ kind: 'lt', column, value }); return this }
  gt(column: string, value: unknown) { this.filters.push({ kind: 'gt', column, value }); return this }
  order() { return this }
  contains() { return this }
  limit() { return this }
  range(from: number, to: number) { this.from = from; this.to = to; return this }
  maybeSingle() { this.single = true; return this }
  upsert(payload: Row, options: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = 'upsert'
    this.payload = payload
    this.upsertOptions = options
    return this
  }
  update(payload: Row) { this.op = 'update'; this.payload = payload; return this }
  insert(payload: Row | Row[]) { this.op = 'insert'; this.payload = payload; return this }

  private run(): { data: unknown; error: unknown } {
    const rows = this.db.rows(this.table)
    if (this.op === 'upsert') {
      const row = this.payload as Row
      const keys = (this.upsertOptions.onConflict ?? 'id').split(',')
      const clash = rows.find((other) => keys.every((key) => other[key] === row[key]))
      if (clash) {
        if (!this.upsertOptions.ignoreDuplicates) Object.assign(clash, row)
        this.written = this.upsertOptions.ignoreDuplicates ? [] : [clash]
      } else {
        rows.push({ ...row })
        this.written = [row]
      }
      return { data: this.written, error: null }
    }
    if (this.op === 'insert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload as Row]
      rows.push(...list.map((row) => ({ ...row })))
      return { data: list, error: null }
    }
    const matched = rows.filter((row) => this.filters.every((filter) => matches(row, filter)))
    if (this.op === 'update') {
      for (const row of matched) Object.assign(row, this.payload)
      if (this.single) return { data: matched[0] ?? null, error: null }
      return { data: matched, error: null }
    }
    const page = matched.slice(this.from, this.to + 1)
    if (this.single) return { data: page[0] ?? null, error: null }
    return { data: page, error: null }
  }

  then<TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected)
  }
}

/** A workspace staff own, with a client account picked, and the people around it. */
export function seedWorkspace(db: BillingFakeDb, over: Partial<Row> = {}): Row {
  const workspace = {
    id: 'ws-1',
    name: 'Torchlight 10',
    created_by: 'staff-owner',
    am_user_id: 'staff-am',
    is_test: false,
    is_personal: false,
    workspace_kind: 'standard',
    billing_publisher_id: 'client-1',
    ...over,
  }
  db.rows('client_workspaces').push(workspace)
  for (const id of ['staff-owner', 'staff-am', 'staff-actor']) {
    db.rows('publishers').push({ id, is_staff: true, unlimited_usage: true })
    db.staff.add(id)
  }
  // Staff (admin) without unlimited usage, since 14 Oct 2026.
  db.rows('publishers').push({ id: 'staff-limited', is_staff: true, unlimited_usage: false })
  db.staff.add('staff-limited')
  db.rows('publishers').push({ id: 'client-1', is_staff: false })
  db.rows('publishers').push({ id: 'someone-else', is_staff: false })
  db.emails['client-1'] = 'client@example.com'
  db.emails['staff-owner'] = 'owner@a47.ae'
  db.emails['staff-am'] = 'am@a47.ae'
  return workspace
}
