'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { TrendingUp, Search, RefreshCw, ExternalLink, Loader2, AlertCircle, Sparkles, Newspaper } from 'lucide-react'

interface BrandNewsResult { title: string; summary: string; executive_summary: string; url: string; source_name: string; published_date: string; relevance_score: number }
interface BrandSearchResponse { success: boolean; lens_name: string; queries_used: string[]; results: BrandNewsResult[]; brand_context_summary: string; error?: string }
interface CachedData { results: BrandNewsResult[]; lensName: string; queriesUsed: string[]; contextSummary: string; timestamp: number }

const CACHE_KEY = 'brand-news-cache'
const CACHE_TTL = 30 * 60 * 1000 // 30 minutes

function loadCache(): CachedData | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const data: CachedData = JSON.parse(raw)
    if (Date.now() - data.timestamp > CACHE_TTL) { sessionStorage.removeItem(CACHE_KEY); return null }
    return data
  } catch { return null }
}

function saveCache(data: Omit<CachedData, 'timestamp'>) {
  try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ...data, timestamp: Date.now() })) } catch {}
}

export function BrandNewsDiscovery() {
  const [results, setResults] = useState<BrandNewsResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [topic, setTopic] = useState('')
  const [lensName, setLensName] = useState('')
  const [queriesUsed, setQueriesUsed] = useState<string[]>([])
  const [contextSummary, setContextSummary] = useState('')
  const [initialized, setInitialized] = useState(false)
  const hasAutoSearched = useRef(false)

  const runSearch = useCallback(async (searchTopic?: string) => {
    setLoading(true); setError(null)
    try {
      const res = await fetch('/api/search/brand', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(searchTopic ? { topic: searchTopic } : {}) })
      const data: BrandSearchResponse = await res.json()
      if (!res.ok || !data.success) { setError(data.error || 'Could not find relevant news right now.'); return }
      setResults(data.results); setLensName(data.lens_name); setQueriesUsed(data.queries_used); setContextSummary(data.brand_context_summary)
      // Cache only auto-search results (no topic)
      if (!searchTopic) {
        saveCache({ results: data.results, lensName: data.lens_name, queriesUsed: data.queries_used, contextSummary: data.brand_context_summary })
      }
    } catch (err) { setError(err instanceof Error ? err.message : 'Something went wrong.') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    if (hasAutoSearched.current) return
    hasAutoSearched.current = true

    // Try loading from cache first
    const cached = loadCache()
    if (cached) {
      setResults(cached.results); setLensName(cached.lensName); setQueriesUsed(cached.queriesUsed); setContextSummary(cached.contextSummary)
      setInitialized(true)
      return
    }

    setInitialized(true)
    runSearch()
  }, [runSearch])

  const handleRefresh = () => {
    sessionStorage.removeItem(CACHE_KEY)
    runSearch(topic.trim() || undefined)
  }

  const handleTopicSearch = (e: React.FormEvent) => { e.preventDefault(); if (topic.trim()) runSearch(topic.trim()) }

  const getRelevanceBadge = (score: number) => {
    if (score >= 80) return { label: 'Highly relevant', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
    if (score >= 50) return { label: 'Relevant', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
    return { label: 'Related', cls: 'bg-neutral-50 text-neutral-500 border-neutral-200' }
  }

  return (
    <div className="bg-white/60 backdrop-blur-sm rounded-2xl border border-white/80 p-6">
      <div className="flex items-start justify-between mb-1">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-a47-red/10 flex items-center justify-center"><TrendingUp className="w-5 h-5 text-a47-red" /></div>
          <div>
            <h3 className="text-lg font-semibold text-neutral-900">What&apos;s Trending for You</h3>
            <p className="text-sm text-neutral-500">
              News and conversations that match your brand
              {lensName && <span className="ml-1.5 inline-flex items-center gap-1 text-xs font-medium text-a47-red"><Sparkles className="w-3 h-3" />{lensName}</span>}
            </p>
          </div>
        </div>
        <button onClick={handleRefresh} disabled={loading} className="flex items-center gap-1.5 text-sm text-neutral-500 hover:text-a47-red transition-colors disabled:opacity-50 mt-1">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />Refresh
        </button>
      </div>

      <form onSubmit={handleTopicSearch} className="flex gap-2 mt-4 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
          <input type="text" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Search a specific topic, e.g. 'AI regulation' or 'sustainability trends'" className="w-full pl-9 pr-4 py-2.5 text-sm rounded-xl border border-neutral-200 bg-white focus:outline-none focus:ring-2 focus:ring-a47-red/30 focus:border-a47-red placeholder:text-neutral-400" />
        </div>
        <button type="submit" disabled={loading || !topic.trim()} className="px-5 py-2.5 text-sm font-medium rounded-xl bg-a47-red text-white hover:bg-a47-red-hover disabled:opacity-50 transition-colors">Search</button>
      </form>

      {contextSummary && !loading && queriesUsed.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-4 text-xs text-neutral-400">
          <span>{contextSummary}</span><span className="text-neutral-200">|</span>
          <span>Searched for: {queriesUsed.map((q, i) => (<span key={i}>{i > 0 && <span className="text-neutral-300"> , </span>}<span className="text-neutral-500">&ldquo;{q}&rdquo;</span></span>))}</span>
        </div>
      )}

      {loading && (
        <div className="py-16 text-center">
          <Loader2 className="w-8 h-8 text-a47-red animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium text-neutral-700">Scanning the web for your brand...</p>
          <p className="text-xs text-neutral-400 mt-1">The AI is reading your brand knowledge and searching for matching stories. This usually takes 15-30 seconds.</p>
        </div>
      )}

      {error && !loading && (
        <div className="py-8 text-center">
          <AlertCircle className="w-8 h-8 text-red-300 mx-auto mb-2" />
          <p className="text-sm text-red-600 mb-3">{error}</p>
          <button onClick={() => runSearch()} className="text-sm font-medium text-a47-red hover:underline">Try again</button>
        </div>
      )}

      {!loading && !error && results.length > 0 && (
        <div className="space-y-2.5">
          {results.map((result, i) => {
            const badge = getRelevanceBadge(result.relevance_score)
            return (
              <a key={i} href={result.url} target="_blank" rel="noopener noreferrer" className="flex items-start gap-4 p-4 rounded-xl border border-neutral-100 hover:border-a47-red/20 hover:bg-white/90 transition-all group">
                <div className="w-9 h-9 rounded-lg bg-neutral-50 flex items-center justify-center shrink-0 mt-0.5"><Newspaper className="w-4 h-4 text-neutral-400 group-hover:text-a47-red transition-colors" /></div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-medium text-neutral-900 group-hover:text-a47-red transition-colors line-clamp-2 leading-snug">{result.title}</h4>
                  <p className="text-xs text-neutral-500 mt-1.5 line-clamp-2 leading-relaxed">{result.executive_summary || result.summary}</p>
                  <div className="flex items-center gap-2 mt-2 text-xs text-neutral-400">
                    <span className="font-medium text-neutral-500">{result.source_name}</span><span className="text-neutral-200">|</span><span>{result.published_date}</span>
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
          <Newspaper className="w-10 h-10 text-neutral-200 mx-auto mb-3" />
          <p className="text-sm font-medium text-neutral-600 mb-1">No trending stories found</p>
          <p className="text-xs text-neutral-400 max-w-sm mx-auto">Try searching for a specific topic above, or check back later — news moves fast and new stories appear constantly.</p>
        </div>
      )}
    </div>
  )
}
