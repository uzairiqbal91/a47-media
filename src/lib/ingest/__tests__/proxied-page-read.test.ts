/**
 * ENG-998 — the one proxied page read Studio and the chat's pasted-link reader share. Apify is
 * mocked; nothing here starts a paid run.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const deps = vi.hoisted(() => ({
  hasApifyToken: vi.fn(),
  runActorBounded: vi.fn(),
  listItems: vi.fn(),
}))

vi.mock('@/lib/ingest/apify', () => ({
  hasApifyToken: deps.hasApifyToken,
  runActorBounded: deps.runActorBounded,
  apifyClient: () => ({ dataset: () => ({ listItems: deps.listItems }) }),
}))

import { createPastedLinkPageReader, readPageThroughProxy, PROXIED_PAGE_MAX_CHARGE_USD } from '../proxied-page-read'

function ledger() {
  const rows: Record<string, unknown>[] = []
  const sink = {
    service: { from: () => ({ insert: async (row: Record<string, unknown>) => { rows.push(row); return { error: null } } }) },
    workspaceId: 'ws-1',
    actorUserId: 'user-1',
  }
  return { rows, sink: sink as unknown as Parameters<typeof createPastedLinkPageReader>[0] }
}

const URL_ = 'https://www.ndtv.com/india-news/story-1'
const OPTS = { operation: 'test_read', timeoutSecs: 45, waitMs: 40_000 }

beforeEach(() => {
  vi.clearAllMocks()
  deps.hasApifyToken.mockReturnValue(true)
})

describe('readPageThroughProxy', () => {
  it('returns the page HTML and where it landed, and records the run on the ledger', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds', costUsd: 0.0021, runId: 'run-1' })
    deps.listItems.mockResolvedValue({ items: [{ crawl: { httpStatusCode: 200 }, html: '<h1>Story</h1>', metadata: { redirectedUrl: 'https://www.ndtv.com/x' } }] })
    const { rows, sink } = ledger()
    const read = await readPageThroughProxy(URL_, { ...OPTS, sink })
    expect(read).toEqual({ kind: 'page', html: '<h1>Story</h1>', finalUrl: 'https://www.ndtv.com/x' })
    expect(rows).toEqual([expect.objectContaining({ provider: 'apify', operation: 'test_read', cost_usd: 0.0021, external_id: 'run-1', client_workspace_id: 'ws-1' })])
    expect(deps.runActorBounded).toHaveBeenCalledWith(
      'apify/rag-web-browser',
      expect.objectContaining({ query: URL_, outputFormats: ['html'], htmlTransformer: 'none' }),
      expect.objectContaining({ maxChargeUsd: PROXIED_PAGE_MAX_CHARGE_USD, timeoutSecs: 45, waitMs: 40_000 }),
    )
  })

  it('does not start a run for a private address, or keep a private landing', async () => {
    expect(await readPageThroughProxy('http://127.0.0.1/latest', OPTS)).toEqual({ kind: 'refused', httpStatus: null })
    expect(await readPageThroughProxy('http://169.254.169.254/latest/meta-data', OPTS)).toEqual({ kind: 'refused', httpStatus: null })
    expect(deps.runActorBounded).not.toHaveBeenCalled()
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds', costUsd: 0.002, runId: 'r' })
    deps.listItems.mockResolvedValue({
      items: [{ crawl: { httpStatusCode: 200 }, html: '<h1>Story</h1>', metadata: { redirectedUrl: 'http://169.254.169.254/latest' } }],
    })
    expect(await readPageThroughProxy(URL_, OPTS)).toEqual({ kind: 'refused', httpStatus: 200 })
  })

  it('no token: nothing is started and nothing is charged', async () => {
    deps.hasApifyToken.mockReturnValue(false)
    expect(await readPageThroughProxy(URL_, OPTS)).toEqual({ kind: 'unavailable' })
    expect(deps.runActorBounded).not.toHaveBeenCalled()
  })

  it.each([
    ['a run that may still settle', { status: 'TIMED-OUT', datasetId: null, costUsd: null, runId: 'r', indeterminate: true }],
  ])('%s is unfinished, never a refusal', async (_l, run) => {
    deps.runActorBounded.mockResolvedValue(run)
    expect(await readPageThroughProxy(URL_, OPTS)).toEqual({ kind: 'unfinished' })
  })

  it('a run that failed outright is a refusal, and is still recorded', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'FAILED', datasetId: null, costUsd: 0.0002, runId: 'r-f' })
    const { rows, sink } = ledger()
    expect(await readPageThroughProxy(URL_, { ...OPTS, sink })).toEqual({ kind: 'refused', httpStatus: null })
    expect(rows).toHaveLength(1)
  })

  it('a result that cannot be fetched after a run that may have billed is unfinished', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds', costUsd: 0.002, runId: 'r' })
    deps.listItems.mockRejectedValue(new Error('socket hang up'))
    expect(await readPageThroughProxy(URL_, OPTS)).toEqual({ kind: 'unfinished' })
  })

  it.each([
    [404, { kind: 'not_found' }],
    [410, { kind: 'not_found' }],
    [403, { kind: 'refused', httpStatus: 403 }],
  ])('the proxy itself seeing %i maps to %j', async (status, expected) => {
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds', costUsd: 0.002, runId: 'r' })
    deps.listItems.mockResolvedValue({ items: [{ crawl: { httpStatusCode: status }, html: '<p>x</p>' }] })
    expect(await readPageThroughProxy(URL_, OPTS)).toEqual(expected)
  })

  it('the chat reader records as chat_link_page_read and exits in the US when the address names no country', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'FAILED', datasetId: null, costUsd: 0.0002, runId: 'r' })
    const { rows, sink } = ledger()
    await createPastedLinkPageReader(sink).read(URL_)
    expect(rows[0]).toMatchObject({ operation: 'chat_link_page_read' })
    expect(deps.runActorBounded.mock.calls[0][1]).toMatchObject({ proxyConfiguration: { apifyProxyCountry: 'US' } })
  })

  it('a country-domain address still exits in its own country', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'FAILED', datasetId: null, costUsd: null, runId: 'r' })
    await createPastedLinkPageReader().read('https://www.khaleejtimes.ae/story')
    expect(deps.runActorBounded.mock.calls[0][1]).toMatchObject({ proxyConfiguration: { apifyProxyCountry: 'AE' } })
  })
})
