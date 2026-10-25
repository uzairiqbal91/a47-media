/** ENG-588 (2) — Library history shows the page's signed links, renews them, and never copies one out. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  refreshHook: vi.fn(),
  copied: [] as string[],
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
vi.mock('@/hooks/use-signed-link-refresh', () => ({ useSignedLinkRefresh: mocks.refreshHook }))
vi.mock('@/components/library/PublishModal', () => ({ PublishModal: () => null }))
vi.mock('@/components/ui/CopyButton', () => ({
  CopyButton: ({ text }: { text: string }) => {
    mocks.copied.push(text)
    return <button type="button">Copy</button>
  },
}))

import { FinalContentVersionedDisplay } from './FinalContentVersionedDisplay'
import { resetKeptSignedLinks } from '@/lib/storage/keep-signed-links'
import type { ContentOutput } from '@/types/database'

const ORIGIN = 'https://proj.supabase.co'
const PATH = 'hero-images/run-1/body-1.png'
const STORED = `${ORIGIN}/storage/v1/object/public/${PATH}`
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjQxMDI0NDQ4MDB9.sig'
const SIGNED = `${ORIGIN}/storage/v1/object/sign/${PATH}?token=${TOKEN}`
const SLIDE = `${ORIGIN}/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-1.png?token=${TOKEN}`

function version(overrides: Record<string, unknown> = {}): ContentOutput {
  return {
    id: 'output-1',
    run_id: 'run-1',
    version_number: 1,
    is_current: true,
    created_at: '2026-10-25T00:00:00.000Z',
    content: { body: `Intro\n\n![Picture](${SIGNED})` },
    ...overrides,
  } as unknown as ContentOutput
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  resetKeptSignedLinks()
  mocks.refresh.mockReset()
  mocks.refreshHook.mockReset()
  mocks.copied.length = 0
})
afterEach(() => vi.unstubAllEnvs())

describe('FinalContentVersionedDisplay', () => {
  it('copies the article with its stored picture link, never the signed one on screen', () => {
    render(<FinalContentVersionedDisplay versions={[version()]} formatSpecName="Article" runId="run-1" />)
    expect(mocks.copied.at(-1)).toBe(`Intro\n\n![Picture](${STORED})`)
    expect(mocks.copied.join('')).not.toContain('token=')
  })

  it('shows the signed slides and fetches the page again (router.refresh) before the links expire', () => {
    const versions = [version({ content: null, carousel_copy: { slides: [] }, generated_image_urls: [SLIDE] })]
    render(<FinalContentVersionedDisplay versions={versions} formatSpecName="Carousel" runId="run-1" />)
    expect(screen.getAllByAltText('Slide 1')[0]).toHaveAttribute('src', SLIDE)

    const [payload, refresh] = mocks.refreshHook.mock.calls.at(-1) as [ContentOutput[], () => void]
    expect(payload[0].generated_image_urls).toEqual([SLIDE])
    refresh()
    expect(mocks.refresh).toHaveBeenCalledTimes(1)
  })
})
