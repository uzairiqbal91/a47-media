'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Search, Link as LinkIcon, X } from 'lucide-react'

interface ArticleComboboxProps {
  userId: string
  value: string
  onChange: (url: string, title?: string) => void
}

interface ArticleResult {
  id: string
  title: string
  url: string
  source: string | null
}

function isValidUrl(str: string): boolean {
  try {
    new URL(str)
    return true
  } catch {
    return false
  }
}

export function ArticleCombobox({ userId, value, onChange }: ArticleComboboxProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ArticleResult[]>([])
  const [isOpen, setIsOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [selectedTitle, setSelectedTitle] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (query.length < 2 || isValidUrl(query)) {
      setResults([])
      return
    }

    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      setIsLoading(true)
      const supabase = createClient()
      const { data } = await supabase
        .from('news')
        .select('id, title, url, source')
        .or(`source_type.eq.editorial,publisher_id.eq.${userId}`)
        .ilike('title', `%${query}%`)
        .order('created_at', { ascending: false })
        .limit(10)

      if (data) {
        setResults(data)
        setIsOpen(true)
      }
      setIsLoading(false)
    }, 300)

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [query, userId])

  // Close dropdown on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
          inputRef.current && !inputRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  function handleSelect(article: ArticleResult) {
    onChange(article.url, article.title)
    setSelectedTitle(article.title)
    setQuery('')
    setIsOpen(false)
  }

  function handleInputChange(val: string) {
    setQuery(val)
    setSelectedTitle(null)
    if (isValidUrl(val)) {
      onChange(val)
    }
  }

  function handleClear() {
    setQuery('')
    setSelectedTitle(null)
    onChange('')
    inputRef.current?.focus()
  }

  return (
    <div className="relative">
      <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 block font-sans">
        Article
      </label>
      <div className="relative">
        <div className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
          {value && isValidUrl(value) ? <LinkIcon className="w-4 h-4" /> : <Search className="w-4 h-4" />}
        </div>
        <input
          ref={inputRef}
          type="text"
          value={selectedTitle || query || value}
          onChange={(e) => handleInputChange(e.target.value)}
          onFocus={() => { if (results.length > 0) setIsOpen(true) }}
          placeholder="Search articles or paste URL..."
          className="w-full pl-10 pr-10 py-3 rounded-xl border border-border bg-background/60 text-sm font-sans text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
        />
        {(value || query) && (
          <button
            onClick={handleClear}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {isOpen && results.length > 0 && (
        <div
          ref={dropdownRef}
          className="absolute z-50 mt-1 w-full rounded-xl border border-border bg-background shadow-lg max-h-60 overflow-y-auto"
        >
          {results.map((article) => (
            <button
              key={article.id}
              onClick={() => handleSelect(article)}
              className="w-full text-left px-4 py-3 hover:bg-muted/50 transition-colors first:rounded-t-xl last:rounded-b-xl"
            >
              <p className="text-sm font-sans text-foreground truncate">{article.title}</p>
              {article.source && (
                <p className="text-xs text-muted-foreground font-sans mt-0.5">{article.source}</p>
              )}
            </button>
          ))}
        </div>
      )}

      {isLoading && (
        <div className="absolute z-50 mt-1 w-full rounded-xl border border-border bg-background shadow-lg px-4 py-3">
          <p className="text-sm text-muted-foreground font-sans">Searching...</p>
        </div>
      )}
    </div>
  )
}
