import { z } from 'zod'

import { WIDEN_TOKENS } from '@/lib/ai/recency-window'
import {
  calculateAvatarCreditCost,
  MAX_AVATAR_DURATION_SECONDS,
  MAX_SCRIPT_CHARS,
} from '@/lib/ai/ai-avatar-models'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { MAX_SCENES, MAX_SCENE_SECONDS } from '@/lib/agent/video/constants'
import {
  READ_IMAGE_URL_CREDIT_COST,
  WATCH_VIDEO_CREDIT_COST,
} from '@/lib/agent/tool-costs'
import type {
  AgentToolRegistration,
  RegistrationInput,
} from './tool-registry-types'

const id = (description: string) => z.string().trim().min(1).max(500).describe(description)
// @ai-sdk/workflow's AJV instance rejects unregistered JSON Schema formats.
// Keep equivalent validation while emitting only portable `pattern` rules.
const UUID_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i
const workflowUuid = (description?: string) => {
  const schema = z.string().regex(UUID_PATTERN)
  return description ? schema.describe(description) : schema
}
const workflowHttpUrl = (description?: string) => {
  const schema = z.string().regex(/^https?:\/\/[^\s]+$/i)
  return description ? schema.describe(description) : schema
}

/**
 * A count the model may write as a number OR as a JSON string.
 *
 * The agent emits `target_words: "500"` often enough to matter — it did it on the very first
 * production run investigated, and again tonight. AJV rejected the call before `execute` ran, the
 * model retried the identical arguments, and it eventually dropped the field rather than unquote it,
 * so the operator's length was lost and four `AI_InvalidToolInputError` blocks appeared in a
 * client-facing chat.
 *
 * The strictness bought nothing: `clampIntentInt`, the first thing the executor does with this
 * value, is `typeof v === 'number' ? v : Number(v)`. The room already accepted `"500"`; only the
 * front door did not.
 *
 * WHY HERE AND NOT A REPAIR HOOK. The first attempt used `WorkflowAgent`'s `repairToolCall`, which
 * is a function — and the durable runtime serialises a step's arguments, so it died with
 * `Cannot stringify a function` and took production chat down. A tool's `inputSchema` already makes
 * that trip intact, because the SDK knows how to rehydrate `tools`. Widening the schema is the
 * route that survives the boundary.
 *
 * The pattern rejects `"5e2"`, `"about 500"` and `""` — only a plain decimal string is honoured, so
 * a genuinely malformed argument still fails loudly instead of being silently reinterpreted.
 */
const numericCount = (description: string) =>
  z.union([z.number(), z.string().regex(/^\s*\d+(?:\.\d+)?\s*$/)]).describe(description)

