import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { config } from 'dotenv'
import { z } from 'zod'

import { callOpenRouter, parseAIResponse } from '../src/lib/ai/openrouter'
import {
  carouselStyleProfileSchema,
  resolveCarouselSlideTextSlots,
} from '../src/lib/content/carousel-style-profile'
import { carouselWordCount } from '../src/lib/content/carousel-copy-fit'
import { parseCarouselEvalCorpus } from '../src/lib/content/eval/carousel-eval-schema'

config({ path: path.resolve(process.cwd(), '.env.local') })

const copySchema = z.object({
  slides: z.array(z.object({
    headline: z.string().min(1).max(140),
    highlight_phrase: z.string().max(80).default(''),
    body: z.string().max(300).default(''),
  })),
  caption: z.string().max(2200).default(''),
})

const systemPrompt =
  'You write factual Instagram news carousels for publishers. Adapt the copy density and slide purpose to the supplied ordered visual reference contract. Do not invent facts. Return only valid JSON.'

async function main(): Promise<void> {
  const corpusPath = path.resolve(
    process.cwd(),
    process.argv.find((arg) => arg.startsWith('--corpus='))?.slice('--corpus='.length) ??
      'tests/fixtures/carousel-eval/pilot.json',
  )
  const capturesRoot = path.resolve(
    process.cwd(),
    process.argv.find((arg) => arg.startsWith('--captures='))?.slice('--captures='.length) ??
      'test-output/carousel-eval/captures',
  )
  const corpus = parseCarouselEvalCorpus(JSON.parse(await readFile(corpusPath, 'utf8')))
  const results: Array<Record<string, unknown>> = []

  for (const account of corpus.accounts) {
    if (account.selectedStyle.status !== 'available') continue
    const accountRoot = path.join(capturesRoot, account.id)
    const profile = carouselStyleProfileSchema.parse(
      JSON.parse(await readFile(path.join(accountRoot, 'style-profile.json'), 'utf8')),
    )
    const article = account.cases[0]
    const positions = profile.referenceSequence.map((item) => {
      const archetype = profile.slideArchetypes.find((candidate) => candidate.id === item.archetypeId)
      if (!archetype) throw new Error(`${account.id}: missing archetype ${item.archetypeId}`)
      const slots = resolveCarouselSlideTextSlots(profile, {
        position: item.position,
        kind: item.position === 1 ? 'cover' : 'news',
        styleArchetypeId: item.archetypeId,
        styleArchetypeRole: archetype.role,
      })
      return {
        position: item.position,
        archetypeId: item.archetypeId,
        role: archetype?.role,
        mediaMode: archetype?.mediaMode,
        textAlign: archetype?.textAlign,
        capacitySource: slots.source,
        headlinePresence: slots.headline.presence,
        headlineWords: {
          observed: slots.headline.observedWords,
          min: slots.headline.minWords,
          max: slots.headline.maxWords,
        },
        bodyPresence: slots.body.presence,
        bodyWords: {
          observed: slots.body.observedWords,
          min: slots.body.minWords,
          max: slots.body.maxWords,
        },
      }
    })
    const prompt = `
Write exactly ${profile.referenceCount} slides for @${account.instagramHandle}.

ARTICLE
Title: ${article.articleTitle}
Facts: ${article.articleSummary}

ORDERED REFERENCE CONTRACT
${JSON.stringify(positions, null, 2)}

Return:
{"slides":[{"headline":"...","highlight_phrase":"exact substring of headline or empty","body":"..."}],"caption":"..."}

Rules:
- Exactly ${profile.referenceCount} slides in the supplied order.
- Slide 1 hooks the story. Later slides must advance it; do not repeat the same heading.
- Use only supplied facts. It is acceptable to use a short transition or takeaway, but not a new claim.
- For cover roles, use a concise headline and a body under 18 words.
- For screenshot_card roles, explain a concrete programme detail.
- For close_cta roles, summarize the practical next step without inventing a URL.
- When headlinePresence is forbidden, return an empty headline and highlight_phrase.
- When bodyPresence is forbidden, return an empty body.
- Do not invent filler for optional slots.
- highlight_phrase must occur verbatim in headline and carry the key emphasis, or be empty.
- No markdown and no emoji.
`.trim()
    const raw = await callOpenRouter(systemPrompt, prompt, {
      temperature: 0.35,
      maxTokens: Math.max(4096, profile.referenceCount * 500),
      responseFormat: { type: 'json_object' },
    })
    const parsed = copySchema.parse(parseAIResponse(raw))
    if (parsed.slides.length !== profile.referenceCount) {
      throw new Error(
        `${account.id}: expected ${profile.referenceCount} slides, received ${parsed.slides.length}`,
      )
    }
    parsed.slides.forEach((slide, index) => {
      const contract = positions[index]
      const headlineWords = carouselWordCount(slide.headline)
      const bodyWords = carouselWordCount(slide.body)
      if (
        (contract.headlinePresence === 'forbidden' && headlineWords > 0) ||
        (contract.headlinePresence === 'required' && headlineWords === 0) ||
        (headlineWords > 0 && (
          headlineWords < contract.headlineWords.min ||
          headlineWords > contract.headlineWords.max
        ))
      ) {
        throw new Error(
          `${account.id} slide ${index + 1}: headline ${headlineWords} words is outside ` +
          `${contract.headlineWords.min}-${contract.headlineWords.max}`,
        )
      }
      if (
        (contract.bodyPresence === 'forbidden' && bodyWords > 0) ||
        (contract.bodyPresence === 'required' && bodyWords === 0) ||
        (bodyWords > 0 && (bodyWords < contract.bodyWords.min || bodyWords > contract.bodyWords.max))
      ) {
        throw new Error(
          `${account.id} slide ${index + 1}: body ${bodyWords} words is outside ` +
          `${contract.bodyWords.min}-${contract.bodyWords.max}`,
        )
      }
    })
    parsed.slides.forEach((slide, index) => {
      if (
        slide.highlight_phrase &&
        !slide.headline.toLocaleLowerCase().includes(slide.highlight_phrase.toLocaleLowerCase())
      ) {
        parsed.slides[index] = { ...slide, highlight_phrase: '' }
      }
    })
    await writeFile(
      path.join(accountRoot, 'copy.json'),
      JSON.stringify({ accountId: account.id, generatedAt: new Date().toISOString(), ...parsed }, null, 2),
    )
    results.push({ accountId: account.id, slides: parsed.slides.length })
    console.log(`${account.id}: ${parsed.slides.length} grounded slides`)
  }
  console.log(JSON.stringify({ results }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
