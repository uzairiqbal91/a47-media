import { describe, expect, it } from 'vitest'
import { PREVIEW_CLIENTS, PREVIEW_SEED, getPreviewClient, previewClientHref, previewTabHref } from '../fixtures'
import { createPreviewSessionState, previewOverviewTotals } from '../state'
import { PREVIEW_CONTENT_STATUSES, type PreviewClientTab } from '../types'

const clock = new Date('2026-09-14T08:00:00.000Z')

describe('preview fixtures', () => {
  it('ships the approved clients with unique slugs', () => {
    expect(PREVIEW_CLIENTS.map((client) => client.slug)).toEqual([
      'meranti-coffee', 'lumen-health', 'northbank-homes', 'arc-and-stone',
    ])
    expect(PREVIEW_CLIENTS.map((client) => client.name)).toEqual([
      'Meranti Coffee', 'Lumen Health', 'Northbank Homes', 'Arc & Stone',
    ])
    expect(new Set(PREVIEW_CLIENTS.map((client) => client.slug)).size).toBe(4)
  })

  it('derives the overview and per-client review and schedule counts from content', () => {
    const state = createPreviewSessionState(clock)
    expect(previewOverviewTotals(state)).toEqual({ activeClients: 4, needsReview: 8, scheduled: 14 })
    expect(Object.values(state.clients).map((client) => [
      client.content.filter((item) => item.status === 'ready_for_review' || item.status === 'needs_edits').length,
      client.content.filter((item) => item.status === 'scheduled').length,
    ])).toEqual([[2, 4], [3, 2], [1, 5], [2, 3]])
    for (const client of Object.values(state.clients)) {
      expect(client.content.map((item) => item.status)).toEqual(expect.arrayContaining([
        'brief', 'draft', 'ready_for_review', 'scheduled',
      ]))
      expect(client.automations.map((automation) => automation.enabled)).toEqual([true, false])
      expect(Object.keys(client.connectors)).toEqual(['linkedin', 'instagram'])
      expect(Object.values(client.connectors).map((connector) => connector.connected).sort()).toEqual([false, true])
    }
  })

  it('uses fixed day offsets from the injected clock and independent seed clones', () => {
    const state = createPreviewSessionState(clock)
    expect(state).toEqual(createPreviewSessionState(new Date(clock)))
    expect(state.sessionStartedAt).toBe('2026-09-14T08:00:00.000Z')
    expect(state.clients['meranti-coffee'].content.filter((item) => item.status === 'scheduled').map((item) => item.scheduledFor)).toEqual([
      '2026-09-15T08:00:00.000Z', '2026-09-16T08:00:00.000Z',
      '2026-09-17T08:00:00.000Z', '2026-09-18T08:00:00.000Z',
    ])
    state.clients['meranti-coffee'].brand.voice = 'Changed'
    expect(createPreviewSessionState(clock).clients['meranti-coffee'].brand.voice).not.toBe('Changed')
    expect(PREVIEW_SEED.clients['meranti-coffee'].brand.voice).not.toBe('Changed')
    expect(state.brandDrafts['meranti-coffee'].voice).not.toBe('Changed')
  })

  it('cannot represent approval or publishing and contains no production identifiers or routes', () => {
    expect(PREVIEW_CONTENT_STATUSES).toEqual(['brief', 'draft', 'needs_edits', 'ready_for_review', 'scheduled'])
    const serialized = JSON.stringify(createPreviewSessionState(clock))
    expect(serialized).not.toMatch(/approved|published/)
    expect(serialized).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
    expect(serialized).not.toMatch(/\/w\/|\/api\/|\/dashboard/)
    const ids = Object.values(createPreviewSessionState(clock).clients).flatMap((client) => [
      ...client.content.map((item) => item.id), ...client.automations.map((item) => item.id),
    ])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('resolves only known client slugs and builds only preview destinations', () => {
    expect(getPreviewClient('meranti-coffee')?.name).toBe('Meranti Coffee')
    for (const slug of ['unknown', '__proto__', '../live', 'constructor']) {
      expect(getPreviewClient(slug)).toBeUndefined()
    }
    const tabs: PreviewClientTab[] = ['today', 'chat', 'content', 'brand', 'automations', 'connectors']
    for (const client of PREVIEW_CLIENTS) {
      expect(previewClientHref(client.slug)).toBe(`/mission-control/preview/${client.slug}`)
      for (const tab of tabs) {
        expect(previewTabHref(client.slug, tab)).toBe(`/mission-control/preview/${client.slug}${tab === 'today' ? '' : `/${tab}`}`)
      }
    }
  })
})
