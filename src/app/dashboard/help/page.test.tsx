import { describe, expect, it, vi } from 'vitest'

const { permanentRedirect } = vi.hoisted(() => ({
  permanentRedirect: vi.fn((url: string) => {
    throw new Error(`redirect:${url}`)
  }),
}))
vi.mock('next/navigation', () => ({ permanentRedirect }))

import HelpPage from './page'

describe('Help Center', () => {
  it('sends people to the docs site and does not render the dashboard guide', () => {
    expect(() => HelpPage()).toThrow('redirect:https://docs.a47media.com/')
    expect(permanentRedirect).toHaveBeenCalledWith('https://docs.a47media.com/')
  })
})
