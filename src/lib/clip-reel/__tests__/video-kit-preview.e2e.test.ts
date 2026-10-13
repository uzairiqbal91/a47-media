// @vitest-environment node
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { renderVideoKitPreview } from '../video-kit-preview'
import { VIDEO_PRESET_IDS, videoPreset } from '../video-kit-presets'

const OUT = process.env.VIDEO_KIT_PREVIEW_OUT
describe.skipIf(!OUT)('video style previews (drawn for a look, not asserted pixel by pixel)', () => {
  it('draws every preset in a brand\'s colours', async () => {
    for (const id of VIDEO_PRESET_IDS) {
      const url = await renderVideoKitPreview(videoPreset(id), { colors: { accentHex: '#c8161d', groundHex: '#111111', inkHex: '#ffffff' } as never, fontSource: 'template_default', logo: null, logoSource: 'none' }, 'Torchlight 10')
      expect(url.startsWith('data:image/jpeg;base64,')).toBe(true)
      writeFileSync(join(OUT!, `${id}.jpg`), Buffer.from(url.split(',')[1], 'base64'))
    }
  }, 60_000)
})
