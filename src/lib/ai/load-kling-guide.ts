import fs from 'fs'
import path from 'path'

let guideCache: string | null = null

/** Load the distilled Kling prompt guide (docs/kling-prompt-guide.md) — mirrors loadSeedanceGuide. */
export function loadKlingGuide(): string {
  if (!guideCache) {
    const guidePath = path.join(process.cwd(), 'docs', 'kling-prompt-guide.md')
    try {
      guideCache = fs.readFileSync(guidePath, 'utf-8')
    } catch {
      throw new Error('Kling prompt guide not found. Ensure docs/kling-prompt-guide.md exists.')
    }
  }
  return guideCache
}
