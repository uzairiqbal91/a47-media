/** ENG-588 — no signed picture link (or its token) reaches the caption model. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rewriteCaptionToFit = vi.hoisted(() => vi.fn())

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidExternalUser: async () => null }))
vi.mock('@/lib/social/rewrite-caption', () => ({ rewriteCaptionToFit }))

import { POST } from './route'

const ORIGIN = 'https://proj.supabase.co'
const signed = `${ORIGIN}/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-1.png?token=eyJ.abc.def`
const stored = `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png`

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  rewriteCaptionToFit.mockReset()
  rewriteCaptionToFit.mockResolvedValue({ text: 'short' })
})
afterEach(() => vi.unstubAllEnvs())

describe('POST /api/social/caption/rewrite — ENG-588', () => {
  it('sends the caption and kept fragments with the stored public link', async () => {
    const req = { json: async () => ({ caption: `Gold is up. ${signed}`, platform: 'linkedin', preserveFragments: [signed] }) } as never
    const res = await POST(req)
    expect(res.status).toBe(200)
    const args = rewriteCaptionToFit.mock.calls[0][0] as { input: string; preserveFragments: string[] }
    expect(args.input).toBe(`Gold is up. ${stored}`)
    expect(args.preserveFragments).toEqual([stored])
  })
})
