/**
 * The agent's tool definitions — data only, no executors.
 *
 * Split out from `agent-tools.ts` so `tool-policy.ts` can read the canonical tool
 * list without importing the executors, which import the policy back. Definitions
 * are data, executors are behavior, and the policy that says which of them a
 * workspace may call is a third thing; each sits below the next.
 */

// ─── Tool Definitions (OpenAI-compatible for OpenRouter) ───

export const AGENT_TOOL_DEFINITIONS = [
  {
    type: 'function' as const,
    function: {
      name: 'research_topic',
      description:
        'Research a topic with LIVE WEB SEARCH and create a source article for content generation. This is your PRIMARY way to source content: it pulls current, real information from the open web (not the limited pre-indexed article library), so use it for any topic the operator names — including local, niche, or very recent stories the library would not have. If the operator supplies specific article URLs and asks you to use ONLY those (e.g. "use these sources only"), pass them in source_urls — the tool will then verify and build the article from exactly those pages instead of running its own web search. Returns an article_id to pass to generate_full_pipeline.',
      parameters: {
        type: 'object',
        properties: {
          topic: {
            type: 'string',
            description:
              'The specific topic, event, or question to research (3-200 characters). Be concrete — e.g. "Malaysia 2026 budget housing measures", not "trending news". When source_urls is supplied, this is still required — it is the subject the supplied pages must substantiate.',
          },
          source_urls: {
            type: 'array',
            items: { type: 'string' },
            description:
              'OPTIONAL. Only set this when the operator explicitly pastes article URLs and wants those exact sources used (not your own web search). Provide the full http(s) URLs, up to 10. The tool fetches and verifies each page against the topic and builds the article from the ones that substantiate it — so the piece is illustrated with those sources\' own photos. Leave unset for normal live-web research.',
          },
        },
        required: ['topic'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'search_articles',
      description: 'Search the pre-indexed article library for this client. NOTE: this library is a global editorial feed and is often missing local or very recent stories — for most requests prefer research_topic (live web search). Returns a list of matching articles.',
      parameters: {
        type: 'object',
        properties: {
          keywords: { type: 'string', description: 'Search keywords or topic' },
          recency_days: { type: 'number', description: 'How recent (in days) articles should be. Default 7.', default: 7 },
        },
        required: ['keywords'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'generate_full_pipeline',
      description:
        'Generate content from an article through the full pipeline (select angle, storyboard, generate). ' +
        'You choose the MODALITY (which machinery runs) and describe the exact format the operator asked for. ' +
        'For text (modality "text") you are NOT limited to a fixed list — produce ANY written form the operator ' +
        'wants: a Shakespearean sonnet, a poem, a press release, a video script, a Snapchat caption, a long-form ' +
        'explainer, whatever they describe. Put their request verbatim in format_description. Use "carousel" for ' +
        'multi-slide graphics, "image" for a single graphic/infographic, "audio" for a podcast/voice piece. ' +
        'This tool does NOT produce videos — an actual video is made by the separate generate_video tool; a ' +
        'video SCRIPT (just the spoken words) is modality "text". When unsure, "text" is the default. ' +
        'Returns the generated content output.',
      parameters: {
        type: 'object',
        properties: {
          article_id: { type: 'string', description: 'The news_id of the article to use' },
          modality: {
            type: 'string',
            enum: ['text', 'carousel', 'audio', 'image'],
            description:
              'Which kind of content to produce — this selects the generation machinery, not the exact format. ' +
              'A written script/caption/sonnet/article is "text". A slide deck is "carousel". A single graphic ' +
              'is "image". A podcast/voice piece is "audio". There is NO video option here — a video SCRIPT is ' +
              '"text", and an actual video is produced by generate_video. Infer it from the operator\'s request.',
          },
          format_description: {
            type: 'string',
            description:
              'The operator\'s desired format, in your words, as specifically as they expressed it — ' +
              'e.g. "a Shakespearean sonnet about the news", "a punchy 3-line Snapchat caption", ' +
              '"a formal press release", "a 60-second TikTok video script". For text this is honored directly; ' +
              'do not flatten "long-form explainer" into "short post".',
          },
          target_words: {
            type: 'number',
            description:
              'Optional approximate length in words for TEXT (e.g. 120 for a sonnet, 800 for a long-form post). ' +
              'Omit if the operator gave no length cue and the format does not imply one.',
          },
          target_slides: {
            type: 'number',
            description: 'Optional slide count for a carousel (e.g. 5, 7, 10). Omit to let the pipeline default.',
          },
          target_seconds: {
            type: 'number',
            description: 'Optional duration in seconds for audio. Omit to let the pipeline default.',
          },
          reference_images: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Optional reference images that steer the generated VISUALS (carousel/image modalities). ' +
              'Pass the own-storage paths of images the operator attached to their chat message (listed at the end of it), ' +
              'or the own-storage URL returned by read_image_url. They take the PRIORITY reference slots; at least one ' +
              'brand-kit image is always kept, so the brand look is never lost. Only this workspace’s own-storage references are accepted.',
          },
        },
        required: ['article_id', 'modality', 'format_description'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_workspace_status',
      description: 'Get current production status for this client workspace — counts of content by status, recent activity, and who produced it.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'review_content',
      description: 'Approve or reject a content output. Use after reviewing content in the feed.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The content output ID to review' },
          action: { type: 'string', enum: ['approve', 'reject'], description: 'Whether to approve or reject' },
          reason: { type: 'string', description: 'Reason for rejection (required when rejecting)' },
        },
        required: ['content_output_id', 'action'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'list_content_feed',
      description: 'List content items in this workspace with optional filters. Shows titles, formats, scores, review status, and who produced each item.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['all', 'draft', 'pending_review', 'approved', 'rejected', 'published'], description: 'Filter by review status. Default: all.' },
          format: { type: 'string', enum: ['all', 'carousel', 'video', 'text', 'audio', 'infographic'], description: 'Filter by content format. Default: all.' },
          limit: { type: 'number', description: 'Max items to return (1-10). Default: 10.' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'publish_content',
      description: 'Publish approved content to social media platforms.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The content output ID to publish' },
          platforms: {
            type: 'array',
            items: { type: 'string', enum: ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'] },
            description: 'Platforms to publish to',
          },
        },
        required: ['content_output_id', 'platforms'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_video_assembly',
      description: 'Get the scene breakdown for a video content output. Shows scenes with titles, durations, captions, and confidence scores.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The video content output ID' },
        },
        required: ['content_output_id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'reorder_video_scenes',
      description: 'Reorder scenes in a video. Provide the new order as an array of scene indices.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The video content output ID' },
          order: {
            type: 'array',
            items: { type: 'number' },
            description: 'New scene order as array of scene indices (e.g., [2, 0, 1, 3] to move scene 2 first)',
          },
        },
        required: ['content_output_id', 'order'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'render_video',
      description: 'Trigger a re-render of a video with the current scene order. Returns immediately — rendering happens in the background.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The video content output ID to re-render' },
        },
        required: ['content_output_id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'generate_video',
      description:
        'Make a video for this client from chat. Reads the workspace Brand Kit video defaults (presenter, voice, style, aspect ratio, model) and routes automatically: a talking-head AVATAR clip when a presenter is configured and the script is short (≤900 chars, direct address), or a single SCENE clip for a short quick clip. Anything longer/non-trivial generates a multi-scene STORYBOARD that appears in the feed for review — the operator edits/reorders scenes and approves before any render, so NOTHING is charged until approval (returns the storyboard content_output id and scene list). Defaults to 9:16 vertical unless overridden. Returns immediately; poll avatar/scene status separately.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'What the video is about — the subject/content. Required.' },
          article_id: { type: 'string', description: 'Optional. When the video is based on research, pass the news_id returned by research_topic — the produced video will then CITE its research sources in the published caption. Omit only for purely creative/original videos with no factual research behind them (uncited videos publish freely; researched ones must carry sources).' },
          script: { type: 'string', description: 'Optional spoken script/narration. For the avatar route this is the words the presenter says (≤900 chars).' },
          length_seconds: { type: 'number', description: 'Optional desired length in seconds. ≤10s can render as a single clip; longer routes to a storyboard.' },
          format: { type: 'string', enum: ['auto', 'avatar', 'scene'], description: 'Optional route override. "auto" (default) decides for you; "avatar" forces the presenter path; "scene" forces scene-based.' },
          use_avatar: { type: 'boolean', description: 'Optional explicit "use a presenter/avatar" request (chat override of the Brand Kit default).' },
          aspect_ratio: { type: 'string', enum: ['9:16', '16:9', '1:1'], description: 'Optional aspect-ratio override of the Brand Kit default (9:16).' },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'generate_avatar',
      description: 'Generate a 9:16 talking-avatar video from a short script, voiced by a chosen video voice. Use a curated preset avatar (avatarSource="preset", pass preset_id) or a previously AI-generated portrait owned by this user (avatarSource="generated", pass portrait_url). Returns immediately with {id, status:"processing"} — poll with get_avatar_status. NOTE: uploading a real person\'s photo is NOT available to the agent (it requires human consent attestation).',
      parameters: {
        type: 'object',
        properties: {
          avatar_source: { type: 'string', enum: ['preset', 'generated'], description: 'Avatar face source. "preset" = a curated stock avatar (pass preset_id). "generated" = an AI portrait this user already generated (pass portrait_url). "upload" is NOT allowed.' },
          preset_id: { type: 'string', description: 'Required when avatar_source="preset" — the id of a curated preset avatar.' },
          portrait_url: { type: 'string', description: 'Required when avatar_source="generated" — the public URL of a portrait this user generated.' },
          script: { type: 'string', description: 'The spoken script (≤900 characters). Avatar length follows the narration length.' },
          voice_slug: { type: 'string', description: 'The slug of an active video voice to narrate the script.' },
          article_id: { type: 'string', description: 'Optional. When the script is based on research, pass the news_id returned by research_topic — the avatar video will then CITE its research sources in the published caption. Omit for purely creative scripts.' },
        },
        required: ['avatar_source', 'script', 'voice_slug'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_avatar_status',
      description: 'Poll the status of an avatar generation by id. Returns the current state (pending/processing/downloading/completed/failed/cancelled), the video URL when completed, and any error.',
      parameters: {
        type: 'object',
        properties: {
          avatar_id: { type: 'string', description: 'The avatar generation id returned by generate_avatar' },
        },
        required: ['avatar_id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'list_avatars',
      description: 'List recent avatar generations for this client, newest first.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Max items to return (1-20). Default 10.' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_avatar',
      description: 'Delete (or cancel, if still in progress) an avatar generation by id. Cancelling an in-progress render refunds its credits.',
      parameters: {
        type: 'object',
        properties: {
          avatar_id: { type: 'string', description: 'The avatar generation id to delete or cancel' },
        },
        required: ['avatar_id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'resolve_partial_video',
      description:
        'Resolve a PARTIALLY-rendered multi-scene video (video_status "rendered" with ≥1 failed scene — get_video_assembly shows assemblyState "partial_held"). ' +
        'action="retry_failed" re-renders ONLY the failed scenes (spends credits, exactly like the human "Retry failed scenes" button). ' +
        'action="accept_partial" stitches the completed scenes into the final video and DROPS the failed scenes FOR GOOD — irreversible for those scenes. ' +
        'You may only call this after the human has EXPLICITLY chosen the action in this conversation; set confirm=true to attest to that choice. ' +
        'Never call it on your own initiative — if the human has not chosen, ask them which they want. ' +
        'Both actions return immediately; the render/stitch completes in the background (check get_video_assembly later).',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The partial video content output ID' },
          action: {
            type: 'string',
            enum: ['retry_failed', 'accept_partial'],
            description: 'retry_failed = re-render the failed scenes; accept_partial = stitch without them (dropped for good)',
          },
          confirm: {
            type: 'boolean',
            description: 'Must be true, and only after the human explicitly chose this action in chat.',
          },
        },
        required: ['content_output_id', 'action', 'confirm'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'reframe_as_opinion',
      description:
        'Reframe the current piece as clearly-labelled OPINION / analysis that carries NO sources. ' +
        'Use ONLY when research genuinely could not verify any sources for the topic (research_topic returned a no-survivors result) AND the operator has EXPLICITLY chosen, in this conversation, to proceed as opinion instead of reported fact. Set confirm=true to attest to that choice. ' +
        'NEVER call it on your own initiative — if the operator has not chosen, tell them plainly you could not verify sources and ask whether to reframe as opinion first. ' +
        'NEVER call it when research was merely UNAVAILABLE (an outage / backend_unavailable) — an outage is not a no-survivors verdict, so report unavailability and stop instead. ' +
        'Confirming records the operator\'s consent and produces the piece through the normal source-less generation path (no article link), so it publishes as research_derived=false with an empty source list.',
      parameters: {
        type: 'object',
        properties: {
          confirm: {
            type: 'boolean',
            description: 'Must be true, and only after the operator explicitly chose to reframe this piece as opinion in this chat.',
          },
        },
        required: ['confirm'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_image_url',
      description:
        'Read an image at a URL as context: fetches it (defeating hotlink protection), re-hosts it into this workspace’s own storage, and describes it with a vision model. Use when the operator pastes an image link — "make it like this", "what does this look like", "use this style". Costs 1 credit per call. Returns the description PLUS the own-storage path/URL, which you can then pass as reference_images to generate_full_pipeline to condition visuals on it.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The public http(s) URL of the image to read.' },
          question: {
            type: 'string',
            description: 'Optional. What to look for — e.g. "what is the color palette and layout style?" Defaults to a full design-relevant description.',
          },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'watch_video',
      description:
        'Watch a YouTube video and get back a transcript PLUS a structural/style breakdown (hook, pacing, on-screen text, composition). Use when the operator points at a video — "make a script like this", "what’s the hook here", "break down this reel". Currently supports YouTube links only (youtube.com / youtu.be); other hosts are rejected. Costs 3 credits per call. The analysis is ephemeral context for drafting — it is not saved.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The public YouTube URL to watch (youtube.com or youtu.be).' },
          focus: {
            type: 'string',
            description: 'Optional. What to pay special attention to — e.g. "the hook and pacing" or "on-screen text style". The transcript and full breakdown are always returned regardless.',
          },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'complete_task',
      description: 'Signal that the current task is complete. Call this when you have finished all requested work and provided a summary.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'Brief summary of what was accomplished' },
        },
        required: ['summary'],
      },
    },
  },
]

export type AgentToolName =
  | 'research_topic'
  | 'search_articles'
  | 'generate_full_pipeline'
  | 'get_workspace_status'
  | 'review_content'
  | 'list_content_feed'
  | 'publish_content'
  | 'get_video_assembly'
  | 'reorder_video_scenes'
  | 'render_video'
  | 'generate_video'
  | 'generate_avatar'
  | 'get_avatar_status'
  | 'list_avatars'
  | 'delete_avatar'
  | 'resolve_partial_video'
  | 'reframe_as_opinion'
  | 'read_image_url'
  | 'watch_video'
  | 'complete_task'

/**
 * Short, human-readable phrases for each tool, shown in the chat instead of the raw tool name.
 * Present-tense base phrases (no trailing punctuation) — the chat appends "…" while a call is
 * in flight. Keep them plain-language: the operator should read what's happening, not an API name.
 */
export const TOOL_LABELS: Record<AgentToolName, string> = {
  research_topic: 'Researching the topic',
  search_articles: 'Searching the library',
  generate_full_pipeline: 'Creating the content',
  get_workspace_status: 'Checking status',
  review_content: 'Updating review',
  list_content_feed: 'Reading the content feed',
  publish_content: 'Publishing',
  get_video_assembly: 'Loading the video breakdown',
  reorder_video_scenes: 'Reordering scenes',
  render_video: 'Rendering the video',
  generate_video: 'Making the video',
  generate_avatar: 'Creating the avatar video',
  get_avatar_status: 'Checking the avatar',
  list_avatars: 'Listing avatars',
  delete_avatar: 'Deleting the avatar',
  resolve_partial_video: 'Resolving the partial video',
  reframe_as_opinion: 'Reframing as opinion',
  read_image_url: 'Reading the image',
  watch_video: 'Watching the video',
  complete_task: 'Wrapping up',
}
