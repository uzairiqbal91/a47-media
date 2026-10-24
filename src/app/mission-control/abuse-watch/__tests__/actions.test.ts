import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: null as { id: string; email: string; email_confirmed_at: string | null } | null,
  insert: vi.fn(),
  row: null as Record<string, unknown> | null,
  createSignedUrl: vi.fn(),
  from: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
  })),
  createServiceClient: vi.fn(async () => ({
    from: mocks.from,
    storage: { from: () => ({ createSignedUrl: mocks.createSignedUrl }) },
  })),
}))

import { abuseWatchPlayLink, tagAbuseWatchAccount } from '../actions'

const ACCOUNT = '11111111-2222-4333-8444-555555555555'
const GENERATION = '66666666-7777-4888-9999-000000000000'
const CONFIRMED = '2026-01-01T00:00:00Z'

function tagForm(status = 'suspected', note = 'burner domain, 9 videos in 40 min') {
  const form = new FormData()
  form.set('publisherId', ACCOUNT)
  form.set('status', status)
  form.set('note', note)
  return form
}

describe('Abuse watch actions (ENG-1412)', () => {
  beforeEach(() => {
    mocks.user = { id: 'ken-id', email: 'ken@a47.ae', email_confirmed_at: CONFIRMED }
    mocks.insert.mockReset().mockResolvedValue({ error: null })
    mocks.createSignedUrl.mockReset().mockResolvedValue({ data: { signedUrl: 'https://signed.example/v.mp4?token=t' }, error: null })
    mocks.row = { video_url: 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/v1.mp4' }
    mocks.from.mockReset().mockImplementation((table: string) => {
      if (table === 'abuse_watch_tags') return { insert: mocks.insert }
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mocks.row, error: null }) }) }) }
    })
  })

  it('records a tag as the signed-in reviewer and touches nothing else', async () => {
    await expect(tagAbuseWatchAccount(tagForm())).resolves.toEqual({ ok: true })
    expect(mocks.insert).toHaveBeenCalledWith({
      publisher_id: ACCOUNT,
      status: 'suspected',
      note: 'burner domain, 9 videos in 40 min',
      tagged_by: 'ken-id',
    })
    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual(['abuse_watch_tags'])
  })

  it('refuses staff who are not on the list, customers, unconfirmed copies and signed-out visitors', async () => {
    for (const user of [
      { id: 's', email: 'a.zorays@a47.ae', email_confirmed_at: CONFIRMED },
      { id: 'c', email: 'someone@gmail.com', email_confirmed_at: CONFIRMED },
      { id: 'u', email: 'ken@a47.ae', email_confirmed_at: null },
      null,
    ]) {
      mocks.user = user
      await expect(tagAbuseWatchAccount(tagForm())).resolves.toMatchObject({ ok: false })
      await expect(abuseWatchPlayLink('video', GENERATION)).resolves.toMatchObject({ ok: false })
    }
    expect(mocks.from).not.toHaveBeenCalled()
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
  })

  it('rejects an unknown tag status or a malformed account id', async () => {
    await expect(tagAbuseWatchAccount(tagForm('banned'))).resolves.toMatchObject({ ok: false })
    const bad = tagForm()
    bad.set('publisherId', 'not-a-uuid')
    await expect(tagAbuseWatchAccount(bad)).resolves.toMatchObject({ ok: false })
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('gives a 10-minute private link to the stored video', async () => {
    await expect(abuseWatchPlayLink('video', GENERATION)).resolves.toEqual({
      ok: true,
      url: 'https://signed.example/v.mp4?token=t',
      kind: 'video',
    })
    expect(mocks.createSignedUrl).toHaveBeenCalledWith('u1/v1.mp4', 600)
  })

  it('does not sign anything for a video with no file in our storage', async () => {
    mocks.row = { video_url: 'https://fal.media/files/v1.mp4' }
    await expect(abuseWatchPlayLink('video', GENERATION)).resolves.toMatchObject({ ok: false })
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
  })
})
