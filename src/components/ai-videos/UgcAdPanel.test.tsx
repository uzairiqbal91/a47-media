import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UgcAdPanel } from './UgcAdPanel'

const brief = {
  reason: 'It cuts the morning rush.',
  durationSec: 8,
  productName: 'Rush soap',
  personName: 'Mina',
  whyFilming: 'She is late.',
  tone: 'Plain',
  personCard: '32, grey hoodie, chipped nail',
  room: 'A small bathroom',
  prompt: 'locked prompt',
  characterPrompt: 'Character sheet',
  slices: [
    { startSec: 0, endSec: 4, camera: 'Phone on the sink', action: 'She rushes', line: 'Mornings run long.', emotion: 'rushed', tone: 'flat', pace: 'quick' },
    { startSec: 4, endSec: 8, camera: 'Closer phone', action: 'She holds it', line: 'This soap ends it.', emotion: 'relieved', tone: 'warm', pace: 'easy' },
  ],
  character: {
    age: '32', skin: 'warm medium skin', hair: 'dark hair tied up', mark: 'a chipped nail', accessory: 'a hair tie',
    occupation: 'nurse', personality: 'direct', outfit: 'a grey hoodie',
    palette: ['grey', 'white', 'brown', 'steel', 'blue'] as [string, string, string, string, string],
    expressions: ['Neutral', 'Soft smile', 'rushed', 'relieved', 'talking'] as [string, string, string, string, string],
    note: 'Mornings run long.',
  },
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function sheetFetch() {
  return async (input: RequestInfo) => {
    const url = String(input)
    if (url === '/api/ai-videos/ugc-brief') {
      return json({ brief, productPhotoUrl: 'https://signed.test/product.jpg', productPhotoError: null })
    }
    if (url === '/api/ai-images') return json({ images: [{ status: 'completed', image_url: 'https://signed.test/sheet.png' }] })
    if (url === '/api/ai-videos/upload-frame') return json({ url: 'https://signed.test/character.png' })
    return json({ error: `unmocked ${url}` }, 500)
  }
}

function stubSheet() {
  class FakeImage {
    naturalWidth = 900
    naturalHeight = 506
    onload: (() => void) | null = null
    set src(_value: string) { this.onload?.() }
  }
  vi.stubGlobal('Image', FakeImage)
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage() {} })) as unknown as typeof HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.toBlob = (callback) => {
    callback(new Blob(['png'], { type: 'image/png' }))
  }
}

