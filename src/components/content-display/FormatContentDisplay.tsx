'use client'

import {
  isBlogPostOutput,
  isLinkedInPostOutput,
  isNewsletterOutput,
  isTweetThreadOutput,
} from '@/types/text-content'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import { AudioScriptDisplay } from './AudioScriptDisplay'
import { PodcastScriptDisplay } from './PodcastScriptDisplay'
import { BlogPostDisplay } from './BlogPostDisplay'
import { LinkedInPostDisplay } from './LinkedInPostDisplay'
import { NewsletterDisplay } from './NewsletterDisplay'
import { TweetThreadDisplay } from './TweetThreadDisplay'
import { RichText } from './RichText'

interface FormatContentDisplayProps {
  content: any
  formatSpecName: string
}

/**
 * Router component that delegates to the correct format-specific renderer.
 * Falls back to GenericTextDisplay for legacy/unknown content shapes.
 */
export function FormatContentDisplay({ content, formatSpecName }: FormatContentDisplayProps) {
  if (!content) {
    return (
      <div className="bg-muted/50 rounded-xl p-6 border border">
        <p className="text-muted-foreground">No content available</p>
      </div>
    )
  }

  // Try structured format detection (type guards)
  // Podcast check must come before audio — podcast also has script.segments
  if (isPodcastScriptOutput(content)) {
    return <PodcastScriptDisplay data={content} />
  }

  if (isAudioScriptOutput(content)) {
    return <AudioScriptDisplay data={content} />
  }

  if (isTweetThreadOutput(content)) {
    return <TweetThreadDisplay data={content} />
  }

  if (isLinkedInPostOutput(content)) {
    return <LinkedInPostDisplay data={content} />
  }

  if (isNewsletterOutput(content)) {
    return <NewsletterDisplay data={content} />
  }

  if (isBlogPostOutput(content)) {
    return <BlogPostDisplay data={content} />
  }

  // Fallback: Generic text display for legacy { title, body, metadata } content
  return <GenericTextDisplay content={content} />
}

/**
 * Fallback renderer for old-format content (pre-structured output).
 * Handles { title, body, metadata } and other unknown shapes.
 *
 * The body is markdown (see `RichText`) — any text format not mapped in
 * `TEXT_FORMAT_PROMPTS` falls back to the generic prompt, which emits
 * `## headings` and `**bold**`. It renders as rich text, not as source.
 * Only the last-resort `JSON.stringify` branch stays pre-formatted, since
 * that's a debug dump of an unrecognised shape rather than prose.
 */
function GenericTextDisplay({ content }: { content: any }) {
  if (typeof content === 'string') {
    return (
      <div className="bg-muted/50 rounded-xl p-8 border border">
        <RichText>{content}</RichText>
      </div>
    )
  }

  // Handle content wrapper (content.content.title pattern)
  const inner = content.content || content

  return (
    <div className="bg-muted/50 rounded-xl p-8 border border">
      {inner.title && (
        <h2 className="text-2xl font-bold text-foreground mb-6">
          {inner.title}
        </h2>
      )}
      {typeof inner.body === 'string' ? (
        <RichText>{inner.body}</RichText>
      ) : (
        <pre className="whitespace-pre-wrap text-xs text-muted-foreground">
          {JSON.stringify(content, null, 2)}
        </pre>
      )}
      {inner.metadata && (
        <div className="mt-4 pt-4 border-t border flex items-center gap-4 text-xs text-muted-foreground">
          {inner.metadata.word_count && (
            <span>{inner.metadata.word_count} words</span>
          )}
          {inner.metadata.reading_time && (
            <span>{inner.metadata.reading_time}</span>
          )}
          {inner.metadata.format && (
            <span>{inner.metadata.format}</span>
          )}
        </div>
      )}
    </div>
  )
}
