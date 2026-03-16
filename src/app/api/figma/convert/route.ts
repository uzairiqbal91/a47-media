import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { flattenPluginJson } from '@/lib/figma/flatten-plugin-json'

export const maxDuration = 60

const FIGMA_API_URL = process.env.FIGMA_API_URL

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!FIGMA_API_URL) {
      return NextResponse.json({ error: 'Figma API URL not configured' }, { status: 500 })
    }

    const rawPluginJson = await request.json()

    // Pre-process: flatten nested frames (e.g. text inside colored frames)
    // so VPS gets absolute coordinates. Composite layers (Isolation_Mode, logos)
    // are kept intact — VPS already handles them correctly with transparent PNGs.
    const { pluginJson, fillColorMap } = flattenPluginJson(rawPluginJson)

    // Build storage config for A47 bucket
    const storageConfig = {
      supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: 'figma_templates',
      path_prefix: `${user.id}`,
    }

    // Call the A47-specific convert endpoint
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

    if (!backendRes.ok) {
      console.error('[Figma Convert] Backend error:', data)
      return NextResponse.json(data, { status: backendRes.status })
    }

    // Post-process: inject fill_color for layers that inherited a parent frame's fill
    if (Object.keys(fillColorMap).length > 0 && data.templates) {
      for (const tpl of data.templates) {
        const tplId = tpl.template_id
        try {
          const getRes = await fetch(
            `${FIGMA_API_URL}/api/a47/templates/${encodeURIComponent(tplId)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ storage_config: storageConfig }),
            }
          )
          if (getRes.ok) {
            const fullTemplate = await getRes.json()
            let patched = false
            if (fullTemplate?.template_data?.layers) {
              for (const [layerId, fillColor] of Object.entries(fillColorMap)) {
                if (fullTemplate.template_data.layers[layerId]) {
                  fullTemplate.template_data.layers[layerId].fill_color = fillColor
                  patched = true
                  console.log(`[Figma Convert] Injected fill_color=${fillColor} for layer ${layerId}`)
                }
              }
            }
            if (patched) {
              await fetch(
                `${FIGMA_API_URL}/api/a47/templates/${encodeURIComponent(tplId)}`,
                {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    storage_config: storageConfig,
                    updates: fullTemplate,
                  }),
                }
              )
              console.log(`[Figma Convert] Persisted fill_color patch for template ${tplId}`)
            }
          }
        } catch (patchErr) {
          console.error('[Figma Convert] Failed to patch fill_color:', patchErr)
        }
      }
    }

    // Insert ownership records for each created template (with A47 bucket marker)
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

    return NextResponse.json(data, { status: backendRes.status })
  } catch (error) {
    console.error('[Figma Convert] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
