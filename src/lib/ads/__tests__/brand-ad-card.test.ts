/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-2194: a brand ad's Mission Control card is opened by the server with the `creative` class, so
 * Post works there. Only the caller's own video is ever written to.
 */
const linkMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/agent/media-bridge', () => ({ linkGenerationToWorkspace: linkMock }))

import { fileAdUnderBrand } from '@/lib/ads/brand-ad-card'

const PUBLISHER = 'publisher-1'
const VIDEO = 'video-1'
const BRAND = 'brand-1'

function db(result: { data: unknown; error: { message: string } | null }) {
  const writes: Array<{ table: string; payload: Record<string, unknown>; eqs: Array<[string, unknown]> }> = []
  const client = {
    from: (table: string) => {
      const eqs: Array<[string, unknown]> = []
      const chain: Record<string, unknown> = {}
      chain.update = (payload: Record<string, unknown>) => {
        writes.push({ table, payload, eqs })
        return chain
      }
      chain.eq = (col: string, val: unknown) => {
        eqs.push([col, val])
        return chain
      }
      chain.select = () => chain
      chain.maybeSingle = async () => result
      return chain
    },
  } as unknown as SupabaseClient
  return { client, writes }
}

beforeEach(() => {
  linkMock.mockReset()
  linkMock.mockResolvedValue({ linked: true, created: true, contentOutputId: 'co-1', runId: 'run-1' })
})

describe('fileAdUnderBrand (ENG-2194)', () => {
  it("saves the brand on the caller's own video, then opens a creative card", async () => {
    const { client, writes } = db({ data: { id: VIDEO }, error: null })
    await fileAdUnderBrand(client, { publisherId: PUBLISHER, generationId: VIDEO, workspaceId: BRAND, title: 'Ad: Cedar soap' })

    expect(writes).toEqual([
      { table: 'ai_video_generations', payload: { client_workspace_id: BRAND }, eqs: [['id', VIDEO], ['publisher_id', PUBLISHER]] },
    ])
    expect(linkMock).toHaveBeenCalledWith({
      serviceClient: client,
      workspaceId: BRAND,
      actorUserId: PUBLISHER,
      generationRef: { table: 'ai_video_generations', id: VIDEO },
      modality: 'video',
      title: 'Ad: Cedar soap',
      contentClass: 'creative',
    })
  })

  it("touches nothing more when the video is not the caller's", async () => {
    const { client } = db({ data: null, error: null })
    await expect(fileAdUnderBrand(client, { publisherId: PUBLISHER, generationId: VIDEO, workspaceId: BRAND }))
      .rejects.toThrow("not this account's")
    expect(linkMock).not.toHaveBeenCalled()
  })

  it('opens no card when the brand could not be saved', async () => {
    const { client } = db({ data: null, error: { message: 'db down' } })
    await expect(fileAdUnderBrand(client, { publisherId: PUBLISHER, generationId: VIDEO, workspaceId: BRAND }))
      .rejects.toThrow('db down')
    expect(linkMock).not.toHaveBeenCalled()
  })

  it('names the card "Ad" when there is no product name', async () => {
    const { client } = db({ data: { id: VIDEO }, error: null })
    await fileAdUnderBrand(client, { publisherId: PUBLISHER, generationId: VIDEO, workspaceId: BRAND, title: '  ' })
    expect(linkMock.mock.calls[0]?.[0]).toMatchObject({ title: 'Ad' })
  })

  it('passes durationSeconds so a 15s story is not labelled 1-3 minutes (ENG-2423)', async () => {
    const { client } = db({ data: { id: VIDEO }, error: null })
    await fileAdUnderBrand(client, {
      publisherId: PUBLISHER,
      generationId: VIDEO,
      workspaceId: BRAND,
      title: 'The Missing Note',
      durationSec: 15,
    })
    expect(linkMock.mock.calls[0]?.[0]).toMatchObject({
      title: 'The Missing Note',
      durationSeconds: 15,
    })
  })

  it('keeps the saved brand when the card cannot be opened', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = db({ data: { id: VIDEO }, error: null })
    linkMock.mockResolvedValueOnce({ linked: false, reason: 'no active video format spec' })
    await expect(fileAdUnderBrand(client, { publisherId: PUBLISHER, generationId: VIDEO, workspaceId: BRAND })).resolves.toBeUndefined()
    linkMock.mockRejectedValueOnce(new Error('timeout'))
    await expect(fileAdUnderBrand(client, { publisherId: PUBLISHER, generationId: VIDEO, workspaceId: BRAND })).resolves.toBeUndefined()
    expect(quiet).toHaveBeenCalledTimes(2)
    quiet.mockRestore()
  })
})
