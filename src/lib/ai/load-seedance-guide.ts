import fs from 'fs'
import path from 'path'

const guideCache: Record<string, string> = {}

export function loadSeedanceGuide(version: '1.5' | '2.0' | '2.5' = '1.5'): string {
  if (!guideCache[version]) {
    const fileName = version === '2.0' || version === '2.5'
      ? 'seedance-2.0-prompt-guide.md'
      : 'seedance-1.5-pro-prompt-guide.md'
    const guidePath = path.join(process.cwd(), 'docs', fileName)
    try {
      guideCache[version] = fs.readFileSync(guidePath, 'utf-8')
    } catch {
      throw new Error(
        `Seedance prompt guide not found. Ensure docs/${fileName} exists.`
      )
    }
  }
  return guideCache[version]
}
