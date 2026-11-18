/**
 * @vitest-environment node
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import type { BrandSectionState, BrandSetupStatus } from '@/lib/clients/brand-setup-status'
import {
  brandSetupFields,
  formatWorkspaceList,
  listAccountWorkspaces,
  resolveOmittedWorkspace,
  runListWorkspaces,
  workspaceForToolCall,
  workspaceUsedLine,
} from '@/lib/mcp/account-workspaces'

const USER = '22222222-2222-4222-8222-222222222222'
const PERSONAL = '11111111-1111-4111-8111-111111111111'
const CLIENT = '33333333-3333-4333-8333-333333333333'
const STRANGER = '44444444-4444-4444-8444-444444444444'
const PREVIEW = '55555555-5555-4555-8555-555555555555'
const ARCHIVED = '66666666-6666-4666-8666-666666666666'
const ORIGIN = 'http://localhost:3000'

type Row = {
  id: string
  name: string
  created_by: string
  onboarding_status: string
  is_personal: boolean
  workspace_kind: string
  archived_at: string | null
  timezone: string
}

function row(partial: Partial<Row> & Pick<Row, 'id' | 'name'>): Row {
  return {
    created_by: USER,
    onboarding_status: 'onboarded',
    is_personal: false,
    workspace_kind: 'standard',
    archived_at: null,
    timezone: 'Asia/Dubai',
    ...partial,
  }
}

function clientFor(
  rows: Row[],
  options: { email: string | null; confirmed: boolean; allowlisted: string[] },
) {
  const unscoped: string[] = []
  const client = {
    unscoped,
    from(table: string) {
      const filters: Record<string, unknown> = {}
      const chain = {
        select() { return chain },
        eq(column: string, value: unknown) {
          filters[column] = value
          return chain
        },
        is(column: string, value: unknown) {
          filters[`is:${column}`] = value
          return chain
        },
        in(column: string, value: unknown) {
          filters[`in:${column}`] = value
          return chain
        },
        limit() { return chain },
        like() { return chain },
        maybeSingle: async () => {
          if (table === 'external_workspace_allowlist_block') return { data: null, error: null }
          if (table === 'editorial_routines') {
            const found = rows.find((item) => item.id === filters.client_workspace_id)
            return { data: found?.timezone ? { timezone: found.timezone } : null, error: null }
          }
          if (table === 'client_workspaces') {
            const found = rows.find((item) => item.id === filters.id)
            return { data: found ? { created_by: found.created_by } : null, error: null }
          }
          return { data: null, error: null }
        },
        single: async () => {
          const found = rows.find((item) => item.id === filters.id && item.archived_at == null)
          if (!found) return { data: null, error: { code: 'PGRST116', message: 'none' } }
          return {
            data: {
              id: found.id,
              workspace_kind: found.workspace_kind,
              name: found.name,
              slug: 'slug',
              created_by: found.created_by,
              lens_id: null,
              brand_kit_id: null,
              agent_config: {},
              archived_at: found.archived_at,
              onboarding_status: found.onboarding_status,
              content_language: 'en',
              content_languages: ['en'],
            },
            error: null,
          }
        },
        then(onFulfilled: (value: { data: Row[]; error: null }) => unknown) {
          if (table !== 'client_workspaces') {
            return Promise.resolve({ data: [], error: null }).then(onFulfilled)
          }
          if (filters.created_by === undefined && filters['in:id'] === undefined) unscoped.push(table)
          let matched = rows.filter((item) => item.archived_at == null)
          if (typeof filters.workspace_kind === 'string') {
            matched = matched.filter((item) => item.workspace_kind === filters.workspace_kind)
          }
          if (typeof filters.created_by === 'string') {
            matched = matched.filter((item) => item.created_by === filters.created_by)
          }
          if (Array.isArray(filters['in:id'])) {
            const ids = filters['in:id'] as string[]
            matched = matched.filter((item) => ids.includes(item.id))
          }
          return Promise.resolve({ data: matched, error: null }).then(onFulfilled)
        },
      }
      return chain
    },
    rpc: async (name: string, args?: { p_workspace_id?: string }) => {
      if (name === 'get_allowlisted_workspaces') {
        return { data: options.allowlisted.map((id) => ({ workspace_id: id })), error: null }
      }
      if (name === 'is_staff') return { data: false, error: null }
      if (name === 'is_workspace_allowlisted') {
        return { data: options.allowlisted.includes(args?.p_workspace_id ?? ''), error: null }
      }
      return { data: null, error: null }
    },
    auth: {
      admin: {
        getUserById: async () => ({
          data: {
            user: {
              email: options.email,
              email_confirmed_at: options.confirmed ? '2026-01-01T00:00:00Z' : null,
            },
          },
          error: null,
        }),
      },
    },
  }
  return client
}

const sampleRows = [
  row({ id: PERSONAL, name: 'Tea', is_personal: true, timezone: 'Asia/Dubai' }),
  row({
    id: CLIENT,
    name: 'Northwind',
    created_by: '77777777-7777-4777-8777-777777777777',
    onboarding_status: 'onboarding',
    timezone: 'Europe/London',
  }),
  row({ id: STRANGER, name: 'Stranger', created_by: '88888888-8888-4888-8888-888888888888' }),
  row({ id: PREVIEW, name: 'Preview', workspace_kind: 'mission_control_preview' }),
  row({ id: ARCHIVED, name: 'Old', archived_at: '2026-01-01T00:00:00Z' }),
]

function accountClient(confirmed = true) {
  return clientFor(sampleRows, {
    email: 'person@gmail.com',
    confirmed,
    allowlisted: [CLIENT],
  })
}

function setup(states: BrandSectionState[]): BrandSetupStatus {
  const ids = ['voice', 'rules', 'identity', 'styles'] as const
  const sections = ids.map((id, i) => ({ id, state: states[i]!, headline: '', detail: '' })) as BrandSetupStatus['sections']
  return { sections, setCount: states.filter((s) => s === 'set').length, attentionCount: states.filter((s) => s === 'attention').length }
}

describe('brand setup in list_workspaces (ENG-2187)', () => {
  it('a half-set-up brand is not onboarded, and says which parts are missing', () => {
    expect(brandSetupFields(setup(['set', 'unset', 'unset', 'set']))).toEqual({
      onboarded: 'no',
      missing: ['Rules', 'Identity (logo, colours, fonts)'],
      needsCheck: [],
    })
  })

  it('rules waiting for a check still count as set, and are named in needsCheck', () => {
    expect(brandSetupFields(setup(['set', 'attention', 'set', 'set']))).toEqual({ onboarded: 'yes', missing: [], needsCheck: ['Rules'] })
  })

  it('a part that could not be read is never reported as onboarded or as missing', () => {
    expect(brandSetupFields(setup(['set', 'unknown', 'set', 'set']))).toEqual({ onboarded: 'could not check', missing: [], needsCheck: [] })
    expect(brandSetupFields(setup(['unset', 'unknown', 'set', 'set'])).onboarded).toBe('no')
    expect(brandSetupFields(null).onboarded).toBe('could not check')
  })

  it('reads each brand\'s setup, and one failed read does not fail the list', async () => {
    const setupStatus = vi.fn(async (_c: unknown, p: { workspaceId: string; live: boolean }) => {
      if (p.workspaceId === CLIENT) throw new Error('boom')
      return setup(['set', 'unset', 'set', 'set'])
    })
    const reply = await runListWorkspaces(USER, { client: accountClient() as unknown as SupabaseClient, origin: ORIGIN, setupStatus: setupStatus as never })
    expect(setupStatus).toHaveBeenCalledWith(expect.anything(), { workspaceId: PERSONAL, live: true })
    const rows = JSON.parse(reply.content[0]!.text) as Array<{ id: string; onboarded: string; missing: string[] }>
    expect(rows.find((r) => r.id === PERSONAL)).toMatchObject({ onboarded: 'no', missing: ['Rules'] })
    expect(rows.find((r) => r.id === CLIENT)).toMatchObject({ onboarded: 'could not check' })
  })
})

describe('account workspaces', () => {
  it('lists owned and allowlisted workspaces, not every workspace a staff key could open', async () => {
    const client = accountClient()
    const listed = await listAccountWorkspaces(client as unknown as SupabaseClient, USER, ORIGIN)
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.members.map((member) => member.id)).toEqual([PERSONAL, CLIENT])
    expect(client.unscoped).toEqual([])
    expect(formatWorkspaceList(listed.members, [setup(['set', 'set', 'set', 'set']), null])).toBe(JSON.stringify([
      {
        id: PERSONAL,
        name: 'Tea',
        timezone: 'Asia/Dubai',
        live: 'yes',
        onboarded: 'yes',
        missing: [],
        needsCheck: [],
        url: `${ORIGIN}/w/${PERSONAL}`,
      },
      {
        id: CLIENT,
        name: 'Northwind',
        timezone: 'Europe/London',
        live: 'no',
        onboarded: 'could not check',
        missing: [],
        needsCheck: [],
        url: `${ORIGIN}/w/${CLIENT}`,
      },
    ]))
    expect(formatWorkspaceList(listed.members, [])).not.toContain('isPersonal')
  })

  it('does not add allowlisted workspaces for an unconfirmed email', async () => {
    const listed = await listAccountWorkspaces(
      accountClient(false) as unknown as SupabaseClient,
      USER,
      ORIGIN,
    )
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.members.map((member) => member.id)).toEqual([PERSONAL])
  })

  it('uses the only workspace, or the personal one when there are several', async () => {
    const only = clientFor(
      [row({ id: CLIENT, name: 'Northwind', is_personal: false })],
      { email: null, confirmed: false, allowlisted: [] },
    )
    const one = await resolveOmittedWorkspace(only as unknown as SupabaseClient, USER, ORIGIN)
    expect(one).toEqual({
      ok: true,
      workspaceId: CLIENT,
      line: workspaceUsedLine('Northwind', CLIENT),
    })

    const several = await resolveOmittedWorkspace(
      accountClient() as unknown as SupabaseClient,
      USER,
      ORIGIN,
    )
    expect(several).toEqual({
      ok: true,
      workspaceId: PERSONAL,
      line: workspaceUsedLine('Tea', PERSONAL),
    })
  })

  it('asks which workspace when several are not the personal one', async () => {
    const client = clientFor(
      [
        row({ id: PERSONAL, name: 'North', is_personal: false }),
        row({ id: CLIENT, name: 'South', is_personal: false }),
      ],
      { email: null, confirmed: false, allowlisted: [] },
    )
    const picked = await resolveOmittedWorkspace(client as unknown as SupabaseClient, USER, ORIGIN)
    expect(picked.ok).toBe(false)
    if (picked.ok) return
    expect(picked.isError).toBe(false)
    expect(picked.message).toBe(
      'This account is on more than one workspace. Which one?\n'
      + `- North (${PERSONAL})\n- South (${CLIENT})`,
    )
  })

  it('retries when the user lookup fails instead of skipping the allowlist', async () => {
    const base = accountClient()
    const failed = {
      ...base,
      auth: {
        admin: {
          getUserById: async () => ({ data: { user: null }, error: { message: 'lookup down' } }),
        },
      },
    }
    const missing = {
      ...base,
      auth: {
        admin: {
          getUserById: async () => ({ data: { user: null }, error: null }),
        },
      },
    }
    const retry = { ok: false, message: 'Could not read workspaces. Try again.', isError: true }
    await expect(listAccountWorkspaces(failed as unknown as SupabaseClient, USER, ORIGIN)).resolves.toEqual(retry)
    await expect(listAccountWorkspaces(missing as unknown as SupabaseClient, USER, ORIGIN)).resolves.toEqual(retry)
  })

  it('builds workspace links on the staging or production origin, not a preview host', async () => {
    const previousUrl = process.env.NEXT_PUBLIC_APP_URL
    const previousEnv = process.env.VERCEL_ENV
    const previewHost = 'https://a47-newsroom-platform-andre-git-preview-a47-media.vercel.app'
    process.env.NEXT_PUBLIC_APP_URL = previewHost
    try {
      process.env.VERCEL_ENV = 'preview'
      const staging = await runListWorkspaces(USER, { client: accountClient() as unknown as SupabaseClient, setupStatus: async () => setup(['set', 'set', 'set', 'set']) })
      expect(staging.content[0]?.text).toContain(`https://stg.a47media.com/w/${PERSONAL}`)
      expect(staging.content[0]?.text).not.toContain('vercel.app')

      process.env.VERCEL_ENV = 'production'
      const production = await runListWorkspaces(USER, { client: accountClient() as unknown as SupabaseClient, setupStatus: async () => setup(['set', 'set', 'set', 'set']) })
      expect(production.content[0]?.text).toContain(`https://a47media.com/w/${PERSONAL}`)
      expect(production.content[0]?.text).not.toContain('vercel.app')
    } finally {
      if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
      else process.env.NEXT_PUBLIC_APP_URL = previousUrl
      if (previousEnv === undefined) delete process.env.VERCEL_ENV
      else process.env.VERCEL_ENV = previousEnv
    }
  })

  it('keeps an explicit workspace id and rejects a bad one without listing', async () => {
    const client = {
      from() {
        throw new Error('should not list')
      },
    }
    await expect(workspaceForToolCall({
      raw: PERSONAL,
      userId: USER,
      client: client as unknown as SupabaseClient,
    })).resolves.toEqual({
      ok: true,
      workspaceId: PERSONAL,
      line: null,
      client,
    })
    await expect(workspaceForToolCall({
      raw: 'not-a-workspace',
      userId: USER,
      client: client as unknown as SupabaseClient,
    })).resolves.toEqual({
      ok: false,
      message: 'Name the brand workspace.',
      isError: false,
    })
  })
})

describe('noteResult keeps a structured reply in step (ENG-2196)', () => {
  it('adds the "Using <brand>" line to structuredContent.reply too, and leaves other fields alone', async () => {
    const { noteResult } = await import('@/lib/mcp/account-workspaces')
    const result = noteResult({
      content: [{ type: 'text', text: 'North Tea · @northtea' }],
      structuredContent: { approvalId: 'a-1', reply: 'North Tea · @northtea' },
    }, 'Using North Tea (ws-1).')
    expect(result.content[0]?.text).toBe('Using North Tea (ws-1).\nNorth Tea · @northtea')
    expect(result.structuredContent).toEqual({ approvalId: 'a-1', reply: 'Using North Tea (ws-1).\nNorth Tea · @northtea' })
  })

  it('a result with no structured reply gets none', async () => {
    const { noteResult } = await import('@/lib/mcp/account-workspaces')
    const plain = noteResult({ content: [{ type: 'text', text: 'Hi' }], structuredContent: { items: [] } }, 'Using Tea (ws-1).')
    expect(plain.structuredContent).toEqual({ items: [] })
    expect(noteResult({ content: [{ type: 'text', text: 'Hi' }] }, 'Using Tea (ws-1).')).not.toHaveProperty('structuredContent')
  })
})
