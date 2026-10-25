'use client'

import { useState } from 'react'
import type { BlogPostOutput } from '@/types/text-content'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'

interface BlogPostDisplayProps {
  data: BlogPostOutput
}

export function BlogPostDisplay({ data }: BlogPostDisplayProps) {
  const [copied, setCopied] = useState(false)
  const [showMeta, setShowMeta] = useState(false)
  const { content, generation_meta } = data

  const handleCopy = async () => {
    // Build markdown version
    const parts = [
      `# ${content.title}`,
      '',
      content.introduction,
      '',
      ...content.sections.flatMap(s => [
        `## ${s.heading}`,
        '',
        s.body,
        '',
      ]),
      content.conclusion,
    ]
    // ENG-588 — a copy carries the stored picture links, never a signed one a page handed out.
    await navigator.clipboard.writeText(durableDisplayLinks(parts.join('\n')))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="max-w-2xl mx-auto">
      {/* Metadata bar */}
      <div className="flex items-center justify-between mb-4 pb-3 border-b border">
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          {generation_meta.structural_framework && (
            <span className="px-2 py-1 bg-primary/10 text-primary rounded-full font-semibold">
              {generation_meta.structural_framework}
            </span>
          )}
          <span className="font-semibold text-muted-foreground">
            {generation_meta.word_count || '?'} words
          </span>
          {generation_meta.reading_time && (
            <span>{generation_meta.reading_time}</span>
          )}
        </div>
        <button
          onClick={handleCopy}
          className="px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/5 rounded-lg transition-colors flex items-center gap-1.5"
        >
          {copied ? (
            <>
              <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
              </svg>
              Copied!
            </>
          ) : (
            <>
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
              </svg>
              Copy Article
            </>
          )}
        </button>
      </div>

      {/* Article content */}
      <article className="prose prose-neutral prose-sm max-w-none">
        <h1 className="text-2xl font-bold text-foreground mb-4 leading-tight">
          {content.title}
        </h1>

        <p className="text-foreground leading-relaxed text-base mb-6">
          {content.introduction}
        </p>

        {content.sections.map((section, idx) => (
          <div key={idx} className="mb-6">
            <h2 className="text-lg font-bold text-foreground mb-2">
              {section.heading}
            </h2>
            <div className="text-foreground leading-relaxed whitespace-pre-wrap">
              {section.body}
            </div>
          </div>
        ))}

        {/* Conclusion */}
        <div className="mt-6 pt-4 border-t border">
          <p className="text-foreground leading-relaxed whitespace-pre-wrap">
            {content.conclusion}
          </p>
        </div>
      </article>

      {/* SEO metadata (collapsible) */}
      {(content.meta_description || content.tags?.length > 0) && (
        <div className="mt-6">
          <button
            onClick={() => setShowMeta(!showMeta)}
            className="text-xs text-muted-foreground/60 hover:text-muted-foreground font-semibold flex items-center gap-1"
          >
            <svg className={`w-3 h-3 transition-transform ${showMeta ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
            SEO Metadata
          </button>
          {showMeta && (
            <div className="mt-2 p-3 bg-muted/50 rounded-lg border border space-y-2">
              {content.meta_description && (
                <div>
                  <span className="text-[10px] font-semibold text-muted-foreground/60 uppercase">Meta Description</span>
                  <p className="text-xs text-muted-foreground">{content.meta_description}</p>
                </div>
              )}
              {content.tags?.length > 0 && (
                <div>
                  <span className="text-[10px] font-semibold text-muted-foreground/60 uppercase">Tags</span>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {content.tags.map((tag, i) => (
                      <span key={i} className="px-2 py-0.5 bg-muted text-muted-foreground rounded text-[10px] font-medium">
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
