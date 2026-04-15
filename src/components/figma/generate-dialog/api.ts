import type { BrandProfile, GeneratedTemplate, SystemTemplate, TemplateOptions } from './types'

export interface AnalyzeResult {
  hasBrandKnowledge: boolean
  brandProfile?: BrandProfile
}

export async function analyzeBrand(signal?: AbortSignal): Promise<AnalyzeResult> {
  const res = await fetch('/api/figma/generate-templates?analyze=true', { signal })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Failed to analyze brand')
  return data as AnalyzeResult
}

export async function fetchSystemTemplates(signal?: AbortSignal): Promise<SystemTemplate[]> {
  const res = await fetch('/api/figma/system-templates', { signal })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Failed to load base templates')
  return (data.templates || []) as SystemTemplate[]
}

export async function generateTemplates(
  brandProfile: BrandProfile,
  options: TemplateOptions,
  baseTemplateId?: string,
): Promise<GeneratedTemplate[]> {
  const res = await fetch('/api/figma/generate-templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      brandProfile,
      options: {
        includeHeadline: options.includeHeadline,
        includeBody: options.includeBody,
        includeCaption: options.includeCaption,
        templateCount: baseTemplateId ? 1 : options.templateCount,
        contentTone: options.contentTone,
        logoPosition: brandProfile.logoUrl ? options.logoPosition : undefined,
        baseTemplateId,
        headlineColor: options.headlineColor,
        descriptionColor: options.descriptionColor,
        headlineFontSize: options.headlineFontSize,
        descriptionFontSize: options.descriptionFontSize,
        accentColor: options.accentColor,
      },
    }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Failed to generate templates')
  return data.templates as GeneratedTemplate[]
}

export async function saveTemplate(template: GeneratedTemplate): Promise<void> {
  const res = await fetch('/api/figma/save-generated-template', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(template),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Failed to save template')
}

export async function uploadLogo(file: File): Promise<string> {
  const formData = new FormData()
  formData.append('file', file)
  const res = await fetch('/api/brand-kit/avatar', { method: 'POST', body: formData })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Upload failed')
  return data.avatar_url as string
}
