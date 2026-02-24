'use client'

import type { LibraryFormatSpec } from '@/types/library'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { Search, SlidersHorizontal, X } from 'lucide-react'

interface LibraryFilterBarProps {
  search: string
  onSearchChange: (value: string) => void
  formatSpecs: LibraryFormatSpec[]
  selectedFormat: string | null
  onFormatChange: (value: string | null) => void
  lenses: { id: string; name: string }[]
  selectedLens: string | null
  onLensChange: (value: string | null) => void
  filteredCount: number
  totalCount: number
}

export function LibraryFilterBar({
  search,
  onSearchChange,
  formatSpecs,
  selectedFormat,
  onFormatChange,
  lenses,
  selectedLens,
  onLensChange,
  filteredCount,
  totalCount,
}: LibraryFilterBarProps) {
  const activeCount = (selectedFormat ? 1 : 0) + (selectedLens ? 1 : 0)
  const hasActiveFilters = activeCount > 0 || search !== ''

  const clearAll = () => {
    onSearchChange('')
    onFormatChange(null)
    onLensChange(null)
  }

  const filterControls = (
    <>
      <Select
        value={selectedFormat ?? 'all'}
        onValueChange={(v) => onFormatChange(v === 'all' ? null : v)}
      >
        <SelectTrigger className="w-full md:w-[180px]">
          <SelectValue placeholder="All Formats" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All Formats</SelectItem>
          {formatSpecs.map((f) => (
            <SelectItem key={f.spec_name} value={f.spec_name}>
              {f.spec_name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={selectedLens ?? 'all'}
        onValueChange={(v) => onLensChange(v === 'all' ? null : v)}
      >
        <SelectTrigger className="w-full md:w-[180px]">
          <SelectValue placeholder="All Lenses" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All Lenses</SelectItem>
          {lenses.map((l) => (
            <SelectItem key={l.id} value={l.id}>
              <span className="truncate">{l.name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  )

  return (
    <div className="space-y-3">
      {/* Search row */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search generated content..."
            className="pl-9"
          />
        </div>
        <p className="text-xs text-muted-foreground whitespace-nowrap">
          <span className="font-semibold text-foreground">{filteredCount}</span>
          {filteredCount !== totalCount && <span> of {totalCount}</span>} pieces
        </p>
      </div>

      {/* Filter row — desktop */}
      <div className="hidden md:flex items-center gap-2">
        {filterControls}
        {hasActiveFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={clearAll}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-3.5 h-3.5 mr-1" />
            Clear
          </Button>
        )}
      </div>

      {/* Filter row — mobile */}
      <div className="md:hidden">
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline" size="sm" className="gap-2">
              <SlidersHorizontal className="w-4 h-4" />
              Filters
              {activeCount > 0 && (
                <Badge
                  variant="default"
                  className="h-5 w-5 p-0 flex items-center justify-center text-[10px]"
                >
                  {activeCount}
                </Badge>
              )}
            </Button>
          </SheetTrigger>
          <SheetContent side="bottom" className="h-auto max-h-[70vh]">
            <SheetHeader>
              <SheetTitle>Filters</SheetTitle>
            </SheetHeader>
            <div className="space-y-4 py-4">
              {filterControls}
              {hasActiveFilters && (
                <Button variant="outline" size="sm" onClick={clearAll} className="w-full">
                  Clear All Filters
                </Button>
              )}
            </div>
          </SheetContent>
        </Sheet>
      </div>

      {/* Active filter chips */}
      {activeCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {selectedFormat && (
            <Badge
              variant="secondary"
              className="gap-1 text-xs cursor-pointer hover:bg-muted"
              onClick={() => onFormatChange(null)}
            >
              {selectedFormat}
              <X className="w-3 h-3" />
            </Badge>
          )}
          {selectedLens && (
            <Badge
              variant="secondary"
              className="gap-1 text-xs cursor-pointer hover:bg-muted"
              onClick={() => onLensChange(null)}
            >
              {lenses.find((l) => l.id === selectedLens)?.name ?? 'Lens'}
              <X className="w-3 h-3" />
            </Badge>
          )}
        </div>
      )}
    </div>
  )
}
