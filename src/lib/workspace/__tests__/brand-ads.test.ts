import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { brandAdFilePath, brandImageFilePath, listBrandAds, listBrandImages, readCheck } from '../brand-ads'

const OWNER = '03404dfe-8092-4620-9c09-e025a3d00892'
const BRAND = '7d1e7d6a-5f0a-4b8e-9a51-0c5a1b2c3d4e'
const beats = [{ role: 'hook', startSec: 0, endSec: 2, text: 'Hook' }]
const row = (over: Record<string, unknown> = {}) => ({
  id: 'ad-1', created_at: '2026-11-15T10:00:00Z', publisher_id: OWNER,
  options: { duration: 15 }, storage_path: `${OWNER}/ad-1.mp4`, storage_provider: 'supabase', video_url: 'x', ...over,
})

describe('brandAdFilePath (ENG-2116)', () => {
  it('uses the captioned file when ready, the stored original while captioning', () => {
    expect(brandAdFilePath(row({ options: { adCaptions: { status: 'ready', beats, captionedStoragePath: `${OWNER}/ad-1-captions.mp4` } } }))).toBe(`${OWNER}/ad-1-captions.mp4`)
    expect(brandAdFilePath(row({ options: { adCaptions: { status: 'pending', beats, originalStoragePath: `${OWNER}/ad-1.mp4` } } }))).toBe(`${OWNER}/ad-1.mp4`)
  })

  it('a captioned path outside the maker\'s folder is never signed', () => {
    expect(brandAdFilePath(row({ options: { adCaptions: { status: 'ready', beats, captionedStoragePath: 'someone-else/x.mp4' } } }))).toBeNull()
  })

  it('a plain video uses its stored clip; one not in our storage yet has no file', () => {
    expect(brandAdFilePath(row())).toBe(`${OWNER}/ad-1.mp4`)
    expect(brandAdFilePath(row({ storage_provider: 'tos' }))).toBeNull()
    expect(brandAdFilePath(row({ storage_path: null, video_url: 'https://provider.example/clip.mp4' }))).toBeNull()
  })
})

describe('readCheck (ENG-2116)', () => {
  it('reads check_ad text and the automatic check record', () => {
    expect(readCheck(JSON.stringify({ v: 1, text: 'This ad did not pass.\noffer: x', data: { overall: 'fail' } }))).toEqual({ passed: false, text: 'This ad did not pass.\noffer: x' })
    expect(readCheck({ text: 'This ad passed.', data: { overall: 'pass' } })).toEqual({ passed: true, text: 'This ad passed.' })
  })

  it('ignores anything it cannot read', () => {
    for (const value of [null, 'not json', '{}', { text: '  ' }, 42]) expect(readCheck(value)).toBeNull()
  })
})

describe('listBrandAds (ENG-2116)', () => {
  function db(ads: unknown[], checks: { manual?: unknown[]; auto?: unknown[] } = {}) {
    const calls: Array<[string, string, unknown[]]> = []
    const from = vi.fn((table: string) => {
      const q: Record<string, unknown> = {}
      for (const name of ['select', 'eq', 'in', 'not', 'or', 'order', 'limit']) {
        q[name] = (...args: unknown[]) => { calls.push([table, name, args]); return q }
      }
      const data = table === 'ai_video_generations' ? ads : table === 'check_ad_quotes' ? (checks.manual ?? []) : (checks.auto ?? [])
      q.then = (resolve: (v: unknown) => void) => resolve({ data, error: null })
      return q
    })
    const createSignedUrl = vi.fn(async (path: string, _s: number, opts?: { download?: string }) => ({ data: { signedUrl: `https://signed/${path}${opts?.download ? '?download' : ''}` } }))
    return { client: { from, storage: { from: () => ({ createSignedUrl }) } } as unknown as SupabaseClient, calls }
  }

  it('lists only this brand\'s finished ads, newest first, with play and download links and the check', async () => {
    const { client, calls } = db([row()], { manual: [{ clip_id: 'ad-1', result_text: JSON.stringify({ text: 'This ad passed.', data: { overall: 'pass' } }) }] })
    const ads = await listBrandAds(client, BRAND)
    expect(calls).toContainEqual(['ai_video_generations', 'eq', ['client_workspace_id', BRAND]])
    expect(calls).toContainEqual(['ai_video_generations', 'eq', ['status', 'completed']])
    expect(calls).toContainEqual(['ai_video_generations', 'order', ['created_at', { ascending: false }]])
    expect(ads).toEqual([{
      id: 'ad-1', createdAt: '2026-11-15T10:00:00Z', durationSec: 15,
      playUrl: `https://signed/${OWNER}/ad-1.mp4`, downloadUrl: `https://signed/${OWNER}/ad-1.mp4?download`,
      check: { passed: true, text: 'This ad passed.' },
      captionNote: null, postable: true,
    }])
  })

  it('a staff Reel-mode check on an ad never replaces its ad check (ENG-2222)', async () => {
    const adCheck = { clip_id: 'ad-1', clip_path: `${OWNER}/ad-1.mp4`, result_text: JSON.stringify({ text: 'This ad passed.', data: { overall: 'pass' } }) }
    const reelCheck = { clip_id: 'ad-1', clip_path: `${OWNER}/ad-1.mp4#reel`, result_text: JSON.stringify({ text: 'This Reel did not pass.', data: { overall: 'fail' } }) }
    const [withAdCheck] = await listBrandAds(db([row()], { manual: [adCheck, reelCheck] }).client, BRAND)
    expect(withAdCheck.check).toEqual({ passed: true, text: 'This ad passed.' })
    const [reelOnly] = await listBrandAds(db([row()], { manual: [reelCheck] }).client, BRAND)
    expect(reelOnly.check).toBeNull()
  })

  it('an ad not saved yet has no links', async () => {
    const [ad] = await listBrandAds(db([row({ storage_provider: 'tos' })]).client, BRAND)
    expect(ad).toMatchObject({ playUrl: null, downloadUrl: null, check: null, postable: false })
  })

  it('an ad still being captioned plays its clip with a note and cannot be posted yet', async () => {
    const [ad] = await listBrandAds(db([row({ options: { adCaptions: { status: 'pending', beats, originalStoragePath: `${OWNER}/ad-1.mp4` } } })]).client, BRAND)
    expect(ad).toMatchObject({ captionNote: 'Captions are still being added.', postable: false, playUrl: `https://signed/${OWNER}/ad-1.mp4` })
  })
})

