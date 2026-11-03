/**
 * ENG-1852 — turn a reel reader result (scripts/eng-1851/read-reels.ts output) into a template and
 * render it on a local clip, to look at.
 * usage: npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/eng-1852/render-template.ts <read.json> <clip.mp4> <out.mp4> [kit-out.json] [photo.jpg ...]
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function main() {
  const [readPath, clipPath, outPath, kitOut, ...photoPaths] = process.argv.slice(2)
  const { kitFromTemplateRead } = await import('@/lib/clip-reel/reel-template-kit')
  const { renderKitReelSequence } = await import('@/lib/clip-reel/kit-reel-sequence')
  const { probeMedia } = await import('@/lib/clip-reel/compose-seventy-thirty')
  const { ensureVideoKitFonts } = await import('@/lib/clip-reel/video-kit-fonts')
  ensureVideoKitFonts()
  const res = JSON.parse(readFileSync(readPath, 'utf8'))
  if (!res.ok) throw new Error(res.error)
  const read = kitFromTemplateRead(res.read)
  // ENG-1853 — try another landscape fit: WIDE_FIT=crop_follow|boxed_blur|boxed_page|headline_card
  const kit = process.env.WIDE_FIT ? { ...read, wideFit: process.env.WIDE_FIT as typeof read.wideFit } : read
  if (kitOut) writeFileSync(kitOut, JSON.stringify(kit, null, 1))
  const probe = await probeMedia(clipPath)
  const width = probe.width ?? 1080
  const height = probe.height ?? 1920
  const seconds = Math.min(20, probe.durationSeconds ?? 10)
  const words = 'Floods closed the north road overnight and crews are clearing it now officials say the road reopens tomorrow morning'
    .split(' ').map((text, i) => ({ text, start: 0.2 + i * 0.45, end: 0.2 + i * 0.45 + 0.4 })).filter((w) => w.end < seconds)
  const colours = { accent: '#c8462b', ground: '#f4efe6', ink: '#1f1d1a' }
  const t0 = Date.now()
  const result = await renderKitReelSequence({
    kit,
    format: 'reel',
    colours,
    text: { headline: 'Floods close the north road', speakerName: 'Amina Yusuf', speakerRole: 'Roads minister', handle: '@torchlight', brandName: 'Torchlight' },
    logo: readFileSync('public/a47-logo.png'),
    still: null,
    clips: [{ path: clipPath, startSeconds: 0, endSeconds: seconds, clean: { x: 0, y: 0, width, height }, focus: { x: width / 2, y: height * 0.4 }, hasAudio: probe.hasAudio }],
    clipShape: { width, height },
    words,
    photos: photoPaths.map((path) => ({ image: readFileSync(path), seconds: 3 })),
    subtitleColours: { groundHex: colours.ground, accentHex: colours.accent, inkHex: colours.ink },
    outPath,
    workDir: mkdtempSync(join(tmpdir(), 'eng1852-')),
    timeoutMs: () => 300_000,
  })
  console.log(JSON.stringify({ ms: Date.now() - t0, seconds: result.seconds, sections: result.sections, warnings: result.warnings, madeByUs: kit.sequence?.madeByUs }))
}

main().catch((e) => { console.error(e); process.exit(1) })
