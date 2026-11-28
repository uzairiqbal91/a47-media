import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { libraryCheckUrl } from '@/lib/mcp/b2c-media-links'
import {
  adResultUrl,
  automationLinkOrigin,
  automationPageUrl,
  makesLabel,
  outputFromBody,
  postResultUrl,
  quoteAdAutomation,
  readAutomationOutput,
  resolveAdPage,
  resultUrlFor,
  sameAdFields,
} from '@/lib/automation/output-type'

const WS = '22222222-2222-4222-8222-222222222222'
const AUTO = '99999999-9999-4999-8999-999999999999'
const DRAFT = '88888888-8888-4888-8888-888888888888'
const GEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PRODUCT = 'https://shop.example/shoe'

const previousAppUrl = process.env.NEXT_PUBLIC_APP_URL
const previousVercelEnv = process.env.VERCEL_ENV
const previousVercelUrl = process.env.VERCEL_URL

afterEach(() => {
  if (previousAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
  else process.env.NEXT_PUBLIC_APP_URL = previousAppUrl
  if (previousVercelEnv === undefined) delete process.env.VERCEL_ENV
  else process.env.VERCEL_ENV = previousVercelEnv
  if (previousVercelUrl === undefined) delete process.env.VERCEL_URL
  else process.env.VERCEL_URL = previousVercelUrl
})

describe('automation output type', () => {
  it('treats a row from before the column as a post', () => {
    expect(readAutomationOutput({}).type).toBe('post')
    expect(readAutomationOutput({ output_type: null }).type).toBe('post')
    expect(readAutomationOutput({ output_type: 'post' }).type).toBe('post')
    expect(readAutomationOutput({
      output_type: 'ad',
      ad_product_url: PRODUCT,
      confirmed_run_cents: 450,
    })).toMatchObject({ type: 'ad', productUrl: PRODUCT, confirmedRunCents: 450 })
  })

  it('keeps post as the database default', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/staging/20261113_01_automation_output_type.sql'),
      'utf8',
    )
    expect(sql).toContain("DEFAULT 'post'")
    expect(sql).toContain('Do not apply on production')
  })

  it('rejects a bad output, a private link, the image template, and a short length', () => {
    expect(outputFromBody({ output_type: 'reel' })).toMatchObject({ ok: false })
    expect(outputFromBody({ output_type: 'ad' })).toMatchObject({
      ok: true,
      output: { type: 'ad', productUrl: '' },
    })
    expect(outputFromBody({ output_type: 'ad', product_url: 'http://localhost/shoe' })).toMatchObject({
      ok: false,
    })
    expect(outputFromBody({ output_type: 'ad', product_url: PRODUCT, template: 'image' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('video'),
    })
    expect(outputFromBody({ output_type: 'ad', product_url: PRODUCT, duration_sec: 3 })).toMatchObject({
      ok: false,
    })
    const post = outputFromBody({ output_type: 'post' })
    expect(post).toEqual({ ok: true, output: { type: 'post' }, changed: false })
    const ad = outputFromBody({ output_type: 'ad', product_url: PRODUCT })
    expect(ad.ok).toBe(true)
    if (ad.ok) {
      expect(ad.output).toMatchObject({ type: 'ad', template: null, style: null, durationSec: null })
      expect(ad.changed).toBe(true)
    }
  })

  it('leaves a saved ad alone when the update does not mention it', () => {
    const current = readAutomationOutput({
      output_type: 'ad',
      ad_product_url: PRODUCT,
      ad_template: 'reveal',
      confirmed_run_cents: 450,
    })
    expect(outputFromBody({ name: 'Renamed' }, current)).toEqual({ ok: true, output: current, changed: false })
    const next = outputFromBody({ product_url: 'https://shop.example/boot' }, current)
    expect(next.ok).toBe(true)
    if (next.ok) expect(next.changed).toBe(true)
  })

  it('uses a saved product link, then the brand website, and refuses when both are empty', async () => {
    const calls: string[] = []
    const client = (website: string | null, error: unknown = null) => ({
      from: (table: string) => {
        calls.push(table)
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: { website_url: website }, error }),
        }
        return query
      },
    })
    calls.length = 0
    await expect(resolveAdPage(client(null) as never, WS, PRODUCT)).resolves.toEqual({
      ok: true,
      url: PRODUCT,
      fromWebsite: false,
    })
    expect(calls).toEqual([])

    await expect(resolveAdPage(client('https://brand.example/page') as never, WS, '  ')).resolves.toEqual({
      ok: true,
      url: 'https://brand.example/page',
      fromWebsite: true,
    })
    await expect(resolveAdPage(client(null) as never, WS, '')).resolves.toEqual({ ok: false, reason: 'missing' })
    await expect(resolveAdPage(client('http://localhost/shoe') as never, WS, '')).resolves.toEqual({
      ok: false,
      reason: 'missing',
    })
    await expect(resolveAdPage(client(null, { message: 'down' }) as never, WS, '')).resolves.toEqual({
      ok: false,
      reason: 'unread',
    })
  })

  it('quotes one short line, and the category looks cost the same at 15 seconds', () => {
    const base = quoteAdAutomation({})
    const reveal = quoteAdAutomation({ template: 'reveal', style: 'bold-motion', durationSec: 15 })
    const skin = quoteAdAutomation({ template: 'talking-head', style: 'phone-ugc', durationSec: 15 })
    expect(base.ok && reveal.ok && skin.ok).toBe(true)
    if (!base.ok || !reveal.ok || !skin.ok) return
    expect(base.line).toBe(`This ad uses ${base.usageDollars} each run. Say yes to continue.`)
    expect(base.line).not.toContain('\n')
    expect(reveal.usageCents).toBe(base.usageCents)
    expect(skin.usageCents).toBe(base.usageCents)
    expect(base.usageCents).toBeGreaterThan(0)
  })
})

