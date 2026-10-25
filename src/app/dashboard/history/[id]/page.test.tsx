import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const authenticatedFrom = vi.fn()
const serviceFrom = vi.fn()
const cloneEq = vi.fn()
const cloneIn = vi.fn()
const createSignedUrls = vi.fn()
const notFound = vi.fn()
let displayProps: Record<string, unknown> | null = null

function query(result: unknown, hooks: { eq?: typeof cloneEq; in?: typeof cloneIn } = {}) {
  const value = Promise.resolve(result)
  const builder: Record<string, unknown> = {
    select: vi.fn(() => builder),
    eq: vi.fn((...args: unknown[]) => {
      hooks.eq?.(...args)
      return builder
    }),
    in: vi.fn((...args: unknown[]) => {
      hooks.in?.(...args)
      return builder
    }),
    not: vi.fn(() => builder),
    order: vi.fn(() => builder),
    single: vi.fn(async () => result),
    then: value.then.bind(value),
  }
  return builder
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER_ID } } })) },
    from: (...args: unknown[]) => authenticatedFrom(...args),
  })),
  createServiceClient: vi.fn(async () => ({
    from: (...args: unknown[]) => serviceFrom(...args),
    storage: { from: vi.fn((bucket: string) => ({ createSignedUrl: vi.fn(), createSignedUrls: (paths: string[], ttl: number) => createSignedUrls(bucket, paths, ttl) })) },
  })),
}))

vi.mock('@/components/history/FinalContentVersionedDisplay', () => ({
  FinalContentVersionedDisplay: (props: Record<string, unknown>) => {
    displayProps = props
    return <div data-testid="final-content" />
  },
}))

vi.mock('next/navigation', () => ({ redirect: vi.fn(), notFound: (...args: unknown[]) => notFound(...args) }))

import HistoryDetailPage from './page'

describe('history detail pictures (ENG-588 step 2)', () => {
  const ORIGIN = 'https://proj.supabase.co'
  const pub = (bucket: string, path: string) => `${ORIGIN}/storage/v1/object/public/${bucket}/${path}`
  const OWN_SLIDE = pub('A47', 'CarouselVariants/run-1/v-1/slide-1.png')
  const OTHER_SLIDE = pub('A47', 'CarouselVariants/run-9/v-1/slide-1.png')
  const BODY_PICTURE = pub('hero-images', 'run-1/body-1.png')
  let runRow: unknown

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
    displayProps = null
    createSignedUrls.mockReset()
    createSignedUrls.mockImplementation(async (bucket: string, paths: string[]) => ({
      data: paths.map((path) => ({ path, signedUrl: `${ORIGIN}/storage/v1/object/sign/${bucket}/${path}?token=a.b.c`, error: null })),
      error: null,
    }))
    notFound.mockReset()
    notFound.mockImplementation(() => {
      throw new Error('NEXT_NOT_FOUND')
    })
    runRow = { id: 'run-1', publisher_id: USER_ID, created_at: '2026-08-18T00:00:00.000Z', news: {}, lens_versions: {}, format_specs: {} }
    authenticatedFrom.mockReset()
    serviceFrom.mockReset()
    authenticatedFrom.mockImplementation((table: string) => {
      if (table === 'runs') return query(runRow ? { data: runRow, error: null } : { data: null, error: { code: 'PGRST116' } })
      if (table === 'artifacts') return query({ data: [] })
      if (table === 'content_outputs') {
        return query({ data: [{
          id: 'output-1', version_number: 1, is_current: true,
          content: { body: `Intro\n\n![Picture](${BODY_PICTURE})`, caption: OWN_SLIDE },
          generated_image_urls: [OWN_SLIDE, OTHER_SLIDE],
        }] })
      }
      throw new Error(`Unexpected authenticated table: ${table}`)
    })
  })

  afterEach(() => vi.unstubAllEnvs())

  it('hands the screen signed links for this run only, after the owner check', async () => {
    render(await HistoryDetailPage({ params: Promise.resolve({ id: 'run-1' }) }))
    const [version] = displayProps?.versions as Array<{ generated_image_urls: string[]; content: { body: string; caption: string } }>
    expect(version.generated_image_urls[0]).toBe(`${ORIGIN}/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-1.png?token=a.b.c`)
    // Another run's object is never signed here, whatever field it sits in.
    expect(version.generated_image_urls[1]).toBe(OTHER_SLIDE)
    expect(version.content.body).toContain(`${ORIGIN}/storage/v1/object/sign/hero-images/run-1/body-1.png?token=a.b.c`)
    // Only picture fields and the article body are read; other text keeps the stored string.
    expect(version.content.caption).toBe(OWN_SLIDE)
    expect(createSignedUrls).toHaveBeenCalledWith('A47', ['CarouselVariants/run-1/v-1/slide-1.png'], 3600)
  })

  it("signs nothing for a run the viewer does not own", async () => {
    runRow = null
    await expect(HistoryDetailPage({ params: Promise.resolve({ id: 'run-1' }) })).rejects.toThrow('NEXT_NOT_FOUND')
    expect(createSignedUrls).not.toHaveBeenCalled()
    expect(displayProps).toBeNull()
  })
})

describe('history detail clone authorization', () => {
  beforeEach(() => {
    displayProps = null
    authenticatedFrom.mockReset()
    serviceFrom.mockReset()
    cloneEq.mockClear()
    cloneIn.mockClear()

    authenticatedFrom.mockImplementation((table: string) => {
      if (table === 'runs') {
        return query({
          data: {
            id: 'run-1', publisher_id: USER_ID, created_at: '2026-08-18T00:00:00.000Z',
            news: {}, lens_versions: {}, format_specs: {}, selected_angle_index: 0,
            selected_style_index: 0,
          },
          error: null,
        })
      }
      if (table === 'artifacts') return query({ data: [] })
      if (table === 'content_outputs') {
        return query({ data: [{
          id: 'output-1', version_number: 1, is_current: true, content: { body: 'Story' },
          audio_file: { voice_id: 'clone:provider-secret', guest_voice_id: 'Female 1' },
        }] })
      }
      if (table === 'cloned_voices') return query({ data: [] }, { eq: cloneEq })
      throw new Error(`Unexpected authenticated table: ${table}`)
    })

    serviceFrom.mockImplementation((table: string) => {
      if (table === 'cloned_voices') {
        return query({ data: [{ name: 'Maya', dashscope_voice_id: 'provider-secret' }] }, {
          eq: cloneEq,
          in: cloneIn,
        })
      }
      throw new Error(`Unexpected service table: ${table}`)
    })
  })

  it('reads raw clone coordinates only through the service client with the authenticated owner boundary', async () => {
    render(await HistoryDetailPage({ params: Promise.resolve({ id: 'run-1' }) }))
    expect(screen.getByTestId('final-content')).toBeInTheDocument()

    expect(authenticatedFrom).not.toHaveBeenCalledWith('cloned_voices')
    expect(serviceFrom).toHaveBeenCalledWith('cloned_voices')
    expect(cloneEq).toHaveBeenCalledWith('publisher_id', USER_ID)
    expect(cloneIn).toHaveBeenCalledWith('dashscope_voice_id', ['provider-secret'])
    expect(JSON.stringify(displayProps)).not.toContain('provider-secret')
    expect(displayProps?.versions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        audio_file: expect.objectContaining({ voice_id: 'Cloned (Maya)', guest_voice_id: 'Female 1' }),
      }),
    ]))
  })
})
