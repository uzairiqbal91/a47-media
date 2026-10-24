/**
 * ENG-786 — reference SETS on the Look screen: set cards (rename, order, Cover / Ending, per-slide
 * eye, remove, move, Use this style), several files uploaded at once become a set, "Make a set
 * from selected", and a scraped carousel becomes a set on its first edit.
 *
 * ENG-1332 — sets are the Carousel styles gallery: a thumbnail per set opens its card below the
 * gallery, one at a time; sources and loose pictures live in the "References" panel.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))
vi.mock('@/lib/ai/image-compress', () => ({
  compressToJpeg: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
  isHeicFile: vi.fn(async () => false),
}))

import { BrandSources } from '../BrandSources'
import { toast } from 'sonner'

const WS = 'ws-1'
const SET = '22222222-2222-2222-2222-222222222222'
const OTHER = '33333333-3333-3333-3333-333333333333'
const RUN = '44444444-4444-4444-4444-444444444444'
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const C = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const L1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
const L2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const L3 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3'
const S1 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
const S2 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2'

const asset = (id: string, extra: Partial<{ uploaded: boolean; usable: boolean; source: unknown; ingestRunId: string | null }> = {}) => ({
  id, url: `https://signed/${id}.jpg`, kind: 'image', sourceUrl: null, uploaded: true, usable: true, width: null, height: null, ingestRunId: null, source: null, ...extra,
})
const item = (assetId: string, position: number, role: 'cover' | 'closing' | null = null, enabled = true, restoredFromGrader = false) =>
  ({ assetId, position, role, enabled, restoredFromGrader })
const aSet = {
  id: SET, name: 'Upload 22 Sep', origin: 'upload', sourcePostUrl: null, ingestRunId: null, createdAt: 't', updatedAt: 't',
  items: [item(A, 0, 'cover'), item(B, 1), item(C, 2, null, false)],
}
const otherSet = { ...aSet, id: OTHER, name: 'Other set', items: [] }
const carouselSlide = (id: string, index: number) => asset(id, {
  uploaded: false, ingestRunId: RUN,
  source: { ingestRunId: RUN, postUrl: 'https://www.instagram.com/p/X1/', postKey: 'X1', timestamp: '2026-09-20T10:00:00Z', caption: null, slideIndex: index, slideCount: 2 },
})

function mockFetch(initial: { assets?: unknown[]; referenceSets?: unknown[]; carousels?: unknown[]; sources?: unknown[]; visualIdentity?: unknown } = {}) {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown>; form?: FormData }> = []
  const state = {
    assets: initial.assets ?? [asset(A), asset(B), asset(C), asset(L1), asset(L2), asset(L3)],
    referenceSets: initial.referenceSets ?? [aSet, otherSet],
    carousels: initial.carousels ?? [],
    sources: initial.sources ?? [],
    visualIdentity: initial.visualIdentity ?? null,
  }
  global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    const method = init?.method ?? 'GET'
    const isForm = init?.body instanceof FormData
    calls.push({ url: u, method, body: init?.body && !isForm ? JSON.parse(String(init.body)) : undefined, form: isForm ? (init!.body as FormData) : undefined })
    if (method === 'GET' && u.endsWith('/brand-kit/assets')) {
      return new Response(JSON.stringify({ ...state, runs: [], uploads: { assetIds: [L1, L2, L3, A, B, C] } }), { status: 200 })
    }
    if (u.endsWith('/brand-kit/reference-sets') && method === 'POST') {
      const body = JSON.parse(String(init?.body))
      const made = body.from_carousel
        ? { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', name: '@restofworld · 20 Sep', origin: 'instagram_carousel', sourcePostUrl: 'https://www.instagram.com/p/X1/', ingestRunId: RUN, createdAt: 't', updatedAt: 't', items: [item(S1, 0, null, true, true), item(S2, 1)] }
        : { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: body.name ?? 'Upload 22 Sep', origin: 'upload', sourcePostUrl: null, ingestRunId: null, createdAt: 't', updatedAt: 't', items: (body.asset_ids as string[]).map((id, index) => item(id, index)) }
      // The GET reflects what was made, as the database would.
      state.referenceSets = [made, ...(state.referenceSets as unknown[])]
      return new Response(JSON.stringify({ success: true, set: made, created: true, restored_asset_ids: body.from_carousel ? [S1] : [] }), { status: 201 })
    }
    if (u.endsWith('/brand-kit/reference-sets') && method === 'PATCH') {
      const body = JSON.parse(String(init?.body))
      const set = body.set_id === SET ? aSet : otherSet
      const next = { ...set, name: body.action === 'rename' ? body.name : set.name }
      state.referenceSets = (state.referenceSets as Array<{ id: string }>).map((candidate) => (candidate.id === next.id ? next : candidate))
      return new Response(JSON.stringify({ success: true, set: next, dropped_role: body.action === 'set_enabled' && body.asset_id === A ? 'cover' : null }), { status: 200 })
    }
    if (u.endsWith('/brand-kit/reference-sets') && method === 'DELETE') {
      const body = JSON.parse(String(init?.body))
      state.referenceSets = (state.referenceSets as Array<{ id: string }>).filter((candidate) => candidate.id !== body.set_id)
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    }
    if (u.endsWith('/brand-kit/assets') && method === 'POST') {
      return new Response(JSON.stringify({ success: true, kind: 'image', asset_id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', set_id: (init!.body as FormData).get('set_id') }), { status: 200 })
    }
    if (u.endsWith('/brand-kit/assets') && method === 'PATCH') {
      const body = JSON.parse(String(init?.body))
      if (body.style_reference_set_id) {
        return new Response(JSON.stringify({
          success: true,
          style_reference_asset_ids: [A, B],
          style_reference_slide_count: 2,
          style_reference_complete: true,
          style_reference_kind: 'reference_set',
          style_reference_assignments: [{ asset_id: A, slide_class: 'cover' }, { asset_id: B, slide_class: 'content' }],
          style_reference_set_id: body.style_reference_set_id,
          style_reference_set_name: 'Upload 22 Sep',
          missing_roles: ['closing'],
        }), { status: 200 })
      }
      return new Response(JSON.stringify({ success: true, is_usable: body.is_usable }), { status: 200 })
    }
    if (u.endsWith('/brand-kit/style-analysis')) {
      return new Response(JSON.stringify({ status: 'ready', profile: { layoutAnalysisVersion: 9, referenceAnalysis: { slides: [] } } }), { status: 200 })
    }
    if (u.endsWith('/ingest-runs/reconcile')) return new Response(JSON.stringify({}), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  }) as unknown as typeof fetch
  return calls
}

// ENG-1332 — the pictures live in the References panel (was "Sources & pictures"); #sources opens it.
beforeEach(() => { vi.clearAllMocks(); window.location.hash = '#sources' })
afterEach(() => { vi.restoreAllMocks(); window.location.hash = '' })

const setCard = () => screen.getByTestId(`reference-set-${SET}`)
/** ENG-1332 — a set's card opens from its thumbnail in the Carousel styles gallery. */
async function openStyle(id: string) {
  fireEvent.click(await screen.findByTestId(`style-thumb-${id}`))
  return screen.getByTestId(`reference-set-${id}`)
}

