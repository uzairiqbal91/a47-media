/**
 * ENG-2442 / ENG-2443 (ENG-2441 phases 0–1) — runs the picture steps on the fixed test set of five real carousels
 * and checks each slide against what a picture editor (Asad) would show.
 *
 *   npx tsx --env-file=.env.local scripts/carousel-picture-eval.ts [--story <id>] [--json]
 *
 * Phase 1 runs the picture brief only. One small Gemini Flash call per story, through OpenRouter.
 * Exit code 1 when any slide misses its expectation.
 */
import testSet from '../src/lib/content/__tests__/fixtures/carousel-picture-test-set.json'
import { planCarouselPictureBriefs, type PictureBrief } from '../src/lib/content/carousel-picture-brief'
import { checkPictureBrief, type PictureBriefExpectation } from '../src/lib/content/carousel-picture-eval'

interface TestStory {
  id: string
  label: string
  articleTitle: string
  sources: { title: string | null; url: string | null }[]
  slides: { position: number; headline: string; body: string; expect: PictureBriefExpectation }[]
}

const args = process.argv.slice(2)
const only = args.includes('--story') ? args[args.indexOf('--story') + 1] : undefined
const asJson = args.includes('--json')

async function main() {
  if (args.includes('--story') && (!only || only.startsWith('--'))) throw new Error('usage: --story <id> (see the ids in carousel-picture-test-set.json)')
  const stories = (testSet as TestStory[]).filter((story) => !only || story.id === only)
  if (stories.length === 0) throw new Error(`no story "${only}" in the test set`)
  const results = await Promise.all(stories.map(async (story) => {
    const result = await planCarouselPictureBriefs({ articleTitle: story.articleTitle, slides: story.slides, sources: story.sources })
    const byPosition = new Map<number, PictureBrief>(result.briefs.map((brief) => [brief.position, brief]))
    const slides = story.slides.map((slide) => {
      const brief = byPosition.get(slide.position)
      return { position: slide.position, headline: slide.headline, brief, misses: checkPictureBrief(brief, slide.expect), asad: slide.expect.asad }
    })
    return { story: story.id, label: story.label, status: result.status, error: result.error, slides }
  }))

  if (asJson) console.log(JSON.stringify(results, null, 2))
  else {
    for (const story of results) {
      console.log(`\n=== ${story.label} — brief ${story.status}${story.error ? ` (${story.error})` : ''}`)
      for (const slide of story.slides) {
        const brief = slide.brief
        const mark = slide.misses.length === 0 ? 'PASS' : 'MISS'
        console.log(`${mark} ${slide.position}. ${slide.headline || '(no headline)'}`)
        if (brief) {
          const who = brief.people.length > 0 ? ` [${brief.people.join(', ')}]` : ''
          const when = brief.occasion ? ` · occasion: ${brief.occasion}${brief.occasionRequired ? ' (required)' : ' (preferred)'}` : ''
          console.log(`     ${brief.kind}: ${brief.subject || '—'}${who}${when}${brief.repeatOf ? ` · REPEATS slide ${brief.repeatOf}` : ''}`)
          if (brief.queries.length > 0) console.log(`     search: ${brief.queries.join(' | ')}`)
        }
        if (slide.asad) console.log(`     Asad: ${slide.asad}`)
        for (const miss of slide.misses) console.log(`     ✗ ${miss}`)
      }
    }
  }
  const total = results.reduce((n, story) => n + story.slides.length, 0)
  const passed = results.reduce((n, story) => n + story.slides.filter((slide) => slide.misses.length === 0).length, 0)
  // stderr under --json, so the JSON on stdout stays parseable.
  ;(asJson ? console.error : console.log)(`\n${passed} of ${total} slides match the test set`)
  process.exitCode = passed === total ? 0 : 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
