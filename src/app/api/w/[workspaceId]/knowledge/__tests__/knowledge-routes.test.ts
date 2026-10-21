// @vitest-environment node
/**
 * ENG-1524 — the knowledge shelf routes, end to end over an in-memory table and bucket: an owner or
 * staff member can add, list, switch off and delete; a review-only guest and another client's owner
 * are refused everything; and no item or upload path from one client reaches another's shelf.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

type Row = Record<string, unknown>

const WS_A = '11111111-1111-4111-8111-111111111111'
const WS_B = '22222222-2222-4222-8222-222222222222'

let currentUser: { id: string } | null = { id: 'owner-a' }
/** Which arm admitted the actor; null = not authorized for the workspace. */
let actorVia: 'owner' | 'staff' | 'allowlist' | null = 'owner'
let isExternal = false
let tables: Record<string, Row[]> = {}
let objects: Map<string, Buffer> = new Map()
const removed: string[] = []
const downloads: string[] = []
let postsRead: Array<Record<string, unknown>> = []
let readCalls = 0
let onDownload: (() => void) | null = null

function fakeClient() {
  return {
    from(table: string) {
      const rows = (tables[table] ??= [])
      const filters: Array<(row: Row) => boolean> = []
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
      let payload: Row | null = null
      let head = false
      const matching = () => rows.filter((row) => filters.every((f) => f(row)))
      const run = () => {
        if (op === 'insert') {
          const row: Row = { id: crypto.randomUUID(), is_enabled: true, created_at: new Date().toISOString(), ...(payload as Row) }
          if (row.kind === 'post' && rows.some((r) => r.kind === 'post' && r.client_workspace_id === row.client_workspace_id && r.source_url === row.source_url)) {
            return { data: null, error: { code: '23505', message: 'duplicate' } }
          }
          rows.push(row)
          return { data: [row], error: null }
        }
        if (op === 'update') {
          const hit = matching()
          hit.forEach((row) => Object.assign(row, payload))
          return { data: hit, error: null }
        }
        if (op === 'delete') {
          const hit = matching()
          tables[table] = rows.filter((row) => !hit.includes(row))
          return { data: hit, error: null }
        }
        return { data: matching(), error: null, count: matching().length }
      }
      const b: Record<string, unknown> = {
        select: (_cols?: string, opts?: { head?: boolean }) => { head = Boolean(opts?.head); return b },
        insert: (vals: Row) => { op = 'insert'; payload = vals; return b },
        update: (vals: Row) => { op = 'update'; payload = vals; return b },
        delete: () => { op = 'delete'; return b },
        eq: (col: string, val: unknown) => { filters.push((row) => row[col] === val); return b },
        in: (col: string, vals: unknown[]) => { filters.push((row) => vals.includes(row[col])); return b },
        not: (col: string, _op: string, _val: unknown) => { filters.push((row) => row[col] !== null && row[col] !== undefined); return b },
        order: () => b,
        limit: () => b,
        single: async () => { const r = run(); return { data: (r.data as Row[])[0] ?? null, error: r.error } },
        maybeSingle: async () => { const r = run(); return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error } },
        then: (resolve: (value: unknown) => void) => {
          const r = run()
          resolve(head ? { count: r.count, error: r.error } : r)
        },
      }
      return b
    },
    storage: {
      from: () => ({
        createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `https://storage.test/${path}`, token: 't' }, error: null }),
        download: async (path: string) => {
          downloads.push(path)
          onDownload?.()
          const bytes = objects.get(path)
          return bytes ? { data: new Blob([new Uint8Array(bytes)]), error: null } : { data: null, error: { message: 'not found' } }
        },
        remove: async (paths: string[]) => { removed.push(...paths); paths.forEach((p) => objects.delete(p)); return { error: null } },
      }),
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
  createServiceClient: async () => fakeClient(),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return {
    ...actual,
    resolveWorkspaceActor: async (workspaceId: string, userId: string) =>
      actorVia
        ? { ok: true, workspace: { id: workspaceId }, client: fakeClient(), workspaceId, actorUserId: userId, via: actorVia }
        : { ok: false, reason: 'not_authorized' },
  }
})

