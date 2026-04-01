/**
 * Shared template resolver: resolves template IDs (UUIDs or slugs)
 * to FigmaCanvasTemplate objects via a 4-tier fallback:
 *   1. figma_templates by UUID (scoped to ownerId)
 *   2. figma_templates by slug  (scoped to ownerId)
 *   3. system_templates by slug
 *   4. system_templates by UUID
 *
 * Uses batch queries (2 queries per table) instead of per-template loops.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { mapDbToTemplate } from './types'
import type { DbFigmaTemplate, DbFigmaTemplateLayer, FigmaCanvasTemplate } from './types'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Sentinel publisher_id for system templates (valid UUID, avoids type mismatch) */
export const SYSTEM_PUBLISHER_ID = '00000000-0000-0000-0000-000000000000'

/**
 * Resolve an array of template IDs (UUIDs or slugs) to FigmaCanvasTemplate objects.
 * Returns a Map keyed by the ORIGINAL templateId string (preserving slug vs UUID).
 */
export async function resolveTemplates(
  client: SupabaseClient,
  templateIds: string[],
  ownerId: string,
): Promise<Map<string, FigmaCanvasTemplate>> {
  const result = new Map<string, FigmaCanvasTemplate>()
  if (templateIds.length === 0) return result

  const uuids = templateIds.filter(id => UUID_RE.test(id))
  const slugs = templateIds.filter(id => !UUID_RE.test(id))

  // Track which IDs have been resolved
  const resolved = new Set<string>()

  // --- Step 1: Batch fetch from figma_templates (user-owned) ---

  // 1a. By UUID
  if (uuids.length > 0) {
    const { data: rows } = await client
      .from('figma_templates')
      .select('*')
      .in('id', uuids)
      .eq('publisher_id', ownerId)
    for (const row of (rows ?? []) as DbFigmaTemplate[]) {
      resolved.add(row.id)
    }
    // Fetch layers for found templates
    const foundIds = (rows ?? []).map((r: DbFigmaTemplate) => r.id)
    if (foundIds.length > 0) {
      const { data: layers } = await client
        .from('figma_template_layers')
        .select('*')
        .in('template_id', foundIds)
        .order('layer_order', { ascending: true })
      for (const row of (rows ?? []) as DbFigmaTemplate[]) {
        const tplLayers = (layers ?? []).filter((l: DbFigmaTemplateLayer) => l.template_id === row.id) as DbFigmaTemplateLayer[]
        result.set(row.id, mapDbToTemplate(row, tplLayers))
      }
    }
  }

  // 1b. By slug
  const unresolvedSlugs = slugs.filter(s => !resolved.has(s))
  if (unresolvedSlugs.length > 0) {
    const { data: rows } = await client
      .from('figma_templates')
      .select('*')
      .in('template_slug', unresolvedSlugs)
      .eq('publisher_id', ownerId)
    for (const row of (rows ?? []) as DbFigmaTemplate[]) {
      resolved.add(row.template_slug)
    }
    const foundIds = (rows ?? []).map((r: DbFigmaTemplate) => r.id)
    if (foundIds.length > 0) {
      const { data: layers } = await client
        .from('figma_template_layers')
        .select('*')
        .in('template_id', foundIds)
        .order('layer_order', { ascending: true })
      for (const row of (rows ?? []) as DbFigmaTemplate[]) {
        const tplLayers = (layers ?? []).filter((l: DbFigmaTemplateLayer) => l.template_id === row.id) as DbFigmaTemplateLayer[]
        result.set(row.template_slug, mapDbToTemplate(row, tplLayers))
      }
    }
  }

  // --- Step 2: Batch fetch remaining from system_templates ---

  const stillMissing = templateIds.filter(id => !resolved.has(id))
  if (stillMissing.length === 0) return result

  const missingSlugs = stillMissing.filter(id => !UUID_RE.test(id))
  const missingUuids = stillMissing.filter(id => UUID_RE.test(id))

  // Build one combined system_templates query
  const systemRows: DbFigmaTemplate[] = []

  if (missingSlugs.length > 0) {
    const { data } = await client
      .from('system_templates')
      .select('*')
      .in('template_slug', missingSlugs)
    for (const row of (data ?? [])) {
      systemRows.push({ ...row, publisher_id: SYSTEM_PUBLISHER_ID } as DbFigmaTemplate)
      resolved.add(row.template_slug)
    }
  }

  if (missingUuids.length > 0) {
    const stillMissingUuids = missingUuids.filter(id => !resolved.has(id))
    if (stillMissingUuids.length > 0) {
      const { data } = await client
        .from('system_templates')
        .select('*')
        .in('id', stillMissingUuids)
      for (const row of (data ?? [])) {
        systemRows.push({ ...row, publisher_id: SYSTEM_PUBLISHER_ID } as DbFigmaTemplate)
        resolved.add(row.id)
      }
    }
  }

  // Fetch system layers in one batch
  if (systemRows.length > 0) {
    const sysIds = systemRows.map(r => r.id)
    const { data: layers } = await client
      .from('system_template_layers')
      .select('*')
      .in('template_id', sysIds)
      .order('layer_order', { ascending: true })

    for (const row of systemRows) {
      const tplLayers = (layers ?? []).filter((l: DbFigmaTemplateLayer) => l.template_id === row.id) as DbFigmaTemplateLayer[]
      const mapped = mapDbToTemplate(row, tplLayers)
      // Store by original lookup key (slug or UUID)
      const originalKey = templateIds.find(
        id => id === row.id || id === row.template_slug
      ) ?? row.id
      result.set(originalKey, mapped)
    }
  }

  return result
}
