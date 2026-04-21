'use client'

import { useState, useEffect, useCallback, memo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Presenter } from '@/types/database'
import { AddPresenterDialog } from './AddPresenterDialog'

type PresenterListItem = Pick<Presenter, 'id' | 'slug' | 'name' | 'thumbnail_url' | 'is_active' | 'publisher_id'>

interface PresenterCardProps {
  presenter: PresenterListItem
  isSelected: boolean
  isSystemDefault: boolean
  onSelect: () => void
}

const PresenterCard = memo(function PresenterCard({ presenter, isSelected, isSystemDefault, onSelect }: PresenterCardProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'flex flex-col items-center gap-2 p-3 rounded-xl border bg-background transition-all',
        'shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]',
        'hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        isSelected ? 'ring-2 ring-primary border-primary' : 'border-border'
      )}
      aria-pressed={isSelected}
    >
      <Avatar className="h-16 w-16">
        <AvatarImage src={presenter.thumbnail_url || undefined} alt={presenter.name} />
        <AvatarFallback className="text-lg font-bold text-muted-foreground bg-muted">
          {presenter.name[0]}
        </AvatarFallback>
      </Avatar>
      <span className="text-sm font-sans font-medium text-foreground">{presenter.name}</span>
      {isSystemDefault && (
        <Badge variant="secondary" className="text-[10px]">Default</Badge>
      )}
    </button>
  )
})

interface PresenterSelectorProps {
  selected: string
  onSelect: (slug: string, thumbnailUrl: string | null) => void
  userId: string
}

export function PresenterSelector({ selected, onSelect, userId }: PresenterSelectorProps) {
  const [presenters, setPresenters] = useState<PresenterListItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [addDialogOpen, setAddDialogOpen] = useState(false)

  const loadPresenters = useCallback(async () => {
    setIsLoading(true)
    const supabase = createClient()
    const { data, error } = await supabase
      .from('presenters')
      .select('id, slug, name, thumbnail_url, is_active, publisher_id')
      .eq('is_active', true)
      .order('sort_order')
      .order('name')
      .limit(100)
    if (error) {
      console.warn('[PresenterSelector] Fetch error:', error.message)
      setIsLoading(false)
      return
    }
    setPresenters((data || []) as PresenterListItem[])
    setIsLoading(false)
  }, [])

  useEffect(() => {
    let cancelled = false
    loadPresenters().then(() => { if (cancelled) return })
    return () => { cancelled = true }
  }, [loadPresenters])

  function handlePresenterCreated(presenter: { slug: string; name: string; thumbnail_url: string }) {
    // Optimistic: add to local list + auto-select
    setPresenters(prev => [...prev, {
      id: 'temp-' + presenter.slug,
      slug: presenter.slug,
      name: presenter.name,
      thumbnail_url: presenter.thumbnail_url,
      is_active: true,
      publisher_id: userId,
    }])
    onSelect(presenter.slug, presenter.thumbnail_url)
    // Then refresh from server for canonical data
    loadPresenters()
  }

  return (
    <div>
      <label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground mb-3 block">
        Presenter
      </label>

      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex flex-col items-center gap-2 p-3 rounded-xl border border-border">
              <Skeleton className="h-16 w-16 rounded-full" />
              <Skeleton className="h-4 w-16" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {presenters.map((p) => (
            <PresenterCard
              key={p.id}
              presenter={p}
              isSelected={selected === p.slug}
              isSystemDefault={p.publisher_id === null && p.slug === 'ali'}
              onSelect={() => onSelect(p.slug, p.thumbnail_url)}
            />
          ))}
          {/* Add New card */}
          <button
            type="button"
            onClick={() => setAddDialogOpen(true)}
            className="flex flex-col items-center justify-center gap-2 p-3 rounded-xl border-2 border-dashed border-border hover:border-primary/50 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Plus className="h-8 w-8 text-muted-foreground" />
            <span className="text-sm font-sans text-muted-foreground">Add New</span>
          </button>
        </div>
      )}

      <AddPresenterDialog
        open={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        onSuccess={handlePresenterCreated}
        userId={userId}
      />
    </div>
  )
}
