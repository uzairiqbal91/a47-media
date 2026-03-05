'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { TrendingUp, Search, RefreshCw, ExternalLink, Loader2, AlertCircle, Newspaper } from 'lucide-react'

interface BrandNewsResult { title: string; summary: string; executive_summary: string; url: string; source_name: string; published_date: string; relevance_score: number }
interface BrandSearchResponse { success: boolean; queries_used: string[]; results: BrandNewsResult[]; brand_context_summary: string; error?: string }
interface CachedData { results: BrandNewsResult[]; queriesUsed: string[]; contextSummary: string; timestamp: number }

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
  try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ...data, timestamp: Date.now() })) } catch { }
}

export function BrandNewsDiscovery() {
  const [results, setResults] = useState<BrandNewsResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [topic, setTopic] = useState('')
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
      setQueriesUsed(data.queries_used)
      setContextSummary(data.brand_context_summary)
      // Cache only auto-search results (no topic)
      if (!searchTopic) {
        saveCache({ results: data.results, queriesUsed: data.queries_used, contextSummary: data.brand_context_summary })
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (thisRequestId !== requestIdRef.current) return
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      if (thisRequestId === requestIdRef.current) setLoading(false)
    }
  }, [])

  // Cleanup on unmount
  useEffect(() => {
    return () => { abortRef.current?.abort() }
  }, [])

  // Auto-search on mount
  useEffect(() => {
    if (hasAutoSearched.current) return
    hasAutoSearched.current = true

    const cached = loadCache()
    if (cached) {
      setResults(cached.results)
      setQueriesUsed(cached.queriesUsed)
      setContextSummary(cached.contextSummary)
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
    return { label: 'Related', cls: 'bg-muted text-muted-foreground border' }
  }

  return null


}
