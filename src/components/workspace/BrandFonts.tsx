'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { BrandTile, TileAction } from './brand/BrandTile'
import { FontPickerDialog, type BookFont } from './brand/FontPickerDialog'

const FONT_ROLES = ['heading', 'body', 'accent'] as const
type FontRole = typeof FONT_ROLES[number]

interface BrandFont {
  id: string
  family_name: string
  font_weight: number
  font_style: string
  license_name: string
  status: string
}
interface CatalogFont extends BrandFont { category: string; tags: string[] }
interface FontSelection { role: FontRole; system_font_id?: string | null; uploaded_font_id?: string | null }

const ROLE_LABELS: Record<FontRole, string> = { heading: 'Heading', body: 'Body', accent: 'Accent' }
const ROLE_TARGET_WEIGHT: Record<FontRole, number> = { heading: 800, body: 500, accent: 700 }

/**
 * ENG-1332 — the Identity screen's Fonts tile: the three picked families first, as a short list;
 * the pickers, the upload and the licence check open with "Change". `learned` is the sentence the
 * sources' read wrote about their type — what the renderer falls back to when nothing is picked —
 * shown so the two never seem to disagree.
 *
 * ENG-1567 — "Change" opens the font picker (fonts matched to their posts); its "Pick from the full
 * list" opens the pickers and upload below, as Change did before.
 */
