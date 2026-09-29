import fs from 'fs'
import path from 'path'

const guideCache: Record<string, string> = {}

export function loadSeedanceGuide(version: '1.5' | '2.0' | '2.5' = '1.5'): string {
  if (!guideCache[version]) {
    // 2.5 is a different prompt surface (Context7 / BytePlus 2607689, 28 Sep 2026):
    // 30s, integer timestamps, multi-view and audio references. Do not serve the 2.0 file.
    const fileName = version === '2.5'
      ? 'seedance-2.5-prompt-guide.md'
      : version === '2.0'
        ? 'seedance-2.0-prompt-guide.md'
        : 'seedance-1.5-pro-prompt-guide.md'
    const guidePath = path.join(process.cwd(), 'src', 'lib', 'ai', 'prompt-assets', fileName)
    try {
      guideCache[version] = fs.readFileSync(guidePath, 'utf-8')
    } catch {
      throw new Error(
        `Seedance prompt guide not found. Ensure src/lib/ai/prompt-assets/${fileName} exists.`
      )
    }
  }
  return guideCache[version]
}
