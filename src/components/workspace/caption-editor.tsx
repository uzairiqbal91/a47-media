'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Lock, Pencil } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { captionLength } from '@/lib/social/fit-caption'
import {
  captionRuleWarnings,
  hashtagCount,
  INSTAGRAM_CAPTION_MAX,
  INSTAGRAM_MAX_HASHTAGS,
  instagramCaptionProblem,
  NO_CAPTION_RULES,
  type CaptionRules,
} from '@/lib/social/instagram-caption'

/**
 * ENG-2325 — the caption editor on the piece view.
 *
 * The state lives in the panel's shell (`useCaptionEditor`), because the Approve button that saves an
 * unsaved caption first ("Save and approve") is drawn elsewhere: beside the slides on a desktop, in the
 * pinned bar on a phone. The caption saved is the piece's one caption; the Publish box opens with it.
 */

export type CaptionSaveResult = { ok: true } | { ok: false; message: string }
/** What Approve runs before it approves, while a caption edit is unsaved. */
export type SaveFirst = () => Promise<CaptionSaveResult>

export interface CaptionEditor {
  open: boolean
  draft: string
  dirty: boolean
  saving: boolean
  error: string | null
  /** The caption saved by someone else meanwhile, after a refused save. */
  newer: string | null
  rules: CaptionRules
  start: () => void
  cancel: () => void
  takeNewer: () => void
  setDraft: (text: string) => void
  save: SaveFirst
}

const COULD_NOT_SAVE = 'Could not save the caption. Check your connection and try again.'

