/**
 * ENG-840 — storage reads an uploaded File's own type, so a type decided from its name must be on the
 * File itself.
 */
import { describe, expect, it } from 'vitest'
import { withUploadType } from './typed-file'

describe('withUploadType', () => {
  it('re-labels an untyped or oddly typed file, keeping its name and bytes', async () => {
    const untyped = new File([new Uint8Array([1, 2, 3])], 'IMG_0042.MOV', { type: '' })
    const typed = withUploadType(untyped, 'video/quicktime')
    expect(typed.type).toBe('video/quicktime')
    expect(typed.name).toBe('IMG_0042.MOV')
    expect(new Uint8Array(await typed.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))

    const jpg = new File([new Uint8Array([9])], 'photo.jpg', { type: 'image/jpg' })
    expect(withUploadType(jpg, 'image/jpeg').type).toBe('image/jpeg')
  })

  it('hands back the same file when its type is already right', () => {
    const mp4 = new File([new Uint8Array([1])], 'clip.mp4', { type: 'video/mp4' })
    expect(withUploadType(mp4, 'video/mp4')).toBe(mp4)
  })
})
