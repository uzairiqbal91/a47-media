import fs from 'fs'
import path from 'path'

let cachedGuide: string | undefined = undefined // undefined sentinel (empty string is valid)

export function loadSeedanceGuide(): string {
  if (cachedGuide === undefined) {
    const guidePath = path.join(process.cwd(), 'docs', 'seedance-1.5-pro-prompt-guide.md')
    try {
      cachedGuide = fs.readFileSync(guidePath, 'utf-8')
    } catch {
      throw new Error(
        'Seedance prompt guide not found. Ensure docs/seedance-1.5-pro-prompt-guide.md exists.'
      )
    }
  }
  return cachedGuide
}