const pipelineTextKind = z.enum(['article', 'non_article']).describe(
  'Required for every new text request: article for reader-facing reported/editorial articles; non_article for scripts, captions, poems, social posts, newsletters, threads, and every other written form. Omit for non-text modalities.',
)
const pipelineInputShape = {
  article_id: id('The news_id of the article to use'),
  format_description: z.string().describe(
    'The operator\'s desired format, in your words, as specifically as they expressed it.',
  ),
  target_words: numericCount('Optional approximate length in words for text.').optional(),
  target_slides: numericCount('Optional slide count for a carousel.').optional(),
  target_seconds: numericCount('Optional duration in seconds for audio.').optional(),
  reference_images: z.array(z.string().trim().min(1).max(4_000)).max(6).optional().describe(
    'Optional workspace-owned attachment or brand-asset paths to guide generated visuals.',
  ),
}
const currentPipelineInputShape = {
  ...pipelineInputShape,
  /**
   * ENG-334 — OPTIONAL on the current (v2) shape, and a widening only.
   *
   * The model used to have to retype the 36-character `news_id` `research_topic` had just returned
   * it. On 2026-08-17 it got one character wrong; the value was still a well-formed UUID, so nothing
   * rejected it, the article lookup found no row, and the run died before anything was saved. Making
   * the field optional lets the server use the identity it recorded itself — the one value it never
   * had to be told.
   *
   * Widening, not a repair hook: every previously recorded v2 call carries `article_id`, so they all
   * keep validating, and `legacyPipelineInputSchema` replays v1 calls untouched. (A `repairToolCall`
   * hook is a function, and the durable runtime serialises a step's arguments — that route took
   * production chat down; see `numericCount` above.) Wording copied from `generate_video`'s own
   * optional id.
   */
  article_id: id(
    'The news_id of the article to use. OMIT this when research_topic ran in this same message — the '
    + 'server uses the article it created, and retyping the id from memory is how runs die. Pass it '
    + 'only to generate from a DIFFERENT existing article, copied verbatim from a tool result.',
  ).optional(),
  format_description: z.string().trim().min(1).describe(
    'The operator\'s desired format, in your words, as specifically as they expressed it.',
  ),
  // ENG-197's carousel controls live on the CURRENT (v2) shape only. `legacyPipelineInputSchema`
  // replays v1 inputs, which predate these fields and must keep validating exactly as they did.
  // MERGED on rebase 2026-08-17: upstream's numericCount helper (#579 — accepts a quoted numeric
  // string, models quote numbers) + this branch's ALWAYS-set instruction (QA-022 — the count must
  // arrive as data, not prose). clampIntentInt already coerces the string form downstream.
  target_slides: numericCount(
    'Slide count for a carousel. ALWAYS set this whenever the operator names a count ("5-slide carousel" → 5) — stating it only in format_description is not sufficient. Omit only when no count was stated. With a selected style, exact_reference uses the reference count even when this differs.',
  ).optional(),
  carousel_fidelity_mode: z.enum(['exact_reference', 'brand_adapted']).optional().describe(
    'Selected-style count policy for carousels. exact_reference (default) preserves the selected carousel count and position mapping. brand_adapted honors target_slides by extrapolating the brand design language and is not an exact structural match.',
  ),
  acknowledge_style_count_mismatch: z.boolean().optional().describe(
    'Set true only after the operator explicitly chooses brand_adapted despite being told that a different target_slides count cannot match the selected reference position-for-position.',
  ),
  carousel_render_method: z.enum(['html_css', 'ai_reference', 'compare']).optional().describe(
    'How carousel pixels should be produced. html_css (the LAYERED default) paints a text-free GPT Image 2 background and draws brand typography over it — its Canva export stays editable; ai_reference generates each whole slide with Seedream 5.0 Pro conditioning on the selected references (typography baked into pixels); compare produces both.',
  ),
  carousel_image_model: z.enum(['auto', 'gpt-image-2', 'nano-banana-pro', 'seedream', 'seedream-pro']).optional().describe(
    'Whole-slide AI model for ai_reference or compare. Choose seedream-pro when the operator wants the selected visual references followed closely or expects later point/bounding-box edits. If an explicit non-auto model is provided without carousel_render_method, ai_reference is implied. Explicit selections never silently fall back to another provider.',
  ),
}
const legacyPipelineInputSchema = z.object({
  ...pipelineInputShape,
  modality: z.enum(['text', 'carousel', 'audio', 'image']).describe(
    'Which kind of content to produce — this selects the generation machinery, not the exact format.',
  ),
  text_kind: pipelineTextKind.optional(),
})
const currentPipelineInputSchema = z.discriminatedUnion('modality', [
  z.object({
    ...currentPipelineInputShape,
    modality: z.literal('text').describe(
      'Written content. text_kind is required so article safeguards cannot be bypassed.',
    ),
    text_kind: pipelineTextKind,
  }),
  z.object({
    ...currentPipelineInputShape,
    modality: z.enum(['carousel', 'audio', 'image']).describe(
      'Non-text generation machinery.',
    ),
    text_kind: pipelineTextKind.optional(),
  }),
])