describe('ENG-2158 Reel mode on an ad automation', () => {
  const reelRow = {
    output_type: 'ad',
    ad_product_url: PRODUCT,
    confirmed_run_cents: 450,
    selection_criteria: { instruction: 'Hands only. Sift, pour, whisk.', ad_mode: 'reel' },
  }

  it('reads ad_mode and the instruction from selection_criteria, and anything else is an ad', () => {
    expect(readAutomationOutput(reelRow)).toMatchObject({
      type: 'ad',
      mode: 'reel',
      instruction: 'Hands only. Sift, pour, whisk.',
    })
    expect(readAutomationOutput({ output_type: 'ad', ad_product_url: PRODUCT })).toMatchObject({ mode: 'ad', instruction: null })
    expect(readAutomationOutput({ output_type: 'ad', selection_criteria: { ad_mode: 'story' } })).toMatchObject({ mode: 'ad' })
    expect(readAutomationOutput({ output_type: 'ad', selection_criteria: null })).toMatchObject({ mode: 'ad' })
    expect(readAutomationOutput({ output_type: 'post', selection_criteria: { ad_mode: 'reel' } })).toEqual({ type: 'post' })
  })

  it('parses ad_mode and mode, keeps the saved one when not mentioned, and refuses anything else', () => {
    expect(outputFromBody({ output_type: 'ad', product_url: PRODUCT, ad_mode: 'reel' })).toMatchObject({
      ok: true,
      output: { mode: 'reel' },
    })
    expect(outputFromBody({ output_type: 'ad', product_url: PRODUCT, mode: 'reel' })).toMatchObject({ ok: true, output: { mode: 'reel' } })
    expect(outputFromBody({ output_type: 'ad', product_url: PRODUCT })).toMatchObject({ ok: true, output: { mode: 'ad' } })
    expect(outputFromBody({ output_type: 'ad', product_url: PRODUCT, ad_mode: 'story' })).toEqual({
      ok: false,
      error: 'Ad mode must be ad or reel.',
    })

    const current = readAutomationOutput(reelRow)
    expect(outputFromBody({ name: 'Renamed' }, current)).toEqual({ ok: true, output: current, changed: false })
    // The website edit sends every ad field but never the mode: the Reel stays a Reel, unchanged.
    const websiteEdit = outputFromBody({ output_type: 'ad', product_url: PRODUCT, template: null, duration_sec: null }, current)
    expect(websiteEdit).toMatchObject({ ok: true, changed: false, output: { mode: 'reel', instruction: current.type === 'ad' ? current.instruction : null } })
    // Switching is a change, so it is quoted again before it is saved.
    expect(outputFromBody({ ad_mode: 'ad' }, current)).toMatchObject({ ok: true, changed: true, output: { mode: 'ad' } })
    expect(outputFromBody({ output_type: 'post' }, current)).toEqual({ ok: true, output: { type: 'post' }, changed: true })
  })

  it('counts the mode as an ad field, and a missing mode is an ad', () => {
    const base = { productUrl: PRODUCT, template: null, style: null, durationSec: null }
    expect(sameAdFields(base, { ...base, mode: 'ad' })).toBe(true)
    expect(sameAdFields({ ...base, mode: 'reel' }, { ...base, mode: 'reel' })).toBe(true)
    expect(sameAdFields(base, { ...base, mode: 'reel' })).toBe(false)
  })

  it('says it makes a Reel, ad, post, or story video', () => {
    expect(makesLabel(readAutomationOutput(reelRow))).toBe('Makes a Reel')
    expect(makesLabel(readAutomationOutput({ output_type: 'ad' }))).toBe('Makes an ad')
    expect(makesLabel({ type: 'post' })).toBe('Makes a post')
    expect(makesLabel(readAutomationOutput({ output_type: 'story' }))).toBe('Makes a story video')
  })

  it('quotes a Reel as make_ad plans it: 15 to 20 seconds, and the same price as an ad that long', () => {
    const reel = quoteAdAutomation({ mode: 'reel' })
    const ad = quoteAdAutomation({ durationSec: 15 })
    expect(reel.ok && ad.ok).toBe(true)
    if (!reel.ok || !ad.ok) return
    expect(reel).toMatchObject({ durationSec: 15, noun: 'Reel' })
    expect(reel.line).toBe(`This Reel uses ${reel.usageDollars} each run. Say yes to continue.`)
    expect(reel.usageCents).toBe(ad.usageCents)
    expect(ad.noun).toBe('ad')
    const long = quoteAdAutomation({ mode: 'reel', durationSec: 30 })
    const short = quoteAdAutomation({ mode: 'reel', durationSec: 6 })
    expect(long).toMatchObject({ ok: true, durationSec: 20 })
    expect(short).toMatchObject({ ok: true, durationSec: 15 })
    const ad20 = quoteAdAutomation({ durationSec: 20 })
    if (long.ok && ad20.ok) expect(long.usageCents).toBe(ad20.usageCents)
  })
})

