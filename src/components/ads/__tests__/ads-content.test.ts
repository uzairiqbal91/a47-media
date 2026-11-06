import { describe, expect, it } from 'vitest'
import { SAMPLE_ADS, STATS, leadContactFields, leadProblem, storeDomain } from '../ads-content'

const good = { email: 'maya@glowco.com', store: 'https://www.GlowCo.com/products/serum', spend: '$10K–$50K', platform: 'Meta' }

describe('storeDomain', () => {
  it('reduces a link to its bare domain', () => {
    expect(storeDomain('https://www.GlowCo.com/products/serum')).toBe('glowco.com')
    expect(storeDomain('glowco.com')).toBe('glowco.com')
    expect(storeDomain('  apps.apple.com/app/budget/id123 ')).toBe('apps.apple.com')
  })
  it('rejects things that are not web addresses', () => {
    expect(storeDomain('')).toBe('')
    expect(storeDomain('my shop')).toBe('')
    expect(storeDomain('glowco')).toBe('')
  })
})

describe('leadProblem', () => {
  it('accepts a complete lead', () => {
    expect(leadProblem(good)).toBeNull()
  })
  it('reports the first missing field in form order', () => {
    expect(leadProblem({ ...good, email: 'nope' })?.field).toBe('email')
    expect(leadProblem({ ...good, store: 'glowco' })?.field).toBe('store')
    expect(leadProblem({ ...good, spend: '' })?.field).toBe('spend')
    expect(leadProblem({ ...good, platform: 'Snapchat' })?.field).toBe('platform')
    expect(leadProblem({ email: '', store: '', spend: '', platform: '' })?.field).toBe('email')
  })
})

describe('leadContactFields', () => {
  it('folds the four answers into the contact form fields', () => {
    const f = leadContactFields(good)
    expect(f.email).toBe('maya@glowco.com')
    expect(f.about).toBe('Free sample ads: glowco.com')
    expect(f.message).toContain('Store or app: https://www.GlowCo.com/products/serum')
    expect(f.message).toContain('Monthly ad spend: $10K–$50K')
    expect(f.message).toContain('Main platform: Meta')
  })
  it('stays inside the contact action’s 4,000-character message cap', () => {
    const f = leadContactFields({ ...good, store: `https://shop.com/${'p'.repeat(200)}` })
    expect(f.message.length).toBeLessThan(4000)
  })
})

describe('page data', () => {
  it('lists nine angles, seven with distinct clips and two still being made', () => {
    expect(SAMPLE_ADS).toHaveLength(9)
    const filmed = SAMPLE_ADS.filter((a) => a.src)
    expect(filmed).toHaveLength(7)
    expect(new Set(filmed.map((a) => a.src)).size).toBe(7)
    for (const ad of filmed) expect(ad.src).toMatch(/^\/sample-reels\/\d{2}-[a-z-]+\.mp4$/)
    for (const ad of SAMPLE_ADS) expect(ad.hook.length).toBeGreaterThan(8)
  })
  it('gives every number a source link', () => {
    for (const s of STATS) expect(s.href).toMatch(/^https:\/\//)
  })
})
