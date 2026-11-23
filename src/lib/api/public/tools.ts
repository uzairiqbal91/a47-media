// ENG-2304: which customer MCP tools are also A47 Media API endpoints (POST /api/v1/tools/{name}). Each endpoint
// forwards to the MCP server (src/lib/api/public/call-tool.ts), so sign-in, tool access, scopes, quotes and
// charges are the MCP's own. Chat-only tools draw cards or upload chat photos, which need a chat app.
import { BRAND_TOOLS, TOOL_GROUP_NAMES } from '@/lib/agent-ready/developer-guide'
import { MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'
import { brandsOpenToCustomers } from '@/lib/workspace/brand-launch'

/** Customer tools that are API endpoints. Brand tools join while the brands switch is on (ENG-2119). */
export const API_TOOL_NAMES = [
  'start_video',
  'estimate_video_cost',
  'list_video_models',
  'start_image',
  'start_speech',
  'list_voices',
  'start_sound_scene',
  'list_ad_templates',
  'plan_ad',
  'make_ad',
  'check_ad',
  'resize_ad',
  'my_brand',
  'list_library_links',
  'get_generation_link',
  'get_video_job_link',
  'get_sound_scene_link',
  'cancel_generation',
  'usage_left',
  'list_workspaces',
] as const

export const BRAND_API_TOOL_NAMES = ['add_brand', 'set_up_brand_voice', 'archive_brand'] as const

/** Customer tools that stay MCP-only: they draw a card or a gallery in the chat, or upload a chat photo. */
export const CHAT_ONLY_TOOL_NAMES = [
  'save_chat_photo',
  'latest_chat_photo',
  'pick_reference',
  'show_media_gallery',
  'gallery_page',
  'gallery_refresh_urls',
  'generation_status',
  'prepare_chat_photo_upload',
  'finish_chat_photo_upload',
  'reference_image_page',
] as const

/** The API tools open right now, in the order the spec lists them. */
export function apiToolNames(): string[] {
  return [...API_TOOL_NAMES, ...(brandsOpenToCustomers() ? BRAND_API_TOOL_NAMES : [])]
}

export function isApiTool(name: string): boolean {
  return apiToolNames().includes(name)
}

/** One-line description: the same line Settings and /developers show. */
export function apiToolLine(name: string): string {
  return (
    MCP_PUBLIC_TOOLS.find((tool) => tool.name === name)?.line ??
    BRAND_TOOLS.find((tool) => tool.name === name)?.does ??
    ''
  )
}

/** The /developers group a tool is listed under, used as its OpenAPI tag. */
export function apiToolGroup(name: string): string {
  if ((BRAND_API_TOOL_NAMES as readonly string[]).includes(name)) return 'Brand'
  return TOOL_GROUP_NAMES.find((group) => group.names.includes(name))?.heading ?? 'Library and account'
}
