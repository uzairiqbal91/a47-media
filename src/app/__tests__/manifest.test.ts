import { describe, expect, it } from 'vitest'
import manifest from '../manifest'

describe('manifest', () => {
  it('describes only supported media tools', () => {
    expect(manifest().description).not.toMatch(/avatar/i)
    expect(manifest().description).toMatch(/videos, images, and voiceovers/i)
  })
})
