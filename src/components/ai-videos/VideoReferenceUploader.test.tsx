import { useState } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { VideoReferenceUploader, ReferenceImagePreview, uploadVideoReferenceFile, type ClientVideoReference } from './VideoReferenceUploader'
import { HEIC_TOO_BIG_MESSAGE, HEIC_UPLOAD_MAX_BYTES } from '@/lib/media/heic-shared'
import { ReferenceUploadZone, type UploadedReference } from './ReferenceUploadZone'
import { seedanceReferenceLimits, type SeedanceReferenceLimits } from '@/lib/ai/ai-video-models'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const image = (name = 'image.png') => new File(['image'], name, { type: 'image/png' })
const video = () => new File(['video'], 'clip.mp4', { type: 'video/mp4' })
const audio = () => new File(['audio'], 'sound.mp3', { type: 'audio/mpeg' })
const thumbnail = 'data:image/jpeg;base64,aW1hZ2U='
const fetchMock = vi.fn()
let videoMetadata = { width: 1280, height: 720, duration: 5 }
let failDecode = false
let drawImage: ReturnType<typeof vi.fn>

function response(data: object) {
  return { ok: true, json: async () => data } as Response
}

function Harness({ initial = [], disabled = false, limits }: { initial?: ClientVideoReference[]; disabled?: boolean; limits?: SeedanceReferenceLimits }) {
  const [references, setReferences] = useState(initial)
  return <>
    <VideoReferenceUploader references={references} onChange={setReferences} requireVisualCompanionForAudio={false} disabled={disabled} limits={limits} />
    <div data-testid="references">{JSON.stringify(references)}</div>
  </>
}

function ManualHarness({ referenceLimits }: { referenceLimits?: SeedanceReferenceLimits } = {}) {
  const [references, setReferences] = useState<UploadedReference[]>([])
  return <>
    <ReferenceUploadZone references={references} onChange={setReferences} mode="reference" onModeChange={vi.fn()} referenceLimits={referenceLimits} />
    <div data-testid="references">{JSON.stringify(references)}</div>
  </>
}

function selectFiles(files: File[]) {
  fireEvent.change(screen.getByLabelText('Upload references'), { target: { files } })
}

