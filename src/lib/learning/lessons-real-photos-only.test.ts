import { describe, expect, it } from 'vitest'

import {
  inferLessonRealPhotosOnly,
  readLessonRow,
  realPhotosOnlyLessons,
} from './lessons'

/**
 * ENG-981 — A47 social posts' active lessons on production (1 Oct), word for word. The ones that
 * demand real photos only must switch the photo-only rule on; the ones that only PREFER photos, allow
 * artwork, or limit themselves to some carousels must not.
 */
const A47_PHOTO_ONLY = [
  'Lead every carousel slide with authentic documentary photography as the dominant visual; eliminate illustrations, icons, infographics, charts, and colored text blocks; use minimal headlines and',
  'Every carousel slide must include a real photograph as the visual layer. Slides without photos fail the format. Source or commission photos for all slides, not just Slide 1. Maintain photo-only visual system across all carousel slides. Reject any slides containing illustrations. Graphics. Or non-photographic elements.',
  'All carousel slides must use authentic news photography only; reject any illustrated, vector, or AI-generated image treatments regardless of fallback logic.',
  'Match reference carousel structure: use portrait photo-led layouts with dark imagery and yellow highlights, not restaurant listicles or illustrated graphics.',
  'Use cinematic photography as primary visual content in carousels; minimize text overlay and avoid illustrated cards.',
]

const A47_NOT_PHOTO_ONLY = [
  // Allows artwork.
  'Use only real photography or artwork as dominant visuals; remove all icons, charts, graphs, cards, and illustrated infographics. Match premium editorial style: large image-led layouts, bold',
  // Limited to recommendation carousels.
  'Use only real photographs of authors and actual book cover images; never substitute with illustrations or icons in recommendation carousels.',
  // Preferences, not bans.
  'Lead with full-frame documentary photography as primary visual; minimize infographics, icons, and text blocks; use restrained graphic elements only to support images.',
  'Ensure every carousel slide follows the Modular List structure with alternating large real-photo treatment and consistent image/text module pairs.',
  'Prioritize visual hierarchy with minimal text overlays; ensure each carousel card leads with high-quality cinematic imagery matching the reference aesthetic.',
  'Ensure all carousel slides feature strong full-bleed photography; minimize black space and balance text overlay to match Photo Editorial reference style.',
  'Verify all carousel images match Archive Editorial reference standards, including required archival photography and vintage visual treatment before generation.',
  'Prioritize archival black-and-white photography as the dominant visual element; minimize text overlay and use light backgrounds to match reference layout.',
  'Prioritize full-bleed photography as the dominant visual element; limit text blocks to captions and minimal overlays.',
  'Use full-bleed photo-first layout with minimal text overlay; rotate image assets across all outputs; never repeat the same image within a single generation.',
  'Ensure visual composition and image treatment precisely match the reference style guide before generating carousel content.',
  'Ensure image treatment, cropping, and visual composition precisely match the reference design layout before generating carousel content.',
  // One slide only.
  'Slide 1 must include a real appearance photo. Slide 2 must not use product or box visuals.',
  'Follow the established design template structure exactly on every carousel: match slide layout, typography, spacing, visual hierarchy, and all graphic elements to the reference style guide before generating content. Match the exact design format specified in the task before generating content.',
  'Match the casual, conversational tone of brand voice guidelines; avoid corporate formality and jargon.',
  'Ensure all graphics match the established style reference guide before generating carousel content.',
]

