/**
 * ENG-481 PR 2 — the brand voice section.
 *
 * What it must do: show ONE voice as in use, let a clone or a stock voice replace it, never send a
 * voice choice that silently resets the other video settings, and gate cloning behind an explicit
 * statement that the client agreed to it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/ai-voice/VoiceCloneSheet', () => ({
  VoiceCloneSheet: ({ open, clientWorkspaceId }: { open: boolean; clientWorkspaceId?: string | null }) =>
    open ? <div data-testid="clone-sheet" data-workspace={clientWorkspaceId ?? ''} /> : null,
}))

import { BrandVoiceSection } from '@/components/workspace/brand/BrandVoiceSection'

const WS = 'ws-1'

const CLONE = {
  id: 'clone-1',
  name: 'Amna',
  status: 'ready',
  sampleDurationSeconds: 20,
  sampleUrl: 'https://signed/clone-1.wav',
  creditsCharged: 75,
  creditsRefunded: false,
  errorCode: null,
  errorMessage: null,
  createdAt: '2026-09-03T00:00:00.000Z',
}

/** A studio-catalogue row, in the shape `voice_samples` actually returns. */
const STOCK_LIAM = {
  slug: 'elevenlabs-liam',
  voice_label: 'Liam',
  description: 'A warm news read.',
  gender: 'male',
  provider: 'elevenlabs',
  public_url: 'https://cdn/liam.mp3',
}

function mockFetch(payload: Record<string, unknown>) {
  const posts: Array<Record<string, unknown>> = []
  const deletes: string[] = []
  global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (method === 'DELETE') {
      deletes.push(String(url))
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    }
    if (method === 'POST') {
      posts.push(JSON.parse(String(init?.body)))
      // The paid studio path answers with a playable URL; the brand-kit write does not.
      return new Response(
        JSON.stringify(String(url).includes('/api/v1/ai-voice')
          ? { generation: { id: 'gen-1' }, audioUrl: 'https://signed/preview.wav' }
          : { success: true }),
        { status: 200 },
      )
    }
    if (String(url).includes('/brand-kit/voices')) {
      return new Response(
        JSON.stringify({
          brandVoice: null,
          videoConfig: { voiceSlug: null, visualStyle: 'cinematic', aspectRatio: '9:16', preferredModel: null, qualityTier: null },
          clones: [],
          stockVoices: [STOCK_LIAM],
          ...payload,
        }),
        { status: 200 },
      )
    }
    return new Response('{}', { status: 200 })
  }) as unknown as typeof fetch
  return { posts, deletes }
}

beforeEach(() => vi.clearAllMocks())

/** ENG-1332 — the list and the recorder sit behind the Narrator tile's "Change". */
async function renderOpen() {
  render(<BrandVoiceSection workspaceId={WS} />)
  await waitFor(() => expect(screen.queryByLabelText('Loading voices')).not.toBeInTheDocument())
  fireEvent.click(screen.getByRole('button', { name: 'Change' }))
}

describe('what is in use', () => {
  it('says nothing is chosen, and names the stock narrator as what happens meanwhile', async () => {
    mockFetch({})
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('brand-voice-current')).toHaveTextContent('The stock voice'))
    expect(screen.getByText(/default narrator reads/)).toBeInTheDocument()
  })

  it('names the cloned voice when one is in use', async () => {
    mockFetch({ brandVoice: { kind: 'clone', id: 'clone-1' }, clones: [CLONE] })
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('brand-voice-current')).toHaveTextContent('Amna'))
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    expect(within(screen.getByTestId('voice-row-Amna')).getByText('In use')).toBeInTheDocument()
  })

  it('marks exactly one row as in use', async () => {
    mockFetch({ brandVoice: { kind: 'stock', slug: 'elevenlabs-liam', source: 'voice_samples' }, clones: [CLONE] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Liam')).toBeInTheDocument())
    expect(screen.getAllByText('In use')).toHaveLength(1)
    expect(within(screen.getByTestId('voice-row-Liam')).getByText('In use')).toBeInTheDocument()
  })
})

describe('choosing a voice', () => {
  it('links a clone by id', async () => {
    const { posts } = mockFetch({ clones: [CLONE] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.click(within(screen.getByTestId('voice-row-Amna')).getByRole('button', { name: 'Use' }))

    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ cloned_voice_id: 'clone-1' })
  })

  it('sends the voice on its OWN field, carrying no other video settings', async () => {
    // The earlier version posted the whole `video_config` so the aspect ratio would survive the
    // wholesale write. That is exactly what made a stale copy dangerous: any client holding the
    // blob could move the voice. The voice now travels alone and the server keeps the rest.
    const { posts } = mockFetch({})
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Liam')).toBeInTheDocument())

    fireEvent.click(within(screen.getByTestId('voice-row-Liam')).getByRole('button', { name: 'Use' }))

    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ narration_voice: { slug: 'elevenlabs-liam', source: 'voice_samples' } })
    expect(posts[0]).not.toHaveProperty('video_config')
  })

  it('offers no Use button on the voice already in use', async () => {
    mockFetch({ brandVoice: { kind: 'stock', slug: 'elevenlabs-liam', source: 'voice_samples' } })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Liam')).toBeInTheDocument())
    expect(within(screen.getByTestId('voice-row-Liam')).queryByRole('button', { name: 'Use' })).toBeNull()
  })
})

