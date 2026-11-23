import { describe, expect, it } from 'vitest'
import { ORGANIZATION, SITE_DESCRIPTION, SITE_TITLE, STUDIO_APPLICATION, jsonLdEntityHtml, jsonLdHtml } from '../site'

describe('site SEO constants', () => {
  it('keeps the title and description inside what Google shows', () => {
    expect(SITE_TITLE.length).toBeLessThanOrEqual(60)
    expect(SITE_DESCRIPTION.length).toBeLessThanOrEqual(160)
  })

  it('names the bare "A47" so the brand search resolves to this company', () => {
    expect(ORGANIZATION.alternateName).toContain('A47')
  })

  it('escapes < so a value can never close the script tag', () => {
    const html = jsonLdHtml([{ '@type': 'Thing', name: '</script><b>' }])
    expect(html).not.toContain('<')
    expect(JSON.parse(html)['@graph'][0].name).toBe('</script><b>')
  })

  it('ENG-2298: prints each entity as its own top-level object with name, description and url', () => {
    const org = JSON.parse(jsonLdEntityHtml({ ...ORGANIZATION, description: SITE_DESCRIPTION }))
    expect(org['@context']).toBe('https://schema.org')
    expect(org['@type']).toBe('Organization')
    expect(org.name).toBe('A47 Media')
    expect(org.description).toBe(SITE_DESCRIPTION)
    expect(org.url).toBe('https://a47media.com')
    expect(jsonLdEntityHtml({ '@type': 'Thing', name: '</script>' })).not.toContain('<')
  })

  it('ENG-2298: describes A47 Studio with only the free offer', () => {
    const app = JSON.parse(jsonLdEntityHtml(STUDIO_APPLICATION))
    expect(app['@type']).toBe('SoftwareApplication')
    expect(app.name).toBe('A47 Studio')
    expect(app.description.length).toBeGreaterThan(50)
    expect(app.offers).toMatchObject({ '@type': 'Offer', price: '0', priceCurrency: 'USD' })
    expect(Array.isArray(app.offers)).toBe(false)
  })
})
