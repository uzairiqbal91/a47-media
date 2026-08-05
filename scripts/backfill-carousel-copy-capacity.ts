import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { createWorker, PSM } from 'tesseract.js'

import { compileCarouselReferenceLayouts } from '../src/lib/content/compile-carousel-reference-layout'
import {
  extractOcrTextComponents,
  referenceCarouselAnalysisSchema,
  type ReferenceCarouselAnalysis,
} from '../src/lib/content/eval/carousel-reference-analysis'
import { carouselStyleProfileSchema } from '../src/lib/content/carousel-style-profile'

const root = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--root='))?.slice('--root='.length) ??
    'test-output/carousel-eval/captures',
)
const selected = process.argv
  .filter((arg) => arg.startsWith('--account='))
  .map((arg) => arg.slice('--account='.length))

type Box = { x: number; y: number; width: number; height: number }
type Component = ReferenceCarouselAnalysis['slides'][number]['components'][number]

function intersectionArea(left: Box, right: Box): number {
  const width = Math.max(
    0,
    Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x),
  )
  const height = Math.max(
    0,
    Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y),
  )
  return width * height
}

function assignmentScore(ocr: Component, semantic: Component): number {
  const intersection = intersectionArea(ocr.box, semantic.box)
  const ocrCoverage = intersection / Math.max(0.000001, ocr.box.width * ocr.box.height)
  const semanticCoverage = intersection / Math.max(
    0.000001,
    semantic.box.width * semantic.box.height,
  )
  return Math.max(ocrCoverage, semanticCoverage)
}

function assignObservedWordCounts(
  existing: Component[],
  ocr: Component[],
): { components: Component[]; assigned: number } {
  const textIndexes = existing.flatMap((component, index) =>
    component.role === 'headline' || component.role === 'body' ? [index] : [],
  )
  const counts = new Map<number, number>()
  for (const candidate of ocr) {
    const best = textIndexes
      .map((index) => ({ index, score: assignmentScore(candidate, existing[index]) }))
      .sort((left, right) => right.score - left.score)[0]
    if (!best || best.score < 0.45) continue
    counts.set(best.index, (counts.get(best.index) ?? 0) + (candidate.wordCount ?? 0))
  }
  return {
    components: existing.map((component, index) => {
      const wordCount = counts.get(index)
      return wordCount && wordCount > 0 ? { ...component, wordCount } : component
    }),
    assigned: counts.size,
  }
}

async function main(): Promise<void> {
  const accounts = selected.length > 0
    ? selected
    : (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
  const worker = await createWorker('eng')
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    preserve_interword_spaces: '1',
  })
  try {
    for (const account of accounts) {
      const accountRoot = path.join(root, account)
      const analysisFile = path.join(accountRoot, 'component-analysis.json')
      const profileFile = path.join(accountRoot, 'style-profile.json')
      let analysisSource: string
      let profileSource: string
      try {
        [analysisSource, profileSource] = await Promise.all([
          readFile(analysisFile, 'utf8'),
          readFile(profileFile, 'utf8'),
        ])
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          console.log(`${account}: skipped because component analysis is unavailable`)
          continue
        }
        throw error
      }
      const analysis = referenceCarouselAnalysisSchema.parse(JSON.parse(analysisSource))
      const profile = carouselStyleProfileSchema.parse(JSON.parse(profileSource))
      let assigned = 0
      const slides = []
      for (const slide of analysis.slides) {
        const file = path.join(
          accountRoot,
          'reference',
          `${slide.position.toString().padStart(2, '0')}.png`,
        )
        const ocr = await extractOcrTextComponents(await readFile(file), worker)
        const result = assignObservedWordCounts(slide.components, ocr)
        assigned += result.assigned
        slides.push({ ...slide, components: result.components })
      }
      const updatedAnalysis = referenceCarouselAnalysisSchema.parse({ ...analysis, slides })
      const updatedProfile = compileCarouselReferenceLayouts(profile, updatedAnalysis)
      await Promise.all([
        writeFile(analysisFile, `${JSON.stringify(updatedAnalysis, null, 2)}\n`),
        writeFile(profileFile, `${JSON.stringify(updatedProfile, null, 2)}\n`),
      ])
      console.log(`${account}: assigned observed word counts to ${assigned} text slots`)
    }
  } finally {
    await worker.terminate()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
