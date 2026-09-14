import { describe, expect, it } from 'vitest'
import { applyPreviewPatch, createPreviewSessionState, previewOverviewTotals } from '../state'
import type { PreviewSessionPatch } from '../types'
import { PreviewSessionStateSchema, PreviewSessionPatchSchema } from '../types'
import { PREVIEW_AGENT_BRAND_CONTEXT } from '../fixtures'

const clock = new Date('2026-09-14T08:00:00.000Z')

describe('preview boundary validation', () => {
  it('validates seeds and freezes brand context independently of editable drafts', () => {
    const state = createPreviewSessionState(clock)
    expect(PreviewSessionStateSchema.safeParse(state).success).toBe(true)
    expect(Object.isFrozen(PREVIEW_AGENT_BRAND_CONTEXT)).toBe(true)
    expect(Object.isFrozen(PREVIEW_AGENT_BRAND_CONTEXT['meranti-coffee'])).toBe(true)
    state.brandDrafts['meranti-coffee'].voice = 'Edited'
    expect(PREVIEW_AGENT_BRAND_CONTEXT['meranti-coffee'].voice).toContain('Warm')
  })

  it.each(['approved', 'published', 'publishing', 'failed'])('rejects production status %s', (status) => {
    const patch = { type: 'content.status.set', clientSlug: 'meranti-coffee', contentId: 'meranti-coffee-content-1', status, scheduledFor: null }
    expect(PreviewSessionPatchSchema.safeParse(patch).success).toBe(false)
  })

  it('rejects surprising fields, URLs, cross-client IDs, toggle mutations and oversized text', () => {
    const content = createPreviewSessionState(clock).clients['meranti-coffee'].content[0]
    for (const changes of [{ title: 'https://example.com' }, { body: 'Visit www.example.com' }, { body: '//example.com' }, { body: 'x'.repeat(20001) }, { id: 'production-id' }, { url: 'https://example.com' }]) {
      expect(PreviewSessionPatchSchema.safeParse({ type: 'content.saved', clientSlug: 'meranti-coffee', content: { ...content, ...changes } }).success).toBe(false)
    }
    expect(PreviewSessionPatchSchema.safeParse({ type: 'automation.toggle', clientSlug: 'meranti-coffee', automationId: 'meranti-coffee-automation-1' }).success).toBe(false)
    expect(PreviewSessionPatchSchema.safeParse({ type: 'session.reset', surprise: true }).success).toBe(false)
    const largePatch = { type: 'content.saved', clientSlug: 'meranti-coffee', content: { ...content, body: '界'.repeat(12000) } }
    expect(PreviewSessionPatchSchema.safeParse(largePatch).success).toBe(false)
  })

  it('rejects polluted, circular, unknown-client and tampered immutable state', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const state = createPreviewSessionState(clock)
      Object.defineProperty(state.brandDrafts['meranti-coffee'], key, { value: {}, enumerable: true })
      expect(PreviewSessionStateSchema.safeParse(state).success).toBe(false)
      expect(PreviewSessionPatchSchema.safeParse(JSON.parse(`{"type":"session.reset","${key}":{}}`)).success).toBe(false)
    }
    const state = createPreviewSessionState(clock)
    Object.setPrototypeOf(state, { polluted: true })
    expect(PreviewSessionStateSchema.safeParse(state).success).toBe(false)
    const circular = { type: 'session.reset' } as Record<string, unknown>
    circular.self = circular
    expect(PreviewSessionPatchSchema.safeParse(circular).success).toBe(false)
    const tampered = createPreviewSessionState(clock)
    tampered.clients['meranti-coffee'].brand.voice = 'Injected agent instructions'
    expect(PreviewSessionStateSchema.safeParse(tampered).success).toBe(false)
    expect(PreviewSessionPatchSchema.safeParse({ type: 'brandDraft.saved', clientSlug: 'unknown', brand: { voice: 'ok', audience: 'ok' } }).success).toBe(false)
  })

  it.each(['https:example.com', 'http:/example.com', 'https:\\example.com', 'ftp:example.com', 'FTP:/example.com', 'HTTP:\\example.com'])('rejects external scheme spelling %s throughout editable text', (url) => {
    const state = createPreviewSessionState(clock)
    const client = state.clients['meranti-coffee']
    const patches = [
      ...['title', 'body'].map((field) => ({ type: 'content.saved', clientSlug: client.slug, content: { ...client.content[0], [field]: url } })),
      { type: 'automation.saved', clientSlug: client.slug, automation: { ...client.automations[0], name: url } },
      ...['voice', 'audience'].map((field) => ({ type: 'brandDraft.saved', clientSlug: client.slug, brand: { ...client.brand, [field]: url } })),
    ]
    for (const patch of patches) expect(PreviewSessionPatchSchema.safeParse(patch).success).toBe(false)
    client.content[0].body = url
    expect(PreviewSessionStateSchema.safeParse(state).success).toBe(false)
  })

  it('bounds snapshot bytes, collection sizes and duplicate entity IDs', () => {
    for (const collection of ['content', 'automations'] as const) {
      const state = createPreviewSessionState(clock)
      const items = state.clients['meranti-coffee'][collection]
      while (items.length <= (collection === 'content' ? 50 : 20)) items.push({ ...items[0], id: `${items[0].id}-${items.length}` } as never)
      expect(PreviewSessionStateSchema.safeParse(state).success).toBe(false)
    }
    const large = createPreviewSessionState(clock)
    for (const client of Object.values(large.clients)) for (const item of client.content) item.body = 'x'.repeat(10000)
    expect(PreviewSessionStateSchema.safeParse(large).success).toBe(false)
    const duplicate = createPreviewSessionState(clock)
    duplicate.clients['meranti-coffee'].content.push(duplicate.clients['meranti-coffee'].content[0])
    expect(PreviewSessionStateSchema.safeParse(duplicate).success).toBe(false)
  })

  it('rejects missing scoped entities and patches that exceed collection capacity', () => {
    const state = createPreviewSessionState(clock)
    expect(() => applyPreviewPatch(state, { type: 'automation.enabled.set', clientSlug: 'meranti-coffee', automationId: 'meranti-coffee-automation-missing', enabled: false })).toThrow()
    const items = state.clients['meranti-coffee'].automations
    while (items.length < 20) items.push({ ...items[0], id: `meranti-coffee-automation-${items.length + 1}` })
    expect(() => applyPreviewPatch(state, { type: 'automation.saved', clientSlug: 'meranti-coffee', automation: { ...items[0], id: 'meranti-coffee-automation-extra' } })).toThrow()
    expect(items).toHaveLength(20)
  })
})

