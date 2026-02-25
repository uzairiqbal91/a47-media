'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { TrendingUp, Search, RefreshCw, ExternalLink, Loader2, AlertCircle, Sparkles, Newspaper } from 'lucide-react'

interface BrandNewsResult { title: string; summary: string; executive_summary: string; url: string; source_name: string; published_date: string; relevance_score: number }
interface BrandSearchResponse { success: boolean; lens_name: string; queries_used: string[]; results: BrandNewsResult[]; brand_context_summary: string; error?: string }
interface CachedData { results: BrandNewsResult[]; lensName: string; queriesUsed: string[]; contextSummary: string; timestamp: number; lensId: string | null }

interface BrandNewsDiscoveryProps {
  lensId: string | null
}

const CACHE_KEY = 'brand-news-cache'
const CACHE_TTL = 30 * 60 * 1000 // 30 minutes

function loadCache(lensId: string | null): CachedData | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const data: CachedData = JSON.parse(raw)
    if (Date.now() - data.timestamp > CACHE_TTL) { sessionStorage.removeItem(CACHE_KEY); return null }
    // Invalidate cache if lens changed
    if (data.lensId !== lensId) { sessionStorage.removeItem(CACHE_KEY); return null }
    return data
  } catch { return null }
}

function saveCache(data: Omit<CachedData, 'timestamp'>) {
  try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ...data, timestamp: Date.now() })) } catch {}
}

