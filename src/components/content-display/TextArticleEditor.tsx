'use client'

import { useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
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
  /**
   * A fact warning that survived an override, or a check that did not run (ENG-227 R12).
   *
   * It lives HERE rather than in the popover because it describes text that is already in the
   * document: the popover closes on a successful swap, and its anchor coordinates are stale the
   * moment the passage is replaced. Rendered above the body, it sits alongside the inserted text.
   */
  const [factWarning, setFactWarning] = useState<{ message: string; figures: string[] } | null>(null)
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(false)
  // The body the editor started from, captured POST-normalization (serialize(parse(initial))). The
  // markdown round-trip is normalizing, not identity — bare URLs get linkified, an `hr`/`Sources:`
  // block is re-spaced — so comparing a fresh serialization against the RAW initialMarkdown reports
  // a document as dirty even after a type-then-undo. Comparing against the normalized baseline (the
  // round-trip is a proven fixpoint) means dirty reflects real content change only.
  //
  // It is NOT the save concurrency token, and must not be used as one: `handleSave` sends the RAW
  // `initialMarkdown` as `baseBody`, because that is the exact string the route stored and will
  // compare against — see the comment there. This one drives the dirty flag and nothing else.
  const baselineRef = useRef<string>('')
  // ENG-588 — the save concurrency token is the body this editor OPENED with, frozen here. The
  // parent re-reads the piece in the background (the hourly picture-link refresh), so the prop can
  // later hold a colleague's newer save; sending that as `baseBody` would silently overwrite it.
  const baseBodyRef = useRef(initialMarkdown)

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
        body: JSON.stringify({ body: markdown, baseBody: baseBodyRef.current }),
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
          // highlight.
          //
          // DELIBERATE EXCEPTION to the design system's "rust #B8451E is the only saturated
          // accent" rule (CLAUDE.md, Design System): this is Chrome's own selection blue, standing
          // in for a selection the browser has stopped painting. Rendering it in the brand accent
          // would read as a flag on the passage — "something is wrong here" — when the only thing
          // being communicated is "this is what you highlighted". It is a browser affordance we
          // are redrawing, not a brand surface.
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

      {factWarning && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive"
        >
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{factWarning.figures.length > 0 ? inventedFiguresLine(factWarning.figures) : factWarning.message}</span>
        </div>
      )}

      {editor && !saving && (
        <SelectionRewritePopover editor={editor} contentId={contentId} onFactWarning={setFactWarning} />
      )}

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

/**
 * ENG-227 U3 / KTD7 — read the fact-preservation refusal off a 422, in exactly ONE place.
 *
 * Mirrors `asOverridableRefusal`, whose stated reason is stopping two client copies of a coded
 * refusal from drifting apart from what the server actually promises. Anything missing a required
 * field degrades to the plain error path, so an older or partial response falls back to today's
 * behavior rather than to a flagged state with nothing behind it.
 *
 * The FIGURES are the contract, not the prose: the editor composes its own line from this array
 * rather than echoing the server's sentence, so a copy change on the server can never quietly empty
 * the part of the UI R12 exists to guarantee.
 */
export function asFactInventedRefusal(data: Record<string, unknown>): { figures: string[] } | null {
  if (data.code !== 'fact_invented') return null
  const figures = readFigures(data.invented_numbers)
  return figures.length > 0 ? { figures } : null
}

/**
 * ENG-227 U3 — read the warning a 200 may carry (R12).
 *
 * Asymmetric with the refusal on purpose: a warning can be figure-less. "The fact check did not
 * run" carries a message and no figures, and swallowing it because the array is empty would hide
 * the one case where the operator has no gate at all.
 */
export function asFactWarning(data: Record<string, unknown>): { message: string; figures: string[] } | null {
  const warning = data.factWarning
  if (warning == null || typeof warning !== 'object') return null
  const { message, invented_numbers: numbers } = warning as Record<string, unknown>
  if (typeof message !== 'string' || !message.trim()) return null
  return { message, figures: readFigures(numbers) }
}

