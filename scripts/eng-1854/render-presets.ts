/**
 * ENG-1854 — render every ready-made reel template on a local clip (and a photo), to look at.
 * usage: npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/eng-1854/render-presets.ts <clip.mp4> <photo.jpg> <out-dir>
 */
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function main() {
  const [clipPath, photoPath, outDir] = process.argv.slice(2)
  mkdirSync(outDir, { recursive: true })
  const { reelTemplatePresets } = await import('@/lib/clip-reel/reel-template-presets')
  const { renderKitReelSequence } = await import('@/lib/clip-reel/kit-reel-sequence')
  const { probeMedia } = await import('@/lib/clip-reel/compose-seventy-thirty')
  const { ensureVideoKitFonts } = await import('@/lib/clip-reel/video-kit-fonts')
  ensureVideoKitFonts()
  const probe = await probeMedia(clipPath)
  const width = probe.width ?? 1080
  const height = probe.height ?? 1920
  const seconds = Math.min(15, probe.durationSeconds ?? 10)
  const words = 'Floods closed the north road overnight and crews are clearing it now officials say the road reopens tomorrow morning'
    .split(' ').map((text, i) => ({ text, start: 0.2 + i * 0.6, end: 0.2 + i * 0.6 + 0.5 })).filter((w) => w.end < seconds)
  const colours = { accent: '#c8462b', ground: '#f4efe6', ink: '#1f1d1a' }
  for (const preset of reelTemplatePresets()) {
    const t0 = Date.now()
    const result = await renderKitReelSequence({
      kit: preset.kit, format: 'reel', colours,
      text: { headline: 'Floods close the north road for a second night', speakerName: 'Amina Yusuf', speakerRole: 'Roads minister', handle: '@torchlight', brandName: 'Torchlight', sourceCredit: 'Video: Reuters' },
      logo: readFileSync('public/a47-logo.png'), still: null,
      clips: [{ path: clipPath, startSeconds: 0, endSeconds: seconds, clean: { x: 0, y: 0, width, height }, focus: { x: width / 2, y: height * 0.4 }, hasAudio: probe.hasAudio }],
      clipShape: { width, height }, words, photos: [{ image: readFileSync(photoPath), seconds: 2.5 }],
      subtitleColours: { groundHex: colours.ground, accentHex: colours.accent, inkHex: colours.ink },
      trackSubject: async () => null,
      outPath: join(outDir, `${preset.id}.mp4`), workDir: mkdtempSync(join(tmpdir(), 'eng1854-')), timeoutMs: () => 300_000,
    })
    console.log(preset.id, `${Date.now() - t0}ms`, result.sections.map((s) => `${s.page}:${s.from}-${s.to}`).join(' '))
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
