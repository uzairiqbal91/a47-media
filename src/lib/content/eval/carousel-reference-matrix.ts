import { z } from 'zod'

import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

const sourceSchema = z.object({
  name: z.string().trim().min(1),
  url: z.string().url(),
})

const slideSchema = z.object({
  position: z.number().int().positive(),
  kind: z.enum(['cover', 'news', 'receipt', 'decode', 'close']),
  eyebrow: z.string().trim().optional(),
  dateLabel: z.string().trim().optional(),
  headline: z.string().trim().min(1),
  highlightPhrase: z.string().trim().optional(),
  body: z.string().trim().optional(),
  attribution: z.string().trim().optional(),
  sourceLine: z.string().trim().optional(),
  contentImageUrl: z.string().url().optional(),
})

const referenceSourceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('workspace_selected') }),
  z.object({ type: z.literal('asset_ids'), assetIds: z.array(z.string().uuid()).min(1) }),
  z.object({ type: z.literal('urls'), urls: z.array(z.string().url()).min(1) }),
  z.object({ type: z.literal('none') }),
])

export const carouselReferenceMatrixSchema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1),
  workspaceId: z.string().uuid(),
  news: z.object({
    title: z.string().trim().min(1),
    publishedAt: z.string().datetime({ offset: true }),
    articleSnapshot: z.string().trim().min(1),
    sources: z.array(sourceSchema).min(1),
    selectedAngle: z.string().trim().min(1),
    storyboardSnapshot: z.string().trim().min(1),
  }),
  slides: z.array(slideSchema).min(2).max(20),
  probePositions: z.array(z.number().int().positive()).min(1).default([1, 2]),
  cases: z.array(z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    label: z.string().trim().min(1),
    category: z.enum(['same_brand', 'external_profile', 'control']),
    profile: z.string().trim().optional(),
    references: referenceSourceSchema,
  })).min(1),
}).superRefine((value, context) => {
  const positions = new Set(value.slides.map((slide) => slide.position))
  for (const position of value.probePositions) {
    if (!positions.has(position)) {
      context.addIssue({
        code: 'custom',
        path: ['probePositions'],
        message: `Probe position ${position} has no matching slide`,
      })
    }
  }
  if (new Set(value.cases.map((entry) => entry.id)).size !== value.cases.length) {
    context.addIssue({ code: 'custom', path: ['cases'], message: 'Case IDs must be unique' })
  }
})

export type CarouselReferenceMatrix = z.infer<typeof carouselReferenceMatrixSchema>
export type CarouselReferenceCase = CarouselReferenceMatrix['cases'][number]

export function matrixSlideToRenderSlide(
  slide: CarouselReferenceMatrix['slides'][number],
): CarouselRenderSlide {
  return {
    ...slide,
    resolvedImageUrl: slide.contentImageUrl,
    asset: slide.contentImageUrl
      ? { assetType: 'real_photo', reasonCode: 'operator_source_primary_image', sourceUrl: slide.contentImageUrl }
      : { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
  }
}

export function visibleCopyFields(slide: CarouselRenderSlide): Record<string, string> {
  return Object.fromEntries([
    ['dateBadge', slide.dateLabel],
    ['eyebrow', slide.eyebrow],
    ['headline', slide.headline],
    ['highlightedPhrase', slide.highlightPhrase],
    ['body', slide.body],
    ['attribution', slide.attribution],
    ['sourceFooter', slide.sourceLine],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]?.trim())))
}

export function normalizeAuditText(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\p{L}\p{N}%$€£¥'’-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokens(value: string): string[] {
  return normalizeAuditText(value).split(' ').filter(Boolean)
}

export interface CarouselCopyAuditField {
  expected: string
  detected: boolean
  tokenCoverage: number
  missingTokens: string[]
  numberTokensPreserved: boolean
}

export interface CarouselCopyAuditResult {
  status: 'pass' | 'mismatch' | 'ocr_unavailable'
  detectedText: string
  overallTokenCoverage: number
  fields: Record<string, CarouselCopyAuditField>
  unexpectedTokens: string[]
}

export function compareCarouselOcrCopy(
  expectedFields: Record<string, string>,
  detectedText: string | null | undefined,
): CarouselCopyAuditResult {
  if (!detectedText?.trim()) {
    return {
      status: 'ocr_unavailable', detectedText: '', overallTokenCoverage: 0,
      fields: {}, unexpectedTokens: [],
    }
  }
  const detectedNormalized = normalizeAuditText(detectedText)
  const detectedTokens = tokens(detectedText)
  const detectedSet = new Set(detectedTokens)
  const expectedTokens = Object.values(expectedFields).flatMap(tokens)
  const expectedSet = new Set(expectedTokens)
  const fields = Object.fromEntries(Object.entries(expectedFields).map(([key, expected]) => {
    const fieldTokens = tokens(expected)
    const missingTokens = fieldTokens.filter((token) => !detectedSet.has(token))
    const numeric = fieldTokens.filter((token) => /\d/.test(token))
    return [key, {
      expected,
      detected: detectedNormalized.includes(normalizeAuditText(expected)),
      tokenCoverage: fieldTokens.length > 0
        ? (fieldTokens.length - missingTokens.length) / fieldTokens.length
        : 1,
      missingTokens: Array.from(new Set(missingTokens)),
      numberTokensPreserved: numeric.every((token) => detectedSet.has(token)),
    } satisfies CarouselCopyAuditField]
  }))
  const matched = expectedTokens.filter((token) => detectedSet.has(token)).length
  const overallTokenCoverage = expectedTokens.length > 0 ? matched / expectedTokens.length : 1
  const unexpectedTokens = Array.from(new Set(
    detectedTokens.filter((token) => token.length > 2 && !expectedSet.has(token)),
  )).slice(0, 50)
  const exactEnough = Object.values(fields).every(
    (field) => field.numberTokensPreserved && (field.detected || field.tokenCoverage >= 0.94),
  )
  return {
    status: exactEnough ? 'pass' : 'mismatch',
    detectedText,
    overallTokenCoverage,
    fields,
    unexpectedTokens,
  }
}

export function assertReferenceVariableIsolation(matrix: CarouselReferenceMatrix): {
  frozenFingerprint: string
  caseCount: number
} {
  const frozen = JSON.stringify({
    workspaceId: matrix.workspaceId,
    news: matrix.news,
    slides: matrix.slides,
    probePositions: matrix.probePositions,
  })
  let hash = 2166136261
  for (let index = 0; index < frozen.length; index++) {
    hash ^= frozen.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return { frozenFingerprint: (hash >>> 0).toString(16).padStart(8, '0'), caseCount: matrix.cases.length }
}