describe('automation links', () => {
  it('builds absolute staging links from the app URL', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://stg.a47media.com'
    expect(automationPageUrl(WS, AUTO)).toBe(
      `https://stg.a47media.com/w/${WS}/automations?automation=${AUTO}`,
    )
    expect(postResultUrl(WS, DRAFT)).toBe(
      `https://stg.a47media.com/w/${WS}/library?piece=${DRAFT}`,
    )
    expect(adResultUrl(GEN)).toBe(`https://stg.a47media.com/dashboard/library?item=${GEN}`)
    const headers = new Headers({ host: 'ignored.example' })
    expect(libraryCheckUrl(headers, GEN)).toBe(`https://ignored.example/dashboard/library?item=${GEN}`)
    expect(resultUrlFor(WS, { type: 'post' }, DRAFT)).toBe(postResultUrl(WS, DRAFT))
    expect(resultUrlFor(WS, {
      type: 'ad',
      productUrl: PRODUCT,
      template: null,
      style: null,
      durationSec: null,
      confirmedRunCents: 450,
      lastResultId: GEN,
    }, null)).toBe(adResultUrl(GEN))
    expect(adResultUrl('not-an-id')).toBeNull()
  })

  it('uses the stable origin for the environment and never a deployment host', () => {
    delete process.env.NEXT_PUBLIC_APP_URL
    process.env.VERCEL_URL = 'a47-newsroom-platform-andre-git-cursor.vercel.app'
    process.env.VERCEL_ENV = 'preview'
    expect(automationLinkOrigin()).toBe('https://stg.a47media.com')
    expect(automationPageUrl(WS, AUTO)).toContain('https://stg.a47media.com/')
    process.env.VERCEL_ENV = 'production'
    expect(automationLinkOrigin()).toBe('https://a47media.com')
    delete process.env.VERCEL_ENV
    expect(automationLinkOrigin()).toBe('http://localhost:3000')
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3001'
    expect(automationLinkOrigin()).toBe('http://localhost:3001')
    process.env.NEXT_PUBLIC_APP_URL = 'https://a47-newsroom-platform-andre.vercel.app'
    process.env.VERCEL_ENV = 'production'
    expect(automationLinkOrigin()).toBe('https://a47media.com')
  })
})
