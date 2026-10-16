import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectPreviewNode } from '@/lib/power-studio/project-list-insights'
import { ProjectCanvasPreview } from './ProjectCanvasPreview'

const NODES: ProjectPreviewNode[] = [
  { id: 'prompt-1', kind: 'prompt', label: 'Prompt', text: 'A slow push-in', x: 0, y: 0, previewUrl: null, previewKind: null },
  { id: 'image-1', kind: 'imageGen', label: 'Still', text: '', x: 320, y: 0, previewUrl: 'https://cdn/still.png', previewKind: 'image' },
  { id: 'video-1', kind: 'videoGen', label: 'Clip', text: '', x: 640, y: 0, previewUrl: 'https://cdn/clip.mp4?token=1', previewKind: 'video' },
]
const EDGES = [
  { id: 'e1', source: 'prompt-1', target: 'image-1' },
  { id: 'e2', source: 'image-1', target: 'video-1' },
  { id: 'e-missing', source: 'gone', target: 'video-1' },
]

let observed: IntersectionObserverCallback | null = null
class ManualObserver {
  constructor(callback: IntersectionObserverCallback) { observed = callback }
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return [] }
}

describe('ProjectCanvasPreview', () => {
  afterEach(() => { vi.unstubAllGlobals(); observed = null })

  it('draws blocks, the prompt and the wires between blocks that exist', () => {
    render(<ProjectCanvasPreview nodes={NODES} edges={EDGES} cubeCount={3} />)
    const board = screen.getByTestId('project-canvas-preview')

    expect(board).toHaveTextContent('Prompt')
    expect(board).toHaveTextContent('A slow push-in')
    expect(board).toHaveTextContent('Still')
    expect(board).toHaveTextContent('Clip')
    expect(board.querySelectorAll('path')).toHaveLength(2)
  })

  it('waits until the card is near the screen before loading block media', async () => {
    vi.stubGlobal('IntersectionObserver', ManualObserver)
    render(<ProjectCanvasPreview nodes={NODES} edges={EDGES} cubeCount={3} />)
    const board = screen.getByTestId('project-canvas-preview')
    expect(board.querySelector('img')).toBeNull()
    expect(board.querySelector('video')).toBeNull()

    await vi.waitFor(() => expect(observed).not.toBeNull())
    observed?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)

    await vi.waitFor(() => expect(board.querySelector('img')).toHaveAttribute('src', 'https://cdn/still.png'))
    // A paused clip asks for a frame past the start, so it does not show black.
    expect(board.querySelector('video')).toHaveAttribute('src', 'https://cdn/clip.mp4?token=1#t=0.1')
  })

  it('says the canvas is empty when there are no blocks', () => {
    render(<ProjectCanvasPreview nodes={[]} edges={[]} cubeCount={0} />)
    expect(screen.getByText('Empty canvas')).toBeInTheDocument()
  })

  it('draws an upscale block and its clip', async () => {
    vi.stubGlobal('IntersectionObserver', ManualObserver)
    const nodes: ProjectPreviewNode[] = [
      ...NODES,
      {
        id: 'upscale-1',
        kind: 'upscale',
        label: 'Topaz',
        text: '',
        x: 960,
        y: 0,
        previewUrl: 'https://cdn/sharp.mp4?token=1',
        previewKind: 'video',
      },
    ]
    render(<ProjectCanvasPreview nodes={nodes} edges={EDGES} cubeCount={4} />)
    const board = screen.getByTestId('project-canvas-preview')
    expect(board).toHaveTextContent('Topaz')
    await vi.waitFor(() => expect(observed).not.toBeNull())
    observed?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await vi.waitFor(() => expect(board.querySelectorAll('video')).toHaveLength(2))
  })
})
