import { expect, it } from 'vitest'
import { previewMp3Buffer } from '@/lib/ops/preview-media-fixtures'
import { inspectMusicMp3 } from '../music-media'

it('measures an MP3 without changing its bytes', async () => {
  const original = previewMp3Buffer()
  const snapshot = Buffer.from(original)
  const seconds = await inspectMusicMp3(original)
  expect(seconds).toBeGreaterThan(0)
  expect(seconds).toBeLessThan(2)
  expect(original.equals(snapshot)).toBe(true)
})

it('refuses a mislabeled audio buffer', async () => {
  await expect(inspectMusicMp3(Buffer.from('not an mp3'))).rejects.toThrow()
})
