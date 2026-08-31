import { describe, expect, it } from 'vitest'
import { assertDreamQuality, distillDreamPreference, distillPassivePreference, parseDistilled } from './distill'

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

describe('assertDreamQuality', () => {
  it('keeps a specific production recipe', () => {
    expect(
      assertDreamQuality({
        keep: true,
        rule_text: 'Default to LinkedIn carousel format.',
        signature: 'default_format_linkedin',
        drop_reason: '',
      }).keep,
    ).toBe(true)
  })

  it('drops thin, personal, and vague lines', () => {
    expect(
      assertDreamQuality({
        keep: true,
        rule_text: 'Use UK spelling.',
        signature: 'spelling_uk',
        drop_reason: '',
      }).drop_reason,
    ).toBe('too_thin')
    expect(
      assertDreamQuality({
        keep: true,
        rule_text: 'Remember that this desk likes ice cream a lot.',
        signature: 'ice_cream',
        drop_reason: '',
      }).drop_reason,
    ).toBe('personal')
    expect(
      assertDreamQuality({
        keep: true,
        rule_text: 'Make it punchier.',
        signature: 'punchier',
        drop_reason: '',
      }).drop_reason,
    ).toBe('vague')
  })
})

describe('distillDreamPreference', () => {
  it('drops an empty window without calling a model', async () => {
    await expect(distillDreamPreference([], [])).resolves.toMatchObject({
      keep: false,
      drop_reason: 'empty',
    })
  })
})
