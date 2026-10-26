'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Plus, Sparkle, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { STYLE_SET_CUSTOM_TAG_MAX, STYLE_SET_TAG_MAX, canonicalStyleTag } from '@/lib/brand/style-set-tags'

/**
 * ENG-1560 — "Best for", Fish's pick B (26 Oct): the set's own tags (tap × to remove) and the
 * suggestions (dashed, tap to add), with the other fixed tags and "type your own" behind
 * "+ Add tag". Used by the set modal and the generator's Save modal.
 *
 * Suggestions are never saved until tapped (ENG-1546). A custom tag follows the server's rule:
 * at most 40 characters, letters, numbers and simple punctuation.
 */

const CUSTOM_TAG = /^[\p{L}\p{N}][\p{L}\p{N} &'.,+-]*$/u
// Chips are `ui/button` with the chip shape laid over it (the design ratchet counts raw buttons).
const CHIP = 'inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-full px-[11px] py-0 type-label-sm [&_svg]:size-3'
const ROW = 'flex h-[34px] w-full items-center justify-start rounded-md px-2.5 py-0 text-left type-label-sm [&_svg]:size-3'

function sameTag(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase()
}

export function TagPicker({
  tags,
  suggestions,
  fixedTags,
  onChange,
  disabled = false,
  loading = false,
  error = null,
  testId = 'tag-picker',
}: {
  tags: readonly string[]
  suggestions: readonly string[]
  fixedTags: readonly string[]
  onChange: (next: string[]) => void
  disabled?: boolean
  /** The suggestions are still being read. */
  loading?: boolean
  error?: string | null
  testId?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  const full = tags.length >= STYLE_SET_TAG_MAX
  const waiting = suggestions.filter((s) => !tags.some((t) => sameTag(t, s)))

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const q = query.trim().replace(/\s+/g, ' ')
  const matches = useMemo(
    () => fixedTags.filter((tag) => !tags.some((t) => sameTag(t, tag)) && (!q || tag.toLowerCase().includes(q.toLowerCase()))),
    [fixedTags, tags, q],
  )
  const exactFixed = q ? canonicalStyleTag(q) : null
  const alreadyThere = q ? tags.some((t) => sameTag(t, q)) : false
  const customProblem = !q || exactFixed || alreadyThere
    ? null
    : q.length > STYLE_SET_CUSTOM_TAG_MAX
      ? `A tag of your own is at most ${STYLE_SET_CUSTOM_TAG_MAX} characters.`
      : !CUSTOM_TAG.test(q)
        ? 'Use letters, numbers and simple punctuation.'
        : null
  const canAddCustom = Boolean(q) && !exactFixed && !alreadyThere && !customProblem

  function add(tag: string) {
    if (full || disabled) return
    const fixed = canonicalStyleTag(tag)
    const value = fixed ?? tag.trim().replace(/\s+/g, ' ')
    if (!value || tags.some((t) => sameTag(t, value))) return
    onChange([...tags, value])
    setQuery('')
    setOpen(false)
  }

  function remove(tag: string) {
    if (disabled) return
    onChange(tags.filter((t) => t !== tag))
  }

  const note = error
    ? <span className="font-sans text-xs text-destructive" role="alert">{error}</span>
    : loading
      ? <span className="font-sans text-xs text-muted-foreground" role="status">Reading the slides for tags…</span>
      : full
        ? <span className="font-sans text-xs text-muted-foreground">{STYLE_SET_TAG_MAX} tags is the most for one set. Remove one to add another.</span>
        : waiting.length > 0
          ? <span className="inline-flex items-center gap-1.5 font-sans text-xs text-muted-foreground"><Sparkle className="h-3 w-3 fill-primary text-primary" aria-hidden="true" />Dashed tags are suggestions. Tap to add.</span>
          : tags.length === 0
            ? <span className="font-sans text-xs text-muted-foreground">No suggestions. Add tags so we can pick this set for the right stories.</span>
            : null

  return (
    <div className="flex flex-col gap-2.5" data-testid={testId}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-sans text-sm font-semibold text-foreground" id={`${listId}-label`}>Best for</span>
        <span className="font-sans text-xs text-muted-foreground" data-testid={`${testId}-count`}>{tags.length} of {STYLE_SET_TAG_MAX}</span>
      </div>
      <div ref={wrapRef} className="relative flex flex-wrap items-center gap-2" role="group" aria-labelledby={`${listId}-label`}>
        {tags.map((tag) => (
          <span key={tag} className={cn(CHIP, 'border border-foreground bg-foreground text-background')}>
            {tag}
            <Button type="button" variant="ghost" onClick={() => remove(tag)} disabled={disabled} aria-label={`Remove ${tag}`} className="-mr-1 h-auto rounded-full p-0.5 text-background opacity-75 hover:bg-transparent hover:text-background hover:opacity-100 disabled:opacity-40 [&_svg]:size-3">
              <X aria-hidden="true" />
            </Button>
          </span>
        ))}
        {loading && tags.length === 0 && [96, 120, 84].map((w) => (
          <span key={w} className="inline-block h-[30px] animate-pulse rounded-full bg-muted" style={{ width: w }} aria-hidden="true" />
        ))}
        {waiting.map((tag) => (
          <Button
            key={tag}
            type="button"
            variant="ghost"
            onClick={() => add(tag)}
            disabled={disabled || full}
            className={cn(CHIP, 'border border-dashed border-primary bg-primary/5 text-primary hover:bg-primary/10 hover:text-primary disabled:opacity-50')}
            aria-label={`Add suggested tag ${tag}`}
          >
            <Sparkle className="fill-primary" aria-hidden="true" />{tag}
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          onClick={() => setOpen((v) => !v)}
          disabled={disabled || full}
          aria-expanded={open}
          aria-controls={`${listId}-menu`}
          className={cn(CHIP, 'border border-dashed border-muted-foreground/60 bg-card text-muted-foreground hover:border-foreground hover:bg-card hover:text-foreground disabled:border-border disabled:text-muted-foreground/50 disabled:opacity-100')}
          data-testid={`${testId}-add`}
        >
          <Plus aria-hidden="true" />Add tag
        </Button>
        {open && (
          <div id={`${listId}-menu`} className="absolute left-0 top-full z-50 mt-1.5 flex w-72 flex-col gap-0.5 rounded-lg border border-border bg-card p-1.5 shadow-lg" data-testid={`${testId}-menu`}>
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false) }
                if (event.key === 'Enter') {
                  event.preventDefault()
                  if (exactFixed && !alreadyThere) add(exactFixed)
                  else if (matches.length > 0 && q) add(matches[0])
                  else if (canAddCustom) add(q)
                }
              }}
              placeholder="Find or type your own"
              aria-label="Find or type your own tag"
              className="mb-1 h-9 rounded-md border border-input bg-background px-2.5 type-label-sm font-normal text-foreground outline-none focus:border-foreground"
            />
            <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
              {matches.map((tag) => (
                <Button key={tag} type="button" variant="ghost" onClick={() => add(tag)} className={cn(ROW, 'font-normal text-foreground hover:bg-muted hover:text-foreground')}>
                  {tag}
                </Button>
              ))}
              {q && matches.length === 0 && !canAddCustom && !customProblem && (
                <span className="px-2.5 py-1.5 font-sans text-xs text-muted-foreground">{alreadyThere ? 'Already on this set.' : 'No fixed tag matches.'}</span>
              )}
              {q && matches.length === 0 && canAddCustom && (
                <span className="px-2.5 py-1.5 font-sans text-xs text-muted-foreground">No fixed tag matches.</span>
              )}
              {canAddCustom && (
                <Button type="button" variant="ghost" onClick={() => add(q)} className={cn(ROW, 'gap-1.5 font-semibold text-primary hover:bg-muted hover:text-primary')} data-testid={`${testId}-custom`}>
                  <Plus aria-hidden="true" />Add “{q}” as your own
                </Button>
              )}
              {/* Story tags only ever come from the fixed list (`styleTagsFromArticleTopics`), so an own tag never matches a story. */}
              {canAddCustom && (
                <span className="px-2.5 pb-1 font-sans text-xs text-muted-foreground">Your own tags help you sort. Only the 12 topic tags pick a set for a story.</span>
              )}
              {customProblem && <span className="px-2.5 py-1.5 font-sans text-xs text-destructive">{customProblem}</span>}
            </div>
          </div>
        )}
      </div>
      {note}
    </div>
  )
}

/** Read-only tags under a gallery card: up to two, then "+n". */
export function TagChipRow({ tags, max = 2 }: { tags: readonly string[]; max?: number }) {
  if (tags.length === 0) return null
  const shown = tags.slice(0, max)
  const more = tags.length - shown.length
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((tag) => (
        <span key={tag} className="whitespace-nowrap rounded-full bg-muted px-[7px] type-micro leading-4 text-muted-foreground">{tag}</span>
      ))}
      {more > 0 && <span className="whitespace-nowrap rounded-full bg-muted px-[7px] type-micro leading-4 text-muted-foreground">+{more}</span>}
    </span>
  )
}