describe('inferLessonRealPhotosOnly (ENG-981)', () => {
  it.each(A47_PHOTO_ONLY)('flags a lesson demanding real photos only: %s', (text) => {
    expect(inferLessonRealPhotosOnly(text)).toBe(true)
  })

  it.each(A47_NOT_PHOTO_ONLY)('does not flag: %s', (text) => {
    expect(inferLessonRealPhotosOnly(text)).toBe(false)
  })

  it.each([
    'No illustrations.',
    'Real photos only, please.',
    'Never use AI-generated images on the slides.',
    'Use real photos instead of illustrations.',
    'Illustrations are not allowed.',
    'No AI images.',
    'No AI art on the slides.',
    'Replace illustrations with real photos.',
    'Use photos, not stock vectors.',
    // Review round 3 — whole-deck demands that name the slide, not which photos.
    'Use real photos only in all carousel slides.',
    'Use authentic photography only in every slide.',
    'Use only real photos in the carousel.',
    'Every slide must use a real photo with the headline overlaid.',
    'Use photography only, with bold headlines.',
    'No illustrations, even if no photo is available.',
    'Never paint illustrations, even when a photo is missing.',
    "Reviewer's correction: \"no drawings, only real photos\"",
  ])('flags the plain forms: %s', (text) => {
    expect(inferLessonRealPhotosOnly(text)).toBe(true)
  })

  it.each([
    // A ban on SOME pictures, a limit, a scope, an allowance, a positioning note.
    'Avoid AI-generated images of real people.',
    'Use at most two illustrations per carousel.',
    'For stories about Malaysian companies: no illustrations.',
    'Real photos or illustrations are both fine.',
    'Illustrations are fine when no photo exists.',
    'Do not crop the illustration on the cover.',
    'Remove the text over the illustration.',
    'Use more photos.',
    'Not only photos: mix in charts.',
    'No hashtags or emojis in the caption.',
    'No AI-generated text in captions.',
    'Never use AI-generated wording.',
    // Review round 1 — a non-picture element, a prefix, or the opposite ask.
    'Avoid cartoonish fonts.',
    'No vector logos on slides.',
    'Drop the vector icons.',
    'Ban clip-art icons.',
    'No artwork credit lines on slides.',
    'Avoid illustrated text effects.',
    'No illustrated borders around the photo.',
    'Remove the headline text overlapping the artwork.',
    'Replace photos with illustrations when no photo exists.',
    'Credit the photographer only in the caption.',
    'Name only the photographer, never the agency.',
    'Only credit photographers by name.',
    'Every slide must include a photo credit.',
    'Each slide should have a photo caption.',
    'Only one photo per slide.',
    'Cover slide: real photo only.',
    'Use photo-only covers.',
    'Avoid illustrated covers.',
    'No illustrated cover.',
    'Thai images are not allowed without a source.',
    'Bank on illustrations for explainers.',
    // Review round 2 — which photos, a way out, overlays and backgrounds, a non-picture graphic.
    'Only use photos from credible news agencies.',
    'Only use photos that clearly show the named person.',
    'Only use photos of the actual company executives mentioned.',
    'Use photos only from licensed sources.',
    'Use high-quality photos only, never blurry ones.',
    'Use real photos only where available; otherwise keep the brand illustration style.',
    'Avoid AI-generated images when a real photo is available.',
    'Avoid illustrations unless the story has no photo.',
    'Avoid illustrations if a photo exists.',
    'Avoid AI images unless no photo exists.',
    'Use real photos rather than stock illustrations whenever possible.',
    'Avoid illustrations, except for explainers.',
    "Don't draw arrows or illustrations over the photos.",
    'Never add drawings on top of photos.',
    'No artwork overlays on photos.',
    'Avoid illustrated backgrounds behind text.',
    'Remove illustrated infographics.',
    'Avoid illustrated charts.',
    'No illustrated portraits of real people.',
    // Staging mirror (Saqib) — a text-only client: photos are what it bans.
    'Match carousel title to slide content exactly; use only typography without photographs or logos; never invent URLs—only use provided contact information.',
    'Every slide must have no photographs.',
  ])('does not flag: %s', (text) => {
    expect(inferLessonRealPhotosOnly(text)).toBe(false)
  })
})

describe('the flag on a loaded lesson (ENG-981)', () => {
  it('is always read from the words, whatever the row stores', () => {
    const text = 'All carousel slides must use authentic news photography only.'
    expect(readLessonRow({ id: 'a', rule_text: text, check_spec: { bans: [] } })?.lesson.realPhotosOnly).toBe(true)
    expect(readLessonRow({ id: 'b', rule_text: text, check_spec: null })?.lesson.realPhotosOnly).toBe(true)
    expect(readLessonRow({ id: 'c', rule_text: 'Keep it short.', check_spec: { bans: [], real_photos_only: true } })?.lesson.realPhotosOnly).toBe(false)
  })

  it('picks the photo-only lessons about the pictures out of a workspace, in order', () => {
    const lessons = ['Keep it short.', ...A47_PHOTO_ONLY.slice(0, 2), A47_NOT_PHOTO_ONLY[0]]
      .map((text, i) => readLessonRow({ id: `l${i}`, rule_text: text, check_spec: { bans: [] } })!.lesson)
    expect(realPhotosOnlyLessons(lessons).map((lesson) => lesson.id)).toEqual(['l1', 'l2'])
    // A lesson tagged for the caption only never switches on the picture rule.
    const caption = readLessonRow({ id: 'cap', rule_text: 'No illustrations credited in the caption text.', targets: ['caption'], check_spec: { bans: [] } })!.lesson
    expect(realPhotosOnlyLessons([{ ...caption, realPhotosOnly: true }])).toEqual([])
  })
})
