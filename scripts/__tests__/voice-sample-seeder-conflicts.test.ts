import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('legacy voice sample seeders', () => {
  it.each([
    ['scripts/seed-ilmu-voice-samples.ts', "provider: 'ilmu'", 'model: ILMU_TTS_MODEL'],
    ['scripts/seed-elevenlabs-voices.ts', "provider: 'elevenlabs'", "model: 'eleven_multilingual_v2'"],
  ])('%s upserts previews with the provider/model/voice composite identity', async (
    path,
    provider,
    model,
  ) => {
    const source = await readFile(resolve(process.cwd(), path), 'utf8')

    expect(source).toContain(provider)
    expect(source).toContain(model)
    expect(source).toContain("onConflict: 'provider,model,voice_id'")
    expect(source).not.toContain("onConflict: 'voice_id'")
  })
})