export function useCaptionEditor({ pieceId, savedCaption, onSaved }: {
  pieceId: string
  /** As stored, untrimmed: the save is refused when it is no longer the stored one. */
  savedCaption: string
  onSaved: (saved: { caption: string; reviewStatus: string | null }) => void
}): CaptionEditor {
  const [open, setOpen] = useState(false)
  const [base, setBase] = useState('')
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [newer, setNewer] = useState<string | null>(null)
  const [rules, setRules] = useState<CaptionRules>(NO_CAPTION_RULES)
  /** The save in flight: Save and "Save and approve" pressed together share one. */
  const inFlight = useRef<Promise<CaptionSaveResult> | null>(null)
  const currentPiece = useRef(pieceId)
  currentPiece.current = pieceId

  const close = useCallback(() => {
    setOpen(false)
    setError(null)
    setNewer(null)
  }, [])

  // Another piece in the same panel: its own caption, its own brand's rules.
  useEffect(() => {
    close()
    setSaving(false)
    setRules(NO_CAPTION_RULES)
    inFlight.current = null
  }, [pieceId, close])

  const dirty = open && draft.trim() !== base.trim()

  function start() {
    setBase(savedCaption)
    setDraft(savedCaption.trim())
    setError(null)
    setNewer(null)
    setOpen(true)
    // Warnings only: without the rules the caption can still be edited.
    void fetch(`/api/content-feed/${pieceId}/caption`)
      .then(async (res) => (res.ok ? ((await res.json()) as { rules?: CaptionRules }).rules : null))
      .then((loaded) => {
        if (loaded && Array.isArray(loaded.bans) && Array.isArray(loaded.wordsToAvoid) && currentPiece.current === pieceId) setRules(loaded)
      })
      .catch(() => undefined)
  }

  function takeNewer() {
    if (newer === null) return
    setBase(newer)
    setDraft(newer.trim())
    setError(null)
    setNewer(null)
  }

  async function send(): Promise<CaptionSaveResult> {
    const fail = (message: string): CaptionSaveResult => {
      if (currentPiece.current === pieceId) setError(message)
      return { ok: false, message }
    }
    const caption = draft.trim()
    if (!caption) return fail('Write a caption first.')
    const problem = instagramCaptionProblem(caption)
    if (problem) return fail(problem)
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/caption`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caption, baseCaption: base }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        caption?: unknown; reviewStatus?: unknown; disclaimerKept?: unknown; unbackedNumbers?: unknown; error?: unknown; code?: unknown
      }
      if (!res.ok) {
        if (data.code === 'caption_changed' && typeof data.caption === 'string' && currentPiece.current === pieceId) setNewer(data.caption)
        return fail(typeof data.error === 'string' ? data.error : COULD_NOT_SAVE)
      }
      const saved = typeof data.caption === 'string' ? data.caption : caption
      const reviewStatus = typeof data.reviewStatus === 'string' ? data.reviewStatus : null
      if (currentPiece.current === pieceId) {
        close()
        onSaved({ caption: saved, reviewStatus })
      }
      if (data.disclaimerKept === true) toast.message('The required disclaimer was kept in the caption.')
      const unbacked = Array.isArray(data.unbackedNumbers) ? data.unbackedNumbers.filter((figure): figure is string => typeof figure === 'string') : []
      if (unbacked.length > 0) {
        toast.message(`Not in its sources: ${unbacked.slice(0, 3).map((figure) => `"${figure}"`).join(', ')}. The daily routine will not post the piece until a person approves it with that.`)
      }
      return { ok: true }
    } catch {
      return fail(COULD_NOT_SAVE)
    } finally {
      if (currentPiece.current === pieceId) setSaving(false)
    }
  }

  const save: SaveFirst = () => {
    if (!dirty) return Promise.resolve({ ok: true })
    inFlight.current ??= send().finally(() => { inFlight.current = null })
    return inFlight.current
  }

  return { open, draft, dirty, saving, error, newer, rules, start, cancel: close, takeNewer, setDraft, save }
}

/** The Caption block: the saved caption and the lines added at posting, and for staff its editor. */
export function CaptionBlock({ caption, photoCredits, editor, hasSources = false, onSave }: {
  caption: string
  /** ENG-845 / ENG-1358 — the lines publishing appends. Never editable. */
  photoCredits: string[]
  /** Absent for a viewer who may not edit it, and on a posted piece. */
  editor?: CaptionEditor
  hasSources?: boolean
  onSave?: () => void
}) {
  if (!caption && photoCredits.length === 0 && !editor) return null
  if (editor?.open) return <CaptionForm editor={editor} photoCredits={photoCredits} hasSources={hasSources} onSave={onSave} />
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="type-micro uppercase text-muted-foreground">Caption</p>
        {editor && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={editor.start}
            aria-label="Edit caption"
            className="h-11 gap-1.5 px-2 type-label-sm text-muted-foreground lg:h-7"
          >
            <Pencil aria-hidden className="h-4 w-4" />
            Edit
          </Button>
        )}
      </div>
      <div className="rounded-xl bg-muted/40 p-4 type-label-sm text-foreground whitespace-pre-wrap">
        {caption || (editor ? <span className="text-muted-foreground">No caption yet.</span> : null)}
        {/* ENG-845 — a web-found photo is credited in the caption, not on the slide. Shown here
            so the approver sees the line before the post goes out. */}
        {photoCredits.length > 0 && (
          <span className="block mt-3 text-muted-foreground" data-testid="caption-photo-credits">
            {photoCredits.join('\n')}
          </span>
        )}
      </div>
    </div>
  )
}

/** The piece stopped being editable (posted, rejected) while its caption was being typed: the words stay, to copy. */
export function LostCaptionDraft({ text, onDismiss }: { text: string; onDismiss?: () => void }) {
  return (
    <div className="mx-auto mb-4 max-w-[520px] space-y-2 rounded-xl border border-warning/30 bg-warning/[0.08] p-3">
      <label htmlFor="caption-lost-draft" className="type-label-sm text-warning">
        This caption can no longer be edited, so your words were not saved. Copy them if you need them.
      </label>
      <Textarea id="caption-lost-draft" value={text} readOnly rows={6} />
      {onDismiss && <Button type="button" size="sm" variant="outline" className="h-11 px-4 lg:h-9" onClick={onDismiss}>Discard</Button>}
    </div>
  )
}

function CaptionForm({ editor, photoCredits, hasSources, onSave }: {
  editor: CaptionEditor
  photoCredits: string[]
  hasSources: boolean
  onSave?: () => void
}) {
  const { draft, dirty, saving, error, newer, rules } = editor
  const text = draft.trim()
  const used = captionLength(text, 'instagram')
  const tags = hashtagCount(text)
  const problem = instagramCaptionProblem(text)
  const warnings = text ? captionRuleWarnings(text, rules) : []
  const added = photoCredits.filter((line) => !text.includes(line))
  const withAdded = added.length > 0 ? captionLength(`${text}\n\n${added.join('\n')}`, 'instagram') : used
  const describedBy = ['caption-editor-count', problem || error ? 'caption-editor-error' : ''].filter(Boolean).join(' ')

  async function saveNow() {
    if ((await editor.save()).ok) {
      toast.success('Caption saved.')
      onSave?.()
    }
  }

  return (
    <div className="space-y-2" data-testid="caption-editor">
      <label htmlFor="caption-editor-text" className="type-micro uppercase text-muted-foreground">Caption</label>
      <Textarea
        id="caption-editor-text"
        value={draft}
        onChange={(event) => editor.setDraft(event.target.value)}
        disabled={saving}
        rows={10}
        aria-invalid={Boolean(problem)}
        aria-describedby={describedBy}
      />
      <p id="caption-editor-count" className={`type-micro ${problem ? 'text-destructive' : 'text-muted-foreground'}`}>
        {used.toLocaleString('en-US')} / {INSTAGRAM_CAPTION_MAX.toLocaleString('en-US')} characters · {tags} / {INSTAGRAM_MAX_HASHTAGS} hashtags
      </p>
      {photoCredits.length > 0 && (
        <div className="rounded-xl bg-muted/40 p-3 type-label-sm text-muted-foreground">
          <p className="flex items-center gap-1.5 type-micro">
            <Lock aria-hidden className="h-3.5 w-3.5" />
            Added when it posts
          </p>
          <p className="mt-1 whitespace-pre-wrap" data-testid="caption-photo-credits">{photoCredits.join('\n')}</p>
        </div>
      )}
      {hasSources && <p className="type-micro text-muted-foreground">Sources can be added when it posts. Leave them out here.</p>}
      {!problem && withAdded > INSTAGRAM_CAPTION_MAX && (
        <p className="type-micro text-warning">
          With the lines added when it posts this is {withAdded.toLocaleString('en-US')} characters, over Instagram&apos;s {INSTAGRAM_CAPTION_MAX.toLocaleString('en-US')}.
        </p>
      )}
      {warnings.length > 0 && (
        <ul aria-label="Brand rules" className="space-y-1 rounded-xl border border-warning/30 bg-warning/[0.08] p-3 type-micro text-warning">
          {warnings.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}
      {(problem || error) && (
        <p id="caption-editor-error" role="alert" className="type-micro text-destructive">{error ?? problem}</p>
      )}
      {newer !== null && (
        <div className="space-y-2 rounded-xl border border-border p-3">
          <p className="type-micro text-muted-foreground">The caption saved now</p>
          <p className="type-label-sm whitespace-pre-wrap">{newer}</p>
          <Button type="button" size="sm" variant="outline" onClick={editor.takeNewer}>Start from this one</Button>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" className="h-11 px-5 lg:h-9" disabled={saving || !dirty || !text || Boolean(problem)} onClick={saveNow}>
          {saving && <Loader2 aria-hidden className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Save
        </Button>
        <Button type="button" size="sm" variant="outline" className="h-11 px-4 lg:h-9" disabled={saving} onClick={editor.cancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
