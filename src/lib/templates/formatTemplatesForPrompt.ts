import type { TemplateForAI } from './getTemplatesForCarousel'
import type { TemplateSelectionCriteria, TemplateTextLimit } from '@/types/database'

/**
 * Formats templates into a structured string for the AI prompt.
 * Groups templates by slide type and includes all relevant metadata.
 */
export function formatTemplatesForPrompt(templates: TemplateForAI[]): string {
  // Group by slide type
  const introTemplates: TemplateForAI[] = []
  const contentTemplates: TemplateForAI[] = []
  const endTemplates: TemplateForAI[] = []

  for (const t of templates) {
    const slideTypes = t.selection_criteria?.slide_types || []
    if (slideTypes.includes('intro')) introTemplates.push(t)
    if (slideTypes.includes('content')) contentTemplates.push(t)
    if (slideTypes.includes('end_slide')) endTemplates.push(t)
  }

  // Sort by priority within each group
  const sortByPriority = (a: TemplateForAI, b: TemplateForAI) =>
    (a.selection_criteria?.priority || 99) - (b.selection_criteria?.priority || 99)

  introTemplates.sort(sortByPriority)
  contentTemplates.sort(sortByPriority)
  endTemplates.sort(sortByPriority)

  let output = ''

  // INTRO Templates
  output += `### INTRO TEMPLATES (Slide 1)\n\n`
  for (const t of introTemplates) {
    output += formatSingleTemplate(t)
  }

  // CONTENT Templates
  output += `\n### CONTENT TEMPLATES (Middle slides)\n\n`
  for (const t of contentTemplates) {
    output += formatSingleTemplate(t)
  }

  // END Templates
  output += `\n### END TEMPLATES (Last slide)\n\n`
  for (const t of endTemplates) {
    output += formatSingleTemplate(t)
  }

  return output
}

function formatSingleTemplate(t: TemplateForAI): string {
  const criteria = t.selection_criteria
  let output = `**${t.id}**\n`

  // Selection criteria
  output += `- When to use: `
  const conditions: string[] = []

  if (criteria.tone && criteria.tone.length > 0) {
    conditions.push(`tone is ${criteria.tone.join(' or ')}`)
  }

  if (criteria.categories && criteria.categories.length > 0) {
    conditions.push(`category is ${criteria.categories.join(' or ')}`)
  }

  if (criteria.content_signals && criteria.content_signals.length > 0) {
    conditions.push(`story has ${criteria.content_signals.join(' or ')}`)
  }

  output += conditions.length > 0 ? conditions.join('; ') : 'general use'
  output += '\n'

  // Text limits
  output += `- Fields: `
  const fieldDescriptions = Object.entries(t.text_limits).map(([field, limit]) => {
    const l = limit as TemplateTextLimit
    const charLimit = l.max_characters ? `, max ${l.max_characters} chars` : ''
    return `${field} (${l.min}-${l.max} words${charLimit})`
  })
  output += fieldDescriptions.join(', ')
  output += '\n'

  // Usage notes (condensed)
  if (t.usage_notes) {
    const condensedNotes = t.usage_notes
      .replace(/\. /g, '. ')
      .split('. ')[0] // Take first sentence only
    output += `- Notes: ${condensedNotes}\n`
  }

  output += '\n'
  return output
}

/**
 * Creates a more detailed template reference for the AI to use during selection.
 * This includes the full selection criteria in a machine-readable format.
 */
export function formatTemplatesAsJSON(templates: TemplateForAI[]): string {
  const simplified = templates.map(t => ({
    id: t.id,
    category: t.category,
    slide_types: t.selection_criteria?.slide_types || [],
    tone: t.selection_criteria?.tone || [],
    content_signals: t.selection_criteria?.content_signals || [],
    categories: t.selection_criteria?.categories || [],
    priority: t.selection_criteria?.priority || 99,
    fields: Object.entries(t.text_limits).map(([name, limit]) => {
      const l = limit as TemplateTextLimit
      const field: { name: string; min_words: number; max_words: number; max_characters?: number } = {
        name,
        min_words: l.min,
        max_words: l.max
      }
      if (l.max_characters) field.max_characters = l.max_characters
      return field
    })
  }))

  return JSON.stringify(simplified, null, 2)
}
