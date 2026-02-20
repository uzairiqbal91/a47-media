'use client'

import { useState, useEffect } from 'react'
import { Quote, Target, ExternalLink, Globe, Loader2 } from 'lucide-react'

interface ArticleDetailJson {
  publication?: string
  background_context?: string | null
  what_this_involves?: string | null
  why_this_matters?: string | null
  infobox_summary?: string[]
  verified_sources?: Array<{ name: string; url: string }>
  pull_quote?: string | null
}

interface ArticleDetailClientProps {
  articleId: number
  cachedData: ArticleDetailJson | null
}

function isValidUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function SectionHeading({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-2.5 mb-4">
      <div className="h-1 w-8 bg-[#FF3C51] rounded-full" />
      <h2 className="text-xl md:text-2xl font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
        {title}
      </h2>
    </div>
  )
}

function splitIntoParagraphs(text: string): string[] {
  const parts = text.split(/\n\n+/).map(p => p.trim()).filter(Boolean)
  if (parts.length >= 2) return parts
  const singleLine = text.split(/\n+/).map(p => p.trim()).filter(Boolean)
  if (singleLine.length >= 2) return singleLine
  return [text]
}

function ExtractionSkeleton() {
  return (
    <div className="space-y-8 animate-pulse">
      <div className="flex items-center gap-3 mb-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#FF3C51]" />
        <span className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Extracting structured content...
        </span>
      </div>
      {[1, 2, 3].map(i => (
        <div key={i} className="space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="h-1 w-8 bg-muted rounded-full" />
            <div className="h-6 w-48 bg-muted rounded" />
          </div>
          <div className="space-y-2">
            <div className="h-4 w-full bg-muted rounded" />
            <div className="h-4 w-5/6 bg-muted rounded" />
            <div className="h-4 w-4/6 bg-muted rounded" />
          </div>
        </div>
      ))}
      <div className="h-24 w-full bg-muted/50 rounded-lg border-l-4 border-muted" />
    </div>
  )
}

export function ArticleDetailClient({ articleId, cachedData }: ArticleDetailClientProps) {
  const [data, setData] = useState<ArticleDetailJson | null>(cachedData)
  const [loading, setLoading] = useState(!cachedData)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (cachedData) return

    async function fetchExtraction() {
      try {
        const res = await fetch(`/api/articles/${articleId}/extract`)
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}))
          throw new Error(errData.error || 'Failed to extract')
        }
        const result = await res.json()
        setData(result.data)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Extraction failed')
      } finally {
        setLoading(false)
      }
    }

    fetchExtraction()
  }, [articleId, cachedData])

  if (loading) {
    return <ExtractionSkeleton />
  }

  if (error) {
    return (
      <div className="bg-destructive/5 border border-destructive/20 rounded-lg p-4">
        <p className="text-sm text-destructive font-['Montserrat',sans-serif]">
          Could not extract article details: {error}
        </p>
      </div>
    )
  }

  if (!data) return null

  return (
    <div className="space-y-8 font-['Montserrat',sans-serif]">
      {/* Background & Context */}
      {data.background_context && (
        <section>
          <SectionHeading title="Background & Context" />
          <div className="space-y-4">
            {splitIntoParagraphs(data.background_context).map((p, i) => (
              <p key={i} className="text-[15px] leading-[1.8] text-muted-foreground">
                {p}
              </p>
            ))}
          </div>
        </section>
      )}

      {/* What This Involves */}
      {data.what_this_involves && (
        <section>
          <SectionHeading title="What This Involves" />
          <div className="space-y-4">
            {splitIntoParagraphs(data.what_this_involves).map((p, i) => (
              <p key={i} className="text-[15px] leading-[1.8] text-muted-foreground">
                {p}
              </p>
            ))}
          </div>
        </section>
      )}

      {/* Pull Quote */}
      {data.pull_quote && (
        <blockquote className="relative rounded-lg bg-[#FF3C51]/[0.04] border-l-4 border-[#FF3C51] px-6 py-5 my-8">
          <Quote className="absolute top-4 right-4 h-8 w-8 text-[#FF3C51]/15" />
          <p className="text-base md:text-lg italic leading-relaxed text-foreground/80 font-['Montserrat',sans-serif] font-medium pr-8">
            {data.pull_quote}
          </p>
        </blockquote>
      )}

      {/* Why This Matters */}
      {data.why_this_matters && (
        <section>
          <SectionHeading title="Why This Matters" />
          <div className="space-y-4">
            {splitIntoParagraphs(data.why_this_matters).map((p, i) => (
              <p key={i} className="text-[15px] leading-[1.8] text-muted-foreground">
                {p}
              </p>
            ))}
          </div>
        </section>
      )}

      {/* Key Facts */}
      {data.infobox_summary && data.infobox_summary.length > 0 && (
        <div className="rounded-lg border border-border bg-muted/30 p-5 my-8">
          <div className="flex items-center gap-2 mb-4">
            <Target className="h-4 w-4 text-[#FF3C51]" />
            <h3 className="text-sm font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground uppercase tracking-wide">
              Key Facts
            </h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
            {data.infobox_summary.map((fact, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF3C51] mt-[7px] flex-shrink-0" />
                <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">{fact}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Context & Sources divider */}
      {data.verified_sources && data.verified_sources.length > 0 && (
        <>
          <div className="w-full flex items-center gap-4 my-8">
            <div className="flex-1 h-px bg-border" />
            <span className="text-[10px] font-['Montserrat',sans-serif] font-bold text-muted-foreground uppercase tracking-widest">
              Context & Sources
            </span>
            <div className="flex-1 h-px bg-border" />
          </div>

          {/* Verified Sources */}
          <div className="space-y-4">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="h-1 w-8 bg-[#FF3C51] rounded-full" />
              <h3 className="text-lg font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
                Verified Sources
              </h3>
            </div>
            <div className="flex flex-wrap gap-3">
              {data.verified_sources.filter(source => isValidUrl(source.url)).map((source, i) => (
                <a
                  key={i}
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-card hover:border-[#FF3C51] hover:shadow-sm transition-all group/source"
                >
                  <Globe className="h-3.5 w-3.5 text-[#FF3C51]" />
                  <span className="text-xs font-bold text-foreground">{source.name}</span>
                  <ExternalLink className="h-3 w-3 text-muted-foreground group-hover/source:text-[#FF3C51]" />
                </a>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