describe('cloning the client’s voice', () => {
  it('will not open until someone states the client agreed', async () => {
    mockFetch({})
    await renderOpen()
    const open = await screen.findByRole('button', { name: /record or upload a sample/i })
    expect(open).toBeDisabled()
    expect(screen.queryByTestId('clone-sheet')).toBeNull()

    fireEvent.click(screen.getByRole('checkbox'))
    expect(open).toBeEnabled()
  })

  it('hands the sheet the client, so the voice belongs to the workspace', async () => {
    mockFetch({})
    await renderOpen()
    await screen.findByRole('button', { name: /record or upload a sample/i })

    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /record or upload a sample/i }))

    expect(screen.getByTestId('clone-sheet')).toHaveAttribute('data-workspace', WS)
  })

  it('says a clone is still being built rather than showing it as choosable', async () => {
    mockFetch({ clones: [{ ...CLONE, status: 'registering', sampleUrl: null }] })
    await renderOpen()
    await waitFor(() => expect(screen.getByText(/Building “Amna”/)).toBeInTheDocument())
    expect(screen.queryByTestId('voice-row-Amna')).toBeNull()
  })
})

describe('previews', () => {
  it('disables the play control for a voice with no recorded sample', async () => {
    mockFetch({ stockVoices: [{ ...STOCK_LIAM, slug: 'mute', voice_label: 'Mute', public_url: null }] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Mute')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /No preview for Mute/ })).toBeDisabled()
  })
})


/**
 * ENG-481 PR 2 round 2 — Andre's three findings on the live screen: no stock voices to pick from,
 * no way to hear a clone say your own words, and no way to delete one.
 */
describe('the stock catalogue', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({
    ...STOCK_LIAM,
    slug: `voice-${i}`,
    voice_label: i === 3 ? 'Cherry' : `Voice ${i}`,
    description: i === 3 ? 'A bright, quick read.' : 'Stock voice.',
  }))

  it('lists every voice the catalogue returns', async () => {
    mockFetch({ stockVoices: many })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Cherry')).toBeInTheDocument())
    expect(screen.getByTestId('voice-row-Voice 0')).toBeInTheDocument()
    expect(screen.getByTestId('voice-row-Voice 11')).toBeInTheDocument()
  })

  it('filters a long list down by name', async () => {
    mockFetch({ stockVoices: many })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Cherry')).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('Filter stock voices'), { target: { value: 'cherry' } })

    expect(screen.getByTestId('voice-row-Cherry')).toBeInTheDocument()
    expect(screen.queryByTestId('voice-row-Voice 0')).toBeNull()
  })

  it('says so when the filter matches nothing, rather than looking broken', async () => {
    mockFetch({ stockVoices: many })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Cherry')).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('Filter stock voices'), { target: { value: 'zzzz' } })

    expect(screen.getByRole('status')).toHaveTextContent(/No voice matches/)
  })

  it('plays a stock preview straight from its public sample', async () => {
    mockFetch({})
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Liam')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Play Liam' })).toBeEnabled()
  })

  it('ENG-1332 — offers no paid "Hear it" on a teammate\'s own clone (the studio refuses it)', async () => {
    mockFetch({ brandVoice: { kind: 'clone', id: 'clone-9' }, clones: [{ ...CLONE, id: 'clone-9', name: 'Haris', belongsTo: 'teammate' }] })
    await renderOpen()
    const row = await screen.findByTestId('voice-row-Haris')
    expect(within(row).queryByRole('button', { name: /Hear it/ })).toBeNull()
    expect(within(row).queryByRole('button', { name: /Remove/ })).toBeNull()
  })

  it('ENG-1332 — says whose each cloned voice is: the client\'s, or your own lent to them', async () => {
    mockFetch({ clones: [{ ...CLONE, belongsTo: 'client' }, { ...CLONE, id: 'clone-2', name: 'Ken', belongsTo: 'you' }] })
    await renderOpen()
    expect(await screen.findByText('This client\'s voice')).toBeInTheDocument()
    expect(screen.getByText('Your own voices')).toBeInTheDocument()
    expect(within(screen.getByTestId('voice-row-Ken')).getByText(/your personal clone/)).toBeInTheDocument()
  })
})