async function readAndDraw() {
  fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://shop.example/soap' } })
  fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))
  expect(await screen.findByText(/It cuts the morning rush/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Draw the character' }))
  expect(await screen.findByText(/clean front view is saved/)).toBeInTheDocument()
}

describe('UgcAdPanel', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  it('shows the script before any image request', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      brief,
      productPhotoUrl: 'https://signed.test/product.jpg',
      productPhotoError: null,
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    render(<UgcAdPanel />)
    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://shop.example/soap' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))

    expect(await screen.findByText(/It cuts the morning rush/)).toBeInTheDocument()
    expect(screen.getByLabelText('Line 1')).toHaveValue('Mornings run long.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai-videos/ugc-brief')
    expect(screen.getByRole('button', { name: 'Draw the character' })).toBeEnabled()
  })

  it('does not draw a character when the page has no product photo', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      brief,
      productPhotoUrl: null,
      productPhotoError: 'This page has no product photo we can save.',
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    render(<UgcAdPanel />)
    fireEvent.change(screen.getByLabelText('Product page link'), { target: { value: 'https://shop.example/soap' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))

    expect(await screen.findByText(/no product photo/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Draw the character' })).toBeDisabled()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  })

  it('leaves the draft available when the voice control is off', async () => {
    stubSheet()
    fetchMock.mockImplementation(sheetFetch())
    render(<UgcAdPanel soundSceneEnabled={false} />)
    await readAndDraw()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Make the voice' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Make the 480p draft' })).toBeEnabled()
  })

  it('does not start a second voice when the first one needs a check', async () => {
    stubSheet()
    fetchMock.mockImplementation(async (input: RequestInfo, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/audio-scenes' && init?.method === 'POST') {
        return json({ generation: { id: 'voice-1' } })
      }
      if (url === '/api/audio-scenes/voice-1') {
        return json({ generation: { status: 'indeterminate', outputUrl: null, errorMessage: null } })
      }
      return sheetFetch()(input, init)
    })
    render(<UgcAdPanel soundSceneEnabled />)
    await readAndDraw()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Make the voice' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This voice needs a check before another one is made.')
    expect(screen.getByRole('button', { name: 'Make the voice' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Make the voice' }))
    const voicePosts = fetchMock.mock.calls.filter(([url, init]) => String(url) === '/api/audio-scenes' && (init as RequestInit | undefined)?.method === 'POST')
    expect(voicePosts).toHaveLength(1)
  })

  it('keeps a processing draft from being bought twice, and omits the voice when the box is off', async () => {
    stubSheet()
    const videos: Array<{ id: string; status: string; video_url: string | null }> = []
    function Host() {
      const [rows, setRows] = useState(videos)
      return (
        <>
          <UgcAdPanel
            soundSceneEnabled
            videos={rows}
            onVideoStarted={({ id }) => setRows(current => [...current, { id, status: 'processing', video_url: null }])}
          />
          <ul>{rows.map(row => <li key={row.id}>{row.id}</li>)}</ul>
        </>
      )
    }
    fetchMock.mockImplementation(async (input: RequestInfo, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/audio-scenes' && init?.method === 'POST') return json({ generation: { id: 'voice-1' } })
      if (url === '/api/audio-scenes/voice-1') {
        return json({ generation: { status: 'completed', outputUrl: 'https://signed.test/voice.mp3', errorMessage: null } })
      }
      if (url === 'https://signed.test/voice.mp3') return new Response(new Blob(['mp3']), { status: 200 })
      if (url === '/api/ai-videos/upload-audio') return json({ url: 'https://signed.test/saved-voice.mp3' })
      if (url === '/api/ai-videos' && init?.method === 'POST') return json({ ids: ['vid-1'] })
      return sheetFetch()(input, init)
    })
    render(<Host />)
    await readAndDraw()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Make the voice' }))
    expect(await screen.findByText(/Voice saved/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Make the 480p draft' }))
    await waitFor(() => expect(screen.getByText('vid-1')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Make the 480p draft' })).toBeDisabled()
    const videoPosts = () => fetchMock.mock.calls.filter(([url, init]) => String(url) === '/api/ai-videos' && (init as RequestInit | undefined)?.method === 'POST')
    expect(videoPosts()).toHaveLength(1)
    const firstBody = JSON.parse(String((videoPosts()[0][1] as RequestInit).body))
    expect(firstBody.options.generateAudio).toBe(true)
    expect(firstBody.options.references.map((ref: { role: string }) => ref.role)).not.toContain('reference_audio')
    const voicePosts = fetchMock.mock.calls.filter(([url, init]) => String(url) === '/api/audio-scenes' && (init as RequestInit | undefined)?.method === 'POST')
    expect(voicePosts).toHaveLength(1)
  })

  it('sends the saved voice again without making another one', async () => {
    stubSheet()
    fetchMock.mockImplementation(async (input: RequestInfo, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/audio-scenes' && init?.method === 'POST') return json({ generation: { id: 'voice-1' } })
      if (url === '/api/audio-scenes/voice-1') {
        return json({ generation: { status: 'completed', outputUrl: 'https://signed.test/voice.mp3', errorMessage: null } })
      }
      if (url === 'https://signed.test/voice.mp3') return new Response(new Blob(['mp3']), { status: 200 })
      if (url === '/api/ai-videos/upload-audio') return json({ url: 'https://signed.test/saved-voice.mp3' })
      if (url === '/api/ai-videos' && init?.method === 'POST') return json({ ids: ['vid-2'] })
      return sheetFetch()(input, init)
    })
    const started: string[] = []
    render(<UgcAdPanel soundSceneEnabled videos={[{ id: 'already-done', status: 'completed', video_url: 'https://signed.test/old.mp4' }]} onVideoStarted={({ id }) => { started.push(id) }} />)
    await readAndDraw()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Make the voice' }))
    expect(await screen.findByText(/Voice saved/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Make the 480p draft' }))
    await waitFor(() => expect(started).toEqual(['vid-2']))
    const videoPosts = fetchMock.mock.calls.filter(([url, init]) => String(url) === '/api/ai-videos' && (init as RequestInit | undefined)?.method === 'POST')
    const body = JSON.parse(String((videoPosts[0][1] as RequestInit).body))
    expect(body.options.generateAudio).toBe(false)
    expect(body.options.references.map((ref: { role: string }) => ref.role)).toContain('reference_audio')
    const voicePosts = fetchMock.mock.calls.filter(([url, init]) => String(url) === '/api/audio-scenes' && (init as RequestInit | undefined)?.method === 'POST')
    expect(voicePosts).toHaveLength(1)
  })
})
