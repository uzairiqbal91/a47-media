/**
 * ENG-1893 (staging, 4 Nov) — `read_image_url`'s result must carry `style_set_id` to the model.
 *
 * Twice it did not: first the field was not declared, so both contract layers stripped it and the
 * model passed the only id it could see (the cover file's uuid in `path`); then, with `path` left
 * out beside a saved look, the strict layer refused the whole result (`FatalError`).
 */
import { describe, expect, it } from 'vitest'

import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { projectSafeEffectResult } from '@/lib/agent/durable/safe-effect-result'

const SET = '982f1842-8ac8-4d33-a4b8-a426067d73b2'
const base = {
  description: 'Slide 1: three stacked stills with captions',
  bytes: 2667604,
  resolved_from_post: 'https://www.instagram.com/p/DYFTKlRiccW/',
  slide_count: 3,
  slides: [{ index: 1, on_screen_text: 'Will you be disappointed…', description: 'Three stacked stills' }],
}

describe('read_image_url result contract (ENG-1893)', () => {
  it('a saved look: style_set_id reaches the model, with no path or url, and crosses the durable ledger', () => {
    const tool = getAgentToolRegistration('read_image_url')!
    const result = { success: true, data: { ...base, style_set_id: SET, note: 'Pass style_example_set_id: the style_set_id above (no other id).' } }
    const safe = tool.renderSafeResult(result) as { success: boolean; data: Record<string, unknown> }
    expect(safe.success).toBe(true)
    expect(safe.data.style_set_id).toBe(SET)
    expect(safe.data.path).toBeUndefined()
    expect(projectSafeEffectResult(safe)).toEqual(safe)
  })

  it('a plain read keeps its url and path, unchanged', () => {
    const tool = getAgentToolRegistration('read_image_url')!
    const path = 'agent-chat-attachments/cb2926c0-0006-403f-b9ac-ff6903e46287/e320d929-c508-40bf-bcf4-456649223ab5.jpg'
    const result = { success: true, data: { ...base, url: 'https://example.supabase.co/storage/v1/object/sign/x.jpg?token=t', path, note: 'Pass `path` as reference_images.' } }
    const safe = tool.renderSafeResult(result) as { success: boolean; data: Record<string, unknown> }
    expect(safe.success).toBe(true)
    expect(safe.data.path).toBe(path)
    expect(safe.data.style_set_id).toBeUndefined()
  })
})