describe('hearing a cloned voice say something', () => {
  it('sends the typed line to the paid studio path and plays what comes back', async () => {
    const { posts } = mockFetch({ clones: [CLONE] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('Text for Amna to read'), { target: { value: 'Good evening.' } })
    fireEvent.click(screen.getByRole('button', { name: /Hear it/ }))

    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ text: 'Good evening.', voice: { type: 'clone', cloneId: 'clone-1' } })
  })

  it('says on the button that it costs a credit, so nothing is charged silently', async () => {
    mockFetch({ clones: [CLONE] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /Hear it — \$0\.01/ })).toBeInTheDocument()
  })

  it('will not spend a credit on an empty line', async () => {
    const { posts } = mockFetch({ clones: [CLONE] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('Text for Amna to read'), { target: { value: '   ' } })

    expect(screen.getByRole('button', { name: /Hear it/ })).toBeDisabled()
    expect(posts).toHaveLength(0)
  })

  it('offers no such box on a stock voice, which already has a sample', async () => {
    mockFetch({})
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Liam')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /Hear it/ })).toBeNull()
  })
})

describe('deleting a cloned voice', () => {
  it('asks first, and says the spent credits are not coming back', async () => {
    const { deletes } = mockFetch({ clones: [CLONE] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Remove Amna' }))

    const confirm = screen.getByRole('alertdialog')
    expect(confirm).toHaveTextContent(/deleted for good/)
    expect(confirm).toHaveTextContent(/already spent is not returned/)
    expect(deletes).toHaveLength(0)
  })

  it('deletes only after the second click', async () => {
    const { deletes } = mockFetch({ clones: [CLONE] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Remove Amna' }))
    fireEvent.click(screen.getByRole('button', { name: /Remove for good/ }))

    await waitFor(() => expect(deletes).toEqual(['/api/voices/clone-1']))
  })

  it('backs out without deleting', async () => {
    const { deletes } = mockFetch({ clones: [CLONE] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Remove Amna' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(deletes).toHaveLength(0)
  })
})


/**
 * Round-2 regressions. Each of these passed the suite before the fix and was wrong on screen, so
 * each is written to fail against the old behaviour rather than to describe the new one.
 */
describe('playback', () => {
  /** Every Audio the component builds, in order, so "did it play the NEW take?" is answerable. */
  function captureAudio() {
    const built: Array<{ src: string; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn> }> = []
    class FakeAudio {
      play = vi.fn(async () => undefined)
      pause = vi.fn()
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(public src: string) {
        built.push(this as unknown as (typeof built)[number])
      }
    }
    vi.stubGlobal('Audio', FakeAudio as unknown as typeof Audio)
    return built
  }

  afterEach(() => vi.unstubAllGlobals())

  it('plays the NEW take when Hear it is pressed a second time', async () => {
    // The bug this replaces: the paid preview shared the sample buttons' play/pause toggle, so a
    // second press paused the first take instead of playing the one just paid for.
    const built = captureAudio()
    mockFetch({ clones: [CLONE] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /Hear it/ }))
    await waitFor(() => expect(built).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: /Hear it/ }))
    await waitFor(() => expect(built).toHaveLength(2))

    expect(built[1].play).toHaveBeenCalledOnce()
  })

  it('still stops a sample when its own play button is pressed again', async () => {
    const built = captureAudio()
    mockFetch({})
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Liam')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Play Liam' }))
    await waitFor(() => expect(built).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Play Liam' }))

    // Toggling off must not build a second Audio — it pauses the one already going.
    expect(built).toHaveLength(1)
    expect(built[0].pause).toHaveBeenCalled()
  })
})

describe('two client voices', () => {
  const SECOND = { ...CLONE, id: 'clone-2', name: 'Ken' }

  it('gives each its own text box', async () => {
    mockFetch({ clones: [CLONE, SECOND] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Ken')).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('Text for Amna to read'), { target: { value: 'Only Amna.' } })

    expect(screen.getByLabelText('Text for Amna to read')).toHaveValue('Only Amna.')
    expect(screen.getByLabelText('Text for Ken to read')).not.toHaveValue('Only Amna.')
  })

  it('sends the box belonging to the voice that was asked', async () => {
    const { posts } = mockFetch({ clones: [CLONE, SECOND] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Ken')).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('Text for Ken to read'), { target: { value: 'Ken speaking.' } })
    fireEvent.click(within(screen.getByTestId('voice-row-Ken')).getByRole('button', { name: /Hear it/ }))

    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ text: 'Ken speaking.', voice: { type: 'clone', cloneId: 'clone-2' } })
  })
})

describe('what the delete confirmation promises about money', () => {
  it('names the credits THIS voice was charged, not the current price', async () => {
    mockFetch({ clones: [{ ...CLONE, creditsCharged: 15 }] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Remove Amna' }))

    // A clone charged 2 must not be described with today's price.
    expect(screen.getByRole('alertdialog')).toHaveTextContent('The $0.15 already spent is not returned.')
  })

  it('does not claim credits are lost when they were already refunded', async () => {
    mockFetch({ clones: [{ ...CLONE, creditsRefunded: true }] })
    await renderOpen()
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Remove Amna' }))

    const confirm = screen.getByRole('alertdialog')
    expect(confirm).toHaveTextContent(/already returned/)
    expect(confirm).not.toHaveTextContent(/is not returned/)
  })
})
