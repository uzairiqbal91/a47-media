import fs from 'node:fs'
import path from 'node:path'
import type { StoryRenderModel } from './model-routing'

// Per-model prompt guides used to optimize a shot's motion prompt at render.
// Read from docs/ at runtime (same pattern as load-seedance-guide), cached.
const GUIDE_FILES: Record<StoryRenderModel, string> = {
  'seedance-2-0': 'seedance-2.0-prompt-guide.md',
  'wan2.7-r2v': 'wan-2.7-prompt-guide.md',
  'happyhorse-1.0-r2v': 'happyhorse-1.0-prompt-guide.md',
}

const cache: Partial<Record<StoryRenderModel, string>> = {}

export function loadRenderGuide(model: StoryRenderModel): string {
  if (!cache[model]) {
    const file = GUIDE_FILES[model]
    if (!file) throw new Error(`No prompt guide for model ${model}`)
    cache[model] = fs.readFileSync(path.join(process.cwd(), 'docs', file), 'utf-8')
  }
  return cache[model]!
}
