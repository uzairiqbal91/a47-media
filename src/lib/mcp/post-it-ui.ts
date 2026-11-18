/**
 * MCP Apps widget metadata for the post_it review.
 * ChatGPT still reads the openai/* aliases. Claude and ChatGPT both read _meta.ui.
 * Docs: https://developers.openai.com/plugins/build/chatgpt-ui
 * and https://apps.extensions.modelcontextprotocol.io/api/documents/migrate-openai-app.html
 */

export const POST_IT_URI = 'ui://a47/post-it/v1.html'

export function postItWidgetMeta(resourceDomains: readonly string[]) {
  const domains = [...resourceDomains]
  const csp = { connectDomains: [] as string[], resourceDomains: domains }
  return {
    ui: {
      resourceUri: POST_IT_URI,
      visibility: ['model', 'app'] as const,
      prefersBorder: true,
      csp,
    },
    'openai/outputTemplate': POST_IT_URI,
    'openai/widgetAccessible': true,
    'openai/widgetPrefersBorder': true,
    'openai/widgetCSP': {
      connect_domains: csp.connectDomains,
      resource_domains: csp.resourceDomains,
    },
  }
}

export type PostItCard = {
  mode: 'preview' | 'result'
  brandName: string
  handle: string
  caption: string
  mediaUrls: string[]
  mediaKind: 'image' | 'video'
  aiScore: number | null
  scoreNote: string | null
  postedToday: number
  dailyCap: number
  approvalId: string | null
  postId: string
  workspaceId: string
  resultText: string | null
}
