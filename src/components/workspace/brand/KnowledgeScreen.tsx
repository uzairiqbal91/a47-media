'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  ChevronDown,
  ExternalLink,
  FileText,
  Instagram,
  Lightbulb,
  Loader2,
  Plus,
  StickyNote,
  Trash2,
  Upload,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { KNOWLEDGE_HOW_IT_IS_USED, KNOWLEDGE_PRIVATE_NOTE } from '@/lib/clients/brand-setup-copy'
import {
  SHELF_DOCUMENT_LIMITS,
  SHELF_FILE_ACCEPT,
  SHELF_MAX_FILE_BYTES,
  SHELF_TEXT_MAX_CHARS,
  type KnowledgeItemKind,
  type KnowledgeItemSummary,
} from '@/lib/knowledge/knowledge-shelf'
import { uploadShelfFile } from '@/lib/knowledge/upload-shelf-file'
import { KnowledgeBriefPanel } from './KnowledgeBriefPanel'
import { KnowledgeSuggestionsPanel } from './KnowledgeSuggestionsPanel'
import { cn } from '@/lib/utils'

/**
 * ENG-1525 (ENG-1505 piece 8, 2/5) — Brand Setup › Knowledge: the client's knowledge shelf.
 *
 * One list of what the shelf holds — files, notes, ideas, past posts — each with an on/off switch
 * and a delete, under one Add button. The shapes come from the Mobbin references on the ticket:
 * ChatGPT Projects' sources list (one row per source, type and size at a glance) and Base44's
 * knowledge panel (add by upload or paste from one menu).
 *
 * Unlike the other Brand Setup screens this one works on a phone: adding a note or switching an
 * item off is a one-thumb job, and an owner may well do it from their phone.
 *
 * Who: the routes admit the client's owner and staff (`shelf-access.ts`). A review-only guest is
 * refused reading the shelf as well, so for them this renders one sentence and fetches nothing.
 * The knowledge brief (ENG-1526, `KnowledgeBriefPanel`) sits above the list and looks again after every change.
 */

type Composer = Exclude<KnowledgeItemKind, 'file'> | null

const GROUPS: ReadonlyArray<{ kind: KnowledgeItemKind; title: string; empty: string }> = [
  { kind: 'file', title: 'Files', empty: 'Pitch decks, reports, guides and past scripts.' },
  { kind: 'note', title: 'Notes', empty: 'Background in your own words: history, people, positions.' },
  { kind: 'idea', title: 'Ideas', empty: 'Two or three lines the client wants turned into a piece.' },
  { kind: 'post', title: 'Past posts', empty: 'The brand\'s own posts, so the writers learn how it already writes.' },
]

/** Long groups show this many rows until "Show all". */
const COLLAPSED_ROWS = 5

export function KnowledgeScreen({ workspaceId, canUse, isStaff = false }: { workspaceId: string; canUse: boolean; isStaff?: boolean }) {
  if (!canUse) {
    return (
      <p className="mx-auto w-full max-w-[760px] font-sans text-sm text-muted-foreground" data-testid="knowledge-private">
        {KNOWLEDGE_PRIVATE_NOTE}
      </p>
    )
  }
  return <Shelf workspaceId={workspaceId} isStaff={isStaff} />
}

