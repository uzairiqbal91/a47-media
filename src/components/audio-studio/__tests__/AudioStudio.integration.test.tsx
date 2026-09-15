import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioStudio } from '../AudioStudio'
import { MediaLibrary } from '@/components/media-library/MediaLibrary'
import { AI_VOICE_MODELS, ILMU_TTS_MODEL } from '@/lib/ai/ai-voice-models'
import type { PublicAudioScene } from '@/lib/ai/audio-scene-model'
import type { AudioSceneReferenceOption } from '@/lib/ai/audio-scene-references'
import type { MediaLibraryItem } from '@/lib/media-library/types'

const navigation = vi.hoisted(() => ({ mode: null as string | null, push: vi.fn(), replace: vi.fn() }))
const credits = vi.hoisted(() => ({ balance: 100, refresh: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
  useSearchParams: () => new URLSearchParams(navigation.mode ? { mode: navigation.mode } : {}),
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => credits }))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))

const ownedReference: AudioSceneReferenceOption = {
  referenceKey: 'upload:11111111-1111-4111-8111-111111111111', kind: 'upload', group: 'Uploads',
  label: 'Owned rain recording', durationSeconds: 12, previewUrl: 'https://project.supabase.co/storage/v1/object/sign/audio-scenes/owner/assets/rain.mp3?token=reference', requiresClip: false,
}
const queuedScene: PublicAudioScene = {
  id: '22222222-2222-4222-8222-222222222222', prompt: 'Rain on a tin roof', status: 'queued',
  requestedDurationSeconds: 30, outputDurationSeconds: null, creditsCharged: 1, creditsRefunded: false,
  sourceMode: 'text', model: 'seed-audio-1.0', createdAt: '2026-09-15T00:00:00Z', completedAt: null, outputUrl: null, errorMessage: null,
}
const readyScene: PublicAudioScene = {
  ...queuedScene, status: 'completed', outputDurationSeconds: 30, completedAt: '2026-09-15T00:00:15Z',
  outputUrl: 'https://project.supabase.co/storage/v1/object/sign/audio-scenes/owner/output.mp3?token=output',
}
const libraryItem: MediaLibraryItem = {
  key: `voice:sound-scene:${readyScene.id}`, id: readyScene.id, type: 'voice', audioSourceKind: 'sound-scene',
  title: readyScene.prompt, prompt: readyScene.prompt, createdAt: readyScene.createdAt, status: 'completed',
  refunded: false, isFavorite: false, mediaUrl: readyScene.outputUrl, durationSeconds: 30,
  requestedDurationSeconds: 30, creditsCharged: 1, model: readyScene.model, provider: 'byteplus', modelLabel: 'Seed Audio 1.0',
}
const props = {
  feature: { soundScene: true, imageMode: false, timing: false },
  voiceover: { stockVoices: [{ ...AI_VOICE_MODELS[ILMU_TTS_MODEL].voices[0], sampleUrl: null }], initialClones: [], initialGenerations: [] },
  soundScene: { initialGenerations: [] },
}
function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  navigation.mode = null
  navigation.push.mockReset()
  navigation.replace.mockReset()
  credits.refresh.mockReset()
  sessionStorage.clear()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Audio Studio user journeys (HTTP boundaries mocked)', () => {
  it('creates a 30-second scene, plays it, finds it in Audio, reuses it, and deletes only its output', async () => {
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(queuedScene.id as `${string}-${string}-${string}-${string}-${string}`)
    let completed = false
    let deleted = false
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/audio-scenes/references?')) return response({ references: [ownedReference, ...(completed && !deleted ? [{
        referenceKey: `sound-scene:${readyScene.id}`, kind: 'sound-scene', group: 'Previous Creations',
        label: readyScene.prompt, durationSeconds: 30, previewUrl: readyScene.outputUrl, requiresClip: false,
      }] : [])] })
      if (url === '/api/audio-scenes' && init?.method === 'POST') return response({ generation: queuedScene }, 202)
      if (url === `/api/audio-scenes/${readyScene.id}` && init?.method === 'DELETE') {
        deleted = true
        return response({ success: true })
      }
      if (url === `/api/audio-scenes/${readyScene.id}`) {
        completed = true
        return response({ generation: readyScene })
      }
      if (url.startsWith('/api/media-library?')) return response({ items: completed && !deleted ? [libraryItem] : [], nextCursor: null })
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url}`)
    })
    vi.stubGlobal('fetch', fetcher)
    const view = render(<AudioStudio {...props} />)
    expect(screen.getByRole('button', { name: /audio mode: sound scene/i })).toBeVisible()
    const editor = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    editor.innerHTML = '<p>Rain on a tin roof</p>'
    fireEvent.input(editor)
    await waitFor(() => expect(screen.getByTestId('scene-character-count')).toHaveTextContent('18'))
    fireEvent.click(screen.getByRole('button', { name: '@ Add reference' }))
    fireEvent.click(await screen.findByRole('button', { name: `Use ${ownedReference.label}` }))
    await waitFor(() => expect(view.container.querySelector('[data-reference-key]')).toHaveAttribute('data-reference-key', ownedReference.referenceKey))
    fireEvent.click(screen.getByRole('button', { name: '30s' }))
    vi.useFakeTimers()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Generate sound scene · 1 credits' })) })
    expect(screen.getByText('Queued')).toBeVisible()
    const submissions = fetcher.mock.calls.filter(([url, init]) => url === '/api/audio-scenes' && init?.method === 'POST')
    expect(submissions).toHaveLength(1)
    const payload = JSON.parse(submissions[0][1]!.body as string)
    expect(payload).toMatchObject({ generationId: expect.stringMatching(/^[0-9a-f-]{36}$/), requestedDurationSeconds: 30, sourceMode: 'text',
      references: [{ referenceKey: ownedReference.referenceKey, clipStartSeconds: 0, clipDurationSeconds: 12 }] })
    expect(payload.promptParts).toEqual(expect.arrayContaining([{ type: 'text', text: readyScene.prompt }, { type: 'reference', referenceKey: ownedReference.referenceKey }]))
    expect(JSON.stringify(payload)).not.toContain('token=')
    expect(credits.refresh).toHaveBeenCalled()

    await act(() => vi.advanceTimersByTimeAsync(2000))
    vi.useRealTimers()
    expect(screen.getByText('Ready')).toBeVisible()
    const audio = screen.getByLabelText('Sound scene playback') as HTMLAudioElement
    expect(audio).toHaveAttribute('src', readyScene.outputUrl)
    expect(audio).toHaveAttribute('controls')
    const play = vi.spyOn(audio, 'play').mockResolvedValue()
    await audio.play()
    expect(play).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Download MP3' })).toBeEnabled()

    view.rerender(<MediaLibrary />)
    await screen.findByRole('button', { name: `Open voice: ${readyScene.prompt}` })
    fireEvent.click(screen.getByRole('tab', { name: 'Audio' }))
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/media-library?type=voice&favorite=false&query=&sort=newest', expect.anything()))
    fireEvent.click(await screen.findByRole('button', { name: `Open voice: ${readyScene.prompt}` }))
    expect(screen.getByLabelText(`Play ${readyScene.prompt}`)).toHaveAttribute('src', readyScene.outputUrl)
    fireEvent.click(screen.getByRole('button', { name: 'Edit scene' }))
    expect(navigation.push).toHaveBeenCalledWith('/dashboard/ai-audio?mode=sound-scene')
    navigation.mode = 'sound-scene'
    view.rerender(<AudioStudio {...props} soundScene={{ initialGenerations: [readyScene] }} />)
    expect(await screen.findByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent(readyScene.prompt)
    fireEvent.click(screen.getByRole('button', { name: '@ Add reference' }))
    fireEvent.click(await screen.findByRole('button', { name: `Use ${readyScene.prompt}` }))
    await waitFor(() => expect(view.container.querySelector('[data-reference-key]')).toHaveAttribute('data-reference-key', `sound-scene:${readyScene.id}`))
    fireEvent.click(screen.getByRole('button', { name: 'Delete sound scene' }))
    await waitFor(() => expect(screen.queryByText('Ready')).not.toBeInTheDocument())
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toEqual([[`/api/audio-scenes/${readyScene.id}`, { method: 'DELETE' }]])
    fireEvent.click(screen.getByRole('button', { name: '@ Add reference' }))
    expect(await screen.findByRole('button', { name: `Use ${ownedReference.label}` })).toBeVisible()
    expect(screen.queryByRole('button', { name: `Use ${readyScene.prompt}` })).not.toBeInTheDocument()
  })

  it('honors ?mode=voiceover with the existing voice payload and 1,500-character credit boundary', async () => {
    navigation.mode = 'voiceover'
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => response({ outcome: 'pending' }, 202))
    vi.stubGlobal('fetch', fetcher)
    render(<AudioStudio {...props} />)
    const script = screen.getByPlaceholderText(/paste or write the script/i)
    expect(script).toBeVisible()
    expect(screen.queryByRole('button', { name: /generate sound scene/i })).not.toBeInTheDocument()
    fireEvent.change(script, { target: { value: 'a'.repeat(1500) } })
    expect(screen.getByTestId('credit-cost')).toHaveTextContent('1 credit')
    fireEvent.change(script, { target: { value: 'a'.repeat(1501) } })
    expect(screen.getByTestId('credit-cost')).toHaveTextContent('2 credits')
    fireEvent.click(screen.getByRole('button', { name: /generate voiceover/i }))
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe('/api/ai-voice')
    expect(init!.method).toBe('POST')
    expect(JSON.parse(init!.body as string)).toEqual({ generationId: expect.stringMatching(/^[0-9a-f-]{36}$/), text: 'a'.repeat(1501),
      voice: { type: 'stock', model: ILMU_TTS_MODEL, voiceId: 'voice_1' } })
  })
})
