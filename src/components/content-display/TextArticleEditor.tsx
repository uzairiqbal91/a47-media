'use client'

import { useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { AlertCircle, Check, Loader2, X } from 'lucide-react'
import { createTextArticleExtensions, serializeTextArticleMarkdown } from '@/lib/editor/text-article-editor'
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

  const editor = useEditor({
    extensions: createTextArticleExtensions(),
    content: initialMarkdown,
    contentType: 'markdown',
    immediatelyRender: false,
    onCreate: ({ editor }) => onEditorReady?.(editor),
    onUpdate: ({ editor }) => {
      const isDirty = serializeTextArticleMarkdown(editor) !== initialMarkdown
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
        body: JSON.stringify({ body: markdown }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        onSaved(markdown)
        return
      }
      setSaveError(
        res.status === 409
          ? { kind: 'citation', message: data.error || 'This edit drops research sources.' }
          : { kind: 'generic', message: data.error || 'Save failed — your edits are intact; try again.' },
      )
    } catch {
      setSaveError({ kind: 'generic', message: 'Network error — your edits are intact; try again.' })
    } finally {
      setSaving(false)
      editor.setEditable(true)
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
