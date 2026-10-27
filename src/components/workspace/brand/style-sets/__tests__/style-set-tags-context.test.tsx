/**
 * ENG-1560 review — each tag save replaces the whole list, so two quick taps on one set must reach
 * the server in order, and only the newest save may change what the screen shows.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'

import { StyleSetTagsProvider, useStyleSetTags, type StyleSetTagsValue } from '../style-set-tags-context'

const WS = 'ws-1'
const SET = '22222222-2222-4222-8222-222222222222'

let api: StyleSetTagsValue | null = null
function Probe() {
  api = useStyleSetTags()
  return <span data-testid="tags">{(api?.tagsFor(SET)?.tags ?? []).join(',')}</span>
}

type Pending = { tags: string[]; resolve: (res: Response) => void }

function stubFetch() {
  const patches: Pending[] = []
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const tags = (JSON.parse(String(init.body)) as { tags: string[] }).tags
      return new Promise<Response>((resolve) => { patches.push({ tags, resolve }) })
    }
    return Promise.resolve(new Response(JSON.stringify({ sets: [{ id: SET, tags: [], suggestedTags: [] }] }), { status: 200 }))
  }))
  return patches
}

const ok = (tags: string[]) => new Response(JSON.stringify({ tags }), { status: 200 })
const fail = () => new Response(JSON.stringify({ error: "Couldn't save the tags. Try again." }), { status: 500 })

async function mount() {
  render(<StyleSetTagsProvider workspaceId={WS} enabled><Probe /></StyleSetTagsProvider>)
  await waitFor(() => expect(api?.status).toBe('ready'))
}

afterEach(() => { vi.unstubAllGlobals(); api = null })

describe('StyleSetTagsProvider saves', () => {
  it('sends two quick saves in order, and an older answer never replaces the newer list', async () => {
    const patches = stubFetch()
    await mount()
    let first!: Promise<boolean>
    let second!: Promise<boolean>
    act(() => { first = api!.save(SET, ['Sports']) })
    act(() => { second = api!.save(SET, ['Sports', 'Tech']) })
    expect(screen.getByTestId('tags')).toHaveTextContent('Sports,Tech')
    // The second PATCH waits for the first.
    await waitFor(() => expect(patches).toHaveLength(1))
    await act(async () => { patches[0].resolve(ok(['Sports'])); await first })
    expect(screen.getByTestId('tags')).toHaveTextContent('Sports,Tech')
    await waitFor(() => expect(patches).toHaveLength(2))
    expect(patches[1].tags).toEqual(['Sports', 'Tech'])
    await act(async () => { patches[1].resolve(ok(['Sports', 'Tech'])); await second })
    expect(screen.getByTestId('tags')).toHaveTextContent('Sports,Tech')
  })

  it('keeps the newest list when an older save failed and the newer one saved', async () => {
    const patches = stubFetch()
    await mount()
    let first!: Promise<boolean>
    let second!: Promise<boolean>
    act(() => { first = api!.save(SET, ['Sports']) })
    act(() => { second = api!.save(SET, ['Sports', 'Tech']) })
    await waitFor(() => expect(patches).toHaveLength(1))
    await act(async () => { patches[0].resolve(fail()); await first })
    expect(screen.getByTestId('tags')).toHaveTextContent('Sports,Tech')
    await waitFor(() => expect(patches).toHaveLength(2))
    await act(async () => { patches[1].resolve(ok(['Sports', 'Tech'])); await second })
    expect(screen.getByTestId('tags')).toHaveTextContent('Sports,Tech')
    expect(api!.errorFor(SET)).toBeNull()
  })

  it('falls back to the last list the server kept when the newest save fails', async () => {
    const patches = stubFetch()
    await mount()
    let first!: Promise<boolean>
    let second!: Promise<boolean>
    act(() => { first = api!.save(SET, ['Sports']) })
    act(() => { second = api!.save(SET, ['Sports', 'Tech']) })
    await waitFor(() => expect(patches).toHaveLength(1))
    await act(async () => { patches[0].resolve(ok(['Sports'])); await first })
    await waitFor(() => expect(patches).toHaveLength(2))
    await act(async () => { patches[1].resolve(fail()); await second })
    expect(screen.getByTestId('tags')).toHaveTextContent(/^Sports$/)
    expect(api!.errorFor(SET)).toBe("Couldn't save the tags. Try again.")
  })
})