function references(): ClientVideoReference[] {
  return JSON.parse(screen.getByTestId('references').textContent || '[]')
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockReset()
  videoMetadata = { width: 1280, height: 720, duration: 5 }
  failDecode = false
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:video'), revokeObjectURL: vi.fn() }))
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === '/api/v1/ai-videos/upload-video') return response({ signedUrl: 'https://storage.test/signed', publicUrl: 'https://storage.test/video.mp4' })
    if (url === '/api/v1/ai-videos/upload-frame') {
      const body = JSON.parse(options?.body as string)
      return body.action === 'complete'
        ? response({ url: 'https://storage.test/read/image.png?token=read' })
        : response({ signedUrl: 'https://storage.test/signed-image', publicUrl: 'https://storage.test/image.png' })
    }
    if (url === '/api/v1/ai-videos/normalize-reference') return response({ url: 'https://storage.test/video.mp4', width: videoMetadata.width, height: videoMetadata.height })
    if (options?.method === 'PUT') return response({})
    const file = (options?.body as FormData).get('file') as File
    return response({ url: `https://storage.test/${file.name}` })
  })
  const createElement = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tagName, options) => {
    const element = createElement(tagName, options)
    if (tagName === 'video') {
      Object.defineProperties(element, {
        videoWidth: { get: () => videoMetadata.width },
        videoHeight: { get: () => videoMetadata.height },
        duration: { get: () => videoMetadata.duration },
        readyState: { get: () => 2 },
        src: { set: () => queueMicrotask(() => {
          if (failDecode) element.dispatchEvent(new Event('error'))
          else {
            element.dispatchEvent(new Event('loadedmetadata'))
            element.dispatchEvent(new Event('loadeddata'))
          }
        }) },
      })
    }
    return element
  })
  drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(thumbnail)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('reference preview recovery', () => {
  it.each(['First frame', 'Last frame'])('refreshes an unreadable %s without clearing the attachment', async alt => {
    render(<ReferenceImagePreview url="https://storage.test/image.png" alt={alt} className="h-16" />)
    fireEvent.error(screen.getByRole('img', { name: alt }))
    fireEvent.click(screen.getByRole('button', { name: `Retry preview for ${alt}` }))
    await waitFor(() => expect(screen.getByRole('img', { name: alt })).toHaveAttribute('src', 'https://storage.test/read/image.png?token=read'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ body: JSON.stringify({ action: 'complete', model: 'seedance', url: 'https://storage.test/image.png' }) })
  })

  it('preserves filename, identity and remove action when preview recovery fails', async () => {
    const attachment = { id: 'kept', type: 'image' as const, url: 'https://storage.test/image.png', fileName: 'product.png' }
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Preview unavailable' }) })
    render(<Harness initial={[attachment]} />)
    fireEvent.error(screen.getByRole('img', { name: 'product.png' }))
    fireEvent.click(screen.getByRole('button', { name: 'Retry preview for product.png' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Preview unavailable'))
    expect(references()).toEqual([attachment])
    expect(screen.getByTitle('product.png')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove product.png' }))
    expect(references()).toEqual([])
  })

  it('does not publish after cancellation while completion is pending', async () => {
    let active = true
    fetchMock.mockResolvedValueOnce(response({ signedUrl: 'https://storage.test/write', publicUrl: 'https://storage.test/image.png' }))
      .mockResolvedValueOnce(response({}))
      .mockImplementationOnce(async () => { active = false; return response({ url: 'https://storage.test/read/image.png' }) })
    await expect(uploadVideoReferenceFile(image(), 'image', () => active)).rejects.toThrow('Upload cancelled')
  })

  it('sends a HEIC photo as a form upload, which the server keeps as JPEG, never straight to storage (ENG-1117)', async () => {
    fetchMock.mockImplementationOnce(async () => response({ url: 'https://storage.test/read/uploads/1.jpg?token=read' }))
    const heic = new File([new Uint8Array(2048)], 'IMG_0001.HEIC', { type: '' })

    await expect(uploadVideoReferenceFile(heic, 'image')).resolves.toEqual({ url: 'https://storage.test/read/uploads/1.jpg?token=read' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/ai-videos/upload-frame')
    expect(((options.body as FormData).get('file') as File).name).toBe('IMG_0001.HEIC')
  })

  it('stops a HEIC photo over 4 MB before any upload, saying what to do', async () => {
    const big = new File([new Uint8Array(HEIC_UPLOAD_MAX_BYTES + 1)], 'IMG_0002.heic', { type: 'image/heic' })
    await expect(uploadVideoReferenceFile(big, 'image')).rejects.toThrow(HEIC_TOO_BIG_MESSAGE)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('VideoReferenceUploader', () => {
  it('uses a readable reference summary and clear action instead of per-type abbreviations', () => {
    render(<Harness initial={[
      { id: crypto.randomUUID(), type: 'image', url: 'https://storage.test/image.png', fileName: 'image.png' },
      { id: crypto.randomUUID(), type: 'video', url: 'https://storage.test/video.mp4', fileName: 'video.mp4', routerThumbnail: thumbnail },
    ]} />)

    expect(screen.getByText('Reference files (2/12)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clear all' })).toBeInTheDocument()
    expect(screen.queryByText(/2\/9 img/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }))

    expect(references()).toEqual([])
  })

  it('reports the entire pending batch before publishing references and then unlocks', async () => {
    let resolveUpload!: (value: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveUpload = resolve }))
    const events: string[] = []
    render(<VideoReferenceUploader references={[]} requireVisualCompanionForAudio={false}
      onChange={next => events.push(`references:${next.length}`)}
      onUploadingChange={busy => events.push(`uploading:${busy}`)} />)
    selectFiles([image(), audio()])
    expect(events).toEqual(['uploading:true'])
    await act(async () => resolveUpload(response({ signedUrl: 'https://storage.test/signed', publicUrl: 'https://storage.test/image.png' })))
    await waitFor(() => expect(events).toEqual(['uploading:true', 'references:2', 'uploading:false']))
  })

  it('unlocks the parent when every upload fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Upload unavailable'))
    const onUploadingChange = vi.fn()
    const onChange = vi.fn()
    render(<VideoReferenceUploader references={[]} requireVisualCompanionForAudio={false}
      onChange={onChange} onUploadingChange={onUploadingChange} />)
    selectFiles([image()])
    await waitFor(() => expect(onUploadingChange.mock.calls).toEqual([[true], [false]]))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('uses existing image, signed video, and audio endpoints, with UUIDs and bounded video metadata', async () => {
    render(<Harness />)
    selectFiles([image(), video(), audio()])
    await waitFor(() => expect(references()).toHaveLength(3))
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/ai-videos/upload-frame', 'https://storage.test/signed-image', '/api/v1/ai-videos/upload-frame',
      '/api/v1/ai-videos/upload-video', 'https://storage.test/signed', '/api/v1/ai-videos/normalize-reference',
      '/api/v1/ai-videos/upload-audio',
    ])
    const result = references()
    expect(result[0].url).toBe('https://storage.test/read/image.png?token=read')
    expect(result.map(ref => ref.type)).toEqual(['image', 'video', 'audio'])
    for (const ref of result) expect(ref.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
    expect(new Set(result.map(ref => ref.id)).size).toBe(3)
    expect(result[1]).toMatchObject({ durationSec: 5, width: 1280, height: 720, routerThumbnail: thumbnail })
    expect(screen.getByTitle('Browser-reported dimensions')).toHaveTextContent('1280×720')
    expect(drawImage).toHaveBeenCalledWith(expect.any(HTMLVideoElement), 0, 0, 512, 288)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:video')
    expect(fetchMock.mock.calls[3][1]).toMatchObject({ body: JSON.stringify({ fileName: 'clip.mp4', fileSize: 5, contentType: 'video/mp4' }) })
    expect(fetchMock.mock.calls[4][1]).toMatchObject({ method: 'PUT', body: expect.any(File) })
  })

  it('keeps the server-measured length and its receipt apart from the browser length (ENG-1334)', async () => {
    const browserDefault = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (url: string, options?: RequestInit) => url === '/api/v1/ai-videos/normalize-reference'
      ? response({ url: 'https://storage.test/video-720p.mp4', width: 1280, height: 720, durationSec: 5.04, durationReceipt: 'signed' })
      : browserDefault(url, options))
    render(<ManualHarness />)
    selectFiles([video()])
    await waitFor(() => expect(references()).toHaveLength(1))
    expect(references()[0]).toMatchObject({ role: 'reference_video', durationSec: 5, measuredDurationSec: 5.04, durationReceipt: 'signed' })
  })

  it('adds no measured length when the server returns none', async () => {
    render(<Harness />)
    selectFiles([video()])
    await waitFor(() => expect(references()).toHaveLength(1))
    expect(references()[0]).not.toHaveProperty('measuredDurationSec')
    expect(references()[0]).not.toHaveProperty('durationReceipt')
  })

  it('keeps the upload locked until the uploaded image has a readable URL', async () => {
    let finishPreview!: (value: Response) => void
    fetchMock.mockResolvedValueOnce(response({ signedUrl: 'https://storage.test/write', publicUrl: 'https://storage.test/image.png' }))
      .mockResolvedValueOnce(response({}))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finishPreview = resolve }))
    const onUploadingChange = vi.fn()
    const onChange = vi.fn()
    render(<VideoReferenceUploader references={[]} onChange={onChange} onUploadingChange={onUploadingChange} requireVisualCompanionForAudio={false} />)

    selectFiles([image()])
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(onChange).not.toHaveBeenCalled()
    expect(onUploadingChange.mock.calls).toEqual([[true]])
    expect(fetchMock.mock.calls[2][1]).toMatchObject({
      body: JSON.stringify({ action: 'complete', model: 'seedance', url: 'https://storage.test/image.png' }),
    })

    await act(async () => finishPreview(response({ url: 'https://storage.test/read/image.png' })))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ url: 'https://storage.test/read/image.png' })]))
    expect(onUploadingChange.mock.calls).toEqual([[true], [false]])
  })

  it('does not publish a public pointer when preview completion fails', async () => {
    fetchMock.mockResolvedValueOnce(response({ signedUrl: 'https://storage.test/write', publicUrl: 'https://storage.test/image.png' }))
      .mockResolvedValueOnce(response({}))
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Image preview could not be prepared' }) })
    render(<Harness />)
    selectFiles([image()])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Image preview could not be prepared'))
    expect(references()).toEqual([])
  })

  it('stops a cancelled image upload before requesting completion', async () => {
    let active = true
    fetchMock.mockResolvedValueOnce(response({ signedUrl: 'https://storage.test/write', publicUrl: 'https://storage.test/image.png' }))
      .mockImplementationOnce(async () => { active = false; return response({}) })

    await expect(uploadVideoReferenceFile(image(), 'image', () => active)).rejects.toThrow('Upload cancelled')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('accepts audio without any visual reference', async () => {
    render(<Harness />)
    selectFiles([audio()])
    await waitFor(() => expect(references()).toHaveLength(1))
    expect(references()[0].type).toBe('audio')
  })

  it.each([
    { width: 1920, height: 1080, duration: 30 },
    { width: 1280, height: 720, duration: 1 },
    { width: 200, height: 200, duration: 5 },
    { width: 1800, height: 400, duration: 5 },
  ])('accepts decodable videos outside Seedance limits: %j', async metadata => {
    videoMetadata = metadata
    render(<Harness />)
    selectFiles([video()])
    await waitFor(() => expect(references()).toHaveLength(1))
    expect(references()[0].durationSec).toBe(metadata.duration)
    expect(references()[0]).toMatchObject({ width: metadata.width, height: metadata.height })
    expect(references()[0].routerThumbnail).toBe(thumbnail)
  })

  it('rejects undecodable videos and releases their object URL', async () => {
    failDecode = true
    render(<Harness />)
    selectFiles([video()])
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(references()).toEqual([])
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:video')
  })

  it('shrinks a large preview so three videos fit the shared router payload budget', async () => {
    vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockReturnValueOnce(`data:image/jpeg;base64,${'a'.repeat(170_000)}`)
    render(<Harness />)
    selectFiles([video()])
    await waitFor(() => expect(references()).toHaveLength(1))
    expect(drawImage).toHaveBeenLastCalledWith(expect.any(HTMLVideoElement), 0, 0, 256, 144)
    expect(references()[0].routerThumbnail).toBe(thumbnail)
  })

  it.each([0, Number.NaN, Number.POSITIVE_INFINITY])('rejects invalid video duration %s', async duration => {
    videoMetadata.duration = duration
    render(<Harness />)
    selectFiles([video()])
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['image/jpeg', 'image/png', 'image/webp'])('accepts %s up to 10 MB', async mime => {
    const file = new File(['image'], 'reference', { type: mime })
    Object.defineProperty(file, 'size', { value: 10 * 1024 * 1024 })
    render(<Harness />)
    selectFiles([file])
    await waitFor(() => expect(references()).toHaveLength(1))
  })

  it('rejects BMP, unsupported files, and images over 10 MB before upload', async () => {
    const big = image()
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 })
    render(<Harness />)
    selectFiles([new File(['bmp'], 'image.bmp', { type: 'image/bmp' }), new File(['text'], 'file.txt', { type: 'text/plain' }), big])
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(3))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([['image', 9], ['video', 3], ['audio', 3]] as const)('enforces the %s limit of %i', async (type, count) => {
    const initial = Array.from({ length: count }, (_, i) => ({ id: crypto.randomUUID(), type, url: `https://storage.test/${i}`, fileName: `${i}` }))
    render(<Harness initial={initial} />)
    selectFiles([type === 'image' ? image() : type === 'video' ? video() : audio()])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(`Maximum ${count} ${type} files allowed`))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('takes a 4th video on Seedance 2.5 and stops at 10 (ENG-1193)', async () => {
    const initial = Array.from({ length: 3 }, (_, i) => ({ id: crypto.randomUUID(), type: 'video' as const, url: `https://storage.test/${i}`, fileName: `${i}` }))
    const { unmount } = render(<Harness initial={initial} limits={seedanceReferenceLimits('seedance-2-5')} />)
    selectFiles([video()])
    await waitFor(() => expect(references()).toHaveLength(4))
    unmount()

    const full = Array.from({ length: 10 }, (_, i) => ({ id: crypto.randomUUID(), type: 'video' as const, url: `https://storage.test/${i}`, fileName: `${i}` }))
    render(<Harness initial={full} limits={seedanceReferenceLimits('seedance-2-5')} />)
    selectFiles([video()])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Maximum 10 video files allowed'))
  })

  it('refuses a second clip that pushes Seedance 2.5 over 30 s in total', async () => {
    videoMetadata = { width: 1280, height: 720, duration: 20 }
    render(<ManualHarness referenceLimits={seedanceReferenceLimits('seedance-2-5')} />)
    selectFiles([video()])
    await waitFor(() => expect(references()).toHaveLength(1))
    selectFiles([video()])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Combined reference video duration must not exceed 30 seconds'))
    expect(references()).toHaveLength(1)
  })

  it('uploads a 20 s clip on Seedance 2.5 and refuses it on Seedance 2.0 (ENG-1193)', async () => {
    videoMetadata = { width: 1280, height: 720, duration: 20 }
    const { unmount } = render(<ManualHarness referenceLimits={seedanceReferenceLimits('seedance-2-5')} />)
    selectFiles([video()])
    await waitFor(() => expect(references()).toEqual([expect.objectContaining({ type: 'video', durationSec: 20 })]))
    unmount()

    render(<ManualHarness referenceLimits={seedanceReferenceLimits('seedance-2-0')} />)
    selectFiles([video()])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Maximum 15 seconds per reference video')))
    expect(references()).toEqual([])
  })

  it('caps a batch at 12 total references', async () => {
    const initial = Array.from({ length: 8 }, (_, i) => ({ id: crypto.randomUUID(), type: 'image' as const, url: `https://storage.test/${i}`, fileName: `${i}` }))
    render(<Harness initial={initial} />)
    selectFiles([image(), video(), audio(), audio(), audio()])
    await waitFor(() => expect(references()).toHaveLength(12))
    expect(references().map(ref => ref.type)).toEqual([...Array(9).fill('image'), 'video', 'audio', 'audio'])
    expect(screen.queryByText('Add another reference')).not.toBeInTheDocument()
  })

  it('counts pending files toward the per-type limit', async () => {
    render(<Harness />)
    selectFiles(Array.from({ length: 10 }, (_, index) => image(`${index}.png`)))
    await waitFor(() => expect(references()).toHaveLength(9))
    expect(fetchMock).toHaveBeenCalledTimes(27)
    expect(toast.error).toHaveBeenCalledWith('Maximum 9 image files allowed')
  })

  it('keeps order and UUIDs through delayed uploads, rerenders, and removal', async () => {
    let resolveUpload!: (value: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveUpload = resolve }))
    const { rerender } = render(<Harness />)
    selectFiles([image('first.png'), image('second.png')])
    expect(screen.getByRole('status')).toHaveTextContent('Uploading 2 files')
    expect(screen.getByLabelText('Upload references')).toBeDisabled()
    selectFiles([image('ignored.png')])
    await act(async () => resolveUpload(response({ signedUrl: 'https://storage.test/signed', publicUrl: 'https://storage.test/first.png' })))
    await waitFor(() => expect(references()).toHaveLength(2))
    expect(references().map(ref => ref.fileName)).toEqual(['first.png', 'second.png'])
    const secondId = references()[1].id
    rerender(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove first.png' }))
    expect(references()).toEqual([expect.objectContaining({ id: secondId, fileName: 'second.png' })])
  })

  it('disables selection and removal', () => {
    render(<Harness disabled initial={[{ id: crypto.randomUUID(), type: 'image', url: 'https://storage.test/image.png', fileName: 'image.png' }]} />)
    expect(screen.getByLabelText('Upload references')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Remove image.png' })).toBeDisabled()
    selectFiles([audio()])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('accepts dropped files in selection order', async () => {
    render(<Harness />)
    fireEvent.drop(screen.getByText('Add reference files (optional)'), { dataTransfer: { files: [audio(), image()] } })
    await waitFor(() => expect(references()).toHaveLength(2))
    expect(references().map(ref => ref.type)).toEqual(['audio', 'image'])
  })

  it('does not publish a late upload after unmount', async () => {
    let resolveUpload!: (value: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveUpload = resolve }))
    const onChange = vi.fn()
    const onUploadingChange = vi.fn()
    const { unmount } = render(<VideoReferenceUploader references={[]} onChange={onChange} requireVisualCompanionForAudio={false} onUploadingChange={onUploadingChange} />)
    selectFiles([image(), audio()])
    unmount()
    await act(async () => resolveUpload(response({ signedUrl: 'https://storage.test/signed', publicUrl: 'https://storage.test/image.png' })))
    expect(onChange).not.toHaveBeenCalled()
    expect(onUploadingChange.mock.calls).toEqual([[true]])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([['video', 50], ['audio', 15]] as const)('rejects %s over %i MB', async (type, megabytes) => {
    const file = type === 'video' ? video() : audio()
    Object.defineProperty(file, 'size', { value: megabytes * 1024 * 1024 + 1 })
    render(<Harness />)
    selectFiles([file])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(`${file.name} exceeds ${megabytes}MB limit`))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports failed uploads and continues the batch in order', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: 'Invalid image content' }) })
    render(<Harness />)
    selectFiles([image('bad.png'), image('good.png')])
    await waitFor(() => expect(references()).toHaveLength(1))
    expect(references()[0].fileName).toBe('good.png')
    expect(toast.error).toHaveBeenCalledWith('Invalid image content')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

describe('Manual ReferenceUploadZone adapter', () => {
  it('uses the shared image endpoint and contract for first/last frame slots', async () => {
    const onChange = vi.fn()
    render(<ReferenceUploadZone references={[]} onChange={onChange} mode="first_last_frame" onModeChange={vi.fn()} />)
    const first = screen.getByLabelText('Upload first frame')
    const oversized = image()
    Object.defineProperty(oversized, 'size', { value: 10 * 1024 * 1024 + 1 })
    fireEvent.change(first, { target: { files: [oversized] } })
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Image exceeds 10MB limit'))
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.change(first, { target: { files: [image()] } })
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ type: 'image', role: 'first_frame', fileName: 'image.png' })]))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/ai-videos/upload-frame')
  })

  it('disables first/last selection and removal while submitting', () => {
    render(<ReferenceUploadZone references={[{ type: 'image', role: 'first_frame', url: 'https://storage.test/image.png', fileName: 'image.png' }]}
      onChange={vi.fn()} mode="first_last_frame" onModeChange={vi.fn()} disabled />)
    expect(screen.getByLabelText('Upload first frame')).toBeDisabled()
    expect(screen.getByLabelText('Upload last frame')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Remove first frame' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'First & last frame' })).toBeDisabled()
  })

  it('rejects audio without a visual companion', async () => {
    render(<ManualHarness />)
    selectFiles([audio()])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Audio requires at least one image or video reference'))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    { width: 1920, height: 1080, duration: 30 },
    { width: 1280, height: 720, duration: 1 },
    { width: 1280, height: 720, duration: 16 },
    { width: 200, height: 200, duration: 5 },
    { width: 1800, height: 400, duration: 5 },
  ])('retains Seedance video restrictions: %j', async metadata => {
    videoMetadata = metadata
    render(<ManualHarness />)
    selectFiles([video()])
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(references()).toEqual([])
  })

  it('uploads a 1080p clip and asks the server to resize it', async () => {
    videoMetadata = { width: 1920, height: 1080, duration: 5 }
    render(<ManualHarness />)
    selectFiles([video()])
    await waitFor(() => expect(references()).toHaveLength(1))
    expect(fetchMock.mock.calls.map(call => call[0])).toContain('/api/v1/ai-videos/normalize-reference')
  })

  it('maps uploads to Manual roles and retains reference hints', async () => {
    render(<ManualHarness />)
    selectFiles([image(), video(), audio()])
    await waitFor(() => expect(references()).toHaveLength(3))
    expect((references() as unknown as UploadedReference[]).map(ref => ref.role)).toEqual(['reference_image', 'reference_video', 'reference_audio'])
    expect(screen.getByText(/Use @Image 1, @Video 1, @Audio 1/)).toBeInTheDocument()
    expect(screen.getByText(/resized to 720p/)).toBeInTheDocument()
  })
})