function readFigures(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((f): f is string => typeof f === 'string' && f.length > 0)
}

/** The sentence naming what a rewrite introduced, composed from the figures rather than echoed. */
function inventedFiguresLine(figures: string[]): string {
  return `This rewrite introduces ${figures.length === 1 ? 'a figure' : 'figures'} the passage did not contain: ${figures.join(', ')}.`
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
function SelectionRewritePopover({
  editor,
  contentId,
  onFactWarning,
}: {
  editor: Editor
  contentId: string
  /**
   * Raised with a warning the route attached to a 200, or `null` to clear a stale one (R12).
   *
   * Takes a state ACTION, not just a value, because clearing is conditional on the warning already
   * standing — the popover has to read it to decide whether it is still true.
   */
  onFactWarning: Dispatch<SetStateAction<{ message: string; figures: string[] } | null>>

}) {
  const [menu, setMenu] = useState<SelectionMenu | null>(null)
  const [instruction, setInstruction] = useState('')
  /**
   * One discriminated phase rather than a phase plus parallel payload states, mirroring the
   * `saveError` `kind` discriminant above (ENG-227 U3).
   *
   * The payloads ride INSIDE the arm that renders them, so every transition is a single assignment
   * and there is no second reset that can be forgotten — or, as the first cut of this had, a reset
   * that is unreachable because the phase already decided what renders.
   */
  const [phase, setPhase] = useState<
    { kind: 'input' } | { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'flagged'; figures: string[] }
  >({ kind: 'input' })
  const inputRef = useRef<HTMLInputElement>(null)
  const firstActionRef = useRef<HTMLButtonElement>(null)
  const dismissedRef = useRef(false)
  const loadingRef = useRef(false)
  const lastRangeRef = useRef<{ from: number; to: number } | null>(null)
  /**
   * The instruction actually submitted, so both flagged actions can replay it.
   *
   * Presets pass their instruction POSITIONALLY and never call `setInstruction`, so a retry that
   * read the input's state would submit an empty string and return early — the override would be
   * unreachable from the entry point most likely to trigger it.
   */
  const lastInstructionRef = useRef('')
  /**
   * The two gesture channels that must BOTH be idle before the popover may open. See the guard in
   * `update` for what opening it mid-gesture does.
   *
   * TWO refs, not one. A single shared flag is cleared by whichever release arrives first, so a
   * shift-drag — press, then hold Shift and drag to extend, the ordinary way to grow a selection —
   * settled the instant Shift came up with the mouse button still down. That reopened the popover
   * mid-drag and pulled focus out of the editor: defect 1 again, reached through a narrower
   * gesture. Each channel now clears only itself, and `settle` waits for both.
   */
  const mouseSelectingRef = useRef(false)
  const shiftSelectingRef = useRef(false)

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
      if (mouseSelectingRef.current || shiftSelectingRef.current) return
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
      // A new selection resets the popover to a fresh input state — one assignment, because the
      // phase owns every payload it renders.
      setInstruction('')
      setPhase({ kind: 'input' })
      const start = editor.view.coordsAtPos(from)
      const end = editor.view.coordsAtPos(to)
      setMenu({ from, to, top: start.top, left: (start.left + end.left) / 2 })
    }
    /** BOTH channels idle — evaluate the selection the operator actually made. */
    const settle = () => {
      if (mouseSelectingRef.current || shiftSelectingRef.current) return
      update()
    }
    // PRIMARY BUTTON ONLY. A right- or middle-press is not a selection, and its release is not
    // guaranteed to reach the page at all — the native context menu commonly swallows it. A press
    // we arm and never disarm suppresses the popover for the rest of the component's life, which
    // is the same silent death this component exists to fix.
    const beginMouseSelecting = (e: MouseEvent) => {
      if (e.button === 0) mouseSelectingRef.current = true
    }
    const endMouseSelecting = () => {
      if (!mouseSelectingRef.current) return
      mouseSelectingRef.current = false
      settle()
    }
    const onEditorKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') shiftSelectingRef.current = true
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== 'Shift' || !shiftSelectingRef.current) return
      shiftSelectingRef.current = false
      settle()
    }
    /**
     * A press whose release we will never see. Three of them are ordinary here:
     *   - the native context menu (on macOS a Ctrl+click is `button === 0` AND opens it, so the
     *     button filter above cannot cover this one);
     *   - a press that becomes a native drag — article bodies carry in-body images and the Image
     *     node is `draggable`, so ProseMirror hands the gesture to DnD and no `mouseup` follows;
     *   - the window losing focus mid-gesture (alt-tab).
     * Clear both channels WITHOUT settling: none of these is a finished selection, and popping a
     * dialog open on the way out would be its own surprise.
     */
    const abandonGesture = () => {
      mouseSelectingRef.current = false
      shiftSelectingRef.current = false
    }

    const dom = editor.view.dom
    // CAPTURE phase. Since prosemirror-view 1.43 the library runs mouse selection itself and sets
    // the selection INSIDE its own mousedown handler (a double-click selects its word right there),
    // which would otherwise run first and open the popover mid-gesture (ENG-2429).
    dom.addEventListener('mousedown', beginMouseSelecting, true)
    // Keydown is bound to the EDITOR, not the window: Shift is also held to type a capital letter
    // into the instruction input, and that must never be read as the start of a selection.
    dom.addEventListener('keydown', onEditorKeyDown)
    // Release listens on the window — a drag very often ends with the pointer outside the box, and
    // a mouseup we miss would leave the popover suppressed until the next gesture.
    window.addEventListener('mouseup', endMouseSelecting)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('contextmenu', abandonGesture)
    window.addEventListener('dragend', abandonGesture)
    window.addEventListener('blur', abandonGesture)
    editor.on('selectionUpdate', update)
    return () => {
      editor.off('selectionUpdate', update)
      dom.removeEventListener('mousedown', beginMouseSelecting, true)
      dom.removeEventListener('keydown', onEditorKeyDown)
      window.removeEventListener('mouseup', endMouseSelecting)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('contextmenu', abandonGesture)
      window.removeEventListener('dragend', abandonGesture)
      window.removeEventListener('blur', abandonGesture)
    }
  }, [editor])

  // Focus moves into the instruction input when the popover opens.
  useEffect(() => {
    if (menu) inputRef.current?.focus()
  }, [menu])

  // …and onto the first action when a refusal renders, so the decision is reachable from the
  // keyboard without hunting for it.
  useEffect(() => {
    if (phase.kind === 'flagged') firstActionRef.current?.focus()
  }, [phase])

  function dismiss() {
    dismissedRef.current = true
    setMenu(null)
    // Focus returns to the editor; the ProseMirror selection itself is untouched.
    editor.commands.focus()
  }

  /**
   * @param acknowledge ONLY the explicit "Rewrite again, unchecked" action passes `true` (R10).
   *   Every other entry point — form submit, Enter, a preset, plain Retry — leaves it `false`, so a
   *   preset click can never become a silent bypass of the fact check.
   */
  async function submit(overrideInstruction?: string, acknowledge = false) {
    if (!menu || loadingRef.current) return
    const text = (overrideInstruction ?? instruction).trim()
    if (!text) return
    lastInstructionRef.current = text
    const { from, to } = menu
    // The selection as markdown (slice closed at the boundaries), so structure survives the trip.
    const selectionMarkdown = serializeSelectionMarkdown(editor, from, to)

    loadingRef.current = true
    setPhase({ kind: 'loading' })
    // A warning on screen is NOT cleared here. It describes text already in the document, and this
    // attempt may not replace that text — a 502 or a refusal leaves the warned passage exactly
    // where it is. Clearing on submit would retract a warning that is still true. The success path
    // below replaces it (with the new warning, or with none) at the moment the text actually swaps.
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
        body: JSON.stringify({
          selectionText: selectionMarkdown,
          instruction: text,
          // Omitted entirely unless the operator chose to skip the check — an absent key and
          // `false` mean the same thing to the route, and sending neither keeps the default honest.
          ...(acknowledge ? { fact_check_override: true } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (editor.isDestroyed) return
      if (!res.ok) {
        // BEFORE the generic throw, which discards `code` and every detail field — the same shape
        // `handleSave` uses to branch on the citation-dropped 409.
        const refusal = asFactInventedRefusal(data)
        if (refusal) {
          setPhase({ kind: 'flagged', figures: refusal.figures })
          return
        }
        throw new Error(data.error || 'Rewrite failed — try again')
      }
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
      // Raised only after the swap landed, so a warning never outlives the text it describes.
      //
      // A clean result clears a STANDING warning only when that warning's figures are actually gone
      // from the document. Clearing unconditionally was the same defect as the submit-start clear
      // this component already removed, reached from the other side: override a refusal on
      // paragraph 2, then cleanly rewrite paragraph 3, and the banner naming the accepted figure
      // vanished while the figure sat untouched in paragraph 2. The operator then saves an
      // unverified figure with nothing on screen saying so.
      //
      // A warning carrying NO figures (the "check did not run" case) is not verifiable this way, so
      // it keeps the previous behaviour and is cleared by the next clean rewrite.
      const nextWarning = asFactWarning(data)
      if (nextWarning) {
        onFactWarning(nextWarning)
      } else {
        const docText = editor.getText()
        onFactWarning((prev) =>
          prev && prev.figures.length > 0 && prev.figures.some((figure) => docText.includes(figure))
            ? prev
            : null,
        )
      }
      setMenu((cur) => (cur && cur.from === from && cur.to === to ? null : cur))
      setInstruction('')
      setPhase({ kind: 'input' })
    } catch (err) {
      // The selection is left exactly as it was — the popover offers Retry.
      if (editor.isDestroyed) return
      setPhase({ kind: 'error', message: err instanceof Error ? err.message : 'Rewrite failed — try again' })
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
      // Escape lives on the CONTAINER, not the instruction input: once the flagged phase moves
      // focus onto an action button, an input-bound handler would never fire and the operator
      // would be stuck in a popover they cannot dismiss.
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        dismiss()
      }}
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
              if (e.key === 'Enter') {
                // Explicit so keyboard submission doesn't depend on implicit form behavior.
                e.preventDefault()
                void submit()
              }
            }}
            placeholder="Rewrite this selection…"
            aria-label="Rewrite instruction"
            disabled={phase.kind === 'loading'}
            className="flex-1 min-w-0 rounded-sm bg-transparent text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-ring placeholder:text-muted-foreground disabled:opacity-60"
          />
          {phase.kind === 'loading' ? (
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

        {/* Presets are hidden in the flagged phase as they are during loading: the operator is
            being asked to make a decision about one specific rewrite, and a preset click would
            silently discard it for a different instruction. */}
        {phase.kind !== 'loading' && phase.kind !== 'flagged' && (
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

        {phase.kind === 'error' && (
          <div className="flex items-center justify-between gap-2 text-[12px] text-destructive">
            <span className="min-w-0 truncate">{phase.message}</span>
            <button
              type="button"
              onClick={() => void submit(lastInstructionRef.current)}
              className="shrink-0 font-semibold text-foreground hover:underline"
            >
              Retry
            </button>
          </div>
        )}

        {/* A BLOCK, not the single-line truncating error row: a 288px popover cannot fit a figure
            beside two buttons on one line, and truncating the figure defeats the whole point of
            naming it. `role="alert"` marks it as a block rather than a retryable hiccup, matching
            the citation arm of the save banner. */}
        {phase.kind === 'flagged' && (
          <div role="alert" className="space-y-1.5 text-[12px] text-destructive">
            <p className="break-words">{inventedFiguresLine(phase.figures)}</p>
            <div className="flex items-center gap-2">
              <button
                ref={firstActionRef}
                type="button"
                onClick={() => void submit(lastInstructionRef.current)}
                className="font-semibold text-foreground hover:underline"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => void submit(lastInstructionRef.current, true)}
                className="text-muted-foreground hover:text-foreground hover:underline"
              >
                Rewrite again, unchecked
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  )
}
