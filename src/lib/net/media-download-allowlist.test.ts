import { afterEach, describe, expect, it } from 'vitest'

import { isAllowedMediaDownloadUrl } from './media-download-allowlist'

const PROJECT = 'https://proj.supabase.co'
const ORIGINAL_TOS = {
  TOS_BUCKET: process.env.TOS_BUCKET,
  TOS_ENDPOINT: process.env.TOS_ENDPOINT,
  TOS_REGION: process.env.TOS_REGION,
}

describe('isAllowedMediaDownloadUrl', () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    delete process.env.SUPABASE_URL
    for (const [key, value] of Object.entries(ORIGINAL_TOS)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('allows this project’s public and signed storage URLs', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = PROJECT
    expect(isAllowedMediaDownloadUrl(`${PROJECT}/storage/v1/object/public/ai-generated-images/u/a.png`)).toBe(true)
    expect(isAllowedMediaDownloadUrl(`${PROJECT}/storage/v1/object/sign/ai-voice/u/a.wav?token=signed`)).toBe(true)
  })

  it('allows a second configured Supabase URL when it differs', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = PROJECT
    process.env.SUPABASE_URL = 'https://other.supabase.co'
    expect(isAllowedMediaDownloadUrl('https://other.supabase.co/storage/v1/object/public/a.png')).toBe(true)
  })

  it('allows the TOS host from the bucket and endpoint settings, including fallbacks', () => {
    delete process.env.TOS_BUCKET
    delete process.env.TOS_ENDPOINT
    const stored = 'https://a47-ai-videos.tos-ap-southeast-1.bytepluses.com/publisher/row.mp4'
    expect(isAllowedMediaDownloadUrl(stored)).toBe(true)
    expect(isAllowedMediaDownloadUrl('https://other-bucket.tos-ap-southeast-1.bytepluses.com/publisher/row.mp4')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://a47-ai-videos.tos-ap-southeast-1.bytepluses.com.evil.test/publisher/row.mp4')).toBe(false)
    expect(isAllowedMediaDownloadUrl('http://a47-ai-videos.tos-ap-southeast-1.bytepluses.com/publisher/row.mp4')).toBe(false)

    process.env.TOS_BUCKET = 'custom-bucket'
    process.env.TOS_ENDPOINT = 'tos.example.net'
    expect(isAllowedMediaDownloadUrl('https://custom-bucket.tos.example.net/publisher/row.mp4')).toBe(true)
    expect(isAllowedMediaDownloadUrl(stored)).toBe(false)
  })

  it('allows the CDNs completed videos are still served from', () => {
    expect(isAllowedMediaDownloadUrl('https://ark-acg.tos-ap-southeast-1.volces.com/clip.mp4')).toBe(true)
    expect(isAllowedMediaDownloadUrl('https://v3b.fal.media/files/clip.mp4')).toBe(true)
    expect(isAllowedMediaDownloadUrl('https://dashscope-463f.oss-accelerate.aliyuncs.com/clip.mp4')).toBe(true)
    expect(isAllowedMediaDownloadUrl('https://v15-kling-fdl.klingai.com/out.mp4')).toBe(true)
  })

  it('rejects other projects, plain http, metadata, and non-media hosts', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = PROJECT
    expect(isAllowedMediaDownloadUrl('https://evil.supabase.co/storage/v1/object/public/a.png')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://proj.supabase.co.evil.test/a.png')).toBe(false)
    expect(isAllowedMediaDownloadUrl('http://proj.supabase.co/storage/v1/object/public/a.png')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://example.com/x.png')).toBe(false)
    expect(isAllowedMediaDownloadUrl('http://169.254.169.254/')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://169.254.169.254/latest/meta-data/')).toBe(false)
    expect(isAllowedMediaDownloadUrl('file:///etc/passwd')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://user:pass@proj.supabase.co/a.png')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://proj.supabase.co:444/a.png')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://klingai.com.evil.test/out.mp4')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://generativelanguage.googleapis.com/v1beta/files/x:download?key=secret')).toBe(false)
  })

  it('does not allow a Supabase host when the env URL is missing or not https', () => {
    expect(isAllowedMediaDownloadUrl(`${PROJECT}/storage/v1/object/public/a.png`)).toBe(false)
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
    expect(isAllowedMediaDownloadUrl('http://127.0.0.1:54321/storage/v1/object/public/a.png')).toBe(false)
    expect(isAllowedMediaDownloadUrl('https://127.0.0.1/storage/v1/object/public/a.png')).toBe(false)
  })
})
