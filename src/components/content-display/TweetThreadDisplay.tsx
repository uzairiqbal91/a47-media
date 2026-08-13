'use client'

import { useState } from 'react'
import type { TweetThreadOutput } from '@/types/text-content'
import { RichText } from './RichText'

interface TweetThreadDisplayProps {
  data: TweetThreadOutput
}

function charCountColor(count: number): string {
  if (count <= 240) return 'bg-emerald-100 text-emerald-700'
  if (count <= 270) return 'bg-amber-100 text-amber-700'
  return 'bg-destructive/10 text-destructive'
}

const TWEET_TYPE_LABELS: Record<string, { label: string; color: string }> = {
  hook: { label: 'Hook', color: 'bg-editorial-callout text-editorial-teal' },
  context: { label: 'Context', color: 'bg-blue-100 text-blue-700' },
  evidence: { label: 'Evidence', color: 'bg-emerald-100 text-emerald-700' },
  insight: { label: 'Insight', color: 'bg-amber-100 text-amber-700' },
  cta: { label: 'CTA', color: 'bg-rose-100 text-rose-700' },
}

export function TweetThreadDisplay({ data }: TweetThreadDisplayProps) {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null)
  const tweets = data.content.tweets

  const handleCopyTweet = async (text: string, index: number) => {
    await navigator.clipboard.writeText(text)
    setCopiedIndex(index)
    setTimeout(() => setCopiedIndex(null), 2000)
  }

  const handleCopyAll = async () => {
    const allText = [
      tweets.map(t => t.text).join('\n\n'),
      data.content.sources_footer?.trim(),
    ].filter(Boolean).join('\n\n')
    await navigator.clipboard.writeText(allText)
    setCopiedIndex(-1)
    setTimeout(() => setCopiedIndex(null), 2000)
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-foreground flex items-center justify-center">
            <svg className="w-4 h-4 text-white" viewBox="0 0 24 24" fill="currentColor">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
            </svg>
          </div>
          <div>
            <p className="font-bold text-foreground text-sm">Thread</p>
            <p className="text-xs text-muted-foreground">{tweets.length} tweets</p>
          </div>
        </div>
        <button
          onClick={handleCopyAll}
          className="px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/5 rounded-lg transition-colors"
        >
          {copiedIndex === -1 ? 'Copied!' : 'Copy All'}
        </button>
      </div>

      {/* Thread */}
      <div className="relative">
        {/* Connecting line */}
        <div className="absolute left-5 top-0 bottom-0 w-0.5 bg-muted" />

        {tweets.map((tweet, idx) => {
          const typeInfo = TWEET_TYPE_LABELS[tweet.tweet_type] || { label: tweet.tweet_type, color: 'bg-muted text-muted-foreground' }
          return (
            <div key={idx} className="relative pl-12 pb-4 last:pb-0">
              {/* Position badge */}
              <div className="absolute left-2 top-0 w-7 h-7 rounded-full bg-card border-2 border flex items-center justify-center text-xs font-bold text-muted-foreground z-10">
                {tweet.position}
              </div>

              {/* Tweet card */}
              <div className="bg-card rounded-xl border border p-4 hover:border transition-colors">
                {/* Meta row */}
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${typeInfo.color}`}>
                      {typeInfo.label}
                    </span>
                    {tweet.has_media_hook && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 flex items-center gap-1">
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                        Media
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${charCountColor(tweet.character_count)}`}>
                      {tweet.character_count}/280
                    </span>
                    <button
                      onClick={() => handleCopyTweet(tweet.text, idx)}
                      className="text-muted-foreground/60 hover:text-muted-foreground transition-colors"
                      title="Copy tweet"
                    >
                      {copiedIndex === idx ? (
                        <svg className="w-4 h-4 text-emerald-500" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                        </svg>
                      ) : (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>

                {/* Tweet text */}
                <p className="text-foreground text-sm leading-relaxed whitespace-pre-wrap">
                  {tweet.text}
                </p>
              </div>
            </div>
          )
        })}
      </div>

      {data.content.sources_footer && (
        <div className="mt-4 rounded-xl border border px-4 py-3 text-sm text-muted-foreground">
          <RichText>{data.content.sources_footer.trim()}</RichText>
        </div>
      )}
    </div>
  )
}
