'use client'

import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { AlertCircle, Check, Loader2, Sparkles, X } from 'lucide-react'
import {
  createTextArticleExtensions,
  parseMarkdownToNodes,
  serializeSelectionMarkdown,
  serializeTextArticleMarkdown,
} from '@/lib/editor/text-article-editor'
import { RICH_TEXT_CLASSES } from './RichText'
import { cn } from '@/lib/utils'

/**
 * In-place WYSIWYG editing of a text article (ENG-33, R7/R8/R9).
 *
 * The publisher edits formatted text — never markdown syntax (the editor loads the stored
 * markdown body and serializes back to markdown on save). Saving goes through the edit-text
 * route (U4), whose citation guard may reject with a 409: that error renders inline and the
 * editor stays open with the publisher's content intact, as it does for any generic failure.
 *
 * Remount per article (parent keys by content id) — `initialMarkdown` is read once at mount.
 */
export function TextArticleEditor({
  contentId,
  initialMarkdown,
  onSaved,
  onCancel,
  onDirtyChange,
  onEditorReady,
}: {
  contentId: string
  initialMarkdown: string
  /** Called with the saved markdown after the route persists it (parent exits edit mode). */
  onSaved: (newBody: string) => void
  /** Called when editing ends without saving (after the dirty guard, if any). */
  onCancel: () => void
  /** Reports dirty-state transitions so the host can guard its own exit paths. */
  onDirtyChange?: (dirty: boolean) => void
  /** Test/automation seam — receives the live Editor instance once mounted. */
  onEditorReady?: (editor: Editor) => void
}) {
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<{ kind: 'citation' | 'generic'; message: string } | null>(null)
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(false)
  // The body the editor started from, captured POST-normalization (serialize(parse(initial))). The
  // markdown round-trip is normalizing, not identity — bare URLs get linkified, an `hr`/`Sources:`
  // block is re-spaced — so comparing a fresh serialization against the RAW initialMarkdown reports
  // a document as dirty even after a type-then-undo. Comparing against the normalized baseline (the
  // round-trip is a proven fixpoint) means dirty reflects real content change only. It is also the
  // exact string sent as the concurrency token on save.
  const baselineRef = useRef<string>('')

  const editor = useEditor({
    extensions: createTextArticleExtensions(),
    content: initialMarkdown,
    contentType: 'markdown',
    immediatelyRender: false,
    onCreate: ({ editor }) => {
      baselineRef.current = serializeTextArticleMarkdown(editor)
      onEditorReady?.(editor)
    },
    onUpdate: ({ editor }) => {
      // `trimEnd` on BOTH sides: trailing whitespace is not a content change, and Tiptap appends an
      // empty trailing paragraph on the FIRST transaction — after `onCreate` captured the baseline.
      // Serialization therefore gains a trailing "\n\n" the moment anything happens, including a
      // pure SELECTION, so merely highlighting a sentence reported the article as edited and Cancel
      // demanded a discard confirmation on work nobody had done. (Measured: that empty paragraph is
      // the entire difference.) The same drift made the type-then-undo case this baseline was
      // introduced to solve stay dirty forever.
      const isDirty = serializeTextArticleMarkdown(editor).trimEnd() !== baselineRef.current.trimEnd()
      if (isDirty !== dirtyRef.current) {
        dirtyRef.current = isDirty
        setDirty(isDirty)
        onDirtyChange?.(isDirty)
      }
    },
  })

  async function handleSave() {
    if (!editor || saving) return
    const markdown = serializeTextArticleMarkdown(editor)
    setSaving(true)
    setSaveError(null)
    // Freeze the surface so a slow request can't double-save or diverge mid-flight.
    editor.setEditable(false)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/edit-text`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // baseBody is the concurrency token: the route rejects the write if the stored body changed
        // since this editor loaded (a concurrent save). It MUST be the RAW body we loaded
        // (`initialMarkdown`) — the exact string the route stored and will compare against
        // resolved.body — NOT the normalized editor baseline, since serialize(parse(x)) !== x would
        // then 409 every legitimate first save.
        body: JSON.stringify({ body: markdown, baseBody: initialMarkdown }),
      })
      const data = await res.json().catch(() => ({}))
      // The component may have unmounted (Back-to-feed) while the request was in flight; a
      // destroyed editor means we must not touch React state or the editor instance.
      if (editor.isDestroyed) return
      if (res.ok) {
        onSaved(markdown)
        return
      }
      // A citation 409 carries code 'citation_dropped'; a stale/superseded 409 carries 'stale_edit'.
      // Both keep the editor open with the user's content; only the citation case styles as a block.
      setSaveError(
        res.status === 409 && data.code === 'citation_dropped'
          ? { kind: 'citation', message: data.error || 'This edit drops research sources.' }
          : { kind: 'generic', message: data.error || 'Save failed — your edits are intact; try again.' },
      )
    } catch {
      if (editor.isDestroyed) return
      setSaveError({ kind: 'generic', message: 'Network error — your edits are intact; try again.' })
    } finally {
      if (!editor.isDestroyed) {
        setSaving(false)
        editor.setEditable(true)
      }
    }
  }

  function handleCancel() {
    if (dirtyRef.current && !window.confirm('Discard your unsaved edits?')) return
    onDirtyChange?.(false)
    onCancel()
  }

  return (
    <div className="space-y-3">
      <div
        className={cn(
          RICH_TEXT_CLASSES,
          'rounded-xl border border-black/10 bg-card px-4 py-3 min-h-[280px]',
          '[&_.ProseMirror]:outline-none [&_.ProseMirror]:min-h-[260px]',
          // The selected passage, kept visible after focus moves into the rewrite popover's
          // input. Scoped to the UNFOCUSED editor so it never double-paints the browser's own
          // highlight, and deliberately the browser's selection blue rather than the rust accent
          // — it stands in for a selection, it does not flag anything.
          '[&_.ProseMirror:not(.ProseMirror-focused)_.rewrite-pending-selection]:bg-[#accef7]',
          'focus-within:border-black/25 transition-colors',
          saving && 'opacity-70 pointer-events-none',
        )}
      >
        <EditorContent editor={editor} />
      </div>

      {saveError && (
        <div
          role={saveError.kind === 'citation' ? 'alert' : 'status'}
          className={cn(
            'flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px]',
            saveError.kind === 'citation'
              ? 'border-destructive/30 bg-destructive/5 text-destructive'
              : 'border-black/10 bg-muted/40 text-foreground',
          )}
        >
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{saveError.message}</span>
        </div>
      )}

      {editor && !saving && <SelectionRewritePopover editor={editor} contentId={contentId} />}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || !editor}
          className="inline-flex items-center gap-1.5 rounded-[6px] bg-primary px-3 py-1.5 text-[13px] font-semibold text-primary-foreground hover:brightness-110 transition disabled:opacity-60"
        >
          {saving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Saving…
            </>
          ) : (
            <>
              <Check className="h-4 w-4" />
              Save
            </>
          )}
        </button>
        <button
          type="button"
          onClick={handleCancel}
          disabled={saving}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground transition-colors disabled:opacity-60"
        >
          <X className="h-4 w-4" />
          Cancel
        </button>
        {dirty && !saving && <span className="text-[12px] text-muted-foreground">Unsaved changes</span>}
      </div>
    </div>
  )
}

/** Preset instructions offered by the selection rewrite popover (R12). */
const REWRITE_PRESETS = [
  { label: 'Shorter', instruction: 'Make this shorter' },
  { label: 'Expand', instruction: 'Expand this with more detail' },
  { label: 'Punchier', instruction: 'Make this punchier' },
] as const

interface SelectionMenu {
  from: number
  to: number
  top: number
  left: number
}

/**
 * Selection-scoped AI rewrite (ENG-33, R12/R13): highlight a passage, instruct, and the AI
 * rewrites ONLY that selection, swapped in place. A custom selection-anchored popover (rather
 * than the BubbleMenu extension) so focus, keyboard, and the async loading/error states are
 * fully controlled: focus moves into the instruction input on open, Enter submits, Escape
 * dismisses and returns focus to the editor.
 *
 * The rewrite route never writes — the swapped selection is reviewed in the editor (undo works)
 * and persisted by the ordinary Save, which is where the citation guard and approval-void run.
 */
function SelectionRewritePopover({ editor, contentId }: { editor: Editor; contentId: string }) {
  const [menu, setMenu] = useState<SelectionMenu | null>(null)
  const [instruction, setInstruction] = useState('')
  const [phase, setPhase] = useState<'input' | 'loading' | 'error'>('input')
  const [errorMessage, setErrorMessage] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const dismissedRef = useRef(false)
  const loadingRef = useRef(false)
  const lastRangeRef = useRef<{ from: number; to: number } | null>(null)
  /**
   * True while the operator is STILL MAKING the selection — mouse button held, or Shift held for a
   * keyboard extension. See the guard in `update` for what opening the popover mid-gesture does.
   */
  const selectingRef = useRef(false)

  useEffect(() => {
    const update = () => {
      const { from, to, empty } = editor.state.selection
      if (empty || !editor.isEditable) {
        setMenu(null)
        lastRangeRef.current = null
        dismissedRef.current = false
        return
      }
      // THE SELECTION IS NOT FINISHED YET — do nothing.
      //
      // Opening the popover moves focus into the instruction input, and a contenteditable that
      // loses focus mid-drag STOPS EXTENDING its selection. Because `selectionUpdate` fires on
      // every mouse-move, the popover used to open after about one character: focus jumped to the
      // input, the drag died there, and the operator was left holding the button with one letter
      // selected and no highlight painted (Chrome renders no selection in a blurred editable).
      //
      // `settle` re-runs this the instant the gesture ends, so nothing is lost by waiting.
      if (selectingRef.current) return
      const last = lastRangeRef.current
      const isNew = !last || last.from !== from || last.to !== to
      if (isNew) {
        dismissedRef.current = false
        lastRangeRef.current = { from, to }
      }
      if (dismissedRef.current) {
        setMenu(null)
        return
      }
      if (!isNew) return
      // A new selection resets the popover to a fresh input state.
      setInstruction('')
      setPhase('input')
      setErrorMessage('')
      const start = editor.view.coordsAtPos(from)
      const end = editor.view.coordsAtPos(to)
      setMenu({ from, to, top: start.top, left: (start.left + end.left) / 2 })
    }
    const beginSelecting = () => {
      selectingRef.current = true
    }
    /** The gesture ended — evaluate the selection the operator actually made. */
    const settle = () => {
      if (!selectingRef.current) return
      selectingRef.current = false
      update()
    }
    const onEditorKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') beginSelecting()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') settle()
    }

    const dom = editor.view.dom
    dom.addEventListener('mousedown', beginSelecting)
    // Keydown is bound to the EDITOR, not the window: Shift is also held to type a capital letter
    // into the instruction input, and that must never be read as the start of a selection.
    dom.addEventListener('keydown', onEditorKeyDown)
    // Release listens on the window — a drag very often ends with the pointer outside the box, and
    // a mouseup we miss would leave the popover suppressed until the next gesture.
    window.addEventListener('mouseup', settle)
    window.addEventListener('keyup', onKeyUp)
    editor.on('selectionUpdate', update)
    return () => {
      editor.off('selectionUpdate', update)
      dom.removeEventListener('mousedown', beginSelecting)
      dom.removeEventListener('keydown', onEditorKeyDown)
      window.removeEventListener('mouseup', settle)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [editor])

  // Focus moves into the instruction input when the popover opens.
  useEffect(() => {
    if (menu) inputRef.current?.focus()
  }, [menu])

  function dismiss() {
    dismissedRef.current = true
    setMenu(null)
    // Focus returns to the editor; the ProseMirror selection itself is untouched.
    editor.commands.focus()
  }

  async function submit(overrideInstruction?: string) {
    if (!menu || loadingRef.current) return
    const text = (overrideInstruction ?? instruction).trim()
    if (!text) return
    const { from, to } = menu
    // The selection as markdown (slice closed at the boundaries), so structure survives the trip.
    const selectionMarkdown = serializeSelectionMarkdown(editor, from, to)

    loadingRef.current = true
    setPhase('loading')
    setErrorMessage('')
    // Freeze the editor for the duration of the request (mirroring handleSave). Without this the
    // document stays editable while the model call is in flight, so a click-and-type, paste, or
    // undo shifts positions and the swap lands on the wrong range — and an Escape-dismiss wouldn't
    // stop the pending swap either. Freezing prevents the drift; the range re-check below is the
    // backstop for any mutation that still slipped in (e.g. a concurrent programmatic edit).
    editor.setEditable(false)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/rewrite-selection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selectionText: selectionMarkdown, instruction: text }),
      })
      const data = await res.json().catch(() => ({}))
      if (editor.isDestroyed) return
      if (!res.ok) throw new Error(data.error || 'Rewrite failed — try again')
      const rewritten = String(data.rewritten ?? '').trim()
      if (!rewritten) throw new Error('Rewrite came back empty — try again')

      // Backstop: only swap if the captured range still holds the exact text we sent. If the
      // document moved under us, abort rather than corrupt an unrelated range — the selection and
      // content are left untouched and the user can retry.
      const docSize = editor.state.doc.content.size
      if (from > docSize || to > docSize || serializeSelectionMarkdown(editor, from, to) !== selectionMarkdown) {
        throw new Error('The document changed — reselect the passage and try again')
      }

      // Swap ONLY the selected range, parsing the returned markdown back into nodes.
      editor
        .chain()
        .focus()
        .insertContentAt({ from, to }, parseMarkdownToNodes(editor, rewritten))
        .run()
      setMenu((cur) => (cur && cur.from === from && cur.to === to ? null : cur))
      setInstruction('')
      setPhase('input')
    } catch (err) {
      // The selection is left exactly as it was — the popover offers Retry.
      if (editor.isDestroyed) return
      setErrorMessage(err instanceof Error ? err.message : 'Rewrite failed — try again')
      setPhase('error')
    } finally {
      loadingRef.current = false
      if (!editor.isDestroyed) editor.setEditable(true)
    }
  }

  if (!menu) return null

  return (
    <div
      role="dialog"
      aria-label="Rewrite selection"
      className="fixed z-50 w-72 -translate-x-1/2 -translate-y-full rounded-lg border border-black/15 bg-card p-2"
      style={{ top: menu.top - 8, left: menu.left }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="space-y-2"
      >
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                dismiss()
              } else if (e.key === 'Enter') {
                // Explicit so keyboard submission doesn't depend on implicit form behavior.
                e.preventDefault()
                void submit()
              }
            }}
            placeholder="Rewrite this selection…"
            aria-label="Rewrite instruction"
            disabled={phase === 'loading'}
            className="flex-1 min-w-0 rounded-sm bg-transparent text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-ring placeholder:text-muted-foreground disabled:opacity-60"
          />
          {phase === 'loading' ? (
            <span className="inline-flex items-center gap-1 text-[12px] text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Rewriting…
            </span>
          ) : (
            <button
              type="submit"
              disabled={!instruction.trim()}
              className="text-[12px] font-semibold text-primary hover:brightness-110 disabled:opacity-50"
            >
              Rewrite
            </button>
          )}
        </div>

        {phase !== 'loading' && (
          <div className="flex items-center gap-1">
            {REWRITE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => void submit(preset.instruction)}
                className="rounded border border-black/10 px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground hover:border-black/25 transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}

        {phase === 'error' && (
          <div className="flex items-center justify-between gap-2 text-[12px] text-destructive">
            <span className="min-w-0 truncate">{errorMessage}</span>
            <button
              type="button"
              onClick={() => void submit()}
              className="shrink-0 font-semibold text-foreground hover:underline"
            >
              Retry
            </button>
          </div>
        )}
      </form>
    </div>
  )
}