vi.mock('@/lib/workspace/mc-capability-gates', async () => {
  const { NextResponse } = await import('next/server')
  return {
    forbidIfExternal: async () => (isExternal ? NextResponse.json({ error: 'Forbidden' }, { status: 403 }) : null),
  }
})

// ENG-1526 — a change schedules the brief's rebuild after the response; here we only count them.
const shelfChanges: string[] = []
vi.mock('@/lib/knowledge/schedule-brief-rebuild', () => ({
  shelfChanged: vi.fn(async (_c: unknown, params: { workspaceId: string }) => { shelfChanges.push(params.workspaceId) }),
}))

vi.mock('@/lib/ingest/instagram-account-posts', () => ({
  readRecentPostsForAccount: async () => {
    readCalls += 1
    return { status: 'ok', posts: postsRead, windowHours: 4320 }
  },
}))

const shelf = await import('../route')
const upload = await import('../upload/route')
const finalize = await import('../finalize/route')
const item = await import('../[itemId]/route')
const instagram = await import('../instagram/route')

const ctx = (workspaceId: string) => ({ params: Promise.resolve({ workspaceId }) })
const itemCtx = (workspaceId: string, itemId: string) => ({ params: Promise.resolve({ workspaceId, itemId }) })
const req = (body?: unknown, method = 'POST') =>
  new NextRequest('http://test.local/api', { method, body: body === undefined ? undefined : JSON.stringify(body) })

