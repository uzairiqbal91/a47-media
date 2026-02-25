'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { DocumentUploadZone } from '@/components/rag/DocumentUploadZone'
import { DocumentLibrary } from '@/components/rag/DocumentLibrary'
import { BrandNewsDiscovery } from '@/components/rag/BrandNewsDiscovery'
import { BrandSynthesisPanel } from '@/components/rag/BrandSynthesisPanel'
import {
  BookOpen,
  Database,
  Layers,
} from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { BrandDocument } from '@/types/brand-rag'

const LENS_STORAGE_KEY = 'brand-knowledge-lens-id'

interface LensOption {
  id: string
  name: string
}

export default function BrandRAGPage() {
  const [documents, setDocuments] = useState<BrandDocument[]>([])
  const [loading, setLoading] = useState(true)
  const [lenses, setLenses] = useState<LensOption[]>([])
  const [selectedLensId, setSelectedLensId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null
    return localStorage.getItem(LENS_STORAGE_KEY)
  })
  const abortRef = useRef<AbortController | null>(null)

  const fetchDocuments = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch('/api/rag/documents', { signal: controller.signal })
      const data = await res.json()
      if (data.success) {
        setDocuments(data.documents)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      console.error('Failed to fetch documents:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  // Fetch all user lenses
  useEffect(() => {
    async function fetchLenses() {
      try {
        const res = await fetch('/api/lens/list')
        const data = await res.json()
        if (Array.isArray(data)) {
          const options: LensOption[] = data.map((l: { id: string; name: string }) => ({
            id: l.id,
            name: l.name || 'Untitled Lens',
          }))
          setLenses(options)

          // Validate stored lens against fetched list
          if (options.length > 0) {
            const storedId = localStorage.getItem(LENS_STORAGE_KEY)
            const isValid = storedId && options.some(l => l.id === storedId)
            if (!isValid) {
              setSelectedLensId(options[0].id)
              localStorage.setItem(LENS_STORAGE_KEY, options[0].id)
            }
          }
        }
      } catch (err) {
        console.error('Failed to fetch lenses:', err)
      }
    }
    fetchLenses()
  }, [])

  useEffect(() => {
    fetchDocuments()
    return () => { abortRef.current?.abort() }
  }, [fetchDocuments])

  useEffect(() => {
    const hasProcessing = documents.some(d => d.status === 'processing' || d.status === 'pending')
    if (!hasProcessing) return
    const interval = setInterval(fetchDocuments, 5000)
    return () => clearInterval(interval)
  }, [documents, fetchDocuments])

  const handleUploadComplete = () => {
    fetchDocuments()
  }

  const handleLensChange = (lensId: string) => {
    setSelectedLensId(lensId)
    localStorage.setItem(LENS_STORAGE_KEY, lensId)
  }

  const completedDocs = documents.filter(d => d.status === 'completed')
  const totalChunks = completedDocs.reduce((sum, d) => sum + (d.chunk_count || 0), 0)

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-foreground mb-2">Brand Knowledge</h1>
            <p className="text-muted-foreground leading-relaxed">
              Teach the AI about your brand. Upload documents, articles, or videos and
              the system learns your voice, values, and story — so every piece of
              content feels authentically yours.
            </p>
          </div>
          {lenses.length > 1 && selectedLensId && (
            <div className="shrink-0 pt-1">
              <Select value={selectedLensId} onValueChange={handleLensChange}>
                <SelectTrigger className="w-[200px]">
                  <SelectValue placeholder="Select lens" />
                </SelectTrigger>
                <SelectContent>
                  {lenses.map(lens => (
                    <SelectItem key={lens.id} value={lens.id}>
                      {lens.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
        <StatCard icon={<BookOpen className="w-5 h-5 text-muted-foreground" />} label="Documents" value={documents.length} />
        <StatCard icon={<Database className="w-5 h-5 text-emerald-500" />} label="Indexed" value={completedDocs.length} accent="emerald" />
        <StatCard icon={<Layers className="w-5 h-5 text-primary" />} label="Knowledge Chunks" value={totalChunks} accent="brand" />
      </div>

      <div className="mb-8">
        <DocumentUploadZone onUploadComplete={handleUploadComplete} />
      </div>

      <div className="mb-8">
        {loading ? (
          <div className="bg-card rounded-2xl border p-12 text-center">
            <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">Loading your documents...</p>
          </div>
        ) : (
          <DocumentLibrary documents={documents} onRefresh={fetchDocuments} />
        )}
      </div>

      <div className="mb-8">
        <BrandSynthesisPanel lensId={selectedLensId} hasDocuments={completedDocs.length > 0} />
      </div>

      {completedDocs.length > 0 && (
        <div className="mb-8">
          <BrandNewsDiscovery lensId={selectedLensId} />
        </div>
      )}
    </div>
  )
}

function StatCard({ icon, label, value, accent }: {
  icon: React.ReactNode; label: string; value: string | number; accent?: 'emerald' | 'brand'
}) {
  const valueColor = accent === 'emerald' ? 'text-emerald-600' : accent === 'brand' ? 'text-primary' : 'text-foreground'
  return (
    <div className="bg-card rounded-2xl border p-5">
      <div className="flex items-center gap-2 mb-2">{icon}<p className="text-sm text-muted-foreground">{label}</p></div>
      <p className={`text-2xl font-bold ${valueColor}`}>{value}</p>
    </div>
  )
}
