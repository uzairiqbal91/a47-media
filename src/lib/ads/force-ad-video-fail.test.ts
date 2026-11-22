import { describe, expect, it } from 'vitest'
import {
  AD_VIDEO_FORCE_COPYRIGHT_MESSAGE,
  adVideoForceFailEnabled,
  forceAdVideoHeaders,
  forceAdWorkspaceFromHeaders,
  productLinkRequestsAdVideoFail,
  stripAdVideoForceFailQuery,
} from '@/lib/ads/force-ad-video-fail'

const WS = '22222222-2222-4222-8222-222222222222'
const LINK = `https://shop.example/shoe?color=red&a47_force_fail=audio-copyright`

describe('ad video force fail', () => {
  it('strips the proof query and keeps the rest of the link', () => {
    expect(stripAdVideoForceFailQuery(LINK)).toBe('https://shop.example/shoe?color=red')
    expect(stripAdVideoForceFailQuery('https://shop.example/shoe?a47_force_fail=audio-copyright')).toBe('https://shop.example/shoe')
    expect(productLinkRequestsAdVideoFail(LINK)).toBe(true)
    expect(productLinkRequestsAdVideoFail('https://shop.example/shoe')).toBe(false)
  })

  it('is off in production even when the switch is on', () => {
    expect(adVideoForceFailEnabled({ A47_FORCE_AD_VIDEO_FAIL: '1', VERCEL_ENV: 'production' })).toBe(false)
    expect(adVideoForceFailEnabled({ A47_FORCE_AD_VIDEO_FAIL: '1', VERCEL_ENV: 'preview' })).toBe(true)
    expect(adVideoForceFailEnabled({ A47_FORCE_AD_VIDEO_FAIL: '1' })).toBe(true)
    expect(adVideoForceFailEnabled({ VERCEL_ENV: 'preview' })).toBe(false)
  })

  it('sends the workspace header only when the switch is on', () => {
    const on = { A47_FORCE_AD_VIDEO_FAIL: '1', VERCEL_ENV: 'preview' }
    const headers = forceAdVideoHeaders(WS, on)
    expect(headers?.['x-a47-force-ad-video-fail']).toBe('audio-copyright')
    expect(forceAdWorkspaceFromHeaders(new Headers(headers), on)).toBe(WS)
    expect(forceAdVideoHeaders(WS, { A47_FORCE_AD_VIDEO_FAIL: '1', VERCEL_ENV: 'production' })).toBeUndefined()
    expect(forceAdWorkspaceFromHeaders(new Headers(headers), { A47_FORCE_AD_VIDEO_FAIL: '1', VERCEL_ENV: 'production' })).toBeNull()
  })

  it('uses the copyright sentence the real failure path already understands', () => {
    expect(AD_VIDEO_FORCE_COPYRIGHT_MESSAGE).toBe('output audio may be related to copyright restrictions')
  })
})
