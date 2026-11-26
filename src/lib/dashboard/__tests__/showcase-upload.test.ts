import { describe, expect, it } from 'vitest'
import {
  SHOWCASE_UPLOAD_MAX_BYTES,
  parseShowcaseIncomingPath,
  showcaseIncomingPath,
  showcaseUploadContentType,
  showcaseUploadProblem,
} from '@/lib/dashboard/showcase-upload'

const USER = '11111111-1111-4111-8111-111111111111'
const FILE = '22222222-2222-4222-8222-222222222222'

describe('showcase upload rules (ENG-1316)', () => {
  it('takes MP4 and MOV only, by type or by extension', () => {
    expect(showcaseUploadContentType({ type: 'video/mp4', name: 'a.mp4' })).toBe('video/mp4')
    expect(showcaseUploadContentType({ type: '', name: 'clip.MOV' })).toBe('video/quicktime')
    expect(showcaseUploadContentType({ type: 'video/webm', name: 'a.webm' })).toBe('')
    expect(showcaseUploadContentType({ type: 'video/webm', name: 'a.mp4' })).toBe('')
  })

  it('allows exactly 50 MB and refuses a byte more, rounding the size up', () => {
    expect(showcaseUploadProblem({ contentType: 'video/mp4', bytes: SHOWCASE_UPLOAD_MAX_BYTES })).toBeNull()
    expect(showcaseUploadProblem({ contentType: 'video/mp4', bytes: SHOWCASE_UPLOAD_MAX_BYTES + 1 }))
      .toBe('That video is 51 MB. Videos can be up to 50 MB.')
    expect(showcaseUploadProblem({ contentType: 'video/webm', bytes: 5_000_000 })).toBe('Add an MP4 or MOV video.')
    expect(showcaseUploadProblem({ contentType: 'video/mp4', bytes: 10 })).toBe('That file is too small.')
  })

  it('matches an upload path only for the person it was made for', () => {
    const path = showcaseIncomingPath(USER, FILE, 'mov')
    expect(path).toBe(`showcase/incoming/${USER}/${FILE}.mov`)
    expect(parseShowcaseIncomingPath(path, USER)).toEqual({
      path, folder: `showcase/incoming/${USER}`, name: `${FILE}.mov`,
    })
    expect(parseShowcaseIncomingPath(path, '33333333-3333-4333-8333-333333333333')).toBeNull()
    expect(parseShowcaseIncomingPath(`showcase/incoming/${USER}/../x/${FILE}.mp4`, USER)).toBeNull()
    expect(parseShowcaseIncomingPath(`showcase/incoming/${USER}/${FILE}.webm`, USER)).toBeNull()
  })
})
