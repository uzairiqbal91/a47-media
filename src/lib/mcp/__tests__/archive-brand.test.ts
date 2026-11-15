import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { archiveBrand, archiveQuestionText, type ArchiveBrandDeps } from '../archive-brand'

const USER = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const service = {} as SupabaseClient

function deps(over: Partial<ArchiveBrandDeps> & { workspace?: Record<string, unknown>; via?: string } = {}): ArchiveBrandDeps {
  const { workspace, via, ...rest } = over
  return {
    resolveActor: vi.fn(async () => ({
      ok: true,
      via: via ?? 'owner',
      workspace: { id: WS, name: 'Kettle & Co', is_personal: false, origin: 'chat', ...workspace },
    })) as never,
    archive: vi.fn(async () => ({ status: 'ok', workspaceId: WS, archivedAt: 'now' })) as never,
    ...rest,
  }
}

describe('archive_brand (ENG-2110)', () => {
  it('first asks: says what archiving does and archives nothing', async () => {
    const d = deps()
    const outcome = await archiveBrand(service, USER, { workspaceId: WS }, d)
    expect(outcome).toEqual({ ok: true, text: archiveQuestionText('Kettle & Co') })
    expect(outcome.text).toContain('frees one of your brand slots')
    expect(outcome.text).toContain('Nothing is deleted')
    expect(d.archive).not.toHaveBeenCalled()
  })

  it('with confirm, archives the brand as this person', async () => {
    const d = deps()
    const outcome = await archiveBrand(service, USER, { workspaceId: WS, confirm: true }, d)
    expect(outcome.ok).toBe(true)
    expect(outcome.text).toContain('Kettle & Co is archived')
    expect(d.archive).toHaveBeenCalledWith(service, { workspaceId: WS, actorUserId: USER })
  })

  it('staff may archive a brand made in chat', async () => {
    const d = deps({ via: 'staff' })
    expect((await archiveBrand(service, USER, { workspaceId: WS, confirm: true }, d)).ok).toBe(true)
  })

  it('never archives a workspace made in Mission Control, or a personal workspace', async () => {
    for (const workspace of [{ origin: 'mission_control' }, { is_personal: true }]) {
      const d = deps({ workspace })
      const outcome = await archiveBrand(service, USER, { workspaceId: WS, confirm: true }, d)
      expect(outcome.ok).toBe(false)
      expect(d.archive).not.toHaveBeenCalled()
    }
  })

  it('refuses an invited review-only client and someone with no access', async () => {
    const reviewer = deps({ via: 'allowlist' })
    expect((await archiveBrand(service, USER, { workspaceId: WS, confirm: true }, reviewer)).ok).toBe(false)
    expect(reviewer.archive).not.toHaveBeenCalled()
    const stranger = deps({ resolveActor: vi.fn(async () => ({ ok: false, reason: 'not_authorized' })) as never })
    expect((await archiveBrand(service, USER, { workspaceId: WS, confirm: true }, stranger)).ok).toBe(false)
  })

  it('a failed read or archive says try again and changes nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const read = deps({ resolveActor: vi.fn(async () => ({ ok: false, reason: 'infra_error' })) as never })
    expect(await archiveBrand(service, USER, { workspaceId: WS, confirm: true }, read)).toMatchObject({ ok: false, isError: true })
    const write = deps({ archive: vi.fn(async () => { throw new Error('down') }) as never })
    expect(await archiveBrand(service, USER, { workspaceId: WS, confirm: true }, write)).toMatchObject({ ok: false, isError: true })
  })

  it('says so when it was already archived', async () => {
    const d = deps({ archive: vi.fn(async () => ({ status: 'already_archived' })) as never })
    expect((await archiveBrand(service, USER, { workspaceId: WS, confirm: true }, d)).text).toContain('already archived')
  })
})