export function createAgentToolRegistry(
  register: (input: RegistrationInput) => AgentToolRegistration<unknown, unknown>,
) {
  return Object.freeze([
    register({
      name: 'research_topic',
      description:
        'Research a topic with LIVE WEB SEARCH and create a source article for content generation. Live research gathers verified evidence; it does not automatically turn the operator\'s subject into a breaking-news story. This is your PRIMARY way to source content for any topic the operator names, including evergreen, local, niche, or very recent subjects. Returns an article_id to pass to generate_full_pipeline.',
      inputSchema: z.object({
        // ENG-335 R2 — NO YEAR IN THE EXAMPLE. The old example ("Malaysia 2026 budget housing
        // measures") taught the model to bake a year into the query, and the model has never been
        // told what year it is: on 2026-08-17 it guessed, guessed wrong, and the search dutifully
        // returned a 17-month-old story. Time bounds now come from the recency window the server
        // derives from the operator's own message, never from this string.
        topic: z.string().trim().min(3).max(200).describe(
          'The specific topic, event, or question to research (3-200 characters). Be concrete — e.g. "Malaysia budget housing measures", not "trending news". Do NOT put a year or a date in here; the server bounds the search by date on its own.',
        ),
        source_urls: z.array(workflowHttpUrl('An operator-pasted source URL to pin during research'))
          .max(10)
          .optional()
          .describe('Operator-pasted source URLs that research must read and preserve as sources.'),
        research_posture: z.enum(['evergreen', 'current_news'])
          .optional()
          .describe('Optional research framing. Omit to use the workspace-approved default, then legacy current news. Does NOT remove a date window: if the operator used time words, the search stays in news mode with their window.'),
        /**
         * ENG-335 R4/KTD2 — the model may WIDEN the server's window, never narrow it.
         *
         * A STABLE-TOKEN ENUM, not a number of days, and that is not a style choice: the durable
         * runtime serialises a step's tool arguments and no repair hook exists or may be added (one
         * took production chat down across the step-serialization boundary), so the schema itself has
         * to accept exactly what the model sends. An enum cannot arrive as the string `"7"` the way a
         * number can. Optional with NO default — a pure schema widening, so every previously recorded
         * `research_topic` call still validates (the same argument that made `article_id` optional).
         *
         * Named deliberately unlike `search_articles`' `recency_days`, which is a different tool's
         * different knob on a different corpus.
         */
        widen_search: z.enum(WIDEN_TOKENS)
          .optional()
          .describe('Widen the date window for this search: week, month, year, or all (no limit). Use it only when the operator asks to look further back, or when a previous result said it found nothing in the window. It can only WIDEN — a value narrower than the operator\'s own request is ignored.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      maxCredits: 1, timeoutMs: 180_000, retry: 'proven_pre_submit_only',
      operationKeys: ['research', 'persist_article'],
    }),
    register({
      name: 'search_articles',
      description:
        'Search the pre-indexed article library for this client. NOTE: this library is a global editorial feed and is often missing local or very recent stories — for most requests prefer research_topic (live web search). Returns a list of matching articles.',
      inputSchema: z.object({
        keywords: z.string().max(500).describe('Search keywords or topic'),
        recency_days: z.number().min(1).max(90).optional().default(7)
          .describe('How recent (in days) articles should be. Default 7.'),
      }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'generate_full_pipeline',
      version: 2,
      replayInputSchemas: { 1: legacyPipelineInputSchema },
      description:
        'Generate content from an article through the full pipeline (select angle, storyboard, generate). You choose the MODALITY (which machinery runs) and describe the exact format the operator asked for. For text (modality "text") you are NOT limited to a fixed list — produce ANY written form the operator wants. Put their request verbatim in format_description. Use "carousel" for multi-slide graphics, "image" for a single graphic/infographic, "audio" for a podcast/voice piece. This tool does NOT produce videos — an actual video is made by generate_video; a video SCRIPT is modality "text".',
      inputSchema: currentPipelineInputSchema,
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      maxCredits: 1, timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: [
        'prepare',
        'generate-angles',
        'select-angle',
        'build-storyboard',
        'generate-content',
        'run-compliance',
        'render-carousel',
        'synthesize-audio',
        'finalize',
      ],
    }),
    register({
      name: 'edit_carousel_image',
      description:
        'Edit one already-generated AI carousel slide with Seedream 5.0 Pro. Use a point for a precise add/replace near one location, or a bounding box to replace/remove a bounded region. Coordinates are normalized integers from 0 to 999, measured from the upper-left of the slide. This creates a new flattened review variant; it never overwrites or selects the source variant.',
      inputSchema: z.object({
        content_output_id: id('The carousel content output ID'),
        variant_id: workflowUuid('The existing AI + references render variant to edit'),
        slide_number: z.number().int().min(1).max(20).describe('One-based slide number to edit'),
        instruction: z.string().trim().min(3).max(1_000).describe(
          'The exact localized change. State what should change and what nearby content must remain unchanged.',
        ),
        selection: z.discriminatedUnion('type', [
          z.object({
            type: z.literal('point'),
            x: z.number().int().min(0).max(999),
            y: z.number().int().min(0).max(999),
          }).strict(),
          z.object({
            type: z.literal('bbox'),
            x1: z.number().int().min(0).max(999),
            y1: z.number().int().min(0).max(999),
            x2: z.number().int().min(0).max(999),
            y2: z.number().int().min(0).max(999),
          }).strict().refine(
            (value) => value.x1 < value.x2 && value.y1 < value.y2,
            'Bounding box must have positive width and height.',
          ),
        ]).describe('Normalized edit target. The upper-left is 0,0 and the lower-right is 999,999.'),
        protected_areas: z.array(z.object({
          type: z.literal('bbox'),
          x1: z.number().int().min(0).max(999),
          y1: z.number().int().min(0).max(999),
          x2: z.number().int().min(0).max(999),
          y2: z.number().int().min(0).max(999),
        }).strict().refine(
          (value) => value.x1 < value.x2 && value.y1 < value.y2,
          'Protected bounding box must have positive width and height.',
        )).max(5).optional().describe('Optional regions that must not change.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      maxCredits: 1, timeoutMs: 300_000, retry: 'proven_pre_submit_only',
      operationKeys: ['edit_image'],
    }),
    register({
      name: 'get_workspace_status',
      description: 'Get current production status for this client workspace — counts of content by status, recent activity.',
      inputSchema: z.object({}),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'review_content',
      description: 'Approve or reject a content output. Use after reviewing content in the feed.',
      inputSchema: z.object({
        content_output_id: id('The content output ID to review'),
        action: z.enum(['approve', 'reject']).describe('Whether to approve or reject'),
        reason: z.string().trim().max(2_000).optional().describe('Reason for rejection (required when rejecting)'),
      }),
      executionClass: 'local_cas', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'none', operationKeys: ['review_status'],
    }),
    register({
      name: 'list_content_feed',
      description: 'List content items in this workspace with optional filters. Shows titles, formats, scores, and review status.',
      inputSchema: z.object({
        status: z.enum(['all', 'draft', 'pending_review', 'approved', 'rejected', 'published']).optional()
          .describe('Filter by review status. Default: all.'),
        format: z.enum(['all', 'carousel', 'video', 'text', 'audio', 'infographic']).optional()
          .describe('Filter by content format. Default: all.'),
        limit: z.number().int().min(1).max(10).optional().describe('Max items to return (1-10). Default: 10.'),
      }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'publish_content',
      description: 'Publish approved content to social media platforms.',
      inputSchema: z.object({
        content_output_id: id('The content output ID to publish'),
        platforms: z.array(z.enum(['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x']))
          .min(1).max(6).describe('Platforms to publish to'),
      }),
      executionClass: 'external_effect', approval: 'publish_exact_action', availability: 'gated',
      maxCredits: 0, timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'],
    }),
    register({
      name: 'get_video_assembly',
      description: 'Get the scene breakdown for a video content output. Returns stable scene IDs and the assembly version required by reorder_video_scenes.',
      inputSchema: z.object({ content_output_id: id('The video content output ID') }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'reorder_video_scenes',
      version: 2,
      description: 'Reorder all scenes in a video using the stable scene IDs and assembly version returned by get_video_assembly.',
      inputSchema: z.object({
        assemblyId: workflowUuid('The assembly/content output ID returned by get_video_assembly'),
        expectedVersion: z.number().int().min(1).describe('The current assembly version returned by get_video_assembly'),
        orderedSceneIds: z.array(workflowUuid()).min(1).max(100)
          .refine((values) => new Set(values).size === values.length, 'orderedSceneIds must contain unique scene IDs')
          .describe('Every scene ID exactly once, in the desired order'),
      }),
      executionClass: 'local_cas', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'none', operationKeys: ['reorder'],
    }),
    register({
      name: 'render_video',
      description: 'Trigger a re-render of a video with the current scene order. Returns immediately — rendering happens in the background.',
      inputSchema: z.object({ content_output_id: id('The video content output ID to re-render') }),
      executionClass: 'async_effect', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: ['submit_render', 'observe_render'],
    }),
    register({
      name: 'generate_video',
      description:
        'Make a video for this client from chat. Reads the workspace Brand Kit video defaults and routes automatically to an avatar, a single scene, or a reviewable multi-scene storyboard. Defaults to 9:16 vertical unless overridden. The avatar route returns generationId; pass it as avatar_id to get_avatar_status. Returns immediately; poll generation status separately.',
      inputSchema: z.object({
        prompt: z.string().trim().min(1).max(8_000).describe('What the video is about — the subject/content. Required.'),
        article_id: id('Optional backing research article ID for source citations').optional(),
        script: z.string().max(20_000).optional().describe('Optional spoken script/narration.'),
        length_seconds: z.number().positive().max(600).optional().describe('Optional desired length in seconds.'),
        format: z.enum(['auto', 'avatar', 'scene']).optional().describe('Optional route override.'),
        use_avatar: z.boolean().optional().describe('Optional explicit presenter/avatar request.'),
        aspect_ratio: z.enum(['9:16', '16:9', '1:1']).optional().describe('Optional aspect-ratio override.'),
      }),
      executionClass: 'async_effect', approval: 'never', availability: 'default',
      maxCredits: Math.max(
        calculateAvatarCreditCost(MAX_AVATAR_DURATION_SECONDS),
        calculateVideoCreditCost('seedance-2-0', MAX_SCENES * MAX_SCENE_SECONDS, '720p'),
      ), timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: ['route', 'submit_generation', 'observe_generation'],
    }),
    register({
      name: 'generate_avatar',
      description: 'Generate a 9:16 talking-avatar video from a short script, voiced by a chosen video voice. Uploading a real person\'s photo is not available to the agent.',
      inputSchema: z.object({
        avatar_source: z.enum(['preset', 'generated']).describe('Avatar face source.'),
        preset_id: id('Required for a curated preset avatar').optional(),
        portrait_url: workflowHttpUrl('Required for an AI-generated portrait').max(2_000).optional(),
        script: z.string().min(1).max(MAX_SCRIPT_CHARS)
          .describe(`The spoken script (≤${MAX_SCRIPT_CHARS} characters).`),
        voice_slug: z.string().trim().min(1).max(200).describe('An active video voice slug.'),
        article_id: id('Optional backing research article ID for source citations').optional(),
      }),
      executionClass: 'async_effect', approval: 'never', availability: 'default',
      maxCredits: calculateAvatarCreditCost(MAX_AVATAR_DURATION_SECONDS),
      timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: ['synthesize_voice', 'submit_avatar', 'observe_avatar'],
    }),
    register({
      name: 'get_avatar_status',
      description: 'Poll the status of an avatar generation by id.',
      inputSchema: z.object({
        avatar_id: id(
          'The avatar generation id returned by generate_avatar, or generationId from the generate_video avatar route',
        ),
      }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'list_avatars',
      description: 'List recent avatar generations for this client, newest first.',
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional().describe('Max items to return (1-20). Default 10.'),
      }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'delete_avatar',
      description: 'Delete (or cancel, if still in progress) an avatar generation by id. Cancelling an in-progress render refunds its credits.',
      inputSchema: z.object({ avatar_id: id('The avatar generation id to delete or cancel') }),
      executionClass: 'external_effect', approval: 'destructive_external', availability: 'default',
      maxCredits: 0, timeoutMs: 120_000, retry: 'observe_existing',
      operationKeys: ['cancel_provider', 'refund', 'delete_asset'],
    }),
    register({
      name: 'resolve_partial_video',
      description:
        'Resolve a partially rendered multi-scene video. retry_failed re-renders only failed scenes. accept_partial irreversibly stitches completed scenes and drops failed scenes. Only call after the human explicitly chooses the action.',
      inputSchema: z.object({
        content_output_id: id('The partial video content output ID'),
        action: z.enum(['retry_failed', 'accept_partial']).describe('The exact partial-video resolution action'),
        confirm: z.literal(true).describe('Must be true only after the human explicitly chose this action.'),
      }),
      executionClass: 'async_effect', approval: 'accept_partial', availability: 'default',
      maxCredits: calculateVideoCreditCost(
        'seedance-2-0',
        MAX_SCENES * MAX_SCENE_SECONDS,
        '720p',
      ),
      timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: ['retry_failed_scenes', 'accept_partial_stitch'],
    }),
    register({
      name: 'reframe_as_opinion',
      description:
        'After research returned a genuine no-survivors result, ask the attended operator whether to reframe the piece as clearly labelled opinion with no sources. Call only with confirm=true after explicit consent.',
      inputSchema: z.object({
        confirm: z.literal(true).describe('True only after the operator explicitly chose an opinion reframe.'),
      }),
      executionClass: 'control', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 10_000, retry: 'none', operationKeys: [],
    }),
    register({
      name: 'read_image_url',
      description:
        'Read and describe a public image URL, re-hosting it into this workspace so it can be reused as a visual reference.',
      inputSchema: z.object({
        url: workflowHttpUrl('The public http(s) image URL').max(2_048),
        question: z.string().trim().max(500).optional().describe('Optional focus for the visual analysis.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      maxCredits: READ_IMAGE_URL_CREDIT_COST, timeoutMs: 180_000,
      retry: 'proven_pre_submit_only', operationKeys: ['analyze_image'],
    }),
    register({
      name: 'watch_video',
      description:
        'Watch a public YouTube video and return an ephemeral transcript plus structural and visual breakdown.',
      inputSchema: z.object({
        url: workflowHttpUrl('The public YouTube URL').max(2_048),
        focus: z.string().trim().max(500).optional().describe('Optional analysis focus.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      maxCredits: WATCH_VIDEO_CREDIT_COST, timeoutMs: 210_000,
      retry: 'proven_pre_submit_only', operationKeys: ['analyze_video'],
    }),
    register({
      name: 'remember_desk_habit',
      description:
        'Save a durable desk working habit for future turns in this workspace (default format, language, reply length, just-draft). Call this when the operator says remember / from now on / always / never about HOW they want to be helped. Pass their request in candidate — the server keeps or drops it; you do not write the stored line. Never use this for House Lens, brand voice, facts, URLs, or personal likes. After the result: if kept, confirm you will follow it; if dropped, say you only keep desk habits. Never claim you cannot remember between conversations. Never offer Brand Voice, Editorial Guidelines, or Topics Covered.',
      inputSchema: z.object({
        candidate: z.string().trim().min(3).max(2_000).describe(
          'The operator\'s working-habit request, in their words.',
        ),
      }),
      executionClass: 'control', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'none', operationKeys: [],
    }),
    register({
      name: 'complete_task',
      description: 'Signal that the current task is complete. Call this when you have finished all requested work and provided a summary.',
      inputSchema: z.object({ summary: z.string().trim().min(1).max(4_000).describe('Brief summary of what was accomplished') }),
      executionClass: 'control', approval: 'never', availability: 'always',
      maxCredits: 0, timeoutMs: 10_000, retry: 'none', operationKeys: [],
    }),
  ] as const)
}
