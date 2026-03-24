'use server'

import { createClient } from '@/lib/supabase/server'
import type { ConvertResponse } from './api'

const FIGMA_API_URL = process.env.FIGMA_API_URL

export async function convertTemplateAction(
  pluginJson: Record<string, unknown>
): Promise<ConvertResponse> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    throw new Error('Unauthorized')
  }

  if (!FIGMA_API_URL) {
    throw new Error('Figma API URL not configured')
  }

  const storageConfig = {
    supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    bucket: 'figma_templates',
    path_prefix: `${user.id}`,
  }

  const backendRes = await fetch(`${FIGMA_API_URL}/api/a47/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      plugin_json: pluginJson,
      storage_config: storageConfig,
    }),
  })

  const data = await backendRes.json()

  console.log('[Figma Convert] Backend response:', JSON.stringify(data, null, 2))
  console.log('[Figma Convert] Storage config used:', JSON.stringify(storageConfig, null, 2))

  if (!backendRes.ok) {
    console.error('[Figma Convert] Backend error:', data)
    throw new Error(data.detail || data.message || data.error || `Backend error: ${backendRes.status}`)
  }

  // Insert ownership records for each created template
  if (data.templates && Array.isArray(data.templates)) {
    for (const tpl of data.templates) {
      const { error: insertError } = await supabase
        .from('user_templates')
        .upsert({
          publisher_id: user.id,
          figma_template_id: tpl.template_id,
          name: tpl.name,
          preview_url: tpl.preview_url || null,
          storage_bucket: 'figma_templates',
        }, { onConflict: 'publisher_id,figma_template_id' })

      if (insertError) {
        console.error('[Figma Convert] Failed to insert ownership:', insertError)
      }
    }
  }

  return data as ConvertResponse
}