describe('carousel styles gallery', () => {
  // The set cards are on the page itself; the library panel stays shut so the page is not
  // hidden behind it.
  beforeEach(() => { window.location.hash = '' })

  it('shows one thumbnail per set with its live slide count, and opens one card at a time', async () => {
    mockFetch()
    render(<BrandSources workspaceId={WS} />)
    const gallery = await screen.findByTestId('carousel-styles-gallery')
    await waitFor(() => expect(within(gallery).getByTestId(`style-thumb-${SET}`)).toHaveTextContent('Upload 22 Sep'))
    // A and B are on, C is off.
    expect(within(gallery).getByTestId(`style-thumb-${SET}`)).toHaveTextContent('2 slides')
    expect(within(gallery).getByTestId(`style-thumb-${OTHER}`)).toHaveTextContent('Other set')
    // Nothing is chosen yet: no In use, and no "Picked pictures" tile.
    expect(within(gallery).queryByText('In use')).toBeNull()
    expect(screen.queryByTestId('style-thumb-loose')).toBeNull()
    expect(screen.queryByTestId('open-style')).toBeNull()

    await openStyle(SET)
    expect(screen.getByTestId(`style-thumb-${SET}`)).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByTestId(`style-thumb-${OTHER}`))
    expect(screen.getByTestId(`reference-set-${OTHER}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`reference-set-${SET}`)).toBeNull()
    expect(screen.getAllByTestId('open-style')).toHaveLength(1)
    // A second click on the open thumbnail closes it.
    fireEvent.click(screen.getByTestId(`style-thumb-${OTHER}`))
    expect(screen.queryByTestId('open-style')).toBeNull()
  })

  it('a chosen style that is not a set shows as "Picked pictures", In use, first in the gallery', async () => {
    mockFetch({ visualIdentity: { style_reference_kind: 'multi_seed_set', style_reference_asset_ids: [L1, L2] } })
    render(<BrandSources workspaceId={WS} />)
    const loose = await screen.findByTestId('style-thumb-loose')
    expect(loose).toHaveTextContent('In use')
    expect(loose).toHaveTextContent('Picked pictures')
    expect(loose).toHaveTextContent('2 slides')
    expect(screen.getByTestId('carousel-styles-gallery').firstElementChild).toBe(loose)
    expect(within(screen.getByTestId(`style-thumb-${SET}`)).queryByText('In use')).toBeNull()
  })

  it('"References" opens the library when the page was not linked to #sources', async () => {
    mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await screen.findByTestId(`style-thumb-${SET}`)
    expect(screen.queryByTestId('reference-library')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'References' }))
    const library = await screen.findByTestId('reference-library')
    expect(screen.getByRole('dialog', { name: 'References' })).toBeInTheDocument()
    expect(within(library).getByText('Add a source')).toBeInTheDocument()
    // Not in select mode: that is what "+ New style from pictures" is for.
    expect(within(library).queryByRole('toolbar')).toBeNull()
  })

  it('"+ New style from pictures" opens the library ready to tick pictures', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await screen.findByTestId(`style-thumb-${SET}`)
    fireEvent.click(screen.getByRole('button', { name: '+ New style from pictures' }))
    const toolbar = await screen.findByRole('toolbar', { name: 'Make a set from selected' })
    expect(within(toolbar).getByText('0 selected')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText(`Select picture ${L1}`))
    fireEvent.click(within(toolbar).getByRole('button', { name: /Make a set from selected/ }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/reference-sets'))?.body).toEqual({ asset_ids: [L1], name: expect.stringMatching(/^Upload \d{1,2} [A-Z][a-z]{2}$/) }))
    await waitFor(() => expect(screen.getByTestId('style-thumb-eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')).toBeInTheDocument())
  })
})

describe('set cards', () => {
  beforeEach(() => { window.location.hash = '' })

  it('lists every set with its slides in order, the Cover badge, the off slide, and the missing-Ending note', async () => {
    mockFetch()
    render(<BrandSources workspaceId={WS} />)
    const card = await openStyle(SET)
    expect(within(card).getByText('Upload 22 Sep')).toBeInTheDocument()
    const slides = within(card).getAllByRole('listitem')
    expect(slides).toHaveLength(3)
    expect(within(slides[0]).getByText('1 · Cover')).toBeInTheDocument()
    expect(within(slides[2]).getByText('Off')).toBeInTheDocument()
    expect(within(card).getByTestId(`missing-roles-${SET}`).textContent).toMatch(/No Ending set/)
    // 1 middle slide: B (A is the Cover, C is off).
    expect(within(card).getByText(/1 middle slide/)).toBeInTheDocument()
    // A set member is not shown again as a loose single in the library. The set's panel is closed
    // first: an open panel hides the page behind it.
    fireEvent.click(screen.getByTestId(`style-thumb-${SET}`))
    await waitFor(() => expect(screen.queryByTestId('open-style')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'References' }))
    await screen.findByTestId('reference-library')
    expect(screen.getAllByTitle('Uploaded')).toHaveLength(3) // L1, L2, L3 only
  })

  it('renames through the inline field and sends the rename action', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await openStyle(SET)
    fireEvent.click(within(setCard()).getByTitle('Rename this set'))
    const field = within(setCard()).getByLabelText('Set name')
    fireEvent.change(field, { target: { value: '  Launch deck ' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH' && c.url.endsWith('/reference-sets'))?.body).toEqual({ set_id: SET, action: 'rename', name: 'Launch deck' }))
    await waitFor(() => expect(within(setCard()).getByText('Launch deck')).toBeInTheDocument())
    // The gallery thumbnail follows the rename.
    expect(screen.getByTestId(`style-thumb-${SET}`)).toHaveTextContent('Launch deck')
  })

  it('the arrows reorder, and the new order is the whole set', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await openStyle(SET)
    fireEvent.click(within(setCard()).getByLabelText('Move slide 2 earlier'))
    await waitFor(() => expect(calls.find((c) => c.body?.action === 'reorder')?.body).toEqual({ set_id: SET, action: 'reorder', asset_ids: [B, A, C] }))
  })

  it('the role select sets Cover / Ending / Middle; a switched-off slide has no select and says why (ENG-705)', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await openStyle(SET)
    fireEvent.change(within(setCard()).getByLabelText('Role for slide 2'), { target: { value: 'closing' } })
    await waitFor(() => expect(calls.find((c) => c.body?.action === 'set_role')?.body).toEqual({ set_id: SET, action: 'set_role', asset_id: B, role: 'closing' }))
    expect(within(setCard()).queryByLabelText('Role for slide 3')).toBeNull()
    expect(within(setCard()).getByTestId(`set-role-off-${SET}-${C}`).textContent).toMatch(/Switch on to give it a role/)
  })

  it('the per-slide eye switches a slide off and names the role it lost', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await openStyle(SET)
    fireEvent.click(within(setCard()).getByLabelText('Switch off slide 1'))
    await waitFor(() => expect(calls.find((c) => c.body?.action === 'set_enabled')?.body).toEqual({ set_id: SET, action: 'set_enabled', asset_id: A, enabled: false }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Cover role was removed')))
  })

  it('remove and move send their actions', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await openStyle(SET)
    fireEvent.click(within(setCard()).getByLabelText('Remove slide 2 from the set'))
    await waitFor(() => expect(calls.find((c) => c.body?.action === 'remove_item')?.body).toEqual({ set_id: SET, action: 'remove_item', asset_id: B }))
    fireEvent.change(within(setCard()).getByLabelText('Move slide 1 to another set'), { target: { value: OTHER } })
    await waitFor(() => expect(calls.find((c) => c.body?.action === 'move_item')?.body).toEqual({ set_id: SET, action: 'move_item', asset_id: A, to_set_id: OTHER }))
  })

  it('"Use this style" selects the set by id; the server derives the rest; the toast names the roles and the missing Ending', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await openStyle(SET)
    fireEvent.click(within(setCard()).getByRole('button', { name: 'Use this style' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH' && c.url.endsWith('/brand-kit/assets'))?.body).toEqual({ style_reference_set_id: SET }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/style-analysis'))).toBe(true))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/"Upload 22 Sep", 2 slides \(a Cover, 1 middle slide\)\. No Ending, so a brand-safe fallback/)))
    await waitFor(() => expect(within(setCard()).getByRole('button', { name: 'Selected style' })).toBeInTheDocument())
    // The gallery marks it In use, and only it.
    expect(screen.getByTestId(`style-thumb-${SET}`)).toHaveTextContent('In use')
    expect(screen.getByTestId(`style-thumb-${OTHER}`)).not.toHaveTextContent('In use')
  })

  it('a set that is the stored style shows as selected after a reload', async () => {
    mockFetch({ visualIdentity: { style_reference_kind: 'reference_set', style_reference_set_id: SET, style_reference_asset_ids: [A, B] } })
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId(`style-thumb-${SET}`)).toHaveTextContent('In use'))
    expect(screen.getByTestId(`style-thumb-${OTHER}`)).not.toHaveTextContent('In use')
    // A set selection is not "Picked pictures".
    expect(screen.queryByTestId('style-thumb-loose')).toBeNull()
    const card = await openStyle(SET)
    expect(within(card).getByRole('button', { name: 'Selected style' })).toBeInTheDocument()
    const other = await openStyle(OTHER)
    expect(within(other).queryByRole('button', { name: 'Selected style' })).toBeNull()
  })

  it('deleting a set needs the inline confirm and says the pictures stay', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await openStyle(SET)
    fireEvent.click(within(setCard()).getByText('Delete set'))
    expect(within(setCard()).getByText('Delete the set? Its pictures stay.')).toBeInTheDocument()
    fireEvent.click(within(setCard()).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'DELETE' && c.url.endsWith('/reference-sets'))?.body).toEqual({ set_id: SET }))
    await waitFor(() => expect(screen.queryByTestId(`reference-set-${SET}`)).toBeNull())
    await waitFor(() => expect(screen.queryByTestId(`style-thumb-${SET}`)).toBeNull())
    expect(screen.getByTestId(`style-thumb-${OTHER}`)).toBeInTheDocument()
  })
})

describe('making sets', () => {
  it('several files at once make one set first, then each file is sent with its id; one file stays loose', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await screen.findByTestId(`style-thumb-${SET}`)
    // The library is a portal on document.body, not inside the render container.
    const input = document.querySelector('[data-testid="reference-library"] input[type="file"][multiple]') as HTMLInputElement
    const files = [new File(['1'], 'a.png', { type: 'image/png' }), new File(['2'], 'b.png', { type: 'image/png' })]
    fireEvent.change(input, { target: { files } })
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/brand-kit/assets'))).toHaveLength(2))
    const made = calls.find((c) => c.method === 'POST' && c.url.endsWith('/reference-sets'))
    expect(made?.body).toEqual({ asset_ids: [], name: expect.stringMatching(/^Upload \d{1,2} [A-Z][a-z]{2}$/) })
    const setName = (made?.body as { name: string }).name
    for (const upload of calls.filter((c) => c.method === 'POST' && c.url.endsWith('/brand-kit/assets'))) {
      expect(upload.form?.get('set_id')).toBe('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')
    }
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining(`Uploaded 2 slides into the set "${setName}"`)))

    calls.length = 0
    fireEvent.change(input, { target: { files: [files[0]] } })
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/brand-kit/assets'))).toHaveLength(1))
    expect(calls.some((c) => c.url.endsWith('/reference-sets'))).toBe(false)
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/brand-kit/assets'))?.form?.get('set_id')).toBeNull()
  })

  it('tick three loose pictures → Make a set from selected → one POST with those ids in tick order', async () => {
    const calls = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await screen.findByTestId(`style-thumb-${SET}`)
    fireEvent.click(await screen.findByText('Select pictures to make a set'))
    const toolbar = screen.getByRole('toolbar', { name: 'Make a set from selected' })
    expect(within(toolbar).getByRole('button', { name: /Make a set from selected/ })).toBeDisabled()
    fireEvent.click(screen.getByLabelText(`Select picture ${L2}`))
    fireEvent.click(screen.getByLabelText(`Select picture ${L1}`))
    fireEvent.click(screen.getByLabelText(`Select picture ${L3}`))
    expect(within(toolbar).getByText('3 selected')).toBeInTheDocument()
    fireEvent.click(within(toolbar).getByRole('button', { name: /Make a set from selected/ }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/reference-sets'))?.body).toEqual({ asset_ids: [L2, L1, L3], name: expect.stringMatching(/^Upload \d{1,2} [A-Z][a-z]{2}$/) }))
    // The new set lands in the Carousel styles gallery.
    await waitFor(() => expect(screen.getByTestId('style-thumb-eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')).toBeInTheDocument())
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  it('a scraped carousel gets "Save as a style": it becomes a set in the gallery, and the toast names the grader-off slides that came back on', async () => {
    const calls = mockFetch({
      assets: [carouselSlide(S1, 0), carouselSlide(S2, 1)],
      referenceSets: [],
      carousels: [{ ingestRunId: RUN, postUrl: 'https://www.instagram.com/p/X1/', postKey: 'X1', timestamp: '2026-09-20T10:00:00Z', caption: null, slideCount: 2, slides: [carouselSlide(S1, 0), carouselSlide(S2, 1)] }],
      sources: [{ key: 'instagram:restofworld', sourceType: 'instagram', sourceRef: 'restofworld', runIds: [RUN], assetIds: [S1, S2], latestRunAt: '2026-09-20T10:00:00Z', latestStatus: 'completed' }],
    })
    render(<BrandSources workspaceId={WS} />)
    const save = await screen.findByRole('button', { name: 'Save as a style' })
    fireEvent.click(save)
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/reference-sets'))?.body).toEqual({ from_carousel: { ingestRunId: RUN, postKey: 'X1' } }))
    await waitFor(() => expect(screen.getByTestId('style-thumb-ffffffff-ffff-4fff-8fff-ffffffffffff')).toBeInTheDocument())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('1 slide the grader had switched off is back on')))
    // The carousel is shown as its set now, not twice.
    expect(screen.queryByRole('button', { name: 'Save as a style' })).toBeNull()
    fireEvent.click(screen.getByTestId('style-thumb-ffffffff-ffff-4fff-8fff-ffffffffffff'))
    expect(within(screen.getByTestId('reference-set-ffffffff-ffff-4fff-8fff-ffffffffffff')).getByText(/1 slide the grader had switched off is back on/)).toBeInTheDocument()
  })
})

describe('ENG-885 view-only Look', () => {
  it('ENG-1332 — a client sees only the style in use, with no edits and no library', async () => {
    window.location.hash = '#sources'
    mockFetch({ visualIdentity: { style_reference_kind: 'reference_set', style_reference_set_id: SET, style_reference_asset_ids: [A] } })
    render(<BrandSources workspaceId={WS} canEdit={false} />)
    const card = await openStyle(SET)
    expect(within(card).queryByRole('button', { name: 'Use this style' })).toBeNull()
    expect(within(card).queryByText('Delete set')).toBeNull()
    expect(within(card).queryByLabelText('Role for slide 1')).toBeNull()
    expect(screen.queryByRole('button', { name: '+ New style from pictures' })).toBeNull()
    expect(screen.queryByTestId(`style-thumb-${OTHER}`)).toBeNull()
    // No raw pictures for a client: no library button, and a #sources link does not open it.
    expect(screen.queryByRole('button', { name: 'References' })).toBeNull()
    expect(screen.queryByTestId('reference-library')).toBeNull()
  })
})
