import { describe, expect, it } from 'vitest'
import { selectGoogleFontFiles, type GoogleFontsFile } from '../google-font-files'

const file = (path: string): GoogleFontsFile => ({
  name: path.split('/').at(-1)!, path, download_url: `https://example.com/${path}`, type: 'file',
})

describe('selectGoogleFontFiles', () => {
  it('prefers real static faces over a variable font so requested weights stay deterministic', () => {
    const selected = selectGoogleFontFiles(
      [file('ofl/example/Example[wght].ttf')],
      [file('ofl/example/static/Example-Regular.ttf'), file('ofl/example/static/Example-Bold.ttf')],
    )
    expect(selected.map((entry) => entry.name)).toEqual(['Example-Regular.ttf', 'Example-Bold.ttf'])
  })

  it('retains the variable face only when no static directory is available', () => {
    expect(selectGoogleFontFiles([file('ofl/example/Example[wght].ttf')])).toHaveLength(1)
  })
})