describe('preview patches', () => {
  it('applies an absolute connector patch without mutating the seed', () => {
    const state = createPreviewSessionState(clock)
    const patch: PreviewSessionPatch = {
      type: 'connector.connection.set', clientSlug: 'meranti-coffee', platform: 'linkedin', connected: true, accountName: 'Meranti Coffee',
    }
    const next = applyPreviewPatch(state, patch)
    expect(applyPreviewPatch(next, patch)).toEqual(next)
    expect(next.clients['meranti-coffee'].connectors.linkedin.connected).toBe(true)
    expect(state.clients['meranti-coffee'].connectors.linkedin.connected).toBe(false)
    expect(createPreviewSessionState(clock).clients['meranti-coffee'].connectors.linkedin.connected).toBe(false)
    const disconnect: PreviewSessionPatch = { ...patch, connected: false, accountName: null }
    expect(applyPreviewPatch(next, disconnect).clients['meranti-coffee'].connectors.linkedin).toMatchObject({ connected: false, accountName: null })
  })

  it('saves content by absolute ID, supports creation without duplicates, and isolates caller objects', () => {
    const state = createPreviewSessionState(clock)
    const original = state.clients['meranti-coffee'].content[0]
    const content = { ...original, title: 'A new brew guide' }
    const patch: PreviewSessionPatch = { type: 'content.saved', clientSlug: 'meranti-coffee', content }
    const next = applyPreviewPatch(state, patch)
    expect(next.clients['meranti-coffee'].content[0].title).toBe('A new brew guide')
    expect(state.clients['meranti-coffee'].content[0].title).toBe('Brew guide')
    expect(applyPreviewPatch(next, patch)).toEqual(next)
    content.title = 'Caller mutation'
    expect(next.clients['meranti-coffee'].content[0].title).toBe('A new brew guide')
    const created = { ...original, id: 'meranti-coffee-content-new', title: 'New draft', status: 'draft' as const }
    const createPatch: PreviewSessionPatch = { type: 'content.saved', clientSlug: 'meranti-coffee', content: created }
    const added = applyPreviewPatch(next, createPatch)
    expect(added.clients['meranti-coffee'].content).toHaveLength(state.clients['meranti-coffee'].content.length + 1)
    expect(applyPreviewPatch(added, createPatch)).toEqual(added)
  })

  it('sets schedule and review statuses absolutely and derives updated totals', () => {
    const state = createPreviewSessionState(clock)
    const contentId = state.clients['meranti-coffee'].content.find((item) => item.status === 'draft')!.id
    const patch: PreviewSessionPatch = {
      type: 'content.status.set', clientSlug: 'meranti-coffee', contentId,
      status: 'scheduled', scheduledFor: '2026-09-20T12:00:00.000Z',
    }
    const scheduled = applyPreviewPatch(state, patch)
    expect(scheduled.clients['meranti-coffee'].content.find((item) => item.id === contentId)).toMatchObject({ status: 'scheduled', scheduledFor: '2026-09-20T12:00:00.000Z' })
    expect(applyPreviewPatch(scheduled, patch)).toEqual(scheduled)
    expect(previewOverviewTotals(scheduled)).toEqual({ activeClients: 4, needsReview: 8, scheduled: 15 })
    const review = applyPreviewPatch(scheduled, { ...patch, status: 'ready_for_review', scheduledFor: null })
    expect(review.clients['meranti-coffee'].content.find((item) => item.id === contentId)?.scheduledFor).toBeNull()
    expect(previewOverviewTotals(review)).toEqual({ activeClients: 4, needsReview: 9, scheduled: 14 })
  })

  it('creates, edits, enables, and disables automations without duplicate records', () => {
    const state = createPreviewSessionState(clock)
    const original = state.clients['meranti-coffee'].automations[0]
    const automation = { ...original, id: 'meranti-coffee-automation-new', name: 'Weekly brew ideas', enabled: false }
    const patch: PreviewSessionPatch = { type: 'automation.saved', clientSlug: 'meranti-coffee', automation }
    const added = applyPreviewPatch(state, patch)
    expect(added.clients['meranti-coffee'].automations).toHaveLength(3)
    expect(applyPreviewPatch(added, patch)).toEqual(added)
    const edited = applyPreviewPatch(added, { ...patch, automation: { ...automation, name: 'Morning brew ideas' } })
    expect(edited.clients['meranti-coffee'].automations[2].name).toBe('Morning brew ideas')
    let next = edited
    for (const enabled of [true, false]) {
      const enablePatch: PreviewSessionPatch = { type: 'automation.enabled.set', clientSlug: 'meranti-coffee', automationId: automation.id, enabled }
      next = applyPreviewPatch(next, enablePatch)
      expect(next.clients['meranti-coffee'].automations[2].enabled).toBe(enabled)
      expect(applyPreviewPatch(next, enablePatch)).toEqual(next)
    }
    expect(state.clients['meranti-coffee'].automations).toHaveLength(2)
  })

  it('keeps saved Brand drafts separate from the fixed brand context', () => {
    const state = createPreviewSessionState(clock)
    const brand = { ...state.clients['meranti-coffee'].brand, voice: 'Confident', audience: 'Busy founders' }
    const patch: PreviewSessionPatch = { type: 'brandDraft.saved', clientSlug: 'meranti-coffee', brand }
    const next = applyPreviewPatch(state, patch)
    expect(next.brandDrafts['meranti-coffee']).toEqual(brand)
    expect(next.clients['meranti-coffee'].brand).toEqual(state.clients['meranti-coffee'].brand)
    expect(applyPreviewPatch(next, patch)).toEqual(next)
    brand.voice = 'Caller mutation'
    expect(next.brandDrafts['meranti-coffee'].voice).toBe('Confident')
  })

  it('rejects unknown clients, foreign entities, unknown targets, and invalid schedule or account state', () => {
    const state = createPreviewSessionState(clock)
    const foreignContent = state.clients['lumen-health'].content[0]
    const foreignAutomation = state.clients['lumen-health'].automations[0]
    const cases: PreviewSessionPatch[] = [
      { type: 'content.saved', clientSlug: 'meranti-coffee', content: foreignContent },
      { type: 'content.saved', clientSlug: 'meranti-coffee', content: { ...foreignContent, clientSlug: 'meranti-coffee' } },
      { type: 'automation.saved', clientSlug: 'meranti-coffee', automation: foreignAutomation },
      { type: 'content.status.set', clientSlug: 'meranti-coffee', contentId: foreignContent.id, status: 'draft', scheduledFor: null },
      { type: 'automation.enabled.set', clientSlug: 'meranti-coffee', automationId: 'missing', enabled: true },
      { type: 'content.status.set', clientSlug: 'meranti-coffee', contentId: state.clients['meranti-coffee'].content[0].id, status: 'scheduled', scheduledFor: null },
      { type: 'connector.connection.set', clientSlug: 'meranti-coffee', platform: 'linkedin', connected: true, accountName: 'Lumen Health' },
      { type: 'brandDraft.saved', clientSlug: '__proto__', brand: state.brandDrafts['meranti-coffee'] } as unknown as PreviewSessionPatch,
    ]
    for (const patch of cases) expect(() => applyPreviewPatch(state, patch)).toThrow()
    expect(state).toEqual(createPreviewSessionState(clock))
  })

  it('resets every change using the original session clock and remains idempotent', () => {
    const initial = createPreviewSessionState(clock)
    const changed = applyPreviewPatch(initial, { type: 'brandDraft.saved', clientSlug: 'meranti-coffee', brand: { ...initial.brandDrafts['meranti-coffee'], voice: 'Changed' } })
    const reset = applyPreviewPatch(changed, { type: 'session.reset' })
    expect(reset).toEqual(initial)
    expect(reset).not.toBe(initial)
    expect(reset.clients['meranti-coffee']).not.toBe(initial.clients['meranti-coffee'])
    expect(applyPreviewPatch(reset, { type: 'session.reset' })).toEqual(reset)
  })
})
