/**
 * Staff-only post_it tools and the review widget.
 * B2C keys never receive these names: tool-access keeps them off that list.
 */

import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { z } from 'zod'
import { mediaPreviewResourceOrigins } from '@/lib/mcp/preview-fetch'
import { runPostItTool, type PostItDeps, type PostItToolName } from '@/lib/mcp/post-it'
import { POST_IT_HTML } from '@/lib/mcp/post-it-html'
import { POST_IT_URI, postItWidgetMeta } from '@/lib/mcp/post-it-ui'

const WORKSPACE = 'The brand workspace. Leave it out when this account has one workspace, or one personal workspace.'

const postId = z.uuid().describe('The post id from list_ready_posts.')
const workspaceId = z.uuid().optional().describe(WORKSPACE)

function widgetMeta() {
  return postItWidgetMeta(mediaPreviewResourceOrigins())
}

async function productionDeps(): Promise<PostItDeps> {
  const { postItLocalStubEnabled, createPostItLocalStubDeps } = await import('@/lib/mcp/post-it-local-stub')
  if (postItLocalStubEnabled()) return createPostItLocalStubDeps()
  // Loaded on a real call only. The publisher module is server-only.
  const { createServiceClient } = await import('@/lib/supabase/server')
  const { createPostItStore } = await import('@/lib/mcp/post-it-db')
  const { publishReadyPost } = await import('@/lib/mcp/post-it-publish')
  const { preparePostMedia } = await import('@/lib/mcp/post-it-media')
  const service = await createServiceClient()
  return {
    serviceClient: service,
    prepareMedia: (post, ctx) => preparePostMedia(ctx.service ?? service, post, ctx.now),
    store: createPostItStore(service),
    publisher: {
      publish: async (input) => {
        if (!input.service) throw new Error('Missing database client')
        return publishReadyPost({
          service: input.service,
          post: input.post,
          workspaceId: input.workspaceId,
          actorUserId: input.actorUserId,
          accountId: input.accountId,
          machineActor: input.machineActor,
        })
      },
    },
  }
}

export type PostItToolServer = Pick<McpServer, 'registerTool' | 'registerResource'>

export function registerPostItTools(
  server: PostItToolServer,
  auth: { actorFromAuth: (authInfo: AuthInfo | undefined) => { publisherId: string; canSpend: boolean } | null },
  deps: PostItDeps = {},
): void {
  const run = (name: PostItToolName) => async (args: Record<string, unknown>, ctx: { http?: { authInfo?: AuthInfo } }) => {
    const extra = deps.store ? deps : await productionDeps()
    const authInfo = ctx.http?.authInfo
    const signedIn = auth.actorFromAuth(authInfo)
    // ENG-2414 — read from the server's own sign-in record. Only OAuth (a person in Claude) is a person:
    // an API key, or any other way in, gets the "an API key never posts it" refusals.
    const actor = signedIn && { ...signedIn, viaApiKey: authInfo?.extra?.authMethod !== 'oauth' }
    return runPostItTool(name, args, actor, { ...extra, ...deps })
  }

  server.registerTool(
    'list_channels',
    {
      title: 'List channels',
      description: 'Connected social accounts for one brand workspace: platform, handle, and whether the connection is healthy. Free. Staff only. '
        + 'Leave workspace_id out when this account has one workspace, or a personal one.',
      inputSchema: z.object({ workspace_id: workspaceId }),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) => run('list_channels')(args, ctx),
  )

  server.registerTool(
    'list_ready_posts',
    {
      title: 'List ready posts',
      description: 'Drafts waiting for a person to approve them: automation posts and make_ad videos. The first line says how many are ready and how many pending reviews are hidden, and why. Each row has the brand, media, caption, AI check score when there is one, and when it was created. Free. Staff only. Nothing is posted.',
      inputSchema: z.object({ workspace_id: workspaceId }),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) => run('list_ready_posts')(args, ctx),
  )

  registerAppTool(
    server,
    'post_it',
    {
      title: 'Post it',
      description: 'Preview only. Nothing is posted until a separate confirm. '
        + 'Preview one waiting Instagram post, then post it only after a person confirms. '
        + 'Without confirm, this shows the brand, handle, media, caption, AI score, and how many posts went out today. It does not post. '
        + 'The approval id is on structuredContent and _meta, not in the text, so it is not read aloud. '
        + 'A widget confirms with confirm true and that approval_id. A host that only has the text confirms with confirm true and the same post_id. The server uses the latest preview for that post, account, and version, with the same cap and gap. Do not read an id aloud. '
        + 'The reply is the live link, Failed and a reason, "Sent to Instagram, do not post again" (it is usually live in 1 to 5 minutes), or "Not confirmed yet, do not post again". Sent is not a failure. Never call it again to retry a post that is sent or unconfirmed: ask get_post_status. '
        + 'Caption: a post with no caption, or one the person wants to change, takes caption on the preview. '
        + 'The person may give the words, or ask you to write them: then read the brand\'s voice with my_brand, write one caption in that voice, show it, and pass it only after they say yes. '
        + 'The caption is saved on the post, so the Library and Mission Control open with it too, and the confirm posts exactly that caption. A caption over 2,200 characters or 30 hashtags is refused, and so is one with a blank still to fill in, such as "[stem names]". '
        + 'The preview warns, and does not block, when the caption breaks the brand\'s rules, and says whether Instagram\'s AI-made label is on. '
        + 'Instagram only. Staff only. Nothing is posted until confirm is true.',
      inputSchema: z.object({
        post_id: postId,
        workspace_id: workspaceId,
        caption: z.string().max(10000).optional().describe('The Instagram caption, word for word, only after the person agreed to it. Saved on the post. Leave it out to keep the caption the post has. Pass it on the preview, not on the confirm.'),
        confirm: z.boolean().optional().describe('True only after the person agrees to post this exact preview.'),
        approval_id: z.uuid().optional().describe('From structuredContent when the host has it. Omit it for a text host and pass the same post_id.'),
        platform: z.string().optional().describe('Only instagram is supported.'),
      }),
      annotations: { readOnlyHint: false },
      _meta: widgetMeta(),
    },
    async (args, ctx) => run('post_it')(args, ctx),
  )

  server.registerTool(
    'get_post_status',
    {
      title: 'Post status',
      description: 'What happened to a post_it confirm: the live link, why it failed, that it is sent and not live yet, or that it is not confirmed. The card keeps the brand, caption, and how many posts went out today. Ask again a few minutes after the confirm. Pass the approval_id. Free. Staff only. It does not post again.',
      inputSchema: z.object({
        approval_id: z.uuid().optional(),
        post_id: postId.optional(),
        workspace_id: workspaceId,
      }),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) => run('get_post_status')(args, ctx),
  )

  server.registerTool(
    'skip_post',
    {
      title: 'Skip post',
      description: 'Takes one waiting draft off the queue. A reason is required. Staff only. Nothing is posted.',
      inputSchema: z.object({
        post_id: postId,
        workspace_id: workspaceId,
        reason: z.string().min(1).max(500),
      }),
      annotations: { readOnlyHint: false },
    },
    async (args, ctx) => run('skip_post')(args, ctx),
  )

  registerAppResource(
    server,
    'A47 post review',
    POST_IT_URI,
    { description: 'Review one Instagram draft before it is posted.', _meta: widgetMeta() },
    async () => {
      const meta = widgetMeta()
      return {
        contents: [{
          uri: POST_IT_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: POST_IT_HTML,
          _meta: meta,
        }],
      }
    },
  )

}