export function BrandFonts({
  workspaceId,
  canEdit = true,
  learned,
  bookFonts,
  reloadKey = 0,
  onPickerSaved,
  children,
}: {
  workspaceId: string
  canEdit?: boolean
  learned?: string | null
  /** ENG-1566 — the brand book's fonts, offered in the picker under their role. */
  bookFonts?: BookFont[]
  /** ENG-1566 — bumped when a brand book font was applied, so the list reloads. */
  reloadKey?: number
  /** ENG-1566 — after the picker saved: the brand book suggestion reloads (the picker may have used its font). */
  onPickerSaved?: () => void
  /** ENG-1566 — the brand book's suggestion, under the fonts. */
  children?: React.ReactNode
}) {
  const [editing, setEditing] = useState(false)
  const [picking, setPicking] = useState(false)
  // Set once the finder refuses this person (not staff): Change then opens the full list directly.
  const [finderRefused, setFinderRefused] = useState(false)
  const [fonts, setFonts] = useState<BrandFont[]>([])
  const [catalog, setCatalog] = useState<CatalogFont[]>([])
  const [selections, setSelections] = useState<Partial<Record<FontRole, FontSelection>>>({})
  const [uploadRole, setUploadRole] = useState<FontRole>('heading')
  const [licenseName, setLicenseName] = useState('Client-provided licence')
  const [attested, setAttested] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/w/${workspaceId}/brand-kit/fonts`).finally(() => setLoaded(true))
    if (!response.ok) return
    const payload = await response.json()
    setFonts(payload.fonts ?? [])
    setCatalog(payload.catalog ?? [])
    setSelections(Object.fromEntries((payload.selections ?? []).map((selection: FontSelection) => [selection.role, selection])))
  }, [workspaceId])
  useEffect(() => { void refresh() }, [refresh, reloadKey])

  const catalogByRole = useMemo(() => Object.fromEntries(FONT_ROLES.map((role) => {
    const byFamily = new Map<string, CatalogFont>()
    for (const font of catalog) {
      const current = byFamily.get(font.family_name)
      if (!current || Math.abs(font.font_weight - ROLE_TARGET_WEIGHT[role]) < Math.abs(current.font_weight - ROLE_TARGET_WEIGHT[role])) {
        byFamily.set(font.family_name, font)
      }
    }
    return [role, [...byFamily.values()].sort((a, b) => a.family_name.localeCompare(b.family_name))]
  })) as Record<FontRole, CatalogFont[]>, [catalog])

  async function upload(file: File) {
    if (!attested || !licenseName.trim()) { toast.error('Confirm the font licence before uploading'); return }
    setBusy(true)
    try {
      const form = new FormData()
      form.set('file', file); form.set('licenseName', licenseName.trim()); form.set('licenseAttested', 'true'); form.set('role', uploadRole)
      const response = await fetch(`/api/w/${workspaceId}/brand-kit/fonts`, { method: 'POST', body: form })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error ?? 'Upload failed')
      toast.success(`${payload.font.family_name} selected for ${ROLE_LABELS[uploadRole].toLowerCase()}`)
      setAttested(false); await refresh()
    } catch (error) { toast.error((error as Error).message) } finally {
      setBusy(false); if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function remove(id: string) {
    setBusy(true)
    const response = await fetch(`/api/w/${workspaceId}/brand-kit/fonts`, {
      method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }),
    })
    if (response.ok) { toast.success('Font removed'); await refresh() }
    else toast.error((await response.json()).error ?? 'Delete failed')
    setBusy(false)
  }

  async function selectFont(role: FontRole, value: string) {
    const [kind, id] = value.split(':')
    if (!id) return
    setBusy(true)
    const response = await fetch(`/api/w/${workspaceId}/brand-kit/fonts`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role, ...(kind === 'system' ? { systemFontId: id } : { uploadedFontId: id }) }),
    })
    if (response.ok) { toast.success(`${ROLE_LABELS[role]} font selected`); await refresh() }
    else toast.error((await response.json()).error ?? 'Selection failed')
    setBusy(false)
  }

  const familyOf = (role: FontRole): string | null => {
    const selected = selections[role]
    if (selected?.uploaded_font_id) return fonts.find((font) => font.id === selected.uploaded_font_id)?.family_name ?? null
    if (selected?.system_font_id) return catalog.find((font) => font.id === selected.system_font_id)?.family_name ?? null
    return null
  }
  const picked = FONT_ROLES.filter((role) => familyOf(role))

  return (
    <BrandTile
      title="Fonts"
      testId="fonts-tile"
      note={!loaded ? 'Loading…' : picked.length > 0 ? 'Carousels, graphics and videos are set in these.' : 'None picked yet.'}
      action={canEdit ? <TileAction onClick={() => (editing ? setEditing(false) : finderRefused ? setEditing(true) : setPicking(true))}>{editing ? 'Done' : 'Change'}</TileAction> : undefined}
    >
      <dl className="space-y-1.5">
        {FONT_ROLES.map((role) => (
          <div key={role} className="flex items-baseline gap-3 font-sans text-sm">
            <dt className="w-20 shrink-0 text-xs text-muted-foreground">{ROLE_LABELS[role]}</dt>
            <dd className="min-w-0 truncate font-medium text-foreground">{familyOf(role) ?? '—'}</dd>
          </div>
        ))}
      </dl>
      {picked.length < FONT_ROLES.length && learned && (
        <p className="font-sans text-xs text-muted-foreground">Read from their sources: {learned}. Used where no font is picked.</p>
      )}
      {children}
      {canEdit && (
        <FontPickerDialog
          workspaceId={workspaceId}
          open={picking}
          onOpenChange={setPicking}
          onSaved={() => { void refresh(); onPickerSaved?.() }}
          onFullList={(refused) => { if (refused) setFinderRefused(true); setPicking(false); setEditing(true) }}
          bookFonts={bookFonts}
        />
      )}
      {editing && (
      <div className="space-y-4 border-t border-border pt-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {FONT_ROLES.map((role) => {
          const selected = selections[role]
          const value = selected?.system_font_id ? `system:${selected.system_font_id}` : selected?.uploaded_font_id ? `upload:${selected.uploaded_font_id}` : ''
          return <div key={role} className="space-y-1">
            <Label htmlFor={`catalog-${role}-font`} className="text-xs">{ROLE_LABELS[role]} font</Label>
            <select id={`catalog-${role}-font`} value={value} disabled={busy || !canEdit} onChange={(event) => void selectFont(role, event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="" disabled>Select a font</option>
              {fonts.filter((font) => font.status === 'active').map((font) => <option key={`upload:${font.id}`} value={`upload:${font.id}`}>{font.family_name} · uploaded</option>)}
              {catalogByRole[role].map((font) => <option key={`system:${font.id}`} value={`system:${font.id}`}>{font.family_name} · {font.font_weight} · {font.category}</option>)}
            </select>
          </div>
        })}
      </div>
      {canEdit && (
      <div className="grid gap-2 sm:grid-cols-[180px_1fr_auto]">
        <div><Label htmlFor="font-role" className="text-xs">Use uploaded font for</Label><select id="font-role" value={uploadRole} onChange={(event) => setUploadRole(event.target.value as FontRole)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">{FONT_ROLES.map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}</select></div>
        <div><Label htmlFor="font-license" className="text-xs">Licence name</Label><Input id="font-license" value={licenseName} onChange={(event) => setLicenseName(event.target.value)} /></div>
        <div className="flex items-end"><Button type="button" variant="outline" disabled={busy || !attested} onClick={() => inputRef.current?.click()}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}Upload TTF/OTF</Button></div>
      </div>
      )}
      {canEdit && (
      <label className="flex items-start gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={attested} onChange={(event) => setAttested(event.target.checked)} className="mt-0.5" />I confirm this client has the right to use this font in generated brand content.</label>
      )}
      <input ref={inputRef} type="file" accept=".ttf,.otf,font/ttf,font/otf" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file) }} />
      {fonts.filter((font) => font.status === 'active').map((font) => (
        <div key={font.id} className="flex items-center justify-between rounded-md bg-muted/40 px-3 py-2 text-xs">
          <span><strong>{font.family_name}</strong> · {font.font_weight} {font.font_style} · {font.license_name}</span>
          {canEdit && (
            <button type="button" disabled={busy} onClick={() => void remove(font.id)} title="Remove font"><Trash2 className="h-3.5 w-3.5" /></button>
          )}
        </div>
      ))}
      </div>
      )}
    </BrandTile>
  )
}
