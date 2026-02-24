'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { cn } from '@/lib/utils'
import type { BrandKitTemplate, TemplateCategory } from '@/types/brand-kit'
import { TEMPLATE_CATEGORIES, MAX_TEMPLATES } from '@/types/brand-kit'
import type { BackendTemplateListItem } from '@/lib/figma/api'
import { Loader2, CheckCircle2, AlertCircle, Link2, Plus, Pencil, Trash2 } from 'lucide-react'

interface BrandKitFigmaLinksProps {
  templates: BrandKitTemplate[]
  onTemplatesChange: (templates: BrandKitTemplate[]) => void
  figmaTemplates: BackendTemplateListItem[]
}

export function BrandKitFigmaLinks({ templates, onTemplatesChange, figmaTemplates }: BrandKitFigmaLinksProps) {
  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Template form state
  const [showForm, setShowForm] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<BrandKitTemplate | null>(null)
  const [templateForm, setTemplateForm] = useState({
    name: '',
    figma_url: '',
    category: 'carousel' as TemplateCategory,
    thumbnail_url: '',
  })

  const handleSave = async () => {
    setIsSaving(true)
    setMessage(null)

    try {
      const response = await fetch('/api/brand-kit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templates }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to save Figma links')
      }

      setMessage({ type: 'success', text: 'Figma links saved successfully!' })
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to save Figma links' })
    } finally {
      setIsSaving(false)
    }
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
      onTemplatesChange(templates.map(t => t.id === editingTemplate.id ? newTemplate : t))
    } else {
      if (templates.length >= MAX_TEMPLATES) {
        setMessage({ type: 'error', text: `Maximum ${MAX_TEMPLATES} templates allowed` })
        return
      }
      onTemplatesChange([...templates, newTemplate])
    }

    resetForm()
  }

  const handleEdit = (template: BrandKitTemplate) => {
    setEditingTemplate(template)
    setTemplateForm({
      name: template.name,
      figma_url: template.figma_url,
      category: template.category,
      thumbnail_url: template.thumbnail_url || '',
    })
    setShowForm(true)
  }

  const handleDelete = (id: string) => {
    onTemplatesChange(templates.filter(t => t.id !== id))
  }

  const handleLinkFigma = (templateId: string, figmaId: string) => {
    onTemplatesChange(templates.map(t =>
      t.id === templateId
        ? { ...t, figma_template_id: figmaId || undefined }
        : t
    ))
  }

  const resetForm = () => {
    setTemplateForm({ name: '', figma_url: '', category: 'carousel', thumbnail_url: '' })
    setShowForm(false)
    setEditingTemplate(null)
  }

  return (
    <Accordion type="single" collapsible className="rounded-lg border bg-card">
      <AccordionItem value="figma-links" className="border-b-0">
        <AccordionTrigger className="px-6 hover:no-underline">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-muted-foreground" />
            <span className="font-display font-bold text-foreground">Figma Links</span>
            {templates.length > 0 && (
              <span className="text-xs text-muted-foreground">({templates.length})</span>
            )}
          </div>
        </AccordionTrigger>
        <AccordionContent className="px-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-muted-foreground text-sm">
                Add Figma links to your design templates for manual reference.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setShowForm(true)
                  setEditingTemplate(null)
                  setTemplateForm({ name: '', figma_url: '', category: 'carousel', thumbnail_url: '' })
                }}
                disabled={templates.length >= MAX_TEMPLATES}
                className="gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Link
              </Button>
            </div>

            {/* Template Form */}
            {showForm && (
              <div className="bg-muted/50 rounded-xl p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-foreground mb-2">Name</label>
                    <input
                      type="text"
                      value={templateForm.name}
                      onChange={(e) => setTemplateForm(prev => ({ ...prev, name: e.target.value }))}
                      placeholder="e.g., Instagram Carousel v2"
                      className="w-full px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-foreground mb-2">Category</label>
                    <select
                      value={templateForm.category}
                      onChange={(e) => setTemplateForm(prev => ({ ...prev, category: e.target.value as TemplateCategory }))}
                      className="w-full px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                    >
                      {TEMPLATE_CATEGORIES.map(cat => (
                        <option key={cat.value} value={cat.value}>{cat.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-foreground mb-2">Figma URL</label>
                  <input
                    type="url"
                    value={templateForm.figma_url}
                    onChange={(e) => setTemplateForm(prev => ({ ...prev, figma_url: e.target.value }))}
                    placeholder="https://www.figma.com/file/..."
                    className="w-full px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-foreground mb-2">Thumbnail URL (optional)</label>
                  <input
                    type="url"
                    value={templateForm.thumbnail_url}
                    onChange={(e) => setTemplateForm(prev => ({ ...prev, thumbnail_url: e.target.value }))}
                    placeholder="https://example.com/thumbnail.png"
                    className="w-full px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                  />
                </div>
                <div className="flex gap-3">
                  <Button onClick={handleAddTemplate} size="sm">
                    {editingTemplate ? 'Update' : 'Add'} Link
                  </Button>
                  <Button variant="outline" onClick={resetForm} size="sm">
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {/* Templates List */}
            {templates.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <Link2 className="w-10 h-10 mx-auto mb-3 text-muted-foreground/40" />
                <p className="text-sm">No Figma links added yet</p>
              </div>
            ) : (
              <div className="space-y-3">
                {templates.map((template) => (
                  <div key={template.id} className="p-4 bg-background rounded-xl border space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="font-semibold text-foreground truncate">{template.name}</h4>
                          <span className="px-2 py-0.5 bg-primary/10 text-primary text-xs font-semibold rounded-full capitalize">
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
                          className="text-sm text-primary hover:underline truncate block"
                        >
                          {template.figma_url}
                        </a>
                      </div>
                      <div className="flex gap-1 ml-4">
                        <button
                          type="button"
                          onClick={() => handleEdit(template)}
                          className="p-2 text-muted-foreground hover:text-primary transition-colors rounded-md hover:bg-muted"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(template.id)}
                          className="p-2 text-muted-foreground hover:text-destructive transition-colors rounded-md hover:bg-muted"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    {/* Figma Template Linking */}
                    {figmaTemplates.length > 0 && (
                      <div className="flex items-center gap-3 pt-2 border-t">
                        <label className="text-xs font-semibold text-muted-foreground whitespace-nowrap">
                          Auto-render:
                        </label>
                        <select
                          value={template.figma_template_id || ''}
                          onChange={(e) => handleLinkFigma(template.id, e.target.value)}
                          className="flex-1 px-3 py-2 border rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                        >
                          <option value="">No Figma template linked</option>
                          {figmaTemplates.map(ft => (
                            <option key={ft.template_id} value={ft.template_id}>
                              {ft.name} ({ft.input_fields.length} inputs)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Save Footer */}
            <div className="flex items-center justify-between pt-4 border-t">
              <div className="flex-1">
                {message && (
                  <div className={cn(
                    'flex items-center gap-2 text-sm font-medium',
                    message.type === 'success' ? 'text-green-700' : 'text-destructive'
                  )}>
                    {message.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      <AlertCircle className="w-4 h-4" />
                    )}
                    {message.text}
                  </div>
                )}
              </div>
              <Button onClick={handleSave} disabled={isSaving} size="sm">
                {isSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {isSaving ? 'Saving...' : 'Save Links'}
              </Button>
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