/** A minimal one-page PDF with real text (the extractor's own fixture shape). */
function pdfWith(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
  const objectsText = [
    '',
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id < objectsText.length; id++) {
    offsets[id] = Buffer.byteLength(out)
    out += `${id} 0 obj\n${objectsText[id]}\nendobj\n`
  }
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objectsText.length}\n0000000000 65535 f \n`
  for (let id = 1; id < objectsText.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objectsText.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

beforeEach(() => {
  currentUser = { id: 'owner-a' }
  actorVia = 'owner'
  isExternal = false
  tables = {}
  objects = new Map()
  removed.length = 0
  downloads.length = 0
  postsRead = []
  readCalls = 0
  onDownload = null
  shelfChanges.length = 0
})

describe('owner and staff use the shelf', () => {
  it('adds a pasted note with its text and lists it', async () => {
    const res = await shelf.POST(req({ kind: 'note', text: 'We launched in Kuala Lumpur in 2019.\n\n\nOur founders are ex-bankers.' }), ctx(WS_A))
    expect(res.status).toBe(200)
    const [row] = tables.workspace_knowledge_items
    expect(row).toMatchObject({ client_workspace_id: WS_A, kind: 'note', created_by: 'owner-a' })
    expect(row.sections).toEqual([{ label: 'note', text: 'We launched in Kuala Lumpur in 2019.\n\nOur founders are ex-bankers.' }])

    const list = await (await shelf.GET(req(undefined, 'GET'), ctx(WS_A))).json()
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ kind: 'note', isEnabled: true, title: 'We launched in Kuala Lumpur in 2019. Our founders are ex-bankers.' })
    // The text itself stays server-side: the list carries a preview, not the sections.
    expect(list.items[0].sections).toBeUndefined()
  })

  it('staff may add an idea with its link', async () => {
    actorVia = 'staff'
    const res = await shelf.POST(req({ kind: 'idea', text: 'A reel on our 5th birthday', url: 'https://example.com/brief' }), ctx(WS_A))
    expect(res.status).toBe(200)
    expect(tables.workspace_knowledge_items[0]).toMatchObject({ kind: 'idea', source_url: 'https://example.com/brief' })
  })

  it('refuses an empty paste and a non-web link', async () => {
    expect((await shelf.POST(req({ kind: 'note', text: '   ' }), ctx(WS_A))).status).toBe(400)
    expect((await shelf.POST(req({ kind: 'idea', text: 'x', url: 'javascript:alert(1)' }), ctx(WS_A))).status).toBe(400)
    expect((await shelf.POST(req({ kind: 'file', text: 'x' }), ctx(WS_A))).status).toBe(400)
    expect(tables.workspace_knowledge_items ?? []).toHaveLength(0)
  })

  it('uploads a PDF, keeps its text, and deletes the file with the item', async () => {
    const signed = await (await upload.POST(req({ fileSize: 5_000, contentType: 'application/pdf', name: 'Company profile.pdf' }), ctx(WS_A))).json()
    expect(signed.objectPath).toMatch(new RegExp(`^${WS_A}/[0-9a-f-]{36}\\.pdf$`))
    objects.set(signed.objectPath, pdfWith('Founded in 2019, 40 staff'))

    const done = await finalize.POST(req({ objectPath: signed.objectPath, name: 'Company profile.pdf' }), ctx(WS_A))
    expect(done.status).toBe(200)
    const [row] = tables.workspace_knowledge_items
    expect(row).toMatchObject({ kind: 'file', file_kind: 'pdf', storage_path: signed.objectPath, page_count: 1 })
    expect(JSON.stringify(row.sections)).toContain('Founded in 2019, 40 staff')

    const off = await item.PATCH(req({ isEnabled: false }, 'PATCH'), itemCtx(WS_A, row.id as string))
    expect((await off.json()).item.isEnabled).toBe(false)

    expect((await item.DELETE(req(undefined, 'DELETE'), itemCtx(WS_A, row.id as string))).status).toBe(200)
    expect(tables.workspace_knowledge_items).toHaveLength(0)
    expect(removed).toContain(signed.objectPath)
    // Added, switched off, deleted: three changes, each scheduling the brief's rebuild.
    expect(shelfChanges).toEqual([WS_A, WS_A, WS_A])
  })

  it('a finalize sent twice answers with the same item and never deletes its file', async () => {
    const path = `${WS_A}/${crypto.randomUUID()}.pdf`
    objects.set(path, pdfWith('Annual report'))
    const first = await (await finalize.POST(req({ objectPath: path, name: 'Report.pdf' }), ctx(WS_A))).json()
    const again = await finalize.POST(req({ objectPath: path, name: 'Report.pdf' }), ctx(WS_A))
    expect(again.status).toBe(200)
    expect((await again.json()).item.id).toBe(first.item.id)
    expect(tables.workspace_knowledge_items).toHaveLength(1)
    expect(removed).not.toContain(path)
    expect(objects.has(path)).toBe(true)
  })

  it('a twin finalize that fails for another reason still never deletes the saved item\'s file', async () => {
    const path = `${WS_A}/${crypto.randomUUID()}.pdf`
    objects.set(path, pdfWith('Annual report'))
    // One slot left on the shelf. While this request downloads, its twin saves the same upload and
    // takes the last slot, so this one fails with "shelf full", not with a duplicate.
    tables.workspace_knowledge_items = Array.from({ length: 199 }, (_, n) => ({ id: `other-${n}`, client_workspace_id: WS_A, kind: 'note', title: 'n', sections: [], char_count: 0, is_enabled: true, created_at: '2026-10-21T00:00:00Z' }))
    onDownload = () => {
      tables.workspace_knowledge_items.push({ id: 'twin', client_workspace_id: WS_A, kind: 'file', file_kind: 'pdf', title: 'Report', storage_path: path, sections: [], char_count: 0, is_enabled: true, created_at: '2026-10-21T00:00:00Z' })
    }
    const res = await finalize.POST(req({ objectPath: path, name: 'Report.pdf' }), ctx(WS_A))
    expect(res.status).toBe(200)
    expect((await res.json()).item.id).toBe('twin')
    expect(removed).not.toContain(path)
  })

  it('deletes an upload it cannot read and says why', async () => {
    const path = `${WS_A}/${crypto.randomUUID()}.pdf`
    objects.set(path, Buffer.from('this is not a pdf at all, just text'))
    const res = await finalize.POST(req({ objectPath: path, name: 'fake.pdf' }), ctx(WS_A))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/isn't a PDF/)
    expect(removed).toContain(path)
    expect(tables.workspace_knowledge_items ?? []).toHaveLength(0)
  })
})

describe('pull recent Instagram posts', () => {
  const own = (n: number) => ({ account: '@brand', ownerConfirmed: true, caption: `Our post number ${n}`, postUrl: `https://www.instagram.com/p/${n}/`, postedAt: '2026-10-01T00:00:00Z' })

  it('adds the brand\'s own posts once, and skips collabs other accounts own', async () => {
    tables.social_connections = [{ client_workspace_id: WS_A, platform: 'instagram', connected: true, platform_username: '@brand' }]
    postsRead = [own(1), own(2), { ...own(3), account: '@someone_else' }]

    const first = await (await instagram.POST(req(), ctx(WS_A))).json()
    expect(first.items).toHaveLength(2)
    expect(tables.workspace_knowledge_items.map((r) => r.source_url)).toEqual(['https://www.instagram.com/p/1/', 'https://www.instagram.com/p/2/'])

    postsRead = [own(1), own(2), own(4)]
    const second = await (await instagram.POST(req(), ctx(WS_A))).json()
    expect(second).toMatchObject({ alreadyOnShelf: 2 })
    expect(second.items).toHaveLength(1)
    expect(tables.workspace_knowledge_items).toHaveLength(3)
  })

  it('says so when no Instagram is connected, without a paid read', async () => {
    const res = await instagram.POST(req(), ctx(WS_A))
    expect(res.status).toBe(409)
    expect(readCalls).toBe(0)
  })
})