function Shelf({ workspaceId, isStaff }: { workspaceId: string; isStaff: boolean }) {
  const base = `/api/w/${workspaceId}/knowledge`
  const [items, setItems] = useState<KnowledgeItemSummary[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [composer, setComposer] = useState<Composer>(null)
  const [uploading, setUploading] = useState<string[]>([])
  const [pulling, setPulling] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  // Bumped after every change, so the brief panel looks again (its rebuild is on the way).
  const [shelfVersion, setShelfVersion] = useState(0)
  const changed = () => setShelfVersion((n) => n + 1)

  const load = useCallback(async () => {
    try {
      const res = await fetch(base)
      if (!res.ok) throw new Error(String(res.status))
      setItems(((await res.json()) as { items: KnowledgeItemSummary[] }).items)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [base])

  useEffect(() => {
    void load()
  }, [load])

  const addItems = (added: KnowledgeItemSummary[]) => {
    if (added.length > 0) changed()
    setItems((current) => {
      const known = new Set((current ?? []).map((item) => item.id))
      return [...added.filter((item) => !known.has(item.id)), ...(current ?? [])]
    })
  }

  async function onFiles(files: FileList | null) {
    const picked = Array.from(files ?? [])
    if (fileInput.current) fileInput.current.value = ''
    if (picked.length === 0) return
    setUploading((current) => [...current, ...picked.map((file) => file.name)])
    // One at a time: each is read on the server, and a pile of parallel reads is what the rate limit is for.
    for (const file of picked) {
      const result = await uploadShelfFile(workspaceId, file)
      setUploading((current) => {
        const at = current.indexOf(file.name)
        return at < 0 ? current : [...current.slice(0, at), ...current.slice(at + 1)]
      })
      if (result.ok) {
        addItems([result.item])
        toast.success(
          result.item.truncated
            ? `Added "${result.item.title}". It is long, so only the first part was read.`
            : `Added "${result.item.title}".`,
        )
      } else {
        toast.error(result.error)
      }
    }
  }

  async function pullInstagram() {
    setPulling(true)
    try {
      const res = await fetch(`${base}/instagram`, { method: 'POST' })
      const data = (await res.json().catch(() => null)) as
        | { items?: KnowledgeItemSummary[]; alreadyOnShelf?: number; handle?: string; message?: string; error?: string }
        | null
      if (!res.ok) {
        toast.error(data?.error ?? 'Instagram could not be read just now. Try again later, or paste posts instead.')
        return
      }
      const added = data?.items ?? []
      addItems(added)
      if (data?.message) toast.message(data.message)
      else if (added.length === 0) toast.message(`Nothing new: all ${data?.alreadyOnShelf ?? 0} recent posts from @${data?.handle} are already here.`)
      else toast.success(`Added ${added.length} post${added.length === 1 ? '' : 's'} from @${data?.handle}.`)
    } catch {
      toast.error('Instagram could not be read just now. Try again later, or paste posts instead.')
    } finally {
      setPulling(false)
    }
  }

  async function setEnabled(item: KnowledgeItemSummary, isEnabled: boolean) {
    setItems((current) => current?.map((row) => (row.id === item.id ? { ...row, isEnabled } : row)) ?? null)
    const res = await fetch(`${base}/${item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isEnabled }),
    }).catch(() => null)
    if (!res?.ok) {
      setItems((current) => current?.map((row) => (row.id === item.id ? { ...row, isEnabled: !isEnabled } : row)) ?? null)
      toast.error(`"${item.title}" could not be switched ${isEnabled ? 'on' : 'off'}. Try again.`)
    } else {
      changed()
    }
  }

  async function remove(item: KnowledgeItemSummary) {
    const res = await fetch(`${base}/${item.id}`, { method: 'DELETE' }).catch(() => null)
    // 404 means it is already gone, which is what was asked.
    if (res?.ok || res?.status === 404) {
      setItems((current) => current?.filter((row) => row.id !== item.id) ?? null)
      changed()
      toast.success(`Deleted "${item.title}".`)
    } else {
      toast.error(`"${item.title}" could not be deleted. Try again.`)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[760px] space-y-4" data-testid="knowledge-shelf">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-sans text-sm text-muted-foreground">{KNOWLEDGE_HOW_IT_IS_USED}</p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="h-11 gap-1.5 lg:h-9" data-testid="knowledge-add">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem onSelect={() => fileInput.current?.click()} data-testid="knowledge-add-file">
              <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
              Upload files
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setComposer('note')} data-testid="knowledge-add-note">
              <StickyNote className="mr-2 h-4 w-4" aria-hidden="true" />
              Paste a note
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setComposer('idea')} data-testid="knowledge-add-idea">
              <Lightbulb className="mr-2 h-4 w-4" aria-hidden="true" />
              Add an idea
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void pullInstagram()} disabled={pulling} data-testid="knowledge-pull-instagram">
              <Instagram className="mr-2 h-4 w-4" aria-hidden="true" />
              Pull recent Instagram posts
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setComposer('post')} data-testid="knowledge-add-post">
              <FileText className="mr-2 h-4 w-4" aria-hidden="true" />
              Paste a past post
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={SHELF_FILE_ACCEPT}
          className="hidden"
          onChange={(event) => void onFiles(event.target.files)}
          data-testid="knowledge-file-input"
        />
      </div>
      <KnowledgeBriefPanel workspaceId={workspaceId} isStaff={isStaff} shelfVersion={shelfVersion} shelfItems={items?.length ?? 0} />
      <KnowledgeSuggestionsPanel workspaceId={workspaceId} isStaff={isStaff} />

      <p className="font-sans text-xs text-muted-foreground">
        Files: PDF, Word or PowerPoint, up to {SHELF_MAX_FILE_BYTES / 1024 / 1024} MB each. We read the
        text of the first {SHELF_DOCUMENT_LIMITS.maxPages} pages; pictures and scanned pages are not read.
      </p>

      {composer && (
        <PasteComposer
          // A fresh form per kind: a note's title must never ride along on an idea.
          key={composer}
          kind={composer}
          onCancel={() => setComposer(null)}
          onSave={async (body) => {
            const res = await fetch(base, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ kind: composer, ...body }),
            }).catch(() => null)
            const data = (await res?.json().catch(() => null)) as { item?: KnowledgeItemSummary; error?: string } | null
            if (!res?.ok || !data?.item) {
              toast.error(data?.error ?? 'That could not be saved. Try again.')
              return false
            }
            addItems([data.item])
            setComposer(null)
            toast.success(`Added "${data.item.title}".`)
            return true
          }}
        />
      )}

      {pulling && (
        <Working label="Reading the client's recent Instagram posts. This takes up to a minute." testId="knowledge-pulling" />
      )}
      {uploading.map((name, n) => (
        <Working key={`${name}-${n}`} label={`Reading "${name}"…`} testId="knowledge-uploading" />
      ))}

      {loadFailed && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 font-sans text-sm text-amber-900">
          The shelf could not be loaded.
          <Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button>
        </div>
      )}
      {!items && !loadFailed && <Working label="Loading the shelf…" testId="knowledge-loading" />}

      {items && items.length === 0 && uploading.length === 0 && (
        <div className="rounded-lg border border-dashed border-border px-5 py-8 text-center" data-testid="knowledge-empty">
          <p className="font-display text-lg font-semibold text-foreground">Nothing on the shelf yet</p>
          <p className="mx-auto mt-1 max-w-[460px] font-sans text-sm text-muted-foreground">
            Add what this client knows that a writer could not find online: their deck, their notes,
            the ideas they want made, and the posts that show how they write.
          </p>
        </div>
      )}

      {items && items.length > 0 && GROUPS.map((group) => {
        const rows = items.filter((item) => item.kind === group.kind)
        return rows.length > 0 ? (
          <Group key={group.kind} title={group.title} rows={rows} onToggle={setEnabled} onDelete={remove} />
        ) : null
      })}
    </div>
  )
}

function Working({ label, testId }: { label: string; testId: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-3 font-sans text-sm text-muted-foreground" data-testid={testId} role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {label}
    </div>
  )
}

const COMPOSER_COPY: Record<Exclude<Composer, null>, { title: string; placeholder: string; link: string | null }> = {
  note: { title: 'Paste a note', placeholder: 'Background the writers should know: who the client is, what they believe, how they explain things.', link: null },
  idea: { title: 'Add an idea', placeholder: 'Two or three lines, as the client said them.', link: 'Link it came from (optional)' },
  post: { title: 'Paste a past post', placeholder: 'The caption, as it was posted.', link: 'Link to the post (optional)' },
}

function PasteComposer({
  kind,
  onCancel,
  onSave,
}: {
  kind: Exclude<Composer, null>
  onCancel: () => void
  onSave: (body: { title: string; text: string; url: string }) => Promise<boolean>
}) {
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const copy = COMPOSER_COPY[kind]
  const max = SHELF_TEXT_MAX_CHARS[kind]
  const over = text.length > max

  return (
    <form
      className="space-y-3 rounded-lg border border-border bg-card p-4"
      data-testid={`knowledge-composer-${kind}`}
      onSubmit={async (event) => {
        event.preventDefault()
        setSaving(true)
        await onSave({ title, text, url })
        setSaving(false)
      }}
    >
      <p className="font-display text-base font-semibold text-foreground">{copy.title}</p>
      {kind === 'note' && (
        <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Title (optional)" maxLength={200} aria-label="Title" />
      )}
      <Textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={copy.placeholder}
        rows={kind === 'note' ? 8 : 4}
        aria-label={copy.title}
        autoFocus
      />
      {copy.link && (
        <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder={copy.link} inputMode="url" aria-label={copy.link} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={cn('font-sans text-xs', over ? 'text-destructive' : 'text-muted-foreground')}>
          {text.length.toLocaleString('en-US')} / {max.toLocaleString('en-US')} characters
          {over && kind === 'note' ? ' — upload longer material as a file' : ''}
        </span>
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="h-11 lg:h-9" onClick={onCancel}>Cancel</Button>
          <Button type="submit" className="h-11 lg:h-9" disabled={saving || over || !text.trim()} data-testid="knowledge-composer-save">
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
            Add
          </Button>
        </div>
      </div>
    </form>
  )
}

function Group({
  title,
  rows,
  onToggle,
  onDelete,
}: {
  title: string
  rows: KnowledgeItemSummary[]
  onToggle: (item: KnowledgeItemSummary, isEnabled: boolean) => Promise<void>
  onDelete: (item: KnowledgeItemSummary) => Promise<void>
}) {
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? rows : rows.slice(0, COLLAPSED_ROWS)
  const off = rows.filter((row) => !row.isEnabled).length
  return (
    <section className="rounded-lg border border-border bg-card" data-testid={`knowledge-group-${rows[0].kind}`}>
      <header className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-2.5">
        <h2 className="font-display text-base font-semibold text-foreground">
          {title} <span className="font-sans text-sm font-normal text-muted-foreground">{rows.length}</span>
        </h2>
        {off > 0 && <span className="font-sans text-xs text-muted-foreground">{off} switched off</span>}
      </header>
      <ul className="divide-y divide-border">
        {shown.map((item) => (
          <Row key={item.id} item={item} onToggle={onToggle} onDelete={onDelete} />
        ))}
      </ul>
      {rows.length > COLLAPSED_ROWS && (
        <button
          type="button"
          className="w-full border-t border-border px-4 py-2.5 text-left font-sans text-sm font-semibold text-primary hover:bg-accent"
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  )
}

const KIND_ICON: Record<KnowledgeItemKind, typeof FileText> = {
  file: FileText,
  note: StickyNote,
  idea: Lightbulb,
  post: Instagram,
}

function shortDate(iso: string | null): string | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** The one line under a row's title: what it is, how big, and when. */
export function itemMeta(item: KnowledgeItemSummary): string {
  const parts: string[] = []
  if (item.kind === 'file') {
    parts.push((item.fileKind ?? 'file').toUpperCase())
    if (item.pageCount) parts.push(`${item.pageCount} ${item.fileKind === 'pptx' ? 'slide' : 'page'}${item.pageCount === 1 ? '' : 's'}`)
  }
  parts.push(`${item.charCount.toLocaleString('en-US')} characters`)
  if (item.truncated) parts.push('only the first part was read')
  const posted = item.kind === 'post' ? shortDate(item.postedAt) : null
  parts.push(posted ? `posted ${posted}` : `added ${shortDate(item.createdAt) ?? ''}`.trim())
  return parts.join(' · ')
}

function Row({
  item,
  onToggle,
  onDelete,
}: {
  item: KnowledgeItemSummary
  onToggle: (item: KnowledgeItemSummary, isEnabled: boolean) => Promise<void>
  onDelete: (item: KnowledgeItemSummary) => Promise<void>
}) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const Icon = KIND_ICON[item.kind]
  return (
    <li className="flex items-start gap-3 px-4 py-3" data-testid="knowledge-item" data-enabled={item.isEnabled}>
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', item.isEnabled ? 'text-foreground' : 'text-muted-foreground/60')} aria-hidden="true" />
      <div className={cn('min-w-0 flex-1 space-y-0.5', !item.isEnabled && 'opacity-60')}>
        <p className="break-words font-sans text-sm font-medium text-foreground">{item.title}</p>
        {item.kind !== 'file' && item.preview !== item.title && (
          <p className="line-clamp-2 font-sans text-xs text-muted-foreground">{item.preview}</p>
        )}
        <p className="flex flex-wrap items-center gap-x-2 font-sans text-xs text-muted-foreground">
          <span>{itemMeta(item)}</span>
          {item.sourceUrl && (
            <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
              Open <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
          {!item.isEnabled && <span className="font-medium">Off</span>}
        </p>
        {confirming && (
          <div className="flex flex-wrap items-center gap-2 pt-1.5" role="group" aria-label="Confirm delete">
            <span className="font-sans text-xs text-foreground">Delete this for good?</span>
            <Button
              size="sm"
              variant="destructive"
              className="h-9"
              disabled={deleting}
              data-testid="knowledge-delete-confirm"
              onClick={async () => {
                setDeleting(true)
                await onDelete(item)
                setDeleting(false)
                setConfirming(false)
              }}
            >
              {deleting && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              Delete
            </Button>
            <Button size="sm" variant="outline" className="h-9" onClick={() => setConfirming(false)}>Keep</Button>
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {/* A 44px tap area around the 20px switch: this screen is meant to work on a phone. */}
        <label className="flex h-11 w-11 cursor-pointer items-center justify-center lg:h-9 lg:w-9">
          <Switch
            checked={item.isEnabled}
            onCheckedChange={(checked) => void onToggle(item, checked)}
            aria-label={item.isEnabled ? `Switch off "${item.title}"` : `Switch on "${item.title}"`}
            data-testid="knowledge-item-switch"
          />
        </label>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 text-muted-foreground hover:text-destructive lg:h-9 lg:w-9"
          aria-label={`Delete "${item.title}"`}
          onClick={() => setConfirming(true)}
          data-testid="knowledge-item-delete"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </li>
  )
}