export function BrandNewsDiscovery({ lensId }: BrandNewsDiscoveryProps) {
  const [results, setResults] = useState<BrandNewsResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [topic, setTopic] = useState('')
  const [lensName, setLensName] = useState('')
  const [queriesUsed, setQueriesUsed] = useState<string[]>([])
  const [contextSummary, setContextSummary] = useState('')
  const [initialized, setInitialized] = useState(false)
  const hasAutoSearched = useRef(false)
  const requestIdRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const runSearch = useCallback(async (searchTopic?: string) => {
    // Abort any in-flight request
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const thisRequestId = ++requestIdRef.current

    setLoading(true)
    setError(null)
    try {
      const body: Record<string, string> = {}
      if (searchTopic) body.topic = searchTopic
      if (lensId) body.lens_id = lensId

      const res = await fetch('/api/search/brand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })

      // Guard against stale responses
      if (thisRequestId !== requestIdRef.current) return

      const data: BrandSearchResponse = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not find relevant news right now.')
        return
      }
      setResults(data.results)
      setLensName(data.lens_name)
      setQueriesUsed(data.queries_used)
      setContextSummary(data.brand_context_summary)
      // Cache only auto-search results (no topic)
      if (!searchTopic) {
        saveCache({ results: data.results, lensName: data.lens_name, queriesUsed: data.queries_used, contextSummary: data.brand_context_summary, lensId })
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (thisRequestId !== requestIdRef.current) return
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      if (thisRequestId === requestIdRef.current) setLoading(false)
    }
  }, [lensId])

  // Cleanup on unmount
  useEffect(() => {
    return () => { abortRef.current?.abort() }
  }, [])

  // Auto-search on mount
  useEffect(() => {
    if (hasAutoSearched.current) return
    hasAutoSearched.current = true

    const cached = loadCache(lensId)
    if (cached) {
      setResults(cached.results)
      setLensName(cached.lensName)
      setQueriesUsed(cached.queriesUsed)
      setContextSummary(cached.contextSummary)
      setInitialized(true)
      return
    }

    setInitialized(true)
    runSearch()
  }, [runSearch, lensId])

  // Re-search when lens changes (after initial mount)
  const prevLensId = useRef(lensId)
  useEffect(() => {
    if (prevLensId.current === lensId) return
    prevLensId.current = lensId
    // Clear cache for old lens and re-search
    sessionStorage.removeItem(CACHE_KEY)
    runSearch(topic.trim() || undefined)
  }, [lensId, runSearch, topic])

  const handleRefresh = () => {
    sessionStorage.removeItem(CACHE_KEY)
    runSearch(topic.trim() || undefined)
  }

  const handleTopicSearch = (e: React.FormEvent) => { e.preventDefault(); if (topic.trim()) runSearch(topic.trim()) }

  const getRelevanceBadge = (score: number) => {
    if (score >= 80) return { label: 'Highly relevant', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
    if (score >= 50) return { label: 'Relevant', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
    return { label: 'Related', cls: 'bg-muted text-muted-foreground border' }
  }

  return (
    <div className="bg-card rounded-2xl border p-6">
      <div className="flex items-start justify-between mb-1">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center"><TrendingUp className="w-5 h-5 text-primary" /></div>
          <div>
            <h3 className="text-lg font-semibold text-foreground">What&apos;s Trending for You</h3>
            <p className="text-sm text-muted-foreground">
              News and conversations that match your brand
              {lensName && <span className="ml-1.5 inline-flex items-center gap-1 text-xs font-medium text-primary"><Sparkles className="w-3 h-3" />{lensName}</span>}
            </p>
          </div>
        </div>
        <button onClick={handleRefresh} disabled={loading} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary transition-colors disabled:opacity-50 mt-1">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />Refresh
        </button>
      </div>

      <form onSubmit={handleTopicSearch} className="flex gap-2 mt-4 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input type="text" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Search a specific topic, e.g. 'AI regulation' or 'sustainability trends'" className="w-full pl-9 pr-4 py-2.5 text-sm rounded-xl border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground" />
        </div>
        <button type="submit" disabled={loading || !topic.trim()} className="px-5 py-2.5 text-sm font-medium rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">Search</button>
      </form>

      {contextSummary && !loading && queriesUsed.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-4 text-xs text-muted-foreground">
          <span>{contextSummary}</span><span className="text-border">|</span>
          <span>Searched for: {queriesUsed.map((q, i) => (<span key={i}>{i > 0 && <span className="text-border"> , </span>}<span className="text-foreground">&ldquo;{q}&rdquo;</span></span>))}</span>
        </div>
      )}

      {loading && (
        <div className="py-16 text-center">
          <Loader2 className="w-8 h-8 text-primary animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium text-foreground">Scanning the web for your brand...</p>
          <p className="text-xs text-muted-foreground mt-1">The AI is reading your brand knowledge and searching for matching stories. This usually takes 15-30 seconds.</p>
        </div>
      )}

      {error && !loading && (
        <div className="py-8 text-center">
          <AlertCircle className="w-8 h-8 text-destructive/50 mx-auto mb-2" />
          <p className="text-sm text-destructive mb-3">{error}</p>
          <button onClick={() => runSearch()} className="text-sm font-medium text-primary hover:underline">Try again</button>
        </div>
      )}

      {!loading && !error && results.length > 0 && (
        <div className="space-y-2.5">
          {results.map((result, i) => {
            const badge = getRelevanceBadge(result.relevance_score)
            return (
              <a key={i} href={result.url} target="_blank" rel="noopener noreferrer" className="flex items-start gap-4 p-4 rounded-xl border hover:border-primary/20 hover:bg-muted/50 transition-all group">
                <div className="w-9 h-9 rounded-lg bg-muted flex items-center justify-center shrink-0 mt-0.5"><Newspaper className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" /></div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-medium text-foreground group-hover:text-primary transition-colors line-clamp-2 leading-snug">{result.title}</h4>
                  <p className="text-xs text-muted-foreground mt-1.5 line-clamp-2 leading-relaxed">{result.executive_summary || result.summary}</p>
                  <div className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{result.source_name}</span><span className="text-border">|</span><span>{result.published_date}</span>
                    <ExternalLink className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                  </div>
                </div>
                <span className={`shrink-0 text-xs font-medium px-2.5 py-1 rounded-full border ${badge.cls}`}>{badge.label}</span>
              </a>
            )
          })}
        </div>
      )}

      {!loading && !error && results.length === 0 && initialized && (
        <div className="py-12 text-center">
          <Newspaper className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
          <p className="text-sm font-medium text-foreground mb-1">No trending stories found</p>
          <p className="text-xs text-muted-foreground max-w-sm mx-auto">Try searching for a specific topic above, or check back later — news moves fast and new stories appear constantly.</p>
        </div>
      )}
    </div>
  )
}
