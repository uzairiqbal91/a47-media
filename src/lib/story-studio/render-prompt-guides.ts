import fs from 'node:fs'
import path from 'node:path'

// Per-model prompt guides used to optimize a shot's motion prompt at render.
// Read from the AI prompt-assets directory at runtime, cached.
// Keyed by API model id. `wan2.7-i2v` (continuous first+last) maps to the Wan
// guide; unknown ids throw → the optimizer falls back to the raw prompt.
const GUIDE_FILES: Record<string, string> = {
  'seedance-2-0': 'seedance-2.0-prompt-guide.md',
  'wan2.7-r2v': 'wan-2.7-prompt-guide.md',
  'wan2.7-i2v': 'wan-2.7-prompt-guide.md',
  // 1.1 reuses the 1.0 guide — identical request shape, no separate 1.1 guide.
  'happyhorse-1.1-r2v': 'happyhorse-1.0-prompt-guide.md',
  'happyhorse-1.0-r2v': 'happyhorse-1.0-prompt-guide.md',
}

const cache: Record<string, string> = {}

export function loadRenderGuide(model: string): string {
  if (!cache[model]) {
    const file = GUIDE_FILES[model]
    if (!file) throw new Error(`No prompt guide for model ${model}`)
    cache[model] = fs.readFileSync(path.join(process.cwd(), 'src', 'lib', 'ai', 'prompt-assets', file), 'utf-8')
  }
  return cache[model]
}
