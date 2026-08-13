import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { normalizeFontFamily, validateFontFile } from '../font-file'

describe('validateFontFile', () => {
  it('reads the real family metadata and content hash from a TTF', async () => {
    const buffer = await readFile(path.join(process.cwd(), 'public/fonts/carousel/BebasNeue-Regular.ttf'))
    const result = validateFontFile(buffer)
    expect(result.familyName).toBe('Bebas Neue')
    expect(result.familyKey).toBe('bebasneue')
    expect(result.extension).toBe('ttf')
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('rejects files that only claim to be fonts', () => {
    expect(() => validateFontFile(Buffer.from('not a font'))).toThrow(/valid TTF or OTF/)
  })

  it('uses the OpenType weight class instead of guessing from the filename', async () => {
    const buffer = await readFile(path.join(process.cwd(), 'public/fonts/carousel/Montserrat-SemiBold.ttf'))
    expect(validateFontFile(buffer).fontWeight).toBe(600)
  })
})

describe('normalizeFontFamily', () => {
  it('matches typography names across spacing and punctuation', () => {
    expect(normalizeFontFamily('Bebas Neue®')).toBe('bebasneue')
  })
})
