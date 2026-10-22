'use client'

import * as React from 'react'
import { Maximize2 } from 'lucide-react'

import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/**
 * A `<textarea>` that grows with its content instead of hiding it behind an
 * internal scrollbar, and hands the whole value to a full-size editor once it
 * outgrows `maxRows`.
 *
 * Drop-in for a raw `<textarea>`: every prop is forwarded, the ref points at the
 * real element, and `onChange` still fires with a genuine change event — the
 * expand dialog commits through the native value setter (`commitValue` below)
 * precisely so a caller's `onChange={e => setX(e.target.value)}` keeps working.
 */

export interface GrowingTextareaProps
  extends Omit<React.ComponentPropsWithoutRef<'textarea'>, 'rows' | 'style'> {
  /** Height floor, in lines. The box never renders shorter than this. */
  minRows?: number
  /** Height ceiling, in lines. Past this the box scrolls and offers ⤢. */
  maxRows?: number
  /** Set false to suppress the ⤢ affordance and keep scroll-only overflow. */
  expandable?: boolean
  /** Dialog title, e.g. "Edit prompt". */
  expandLabel?: string
  /** Optional one-liner under the dialog title. */
  expandDescription?: string
  /**
   * Classes for the positioning wrapper, not the textarea. Layout classes the
   * caller used to put on the textarea — `flex-1`, `w-full` in a flex row —
   * belong here, because the wrapper is what the parent now lays out.
   */
  wrapperClassName?: string
}

/**
 * Writes `next` into a React-controlled textarea the way a keystroke would.
 *
 * React installs its own `value` setter on the element, so assigning `el.value`
 * directly updates the DOM while React's internal tracker still believes the old
 * value — the subsequent `input` event is then swallowed as a no-op. Going
 * through the prototype's setter updates the tracker too, so the dispatched
 * event reaches the caller's `onChange` with the right `target.value`.
 */
function commitValue(el: HTMLTextAreaElement, next: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    'value',
  )?.set
  if (setter) setter.call(el, next)
  else el.value = next
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function countWords(value: string): number {
  const trimmed = value.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).length
}

export const GrowingTextarea = React.forwardRef<
  HTMLTextAreaElement,
  GrowingTextareaProps
