/**
 * SSRF allowlist tests — added with the Kling entries (ENG-205 U5).
 *
 * Kling's entries are suffixes, not pinned hostnames: live completions serve from a numbered
 * pool (v15-kling-fdl.klingai.com observed) that appears in none of Kling's doc examples, so a
 * literal entry would have shipped a silent failure. These tests pin the pool coverage AND the
 * boundary — suffix matching must not decay into substring matching.
 */
import { describe, it, expect } from 'vitest'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'

describe('isAllowedVideoUrl — Kling (ENG-205 U5)', () => {
  it('accepts the observed numbered-pool host and plausible siblings', () => {
    expect(isAllowedVideoUrl('https://v15-kling-fdl.klingai.com/bs2/upload/out.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://v16-kling-fdl.klingai.com/bs2/upload/out.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://p2-kling.klingai.com/sample.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://s15-kling.klingai.com/sample.mp4')).toBe(true)
  })

  it('accepts the second Kling-operated domain seen on input assets', () => {
    expect(isAllowedVideoUrl('https://v4-kling.kechuangai.com/sample.mp4')).toBe(true)
  })

  it('rejects lookalike hosts — suffix matching must not become substring matching', () => {
    expect(isAllowedVideoUrl('https://klingai.com.evil.test/out.mp4')).toBe(false)
    expect(isAllowedVideoUrl('https://notklingai.com/out.mp4')).toBe(false)
    expect(isAllowedVideoUrl('https://evil-klingai.com/out.mp4')).toBe(false)
    expect(isAllowedVideoUrl('https://kechuangai.com.evil.test/out.mp4')).toBe(false)
  })

  it('rejects garbage and non-URLs', () => {
    expect(isAllowedVideoUrl('not a url')).toBe(false)
    expect(isAllowedVideoUrl('')).toBe(false)
  })

  it('still accepts every pre-Kling provider host', () => {
    expect(isAllowedVideoUrl('https://sample.tos-ap-southeast-1.volces.com/video.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://ark-content-generation-ap-southeast-1.bytepluses.com/v.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://dashscope-463f.oss-accelerate.aliyuncs.com/v.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://files2.heygen.ai/v.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://generativelanguage.googleapis.com/v1beta/files/x:download')).toBe(true)
  })
})
