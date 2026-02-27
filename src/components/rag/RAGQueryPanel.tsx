'use client'

import { useState } from 'react'
import { Search, Loader2, Brain, FileText, MessageSquare } from 'lucide-react'
import type { RAGSearchResult } from '@/types/brand-rag'

export function RAGQueryPanel() {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<RAGSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)

  const handleSearch = async () => {
    if (!query.trim()) return
    setSearching(true); setError(null)
    try {
      const res = await fetch('/api/rag/query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: query.trim(), match_count: 5 }) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Search failed')
      setResults(data.results); setHasSearched(true)
    } catch (err) { setError(err instanceof Error ? err.message : 'Something went wrong.') }
    finally { setSearching(false) }
  }

  const getMatchColor = (similarity: number) => {
    if (similarity > 0.7) return 'bg-emerald-50 text-emerald-700 border-emerald-200'
    if (similarity > 0.5) return 'bg-amber-50 text-amber-700 border-amber-200'
    return 'bg-muted text-muted-foreground border'
  }

  return (
    <div className="bg-card rounded-2xl border p-6">
      <div className="flex items-center gap-2.5 mb-1">
        <div className="w-9 h-9 rounded-xl bg-purple-50 flex items-center justify-center"><Brain className="w-5 h-5 text-purple-500" /></div>
        <div>
          <h3 className="text-lg font-semibold text-foreground">Test Your Knowledge Base</h3>
          <p className="text-sm text-muted-foreground">Ask a question and see what the AI already knows about your brand.</p>
        </div>
      </div>

      <div className="flex gap-3 mt-4 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder='Try "What is our brand voice?" or "Who is our audience?"' className="w-full pl-9 pr-4 py-3 rounded-xl border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground" onKeyDown={(e) => e.key === 'Enter' && handleSearch()} />
        </div>
        <button onClick={handleSearch} disabled={searching || !query.trim()} className="px-6 py-3 bg-primary text-primary-foreground rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
          {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Search'}
        </button>
      </div>

      {error && <div className="bg-destructive/5 border-destructive/20 border text-destructive px-4 py-3 rounded-xl text-sm mb-4">{error}</div>}

      {hasSearched && results.length === 0 && !error && (
        <div className="text-center py-8">
          <MessageSquare className="w-8 h-8 text-muted-foreground/40 mx-auto mb-2" />
          <p className="text-sm text-foreground font-medium mb-1">Nothing matched that query</p>
          <p className="text-xs text-muted-foreground">Try different keywords, or upload more documents to broaden the knowledge base.</p>
        </div>
      )}

      {results.length > 0 && (
        <div className="space-y-2.5">
          <p className="text-xs font-medium text-muted-foreground">{results.length} matching {results.length === 1 ? 'chunk' : 'chunks'} found</p>
          {results.map((result, i) => (
            <div key={result.id} className="p-4 rounded-xl border bg-card">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2.5">
                  <span className="text-xs font-mono text-muted-foreground/50">#{i + 1}</span>
                  <FileText className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className="text-xs font-medium text-foreground truncate max-w-[200px]">{result.file_name}</span>
                  <span className="text-xs text-muted-foreground uppercase">{result.file_type}</span>
                </div>
                <span className={`text-xs font-mono px-2.5 py-0.5 rounded-full border ${getMatchColor(result.similarity)}`}>{(result.similarity * 100).toFixed(1)}% match</span>
              </div>
              <p className="text-sm text-foreground leading-relaxed line-clamp-4">{result.content}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