>(function GrowingTextarea(
  {
    minRows = 2,
    maxRows = 12,
    expandable = true,
    expandLabel = 'Edit text',
    expandDescription,
    wrapperClassName,
    className,
    value,
    onChange,
    onInput,
    disabled,
    readOnly,
    maxLength,
    ...props
  },
  forwardedRef,
) {
  const innerRef = React.useRef<HTMLTextAreaElement | null>(null)
  const [overflowing, setOverflowing] = React.useState(false)
  const [expandedOpen, setExpandedOpen] = React.useState(false)
  const [draft, setDraft] = React.useState('')

  const setRefs = React.useCallback(
    (node: HTMLTextAreaElement | null) => {
      innerRef.current = node
      if (typeof forwardedRef === 'function') forwardedRef(node)
      else if (forwardedRef) forwardedRef.current = node
    },
    [forwardedRef],
  )

  /**
   * Re-measure and resize. Runs in a layout effect keyed on `value` rather than
   * from the change handler because the value also moves without a keystroke —
   * "Enhance prompt" rewriting a video prompt, a chat send clearing the box, a
   * draft restored from state. A resize wired only to typing misses all three
   * and leaves the box at the wrong height.
   */
  const measure = React.useCallback(() => {
    const el = innerRef.current
    if (!el) return

    const cs = window.getComputedStyle(el)
    const lineHeight =
      parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5 || 20
    const paddingY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
    // scrollHeight covers content + padding but never the border, so a
    // border-box element needs the border added back before it is used as a
    // `height`. A content-box one must not have padding in that number at all.
    const borderY =
      parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)
    const borderBox = cs.boxSizing === 'border-box'
    const chrome = borderBox ? borderY : -paddingY

    const minHeight = lineHeight * minRows + paddingY + chrome
    let maxHeight = lineHeight * maxRows + paddingY + chrome

    // A `max-h-*` class wins when it is the tighter of the two. Panels that
    // share their height with other controls cap in viewport units rather than
    // lines — `maxRows` alone can't know how tall the screen is, and a 14-row
    // box on a short laptop leaves the settings below it no room. Computed
    // style resolves vh/% to px for us.
    const cssMax = parseFloat(cs.maxHeight)
    if (Number.isFinite(cssMax) && cssMax > 0) {
      maxHeight = Math.min(maxHeight, cssMax)
    }

    el.style.height = 'auto'
    const contentHeight = el.scrollHeight + chrome
    const next = Math.min(Math.max(contentHeight, minHeight), maxHeight)
    el.style.height = `${next}px`

    const isOverflowing = contentHeight > maxHeight + 1
    el.style.overflowY = isOverflowing ? 'auto' : 'hidden'
    setOverflowing(isOverflowing)
  }, [minRows, maxRows])

  // `overflowing` is a dependency because showing ⤢ adds right padding, which
  // rewraps the text and changes scrollHeight. The pass is monotone — padding
  // only ever makes the content taller — so it settles after one extra run and
  // cannot oscillate.
  React.useLayoutEffect(() => {
    measure()
  }, [measure, value, overflowing])

  // Width changes rewrap the text, so the same content needs a different height.
  // Guarded on width alone: this observes the element whose height the effect
  // sets, and reacting to that would be a feedback loop.
  React.useEffect(() => {
    const el = innerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let lastWidth = el.clientWidth
    const observer = new ResizeObserver(() => {
      const width = el.clientWidth
      if (width === lastWidth) return
      lastWidth = width
      measure()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [measure])

  const currentValue = value == null ? '' : String(value)
  const showExpand = expandable && overflowing && !disabled

  const openExpanded = () => {
    setDraft(innerRef.current?.value ?? currentValue)
    setExpandedOpen(true)
  }

  const applyExpanded = () => {
    const el = innerRef.current
    if (el && !readOnly) commitValue(el, draft)
    setExpandedOpen(false)
    // Return the caret to the end of the text the user was just editing.
    requestAnimationFrame(() => {
      const node = innerRef.current
      if (!node) return
      node.focus()
      node.setSelectionRange(node.value.length, node.value.length)
    })
  }

  return (
    <div className={cn('relative', wrapperClassName)}>
      <textarea
        {...props}
        ref={setRefs}
        value={value}
        onChange={onChange}
        onInput={(event) => {
          onInput?.(event)
          // Uncontrolled callers never change `value`, so the layout effect
          // above never re-runs for them. This is their resize trigger.
          if (value === undefined) measure()
        }}
        disabled={disabled}
        readOnly={readOnly}
        maxLength={maxLength}
        rows={minRows}
        // `pr-9` sits after `className` so tailwind-merge lets it beat the
        // caller's own `px-*` — otherwise the ⤢ button covers the text.
        className={cn('resize-none', className, showExpand && 'pr-9')}
      />

      {showExpand && (
        <button
          type="button"
          onClick={openExpanded}
          title="Open in a larger editor"
          aria-label="Open in a larger editor"
          className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-sm border border-transparent bg-card/95 text-muted-foreground transition-colors hover:border-border hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      )}

      <Dialog open={expandedOpen} onOpenChange={setExpandedOpen}>
        <DialogContent className="theme-creator flex h-[100dvh] max-h-[100dvh] w-full max-w-none flex-col gap-4 sm:h-auto sm:max-h-[85vh] sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{expandLabel}</DialogTitle>
            <DialogDescription>
              {expandDescription ??
                `${countWords(draft)} ${countWords(draft) === 1 ? 'word' : 'words'}${
                  maxLength ? ` · ${draft.length} / ${maxLength} characters` : ''
                }`}
            </DialogDescription>
          </DialogHeader>

          {/* Enter inserts a newline here even where the inline box sends on
              Enter — this is a writing surface, and Done is the only commit.

              `min-h-[50vh]` carries the height on desktop: the dialog is
              `sm:h-auto`, so it sizes to its content and `flex-1` alone has
              nothing to expand into — it would render a two-row box inside a
              full-size editor. On mobile the dialog is a fixed 100dvh and
              `flex-1` takes over. */}
          <textarea
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            readOnly={readOnly}
            maxLength={maxLength}
            className="min-h-[50vh] flex-1 w-full resize-none rounded-sm border border-input bg-background px-3 py-2.5 text-sm leading-relaxed text-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setExpandedOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={applyExpanded}
              disabled={readOnly}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
})
