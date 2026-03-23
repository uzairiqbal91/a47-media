'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { toast } from 'sonner'
import type { BrandKit, BrandColors } from '@/types/brand-kit'
import {
  DEFAULT_BRAND_COLORS,
  MAX_GUIDELINES_LENGTH,
  MAX_AVATAR_SIZE,
  ALLOWED_AVATAR_TYPES,
} from '@/types/brand-kit'
import { Loader2, Upload, Trash2, Palette, FileText, User } from 'lucide-react'

const COLOR_FIELDS: { key: keyof BrandColors; label: string }[] = [
  { key: 'primary', label: 'Primary' },
  { key: 'secondary', label: 'Secondary' },
  { key: 'accent', label: 'Accent' },
  { key: 'background', label: 'Background' },
  { key: 'text', label: 'Text' },
]

export default function WorkspaceBrandPage() {
  const { workspace } = useWorkspace()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [deletingAvatar, setDeletingAvatar] = useState(false)

  const [colors, setColors] = useState<BrandColors>(DEFAULT_BRAND_COLORS)
  const [guidelines, setGuidelines] = useState('')
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)

  // Fetch brand kit on mount
  useEffect(() => {
    let cancelled = false

    async function fetchBrandKit() {
      try {
        const res = await fetch(`/api/w/${workspace.id}/brand-kit`)
        if (!res.ok) throw new Error('Failed to fetch brand kit')

        const data: { success: boolean; brandKit: BrandKit | null } = await res.json()

        if (cancelled) return

        if (data.brandKit) {
          setColors(data.brandKit.colors ?? DEFAULT_BRAND_COLORS)
          setGuidelines(data.brandKit.guidelines ?? '')
          setAvatarUrl(data.brandKit.avatar_url ?? null)
        } else {
          setColors(DEFAULT_BRAND_COLORS)
          setGuidelines('')
          setAvatarUrl(null)
        }
      } catch (err) {
        console.error('Error fetching brand kit:', err)
        toast.error('Failed to load brand kit')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    fetchBrandKit()
    return () => { cancelled = true }
  }, [workspace.id])

  // Save colors + guidelines
  const handleSave = useCallback(async () => {
    setSaving(true)
    try {
      const res = await fetch(`/api/w/${workspace.id}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ colors, guidelines }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to save')
      }

      toast.success('Brand kit saved')
    } catch (err: unknown) {
      console.error('Error saving brand kit:', err)
      toast.error(err instanceof Error ? err.message : 'Failed to save brand kit')
    } finally {
      setSaving(false)
    }
  }, [workspace.id, colors, guidelines])

  // Upload avatar
  const handleAvatarUpload = useCallback(async (file: File) => {
    if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
      toast.error('File must be PNG, JPEG, WebP, or GIF')
      return
    }
    if (file.size > MAX_AVATAR_SIZE) {
      toast.error('File must be under 10MB')
      return
    }

    setUploadingAvatar(true)
    try {
      const formData = new FormData()
      formData.append('file', file)

      const res = await fetch(`/api/w/${workspace.id}/brand-kit/avatar`, {
        method: 'POST',
        body: formData,
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to upload avatar')
      }

      const data: { success: boolean; avatar_url: string } = await res.json()
      setAvatarUrl(data.avatar_url)
      toast.success('Avatar uploaded')
    } catch (err: unknown) {
      console.error('Error uploading avatar:', err)
      toast.error(err instanceof Error ? err.message : 'Failed to upload avatar')
    } finally {
      setUploadingAvatar(false)
    }
  }, [workspace.id])

  // Delete avatar
  const handleAvatarDelete = useCallback(async () => {
    setDeletingAvatar(true)
    try {
      const res = await fetch(`/api/w/${workspace.id}/brand-kit/avatar`, {
        method: 'DELETE',
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to delete avatar')
      }

      setAvatarUrl(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      toast.success('Avatar removed')
    } catch (err: unknown) {
      console.error('Error deleting avatar:', err)
      toast.error(err instanceof Error ? err.message : 'Failed to delete avatar')
    } finally {
      setDeletingAvatar(false)
    }
  }, [workspace.id])

  // Color change handler
  const handleColorChange = useCallback((key: keyof BrandColors, value: string) => {
    setColors(prev => ({ ...prev, [key]: value }))
  }, [])

  // File input change
  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleAvatarUpload(file)
  }, [handleAvatarUpload])

  // Drop handler
  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    const file = e.dataTransfer.files?.[0]
    if (file) handleAvatarUpload(file)
  }, [handleAvatarUpload])

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
  }, [])

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="flex-1 flex flex-col p-6 max-w-3xl space-y-8">
      <div>
        <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-semibold text-foreground">
          Brand Setup
        </h2>
        <p className="font-['Montserrat',sans-serif] text-sm text-muted-foreground mt-1">
          Configure brand colors, guidelines, and avatar for content generation.
        </p>
      </div>

      <Separator />

      {/* Brand Colors */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Palette className="h-4 w-4 text-muted-foreground" />
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-base font-semibold text-foreground">
            Brand Colors
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {COLOR_FIELDS.map(({ key, label }) => (
            <div key={key} className="space-y-2">
              <Label
                htmlFor={`color-${key}`}
                className="font-['Montserrat',sans-serif] text-sm text-foreground"
              >
                {label}
              </Label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  id={`color-${key}`}
                  value={colors[key]}
                  onChange={e => handleColorChange(key, e.target.value)}
                  className="h-10 w-12 rounded border border-border cursor-pointer bg-transparent p-0.5"
                />
                <Input
                  value={colors[key]}
                  onChange={e => {
                    const v = e.target.value
                    if (/^#[0-9A-Fa-f]{0,6}$/.test(v) || v === '') {
                      handleColorChange(key, v)
                    }
                  }}
                  onBlur={() => {
                    if (!/^#[0-9A-Fa-f]{6}$/.test(colors[key])) {
                      handleColorChange(key, DEFAULT_BRAND_COLORS[key])
                    }
                  }}
                  placeholder="#000000"
                  className="font-['Montserrat',sans-serif] font-mono text-sm h-10"
                  maxLength={7}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      <Separator />

      {/* Brand Guidelines */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-muted-foreground" />
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-base font-semibold text-foreground">
            Brand Guidelines
          </h3>
        </div>
        <div className="space-y-2">
          <textarea
            value={guidelines}
            onChange={e => {
              if (e.target.value.length <= MAX_GUIDELINES_LENGTH) {
                setGuidelines(e.target.value)
              }
            }}
            placeholder="Describe your brand voice, tone, style preferences, key messaging pillars, and any content rules..."
            rows={6}
            className="font-['Montserrat',sans-serif] w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring resize-y"
          />
          <p className="font-['Montserrat',sans-serif] text-xs text-muted-foreground text-right">
            {guidelines.length}/{MAX_GUIDELINES_LENGTH}
          </p>
        </div>
      </section>

      <Separator />

      {/* Brand Avatar */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <User className="h-4 w-4 text-muted-foreground" />
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-base font-semibold text-foreground">
            Brand Avatar
          </h3>
        </div>
        <p className="font-['Montserrat',sans-serif] text-sm text-muted-foreground">
          Upload an AI avatar image for video generation. PNG, JPEG, WebP, or GIF up to 10MB.
        </p>

        {avatarUrl ? (
          <div className="flex items-start gap-4">
            <div className="relative h-32 w-32 rounded-lg border border-border overflow-hidden bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={avatarUrl}
                alt="Brand avatar"
                className="h-full w-full object-cover"
              />
            </div>
            <Button
              variant="destructive"
              size="sm"
              onClick={handleAvatarDelete}
              disabled={deletingAvatar}
            >
              {deletingAvatar ? (
                <Loader2 className="h-4 w-4 animate-spin mr-1" />
              ) : (
                <Trash2 className="h-4 w-4 mr-1" />
              )}
              Remove
            </Button>
          </div>
        ) : (
          <div
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onClick={() => fileInputRef.current?.click()}
            className="flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border bg-muted/50 p-8 cursor-pointer hover:border-foreground/30 transition-colors"
          >
            {uploadingAvatar ? (
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            ) : (
              <>
                <Upload className="h-8 w-8 text-muted-foreground" />
                <p className="font-['Montserrat',sans-serif] text-sm text-muted-foreground">
                  Drop an image here or click to upload
                </p>
              </>
            )}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_AVATAR_TYPES.join(',')}
          onChange={handleFileChange}
          className="hidden"
        />
      </section>

      <Separator />

      {/* Save Button */}
      <div className="flex justify-end pb-8">
        <Button onClick={handleSave} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
          Save Brand Kit
        </Button>
      </div>
    </div>
  )
}
