/**
 * ENG-1851 — run the reel reader on local example reels and print what it learned.
 * usage: npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/eng-1851/read-reels.ts <out-dir> <reel.mp4>...
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { config } from 'dotenv'
config({ path: '.env.local' })

async function main() {
  const [outDir, ...videos] = process.argv.slice(2)
  mkdirSync(outDir, { recursive: true })
  const { readReelTemplate } = await import('@/lib/clip-reel/reel-template-reader')
  for (const video of videos) {
    let promptTokens = 0
    let outTokens = 0
    const t0 = Date.now()
    const res = await readReelTemplate(video, {}, (c) => { promptTokens += c.usage?.promptTokens ?? 0; outTokens += c.usage?.completionTokens ?? 0 })
    const name = basename(video, '.mp4')
    writeFileSync(join(outDir, `${name}.json`), JSON.stringify(res, null, 1))
    if (!res.ok) { console.log(name, 'FAILED', res.error); continue }
    const r = res.read
    console.log(`${name} ${Math.round((Date.now() - t0) / 1000)}s in=${promptTokens} out=${outTokens} shots=${r.shots.length} avg=${r.pace.averageShotSeconds}s title=${r.pace.titleSeconds}s end=${r.pace.endCardSeconds}s subtitlesOnBox=${r.subtitles?.onBox} wide=${r.wideFit.fit}`)
    for (const s of r.screens) console.log(`   ${s.id} ${s.kind.padEnd(8)} shots=${s.shots.length} bg=${s.background.kind}${s.background.colour ? ' ' + s.background.colour : ''} text=${s.text.map((t) => `${t.role}${t.measured ? '' : '?'}`).join(',')}`)
    console.log('   opening:', r.pace.opening.map((o) => `${o.kind} ${o.seconds}s`).join(' → ') || '(none)')
    console.log('   left out:', r.leftOut.join(' | '))
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