describe('listBrandImages (ENG-2202)', () => {
  function db(images: unknown[]) {
    const calls: Array<[string, string, unknown[]]> = []
    const buckets: string[] = []
    const from = vi.fn((table: string) => {
      const q: Record<string, unknown> = {}
      for (const name of ['select', 'eq', 'is', 'order', 'limit']) {
        q[name] = (...args: unknown[]) => { calls.push([table, name, args]); return q }
      }
      q.then = (resolve: (v: unknown) => void) => resolve({ data: images, error: null })
      return q
    })
    const createSignedUrl = vi.fn(async (path: string, _s: number, opts?: { download?: string }) => ({ data: { signedUrl: `https://signed/${path}${opts?.download ? `?download=${opts.download}` : ''}` } }))
    const storage = { from: (bucket: string) => { buckets.push(bucket); return { createSignedUrl } } }
    return { client: { from, storage } as unknown as SupabaseClient, calls, buckets }
  }
  const image = (over: Record<string, unknown> = {}) => ({
    id: 'img-12345678', created_at: '2026-11-23T10:00:00Z', publisher_id: OWNER, prompt: ' A bottle on a desk ', storage_path: `${OWNER}/img-1.webp`, ...over,
  })

  it('lists only this brand\'s finished, kept pictures, newest first, with view and download links', async () => {
    const { client, calls, buckets } = db([image()])
    const images = await listBrandImages(client, BRAND)
    expect(calls).toContainEqual(['ai_image_generations', 'eq', ['client_workspace_id', BRAND]])
    expect(calls).toContainEqual(['ai_image_generations', 'eq', ['status', 'completed']])
    expect(calls).toContainEqual(['ai_image_generations', 'is', ['deleted_at', null]])
    expect(calls).toContainEqual(['ai_image_generations', 'order', ['created_at', { ascending: false }]])
    expect(buckets).toEqual(['ai-generated-images'])
    expect(images).toEqual([{
      id: 'img-12345678', createdAt: '2026-11-23T10:00:00Z', prompt: 'A bottle on a desk',
      viewUrl: `https://signed/${OWNER}/img-1.webp`, downloadUrl: `https://signed/${OWNER}/img-1.webp?download=picture-img-1234.webp`,
      postable: true,
    }])
  })

  it('never signs a file outside its maker\'s folder', async () => {
    expect(brandImageFilePath({ publisher_id: OWNER, storage_path: 'someone-else/x.png' })).toBeNull()
    expect(brandImageFilePath({ publisher_id: OWNER, storage_path: `${OWNER}/../x.png` })).toBeNull()
    expect(brandImageFilePath({ publisher_id: OWNER, storage_path: null })).toBeNull()
    const [unsaved] = await listBrandImages(db([image({ storage_path: null })]).client, BRAND)
    expect(unsaved).toMatchObject({ viewUrl: null, downloadUrl: null, postable: false })
  })
})
