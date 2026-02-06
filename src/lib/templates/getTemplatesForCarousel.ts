import { createServiceClient } from '@/lib/supabase/server'
import type { Template, TemplateSelectionCriteria, TemplateTextLimit, TemplateInputField } from '@/types/database'

export interface TemplateForAI {
  id: string
  category: string
  usage_notes: string
  input_fields: TemplateInputField[]
  text_limits: Record<string, TemplateTextLimit>
  selection_criteria: TemplateSelectionCriteria
}

/**
 * Fetches eligible templates from the database for carousel generation.
 * Templates are filtered to exclude only SKIPPED status (includes WORKING and PARTIAL).
 *
 * @returns Array of templates formatted for AI consumption
 */
export async function getTemplatesForCarousel(): Promise<TemplateForAI[]> {
  const supabase = await createServiceClient()

  const { data: templates, error } = await supabase
    .from('templates')
    .select('id, category, usage_notes, input_fields, text_limits, selection_criteria')
    .neq('status', 'SKIPPED')
    .not('selection_criteria', 'is', null)
    .order('category')
    .order('id')

  if (error) {
    console.error('Error fetching templates:', error)
    throw new Error(`Failed to fetch templates: ${error.message}`)
  }

  if (!templates || templates.length === 0) {
    throw new Error('No eligible templates found in database')
  }

  // Cast and filter to ensure all required fields are present
  return templates.map(t => ({
    id: t.id,
    category: t.category,
    usage_notes: t.usage_notes || '',
    input_fields: t.input_fields as TemplateInputField[] || [],
    text_limits: t.text_limits as Record<string, TemplateTextLimit> || {},
    selection_criteria: t.selection_criteria as TemplateSelectionCriteria
  }))
}

/**
 * Groups templates by their slide type for easier processing
 */
export function groupTemplatesBySlideType(templates: TemplateForAI[]): {
  intro: TemplateForAI[]
  content: TemplateForAI[]
  end_slide: TemplateForAI[]
} {
  const groups = {
    intro: [] as TemplateForAI[],
    content: [] as TemplateForAI[],
    end_slide: [] as TemplateForAI[]
  }

  for (const template of templates) {
    const slideTypes = template.selection_criteria.slide_types || []
    for (const slideType of slideTypes) {
      if (slideType in groups) {
        groups[slideType as keyof typeof groups].push(template)
      }
    }
  }

  return groups
}
