/**
 * ENG-481 PR 2 — the brand voice section.
 *
 * What it must do: show ONE voice as in use, let a clone or a stock voice replace it, never send a
 * voice choice that silently resets the other video settings, and gate cloning behind an explicit
 * statement that the client agreed to it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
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
  creditsCharged: 5,
  creditsRefunded: false,
  errorCode: null,
  errorMessage: null,
  createdAt: '2026-09-03T00:00:00.000Z',
}

function mockFetch(payload: Record<string, unknown>) {
  const posts: Array<Record<string, unknown>> = []
  global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'POST') {
      posts.push(JSON.parse(String(init?.body)))
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    }
    if (String(url).includes('/brand-kit/voices')) {
      return new Response(
        JSON.stringify({
          brandVoice: null,
          videoConfig: { voiceSlug: null, visualStyle: 'cinematic', aspectRatio: '9:16', preferredModel: null, qualityTier: null },
          clones: [],
          stockVoices: [{ slug: 'liam', name: 'Liam', sample_url: 'https://signed/liam.mp3', is_default: true }],
          ...payload,
        }),
        { status: 200 },
      )
    }
    return new Response('{}', { status: 200 })
  }) as unknown as typeof fetch
  return { posts }
}

beforeEach(() => vi.clearAllMocks())

describe('what is in use', () => {
  it('says nothing is chosen, and names the stock narrator as what happens meanwhile', async () => {
    mockFetch({})
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('brand-voice-current')).toHaveTextContent(/Not set/))
    expect(screen.getByTestId('brand-voice-current')).toHaveTextContent(/stock narrator/)
  })

  it('names the cloned voice when one is in use', async () => {
    mockFetch({ brandVoice: { kind: 'clone', id: 'clone-1' }, clones: [CLONE] })
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('brand-voice-current')).toHaveTextContent('Currently: Amna'))
    expect(within(screen.getByTestId('voice-row-Amna')).getByText('In use')).toBeInTheDocument()
  })

  it('marks exactly one row as in use', async () => {
    mockFetch({ brandVoice: { kind: 'stock', slug: 'liam' }, clones: [CLONE] })
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('voice-row-Liam')).toBeInTheDocument())
    expect(screen.getAllByText('In use')).toHaveLength(1)
    expect(within(screen.getByTestId('voice-row-Liam')).getByText('In use')).toBeInTheDocument()
  })
})

describe('choosing a voice', () => {
  it('links a clone by id', async () => {
    const { posts } = mockFetch({ clones: [CLONE] })
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('voice-row-Amna')).toBeInTheDocument())

    fireEvent.click(within(screen.getByTestId('voice-row-Amna')).getByRole('button', { name: 'Use' }))

    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ cloned_voice_id: 'clone-1' })
  })

  it('sends the WHOLE video config with a stock voice, so the other settings survive', async () => {
    // The brand-kit write replaces `video_config` wholesale: sending the slug alone would reset
    // the aspect ratio and visual style the operator chose.
    const { posts } = mockFetch({})
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('voice-row-Liam')).toBeInTheDocument())

    fireEvent.click(within(screen.getByTestId('voice-row-Liam')).getByRole('button', { name: 'Use' }))

    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({
      video_config: expect.objectContaining({
        voiceSlug: 'liam',
        visualStyle: 'cinematic',
        aspectRatio: '9:16',
      }),
    })
  })

  it('offers no Use button on the voice already in use', async () => {
    mockFetch({ brandVoice: { kind: 'stock', slug: 'liam' } })
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('voice-row-Liam')).toBeInTheDocument())
    expect(within(screen.getByTestId('voice-row-Liam')).queryByRole('button', { name: 'Use' })).toBeNull()
  })
})

describe('cloning the client’s voice', () => {
  it('will not open until someone states the client agreed', async () => {
    mockFetch({})
    render(<BrandVoiceSection workspaceId={WS} />)
    const open = await screen.findByRole('button', { name: /record or upload a sample/i })
    expect(open).toBeDisabled()
    expect(screen.queryByTestId('clone-sheet')).toBeNull()

    fireEvent.click(screen.getByRole('checkbox'))
    expect(open).toBeEnabled()
  })

  it('hands the sheet the client, so the voice belongs to the workspace', async () => {
    mockFetch({})
    render(<BrandVoiceSection workspaceId={WS} />)
    await screen.findByRole('button', { name: /record or upload a sample/i })

    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /record or upload a sample/i }))

    expect(screen.getByTestId('clone-sheet')).toHaveAttribute('data-workspace', WS)
  })

  it('says a clone is still being built rather than showing it as choosable', async () => {
    mockFetch({ clones: [{ ...CLONE, status: 'registering', sampleUrl: null }] })
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText(/Building “Amna”/)).toBeInTheDocument())
    expect(screen.queryByTestId('voice-row-Amna')).toBeNull()
  })
})

describe('previews', () => {
  it('disables the play control for a voice with no recorded sample', async () => {
    mockFetch({ stockVoices: [{ slug: 'mute', name: 'Mute', sample_url: null, is_default: false }] })
    render(<BrandVoiceSection workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('voice-row-Mute')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /No preview for Mute/ })).toBeDisabled()
  })
})
