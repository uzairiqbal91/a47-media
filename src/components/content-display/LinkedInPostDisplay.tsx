'use client'

import { useState } from 'react'
import type { LinkedInPostOutput } from '@/types/text-content'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'

interface LinkedInPostDisplayProps {
  data: LinkedInPostOutput
}

export function LinkedInPostDisplay({ data }: LinkedInPostDisplayProps) {
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const wordCount = data.generation_meta.word_count || 0
  const fullText = data.content.full_text

  const handleCopy = async () => {
    // ENG-588 — a copy carries the stored picture links, never a signed one a page handed out.
    await navigator.clipboard.writeText(durableDisplayLinks(fullText))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  // Split full_text at the fold point (roughly after hook)
  const hookEndIndex = fullText.indexOf('\n\n', fullText.indexOf('\n\n') + 1)
  const previewText = hookEndIndex > 0 ? fullText.slice(0, hookEndIndex) : fullText.slice(0, 200)

  return (
    <div className="max-w-lg mx-auto">
      {/* LinkedIn-style card */}
      <div className="bg-white rounded-xl border border shadow-sm overflow-hidden">
        {/* Author header */}
        <div className="px-4 pt-4 pb-2 flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-500 to-blue-700 flex items-center justify-center">
            <svg className="w-5 h-5 text-white" fill="currentColor" viewBox="0 0 24 24">
              <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>
            </svg>
          </div>
          <div>
            <p className="font-semibold text-foreground text-sm">Your Post</p>
            <p className="text-xs text-muted-foreground">LinkedIn Preview</p>
          </div>
        </div>

        {/* Post content */}
        <div className="px-4 pb-3">
          <div className="text-sm text-foreground leading-relaxed whitespace-pre-wrap">
            {expanded ? fullText : previewText}
          </div>
          {!expanded && fullText.length > previewText.length && (
            <button
              onClick={() => setExpanded(true)}
              className="text-muted-foreground text-sm font-semibold hover:text-foreground mt-1"
            >
              ...see more
            </button>
          )}
        </div>

        {/* Fold line separator */}
        <div className="mx-4 border-t border" />

        {/* Engagement bar (decorative) */}
        <div className="px-4 py-2 flex items-center justify-between text-xs text-muted-foreground">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M14 10h4.764a2 2 0 011.789 2.894l-3.5 7A2 2 0 0115.263 21h-4.017c-.163 0-.326-.02-.485-.06L7 20m7-10V5a2 2 0 00-2-2h-.095c-.5 0-.905.405-.905.905 0 .714-.211 1.412-.608 2.006L7 11v9m7-10h-2M7 20H5a2 2 0 01-2-2v-6a2 2 0 012-2h2.5" />
              </svg>
              Like
            </span>
            <span className="flex items-center gap-1">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
              Comment
            </span>
          </div>
        </div>
      </div>

      {/* Meta bar below card */}
      <div className="mt-3 flex items-center justify-between">
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className={`font-semibold ${wordCount > 150 ? 'text-destructive' : 'text-muted-foreground'}`}>
            {wordCount} / 150 words
          </span>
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
              Copy Post
            </>
          )}
        </button>
      </div>
    </div>
  )
}
