import { describe, expect, it } from 'vitest'
import { distillPassivePreference, parseDistilled } from './distill'

describe('parseDistilled', () => {
  it('keeps a preference line', () => {
    expect(
      parseDistilled(
        '{"keep":true,"rule_text":"Default to LinkedIn carousel.","signature":"default_format_linkedin","drop_reason":""}',
      ),
    ).toEqual({
      keep: true,
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      drop_reason: '',
    })
  })

  it('drops facts, URLs, and keep:false', () => {
    expect(parseDistilled('{"keep":false,"rule_text":"","signature":"","drop_reason":"fact"}')).toMatchObject({
      keep: false,
      drop_reason: 'fact',
    })
    expect(
      parseDistilled(
        '{"keep":true,"rule_text":"Cite https://example.com","signature":"cite_source","drop_reason":""}',
      ),
    ).toMatchObject({ keep: false, drop_reason: 'url' })
  })

  it('fails closed on garbage', () => {
    expect(parseDistilled('not json')).toMatchObject({ keep: false, drop_reason: 'unparseable' })
  })
})

describe('distillPassivePreference', () => {
  it('drops an empty window without calling a model', async () => {
    await expect(distillPassivePreference([], [])).resolves.toMatchObject({
      keep: false,
      drop_reason: 'empty',
    })
  })
})
