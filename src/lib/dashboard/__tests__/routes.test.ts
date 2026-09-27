import { describe, expect, it } from 'vitest'
import * as routes from '../routes'

const isCreateRoute = (pathname: string | null) =>
  (routes as { isCreateRoute?: (path: string | null) => boolean }).isCreateRoute?.(pathname)

describe('creator route matching', () => {
  it.each([
    ['/dashboard/ai-images', true],
    ['/dashboard/ai-videos/run-1', true],
    ['/dashboard/power-studio', true],
    ['/dashboard/power-studio/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', true],
    ['/dashboard/power-studio/local', true],
    ['/dashboard/ai-voice', true],
    ['/dashboard/ai-audio', true],
    ['/dashboard/library', false],
  ])('classifies %s as Create: %s', (pathname, expected) => {
    expect(isCreateRoute(pathname)).toBe(expected)
  })
})
