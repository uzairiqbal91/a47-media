// ============================================
// FORMAT-SPECIFIC TEXT CONTENT TYPE DEFINITIONS
// ============================================

import { z } from 'zod'

// Shared types
export interface GenerationMeta {
  format: string
  word_count?: number
  reading_time?: string
  reading_level?: string
  structural_framework?: string
  character_count?: number
  tweet_count?: number
  total_characters?: number
  section_count?: number
}

export interface QualityChecks {
  word_count_check?: string
  character_limit_check?: string
  reading_level_check?: string
  humanizer_check?: string
  lens_alignment?: string
  storyboard_fidelity?: string
}

// ============================================
// BLOG POST (Long & Short)
// ============================================

export interface BlogPostSection {
  heading: string
  body: string
}

export interface BlogPostContent {
  title: string
  introduction: string
  sections: BlogPostSection[]
  conclusion: string
  meta_description: string
  tags: string[]
}

export interface BlogPostOutput {
  generation_meta: GenerationMeta
  content: BlogPostContent
  quality_checks: QualityChecks
}

// ============================================
// LINKEDIN POST
// ============================================

export interface LinkedInContent {
  hook: string
  body: string
  closing: string
  full_text: string
}

export interface LinkedInPostOutput {
  generation_meta: GenerationMeta
  content: LinkedInContent
  quality_checks: QualityChecks
}

// ============================================
// NEWSLETTER
// ============================================

export interface NewsletterSection {
  heading: string
  body: string
  key_takeaway?: string
}

export interface NewsletterCTA {
  text: string
  button_text: string
}

export interface NewsletterContent {
  subject_line: string
  preview_text: string
  greeting: string
  introduction: string
  sections: NewsletterSection[]
  cta: NewsletterCTA
  sign_off: string
  /** Server-authored canonical provenance; rendered/exported separately from editorial copy. */
  sources_footer?: string
}

export interface NewsletterOutput {
  generation_meta: GenerationMeta
  content: NewsletterContent
  quality_checks: QualityChecks
}

// ============================================
// TWEET THREAD (5, 8, 12)
// ============================================

export type TweetType = 'hook' | 'context' | 'evidence' | 'insight' | 'cta'

export interface Tweet {
  position: number
  text: string
  character_count: number
  tweet_type: TweetType
  has_media_hook: boolean
}

export interface TweetThreadContent {
  thread_hook: string
  tweets: Tweet[]
  /** Server-authored canonical provenance; kept outside 280-character tweet payloads. */
  sources_footer?: string
}

export interface TweetThreadOutput {
  generation_meta: GenerationMeta
  content: TweetThreadContent
  quality_checks: QualityChecks
}

// ============================================
// UNION TYPE + TYPE GUARDS
// ============================================

export type TextFormatOutput =
  | BlogPostOutput
  | LinkedInPostOutput
  | NewsletterOutput
  | TweetThreadOutput

// Type guards
const nonBlankBlogString = z.string().refine((value) => value.trim().length > 0)

const blogPostContentSchema = z.object({
  content: z.object({
    title: nonBlankBlogString,
    introduction: nonBlankBlogString,
    sections: z.array(z.object({
      heading: nonBlankBlogString,
      body: nonBlankBlogString,
    }).passthrough()).min(1),
    conclusion: nonBlankBlogString,
    meta_description: z.string().optional(),
    tags: z.array(z.string()).optional(),
  }).passthrough(),
}).passthrough()

export const blogPostOutputSchema = blogPostContentSchema.extend({
  generation_meta: z.object({
    format: nonBlankBlogString,
  }).passthrough(),
  quality_checks: z.object({}).passthrough(),
}).passthrough()

export function isBlogPostOutput(data: any): data is BlogPostOutput {
  const content = data?.content
  return (
    typeof content?.title === 'string'
    && typeof content?.introduction === 'string'
    && Array.isArray(content.sections)
    && content.sections.every((section: unknown) => (
      Boolean(section)
      && typeof section === 'object'
      && !Array.isArray(section)
      && typeof (section as Record<string, unknown>).heading === 'string'
      && typeof (section as Record<string, unknown>).body === 'string'
    ))
    && typeof content.conclusion === 'string'
    && (content.meta_description === undefined || typeof content.meta_description === 'string')
    && (content.tags === undefined || (
      Array.isArray(content.tags) && content.tags.every((tag: unknown) => typeof tag === 'string')
    ))
  )
}

export function isLinkedInPostOutput(data: any): data is LinkedInPostOutput {
  return (
    data?.content?.hook !== undefined &&
    data?.content?.full_text !== undefined &&
    data?.content?.closing !== undefined
  )
}

export function isNewsletterOutput(data: any): data is NewsletterOutput {
  return (
    data?.content?.subject_line !== undefined &&
    data?.content?.preview_text !== undefined &&
    data?.content?.sections !== undefined &&
    data?.content?.cta !== undefined
  )
}

export function isTweetThreadOutput(data: any): data is TweetThreadOutput {
  return (
    data?.content?.tweets !== undefined &&
    Array.isArray(data.content.tweets) &&
    data.content.tweets.length > 0 &&
    data.content.tweets[0]?.character_count !== undefined
  )
}

export function isStructuredTextContent(data: any): boolean {
  return (
    isBlogPostOutput(data) ||
    isLinkedInPostOutput(data) ||
    isNewsletterOutput(data) ||
    isTweetThreadOutput(data)
  )
}
