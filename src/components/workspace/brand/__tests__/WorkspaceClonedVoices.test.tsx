import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkspaceClonedVoices } from '../WorkspaceClonedVoices'
import type { StudioClonedVoice } from '@/lib/ai/voice-clones'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const readyVoice = (over: Partial<StudioClonedVoice> = {}): StudioClonedVoice => ({
  id: 'clone-1',
  name: 'Maya',
  status: 'ready',
  sampleDurationSeconds: 24,
  sampleUrl: null,
  creditsCharged: 5,
  creditsRefunded: false,
  errorCode: null,
  errorMessage: null,
  createdAt: '2026-08-18T00:00:00.000Z',
  ...over,
})

function mockFetchVoices(voices: unknown[], linkedId: string | null = null) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === '/api/voices') {
      return { ok: true, json: async () => ({ voices }) }
    }
    if (url === '/api/w/workspace-1/brand-kit' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { cloned_voice_id: string | null }
      return { ok: true, json: async () => ({ brandKit: { cloned_voice_id: body.cloned_voice_id } }) }
    }
    if (url === '/api/w/workspace-1/brand-kit') {
      return { ok: true, json: async () => ({ brandKit: { cloned_voice_id: linkedId } }) }
    }
    throw new Error(`Unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('WorkspaceClonedVoices', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    HTMLElement.prototype.hasPointerCapture = vi.fn(() => false)
    HTMLElement.prototype.setPointerCapture = vi.fn()
    HTMLElement.prototype.releasePointerCapture = vi.fn()
    HTMLElement.prototype.scrollIntoView = vi.fn()
  })

  it('lists only ready safe-response clones for workspace linking', async () => {
    const user = userEvent.setup()
    mockFetchVoices([
      readyVoice(),
      readyVoice({ id: 'clone-2', name: 'Still creating', status: 'registering' }),
      {
        ...readyVoice({ id: 'clone-3', name: 'Safe name' }),
        dashscope_voice_id: 'provider-secret',
        ref_audio_path: 'publisher/private.wav',
        preferred_name: 'internal-name',
        ref_text: 'private transcript',
      },
    ])
    render(<WorkspaceClonedVoices workspaceId="workspace-1" />)

    const picker = await screen.findByRole('combobox', { name: /workspace brand voice/i })
    await user.click(picker)

    expect(screen.getByRole('option', { name: 'Maya' })).toBeVisible()
    expect(screen.getByRole('option', { name: 'Safe name' })).toBeVisible()
    expect(screen.queryByRole('option', { name: 'Still creating' })).not.toBeInTheDocument()
    expect(screen.queryByText(/provider-secret|private transcript|internal-name|private\.wav/i)).not.toBeInTheDocument()
  })

  it('links the stable database clone id and has no clone management controls', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetchVoices([readyVoice()])
    render(<WorkspaceClonedVoices workspaceId="workspace-1" />)

    const picker = await screen.findByRole('combobox', { name: /workspace brand voice/i })
    await user.click(picker)
    await user.click(screen.getByRole('option', { name: 'Maya' }))

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({ cloned_voice_id: 'clone-1' })
    })
    expect(screen.queryByRole('button', { name: /create|delete|rename/i })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /ai voice/i })).toHaveAttribute('href', '/dashboard/ai-voice')
  })

  it('shows the current safe name and cleared link after reload', async () => {
    mockFetchVoices([readyVoice({ name: 'Maya Renamed' })], null)
    render(<WorkspaceClonedVoices workspaceId="workspace-1" />)

    const picker = await screen.findByRole('combobox', { name: /workspace brand voice/i })
    expect(picker).toHaveTextContent(/stock default/i)

    const user = userEvent.setup()
    await user.click(picker)
    expect(screen.getByRole('option', { name: 'Maya Renamed' })).toBeVisible()
  })
})
