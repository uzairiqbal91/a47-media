import { useEffect, useRef, useState } from 'react'
import type { WizardArticle } from '@/types/wizard'

export type SearchScope = 7 | 30

export interface NewsSearchState {
  /** null = no active search (feed is shown); array = search completed */
  results: WizardArticle[] | null
  loading: boolean
  error: string | null
  scope: SearchScope
}

const INITIAL: NewsSearchState = {
  results: null,
  loading: false,
  error: null,
  scope: 7,
}

/**
 * Debounced (250ms) server-side news search.
 * Empty or <2-char queries skip the fetch and return `results: null` (feed mode).
 */
export function useNewsSearch(query: string, scope: SearchScope): NewsSearchState {
  const [state, setState] = useState<NewsSearchState>({ ...INITIAL, scope })
  const abortRef = useRef<AbortController | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const trimmed = query.trim()

    if (trimmed.length < 2) {
      abortRef.current?.abort()
      if (debounceRef.current) clearTimeout(debounceRef.current)
      setState({ ...INITIAL, scope })
      return
    }

    setState((s) => ({ ...s, loading: true, error: null, scope }))

    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      fetch(
        `/api/search/news?q=${encodeURIComponent(trimmed)}&days=${scope}`,
        { signal: controller.signal },
      )
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const json = (await res.json()) as { results: WizardArticle[] }
          setState({ results: json.results, loading: false, error: null, scope })
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          console.error('[useNewsSearch]', err)
          setState({ results: [], loading: false, error: 'Search failed', scope })
        })
    }, 250)

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [query, scope])

  useEffect(() => () => abortRef.current?.abort(), [])

  return state
}
