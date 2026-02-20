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
      <div className="bg-neutral-50 rounded-xl p-6 border border-neutral-200">
        <p className="text-neutral-500">No content available</p>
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
 */
function GenericTextDisplay({ content }: { content: any }) {
  if (typeof content === 'string') {
    return (
      <div className="bg-white/60 rounded-xl p-8 border border-neutral-200">
        <div className="prose prose-neutral max-w-none">
          <div className="whitespace-pre-wrap text-neutral-700 leading-relaxed">
            {content}
          </div>
        </div>
      </div>
    )
  }

  // Handle content wrapper (content.content.title pattern)
  const inner = content.content || content

  return (
    <div className="bg-white/60 rounded-xl p-8 border border-neutral-200">
      {inner.title && (
        <h2 className="text-2xl font-bold text-neutral-900 mb-6">
          {inner.title}
        </h2>
      )}
      <div className="prose prose-neutral max-w-none">
        <div className="whitespace-pre-wrap text-neutral-700 leading-relaxed">
          {inner.body || JSON.stringify(content, null, 2)}
        </div>
      </div>
      {inner.metadata && (
        <div className="mt-4 pt-4 border-t border-neutral-100 flex items-center gap-4 text-xs text-neutral-500">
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
