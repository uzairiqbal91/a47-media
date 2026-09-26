import { describe, expect, it } from 'vitest'
import { previewMp3Buffer, previewMp4Buffer, previewPngBuffer, previewVoiceFixture } from '../preview-media-fixtures'

describe('preview media fixtures', () => {
  it('decodes real PNG / MP3 / MP4 bytes for mocked Studio uploads', () => {
    expect(previewPngBuffer().subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)
    expect(previewMp3Buffer().subarray(0, 3).equals(Buffer.from('ID3'))).toBe(true)
    expect(previewMp4Buffer().includes(Buffer.from('ftyp'))).toBe(true)
    expect(previewVoiceFixture().contentType).toBe('audio/mpeg')
    expect(previewVoiceFixture().audio.byteLength).toBeGreaterThan(0)
  })
})
