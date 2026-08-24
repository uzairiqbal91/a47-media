import fs from 'fs'
import path from 'path'

let guideCache: string | null = null

/** Load the distilled Kling prompt guide stored beside the owning AI code. */
export function loadKlingGuide(): string {
  if (!guideCache) {
    const guidePath = path.join(process.cwd(), 'src', 'lib', 'ai', 'prompt-assets', 'kling-prompt-guide.md')
    try {
      guideCache = fs.readFileSync(guidePath, 'utf-8')
    } catch {
      throw new Error('Kling prompt guide not found. Ensure src/lib/ai/prompt-assets/kling-prompt-guide.md exists.')
    }
  }
  return guideCache
}
