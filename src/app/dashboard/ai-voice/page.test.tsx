import { expect, it, vi } from 'vitest'
import { redirect } from 'next/navigation'
import AiVoicePage from './page'

vi.mock('next/navigation', () => ({ redirect: vi.fn(() => { throw new Error('redirect') }) }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } })),
  createServiceClient: vi.fn(),
}))

it('redirects legacy Voiceover bookmarks to the canonical Voiceover mode', async () => {
  await expect(async () => AiVoicePage()).rejects.toThrow('redirect')
  expect(redirect).toHaveBeenCalledWith('/dashboard/ai-audio?mode=voiceover')
})
