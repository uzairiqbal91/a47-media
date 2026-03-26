'use client'

import { useState, useRef, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils/cn'
import type {
  BrandKit,
  BrandColors,
  BrandKitTemplate,
  TemplateCategory
} from '@/types/brand-kit'
import {
  DEFAULT_BRAND_COLORS,
  TEMPLATE_CATEGORIES,
  MAX_TEMPLATES,
  MAX_GUIDELINES_LENGTH,
  MAX_AVATAR_SIZE,
  ALLOWED_AVATAR_TYPES
} from '@/types/brand-kit'
import { getTemplates as getFigmaTemplates } from '@/lib/figma/api'
import type { TemplateListItem } from '@/lib/figma/api'

type TabType = 'colors' | 'templates' | 'guidelines' | 'avatar'

interface BrandKitFormProps {
  initialData: BrandKit | null
}

export function BrandKitForm({ initialData }: BrandKitFormProps) {
  const [activeTab, setActiveTab] = useState<TabType>('colors')
  const [isLoading, setIsLoading] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Form state
  const [colors, setColors] = useState<BrandColors>(initialData?.colors || DEFAULT_BRAND_COLORS)
  const [templates, setTemplates] = useState<BrandKitTemplate[]>(initialData?.templates || [])
  const [guidelines, setGuidelines] = useState(initialData?.guidelines || '')
  const [avatarUrl, setAvatarUrl] = useState(initialData?.avatar_url || '')

  // Template form state
  const [showTemplateForm, setShowTemplateForm] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<BrandKitTemplate | null>(null)
  const [templateForm, setTemplateForm] = useState({
    name: '',
    figma_url: '',
    category: 'carousel' as TemplateCategory,
    thumbnail_url: '',
  })

  // Figma templates for linking
  const [figmaTemplates, setFigmaTemplates] = useState<TemplateListItem[]>([])
  const [figmaLoading, setFigmaLoading] = useState(false)

  useEffect(() => {
    if (activeTab === 'templates') {
      setFigmaLoading(true)
      getFigmaTemplates()
        .then(setFigmaTemplates)
        .catch(() => {}) // Silently fail — Figma linking is optional
        .finally(() => setFigmaLoading(false))
    }
  }, [activeTab])

  const handleLinkFigma = (templateId: string, figmaId: string) => {
    setTemplates(prev => prev.map(t =>
      t.id === templateId
        ? { ...t, figma_template_id: figmaId || undefined }
        : t
    ))
  }

  // Avatar upload ref
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false)

  const tabs = [
    { id: 'colors' as const, label: 'Colors', icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
      </svg>
    )},
    { id: 'templates' as const, label: 'Templates', icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" />
      </svg>
    )},
    { id: 'guidelines' as const, label: 'Guidelines', icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
      </svg>
    )},
    { id: 'avatar' as const, label: 'AI Avatar', icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
      </svg>
    )},
  ]

  const handleSave = async () => {
    setIsLoading(true)
    setMessage(null)

    try {
      const response = await fetch('/api/brand-kit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          colors,
          templates,
          guidelines,
          avatar_url: avatarUrl,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to save brand kit')
      }

      setMessage({ type: 'success', text: 'Brand kit saved successfully!' })
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to save brand kit' })
    } finally {
      setIsLoading(false)
    }
  }

  const handleColorChange = (key: keyof BrandColors, value: string) => {
    setColors(prev => ({ ...prev, [key]: value }))
  }

  const handleAddTemplate = () => {
    if (!templateForm.name || !templateForm.figma_url) return
    if (!templateForm.figma_url.includes('figma.com')) {
      setMessage({ type: 'error', text: 'Please enter a valid Figma URL' })
      return
    }

    const newTemplate: BrandKitTemplate = {
      id: editingTemplate?.id || crypto.randomUUID(),
      name: templateForm.name,
      figma_url: templateForm.figma_url,
      category: templateForm.category,
      thumbnail_url: templateForm.thumbnail_url || undefined,
      created_at: editingTemplate?.created_at || new Date().toISOString(),
    }

    if (editingTemplate) {
      setTemplates(prev => prev.map(t => t.id === editingTemplate.id ? newTemplate : t))
    } else {
      if (templates.length >= MAX_TEMPLATES) {
        setMessage({ type: 'error', text: `Maximum ${MAX_TEMPLATES} templates allowed` })
        return
      }
      setTemplates(prev => [...prev, newTemplate])
    }

    setTemplateForm({ name: '', figma_url: '', category: 'carousel', thumbnail_url: '' })
    setShowTemplateForm(false)
    setEditingTemplate(null)
  }

  const handleEditTemplate = (template: BrandKitTemplate) => {
    setEditingTemplate(template)
    setTemplateForm({
      name: template.name,
      figma_url: template.figma_url,
      category: template.category,
      thumbnail_url: template.thumbnail_url || '',
    })
    setShowTemplateForm(true)
  }

  const handleDeleteTemplate = (id: string) => {
    setTemplates(prev => prev.filter(t => t.id !== id))
  }

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > MAX_AVATAR_SIZE) {
      setMessage({ type: 'error', text: 'File must be under 10MB' })
      return
    }

    if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
      setMessage({ type: 'error', text: 'File must be PNG, JPEG, WebP, or GIF' })
      return
    }

    setIsUploadingAvatar(true)
    setMessage(null)

    try {
      const formData = new FormData()
      formData.append('file', file)

      const response = await fetch('/api/brand-kit/avatar', {
        method: 'POST',
        body: formData,
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to upload avatar')
      }

      setAvatarUrl(data.avatar_url)
      setMessage({ type: 'success', text: 'Avatar uploaded successfully!' })
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to upload avatar' })
    } finally {
      setIsUploadingAvatar(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  const handleRemoveAvatar = async () => {
    setIsUploadingAvatar(true)
    setMessage(null)

    try {
      const response = await fetch('/api/brand-kit/avatar', {
        method: 'DELETE',
      })

      if (!response.ok) {
        throw new Error('Failed to remove avatar')
      }

      setAvatarUrl('')
      setMessage({ type: 'success', text: 'Avatar removed successfully!' })
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to remove avatar' })
    } finally {
      setIsUploadingAvatar(false)
    }
  }

  return (
    <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden">
      {/* Message */}
      {message && (
        <div className={cn(
          'mx-6 mt-6 p-4 rounded-xl',
          message.type === 'success'
            ? 'bg-green-50 border border-green-200 text-green-800'
            : 'bg-destructive/5 border border-destructive/20 text-destructive'
        )}>
          <div className="flex items-start gap-3">
            {message.type === 'success' ? (
              <svg className="w-5 h-5 flex-shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
            ) : (
              <svg className="w-5 h-5 flex-shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
              </svg>
            )}
            <p className="text-sm font-medium">{message.text}</p>
          </div>
        </div>
      )}

      {/* Tab Navigation */}
      <div className="border-b border-border bg-white/60">
        <div className="flex">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'flex-1 flex items-center justify-center gap-2 px-6 py-4 text-sm font-semibold transition-all',
                activeTab === tab.id
                  ? 'text-brand border-b-2 border-brand bg-white/80'
                  : 'text-muted-foreground hover:text-brand hover:bg-white/40'
              )}
            >
              {tab.icon}
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Tab Content */}
      <div className="p-6">
        {/* Colors Tab */}
        {activeTab === 'colors' && (
          <div className="space-y-6">
            <p className="text-muted-foreground text-sm mb-6">
              Define your brand color palette. These colors will be referenced when generating visual content.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {(['primary', 'secondary', 'accent', 'background', 'text'] as const).map((colorKey) => (
                <div key={colorKey} className="space-y-2">
                  <label className="block text-sm font-semibold text-muted-foreground capitalize">
                    {colorKey}
                  </label>
                  <div className="flex gap-3">
                    <input
                      type="color"
                      value={colors[colorKey]}
                      onChange={(e) => handleColorChange(colorKey, e.target.value)}
                      className="w-12 h-12 rounded-lg border border-border cursor-pointer"
                    />
                    <input
                      type="text"
                      value={colors[colorKey]}
                      onChange={(e) => handleColorChange(colorKey, e.target.value)}
                      placeholder="#000000"
                      className="flex-1 px-4 py-3 border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent font-mono text-sm"
                    />
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setColors(DEFAULT_BRAND_COLORS)}
              className="text-sm text-muted-foreground hover:text-brand transition-colors"
            >
              Reset to defaults
            </button>
          </div>
        )}

        {/* Templates Tab */}
        {activeTab === 'templates' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <p className="text-muted-foreground text-sm">
                Add Figma links to your design templates. Currently for manual reference.
              </p>
              <button
                type="button"
                onClick={() => {
                  setShowTemplateForm(true)
                  setEditingTemplate(null)
                  setTemplateForm({ name: '', figma_url: '', category: 'carousel', thumbnail_url: '' })
                }}
                disabled={templates.length >= MAX_TEMPLATES}
                className="px-4 py-2 bg-brand text-white rounded-xl text-sm font-semibold hover:bg-brand/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                + Add Template
              </button>
            </div>

            {/* Template Form */}
            {showTemplateForm && (
              <div className="bg-muted rounded-xl p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">Name</label>
                    <input
                      type="text"
                      value={templateForm.name}
                      onChange={(e) => setTemplateForm(prev => ({ ...prev, name: e.target.value }))}
                      placeholder="e.g., Instagram Carousel v2"
                      className="w-full px-4 py-3 border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">Category</label>
                    <select
                      value={templateForm.category}
                      onChange={(e) => setTemplateForm(prev => ({ ...prev, category: e.target.value as TemplateCategory }))}
                      className="w-full px-4 py-3 border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                    >
                      {TEMPLATE_CATEGORIES.map(cat => (
                        <option key={cat.value} value={cat.value}>{cat.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">Figma URL</label>
                  <input
                    type="url"
                    value={templateForm.figma_url}
                    onChange={(e) => setTemplateForm(prev => ({ ...prev, figma_url: e.target.value }))}
                    placeholder="https://www.figma.com/file/..."
                    className="w-full px-4 py-3 border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">Thumbnail URL (optional)</label>
                  <input
                    type="url"
                    value={templateForm.thumbnail_url}
                    onChange={(e) => setTemplateForm(prev => ({ ...prev, thumbnail_url: e.target.value }))}
                    placeholder="https://example.com/thumbnail.png"
                    className="w-full px-4 py-3 border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                  />
                </div>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={handleAddTemplate}
                    className="px-4 py-2 bg-brand text-white rounded-xl text-sm font-semibold hover:bg-brand/90 transition-colors"
                  >
                    {editingTemplate ? 'Update' : 'Add'} Template
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowTemplateForm(false)
                      setEditingTemplate(null)
                    }}
                    className="px-4 py-2 bg-muted text-muted-foreground rounded-xl text-sm font-semibold hover:bg-muted/80 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Templates List */}
            {templates.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <svg className="w-12 h-12 mx-auto mb-4 text-muted-foreground/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" />
                </svg>
                <p>No templates added yet</p>
                <p className="text-sm mt-1">Add Figma links to your design templates</p>
              </div>
            ) : (
              <div className="space-y-3">
                {templates.map((template) => (
                  <div key={template.id} className="p-4 bg-card rounded-xl border border-border space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="font-semibold text-foreground truncate">{template.name}</h4>
                          <span className="px-2 py-0.5 bg-brand/10 text-brand text-xs font-semibold rounded-full capitalize">
                            {template.category}
                          </span>
                          {template.figma_template_id && (
                            <span className="px-2 py-0.5 bg-green-50 text-green-700 text-xs font-semibold rounded-full">
                              Linked
                            </span>
                          )}
                        </div>
                        <a
                          href={template.figma_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sm text-brand hover:underline truncate block"
                        >
                          {template.figma_url}
                        </a>
                      </div>
                      <div className="flex gap-2 ml-4">
                        <button
                          type="button"
                          onClick={() => handleEditTemplate(template)}
                          className="p-2 text-muted-foreground hover:text-brand transition-colors"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTemplate(template.id)}
                          className="p-2 text-muted-foreground hover:text-destructive transition-colors"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </div>
                    </div>
                    {/* Figma Template Linking */}
                    {figmaTemplates.length > 0 && (
                      <div className="flex items-center gap-3 pt-2 border-t border-border">
                        <label className="text-xs font-semibold text-muted-foreground whitespace-nowrap">
                          Auto-render:
                        </label>
                        <select
                          value={template.figma_template_id || ''}
                          onChange={(e) => handleLinkFigma(template.id, e.target.value)}
                          className="flex-1 px-3 py-2 border border-border rounded-lg text-xs text-muted-foreground focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                        >
                          <option value="">No Figma template linked</option>
                          {figmaTemplates.map(ft => (
                            <option key={ft.id} value={ft.id}>
                              {ft.name} ({ft.input_field_count} inputs)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Guidelines Tab */}
        {activeTab === 'guidelines' && (
          <div className="space-y-6">
            <p className="text-muted-foreground text-sm">
              Add your brand guidelines here. This is optional - if left empty or not useful, it will be ignored during content generation.
            </p>

            <div>
              <label className="block text-sm font-semibold text-muted-foreground mb-2">
                Brand Guidelines
              </label>
              <textarea
                value={guidelines}
                onChange={(e) => setGuidelines(e.target.value)}
                rows={12}
                maxLength={MAX_GUIDELINES_LENGTH}
                placeholder="Enter your brand guidelines here. Include information about:

- Logo usage and placement rules
- Typography preferences (fonts, sizes)
- Visual style (photography style, illustration style)
- Do's and don'ts for brand representation
- Any specific design requirements"
                className="w-full px-4 py-3 border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent resize-none"
              />
              <p className="text-sm text-muted-foreground mt-2">
                {guidelines.length} / {MAX_GUIDELINES_LENGTH} characters
              </p>
            </div>
          </div>
        )}

        {/* Avatar Tab */}
        {activeTab === 'avatar' && (
          <div className="space-y-6">
            <p className="text-muted-foreground text-sm">
              Upload a reference image for your AI avatar. This will be used when generating video content with an AI host.
            </p>

            <div className="flex flex-col items-center">
              {/* Avatar Preview */}
              <div className="w-48 h-48 rounded-full bg-muted border-2 border-dashed border-border flex items-center justify-center overflow-hidden mb-6">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt="AI Avatar"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <svg className="w-16 h-16 text-muted-foreground/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                  </svg>
                )}
              </div>

              {/* Upload Controls */}
              <div className="flex gap-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleAvatarUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploadingAvatar}
                  className="px-6 py-3 bg-brand text-white rounded-xl text-sm font-semibold hover:bg-brand/90 transition-colors disabled:opacity-50"
                >
                  {isUploadingAvatar ? 'Uploading...' : avatarUrl ? 'Change Avatar' : 'Upload Avatar'}
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    onClick={handleRemoveAvatar}
                    disabled={isUploadingAvatar}
                    className="px-6 py-3 bg-destructive/5 text-destructive rounded-xl text-sm font-semibold hover:bg-destructive/10 transition-colors disabled:opacity-50"
                  >
                    Remove
                  </button>
                )}
              </div>

              <p className="text-sm text-muted-foreground mt-4 text-center">
                Supported formats: PNG, JPEG, WebP, GIF<br />
                Maximum size: 10MB
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Save Button */}
      <div className="px-6 py-4 bg-muted border-t border-border flex justify-end">
        <button
          type="button"
          onClick={handleSave}
          disabled={isLoading}
          className="px-6 py-3 bg-secondary text-white rounded-xl text-sm font-semibold hover:bg-secondary/90 transition-colors disabled:opacity-50"
        >
          {isLoading ? 'Saving...' : 'Save Brand Kit'}
        </button>
      </div>
    </div>
  )
}
