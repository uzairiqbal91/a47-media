import { describe, expect, it } from 'vitest'
import { ORGANIZATION, SITE_DESCRIPTION, SITE_TITLE, jsonLdHtml } from '../site'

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
})
