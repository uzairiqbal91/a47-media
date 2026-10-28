import { describe, expect, it } from 'vitest'
import { libraryVideoTileLoad } from '../library-video-tile'

describe('libraryVideoTileLoad', () => {
  it('withholds the file until the tile is on screen, then loads metadata only', () => {
    expect(libraryVideoTileLoad('https://media.example/clip.mp4', false)).toEqual({ preload: 'none' })
    expect(libraryVideoTileLoad(null, true)).toEqual({ preload: 'none' })
    expect(libraryVideoTileLoad('https://media.example/clip.mp4', true)).toEqual({
      src: 'https://media.example/clip.mp4',
      preload: 'metadata',
    })
  })
})
