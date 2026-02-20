'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Bookmark, BookmarkCheck, Loader2 } from 'lucide-react'

interface SaveArticleButtonProps {
  articleId: string
  variant?: 'default' | 'icon'
  className?: string
}

export function SaveArticleButton({ articleId, variant = 'default', className = '' }: SaveArticleButtonProps) {
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(true)
  const [toggling, setToggling] = useState(false)

  useEffect(() => {
    checkSaved()
  }, [articleId])

  const checkSaved = async () => {
    try {
      const res = await fetch(`/api/saved-articles/${articleId}`)
      if (res.ok) {
        const data = await res.json()
        setSaved(data.saved)
      }
    } catch {
      // Ignore errors on check
    } finally {
      setLoading(false)
    }
  }

  const toggleSave = async (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (toggling) return

    // Optimistic update
    const wasSaved = saved
    setSaved(!wasSaved)
    setToggling(true)

    try {
      if (wasSaved) {
        const res = await fetch(`/api/saved-articles/${articleId}`, { method: 'DELETE' })
        if (!res.ok) setSaved(wasSaved) // Revert on error
      } else {
        const res = await fetch('/api/saved-articles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ articleId }),
        })
        if (!res.ok) setSaved(wasSaved) // Revert on error
      }
    } catch {
      setSaved(wasSaved) // Revert on error
    } finally {
      setToggling(false)
    }
  }

  if (loading) {
    return variant === 'icon' ? (
      <button className={`p-2 text-muted-foreground ${className}`} disabled>
        <Loader2 className="w-4 h-4 animate-spin" />
      </button>
    ) : (
      <Button variant="outline" size="sm" disabled className={className}>
        <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
        Save
      </Button>
    )
  }

  if (variant === 'icon') {
    return (
      <button
        onClick={toggleSave}
        className={`p-2 rounded-lg transition-colors ${
          saved
            ? 'text-[#FF3C51] hover:text-[#E7000B]'
            : 'text-muted-foreground hover:text-foreground'
        } ${className}`}
        title={saved ? 'Remove from saved' : 'Save article'}
      >
        {saved ? (
          <BookmarkCheck className="w-5 h-5" />
        ) : (
          <Bookmark className="w-5 h-5" />
        )}
      </button>
    )
  }

  return (
    <Button
      variant={saved ? 'default' : 'outline'}
      size="sm"
      onClick={toggleSave}
      className={`gap-1.5 ${saved ? 'bg-[#FF3C51] hover:bg-[#E7000B] text-white' : ''} ${className}`}
    >
      {saved ? (
        <BookmarkCheck className="w-4 h-4" />
      ) : (
        <Bookmark className="w-4 h-4" />
      )}
      {saved ? 'Saved' : 'Save'}
    </Button>
  )
}
