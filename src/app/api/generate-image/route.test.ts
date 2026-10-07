import { describe, expect, it } from 'vitest'
import { POST as generateImage } from './route'
import { POST as generatePodcast } from '../podcasts/generate/route'

describe('ENG-1140 closed free routes', () => {
  it('returns 410 Gone for the free Seedream image route', async () => {
    expect(generateImage().status).toBe(410)
  })

  it('returns 410 Gone for the free podcast route', async () => {
    expect(generatePodcast().status).toBe(410)
  })
})
