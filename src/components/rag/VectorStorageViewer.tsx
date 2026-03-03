'use client'

import { useState, useEffect, useCallback } from 'react'
import { Database, RefreshCw, Loader2, ChevronDown, ChevronUp, FileText, CheckCircle2 } from 'lucide-react'

interface StoredVector {
  key: string
  document_id: string
  file_name: string
  file_type: string
  content: string
  has_embedding: boolean
}

interface VectorStorageViewerProps {
  /** Change this value to trigger an automatic refresh */
  refreshKey?: number
}

export function VectorStorageViewer({ refreshKey }: VectorStorageViewerProps) {
  const [vectors, setVectors] = useState<StoredVector[]>([])
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set())
  const [storageInfo, setStorageInfo] = useState<{ storage: string; bucket: string; index: string } | null>(null)

  const fetchVectors = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/rag/vectors')
      const contentType = res.headers.get('content-type') || ''
      if (!contentType.includes('application/json')) {
        throw new Error(`Unexpected response (${res.status}). Please try again.`)
      }
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to load vectors')
      setVectors(data.vectors)
      setStorageInfo({ storage: data.storage, bucket: data.bucket, index: data.index })
      setLoaded(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setLoading(false)
    }
  }, [])

  // Auto-refresh when refreshKey changes (document uploaded or deleted)
  useEffect(() => {
    if (refreshKey !== undefined && loaded) {
      fetchVectors()
    }
  }, [refreshKey, fetchVectors]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleExpand = (key: string) => {
    setExpandedKeys(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // Group vectors by document
  const grouped = vectors.reduce<Record<string, StoredVector[]>>((acc, v) => {
    const docKey = `${v.document_id}_${v.file_name}`
    if (!acc[docKey]) acc[docKey] = []
    acc[docKey].push(v)
    return acc
  }, {})

  return (
    <div className="bg-card rounded-2xl border p-6">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-blue-50 flex items-center justify-center">
            <Database className="w-5 h-5 text-blue-500" />
          </div>
          <div>
            <h3 className="text-lg font-semibold text-foreground">Stored Knowledge</h3>
            <p className="text-sm text-muted-foreground">
              Browse all the content the AI has learned from your documents
            </p>
          </div>
        </div>
        <button
          onClick={fetchVectors}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 disabled:opacity-50 transition-colors"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          {loaded ? 'Refresh' : 'Load Content'}
        </button>
      </div>

      {storageInfo && (
        <div className="flex flex-wrap gap-3 mb-4">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-medium border border-emerald-200">
            <CheckCircle2 className="w-3 h-3" />
            {vectors.length} items stored
          </span>
        </div>
      )}

      {error && (
        <div className="bg-destructive/5 border border-destructive/20 text-destructive px-4 py-3 rounded-xl text-sm mb-4">
          {error}
        </div>
      )}

      {loaded && vectors.length === 0 && !error && (
        <div className="text-center py-8">
          <Database className="w-8 h-8 text-muted-foreground/40 mx-auto mb-2" />
          <p className="text-sm text-foreground font-medium mb-1">No content stored yet</p>
          <p className="text-xs text-muted-foreground">Upload and process a document to see your stored knowledge here.</p>
        </div>
      )}

      {Object.keys(grouped).length > 0 && (
        <div className="space-y-3">
          {Object.entries(grouped).map(([docKey, docVectors]) => {
            const first = docVectors[0]
            return (
              <div key={docKey} className="border rounded-xl overflow-hidden">
                <div className="bg-muted/50 px-4 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <FileText className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm font-medium text-foreground">{first.file_name}</span>
                    <span className="text-xs text-muted-foreground uppercase px-1.5 py-0.5 bg-muted rounded">{first.file_type}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">{docVectors.length} {docVectors.length === 1 ? 'part' : 'parts'}</span>
                </div>
                <div className="divide-y">
                  {docVectors.map((v, i) => {
                    const isExpanded = expandedKeys.has(v.key)
                    return (
                      <div key={v.key} className="px-4 py-3">
                        <button
                          onClick={() => toggleExpand(v.key)}
                          className="w-full flex items-center justify-between text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-xs font-medium text-muted-foreground shrink-0">Part {i + 1}</span>
                            <span className="text-xs text-muted-foreground truncate">{v.content ? v.content.slice(0, 60).trim() + (v.content.length > 60 ? '...' : '') : 'Content snippet'}</span>
                            {v.has_embedding && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-label="AI has learned this content" />
                            )}
                          </div>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-muted-foreground shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                          )}
                        </button>
                        {isExpanded && (
                          <div className="mt-3 pl-8">
                            <div className="bg-muted/30 rounded-lg p-3 text-sm text-foreground leading-relaxed whitespace-pre-wrap max-h-60 overflow-y-auto scrollbar-thin">
                              {v.content || '(no content metadata)'}
                            </div>
                            <div className="flex gap-4 mt-2 text-xs text-muted-foreground">
                              <span>Document: <span className="font-mono">{v.document_id.slice(0, 8)}...</span></span>
                              <span>AI Indexed: {v.has_embedding ? 'Yes' : 'Pending'}</span>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