describe('everyone else is refused', () => {
  async function everyRoute(workspaceId: string, itemId = crypto.randomUUID()) {
    return Promise.all([
      shelf.GET(req(undefined, 'GET'), ctx(workspaceId)),
      shelf.POST(req({ kind: 'note', text: 'hello' }), ctx(workspaceId)),
      upload.POST(req({ fileSize: 5_000, contentType: 'application/pdf', name: 'a.pdf' }), ctx(workspaceId)),
      finalize.POST(req({ objectPath: `${workspaceId}/${crypto.randomUUID()}.pdf`, name: 'a.pdf' }), ctx(workspaceId)),
      item.PATCH(req({ isEnabled: false }, 'PATCH'), itemCtx(workspaceId, itemId)),
      item.DELETE(req(undefined, 'DELETE'), itemCtx(workspaceId, itemId)),
      instagram.POST(req(), ctx(workspaceId)),
    ])
  }

  it('a review-only guest is refused every route, reading included', async () => {
    isExternal = true
    actorVia = 'allowlist'
    const statuses = (await everyRoute(WS_A)).map((res) => res.status)
    expect(statuses).toEqual([403, 403, 403, 403, 403, 403, 403])
    expect(tables.workspace_knowledge_items ?? []).toHaveLength(0)
    expect(downloads).toHaveLength(0)
    expect(shelfChanges).toHaveLength(0)
  })

  it('an allowlisted user is refused even if the capability check let them through', async () => {
    actorVia = 'allowlist'
    expect((await everyRoute(WS_A)).map((res) => res.status)).toEqual([403, 403, 403, 403, 403, 403, 403])
  })

  it('another client\'s owner is refused, and so is a signed-out visitor', async () => {
    actorVia = null
    expect((await everyRoute(WS_B)).map((res) => res.status)).toEqual([403, 403, 403, 403, 403, 403, 403])
    actorVia = 'owner'
    currentUser = null
    expect((await everyRoute(WS_A)).map((res) => res.status)).toEqual([401, 401, 401, 401, 401, 401, 401])
  })

  it('an item on another client\'s shelf cannot be switched off or deleted through this one', async () => {
    tables.workspace_knowledge_items = [{ id: '33333333-3333-4333-8333-333333333333', client_workspace_id: WS_B, kind: 'note', title: 'B', sections: [], char_count: 0, is_enabled: true, created_at: '2026-10-21T00:00:00Z' }]
    const id = '33333333-3333-4333-8333-333333333333'
    expect((await item.PATCH(req({ isEnabled: false }, 'PATCH'), itemCtx(WS_A, id))).status).toBe(404)
    expect((await item.DELETE(req(undefined, 'DELETE'), itemCtx(WS_A, id))).status).toBe(404)
    expect(tables.workspace_knowledge_items[0]).toMatchObject({ client_workspace_id: WS_B, is_enabled: true })
  })

  it('an upload path under another client is refused before anything is read', async () => {
    const path = `${WS_B}/${crypto.randomUUID()}.pdf`
    objects.set(path, pdfWith('Client B secrets'))
    const res = await finalize.POST(req({ objectPath: path, name: 'b.pdf' }), ctx(WS_A))
    expect(res.status).toBe(400)
    expect(downloads).toHaveLength(0)
    expect(objects.has(path)).toBe(true)
  })
})
