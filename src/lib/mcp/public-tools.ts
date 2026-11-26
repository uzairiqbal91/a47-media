import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import {
  AD_REVIEW_HOLD_CENTS,
  FLARE_TYPICAL_COST_USD,
  formatUsageDollars,
  imageUsageCents,
  soundSceneCents,
  usageCents,
  videoUsageCents,
} from '@/lib/usage/prices'

/**
 * ENG-1142: what each MCP start uses, in US cents, from the one price module. `start-media.ts`
 * sends exactly these requests, so the copy and the charge cannot drift.
 */
export const MCP_VIDEO = { model: 'kling-3-0', seconds: 3, resolution: '720p', generateAudio: false } as const
export const MCP_SOUND_SECONDS = 5
export const MCP_VIDEO_CENTS = videoUsageCents({
  model: MCP_VIDEO.model,
  durationSec: MCP_VIDEO.seconds,
  resolution: MCP_VIDEO.resolution,
  generateAudio: MCP_VIDEO.generateAudio,
})
export const MCP_SOUND_CENTS = soundSceneCents(MCP_SOUND_SECONDS)
/** The default image (Flare) is charged its exact cost; this is the typical figure and the High hold. */
export const MCP_IMAGE_TYPICAL_CENTS = usageCents(FLARE_TYPICAL_COST_USD)
export const MCP_IMAGE_HIGH_HOLD_CENTS = imageUsageCents(DEFAULT_GPT_IMAGE_MODEL, 'high')

export const MCP_IMAGE_PRICE_LINE = `Uses about ${formatUsageDollars(MCP_IMAGE_TYPICAL_CENTS)} of usage (High quality holds up to ${formatUsageDollars(MCP_IMAGE_HIGH_HOLD_CENTS)}; what it did not use comes back)`
export const MCP_VIDEO_PRICE_LINE = `Uses ${formatUsageDollars(MCP_VIDEO_CENTS)} of usage`
export const MCP_SOUND_PRICE_LINE = `Uses ${formatUsageDollars(MCP_SOUND_CENTS)} of usage`

/**
 * Mission Control tools exposed on MCP (ENG-1867).
 * `spends` matches the tool's maxCredits. A read key cannot call one that uses usage.
 * This list is copy and spend metadata. Who may call a tool is `MCP_TOOL_ACCESS`.
 */
export const MCP_DESK_TOOLS = [
  { name: 'watch_video', spends: true },
  // ENG-2358 — registered only when FIND_VIDEO_STILLS_ENABLED is on.
  { name: 'find_video_stills', spends: true },
  { name: 'read_social_account', spends: true },
  { name: 'read_social_post', spends: false },
  { name: 'scan_trending', spends: true },
  { name: 'research_topic', spends: true },
  { name: 'search_knowledge', spends: false },
  { name: 'read_image_url', spends: true },
  { name: 'read_attachment', spends: true },
  { name: 'get_workspace_status', spends: false },
  { name: 'list_content_feed', spends: false },
  { name: 'search_articles', spends: false },
] as const

export type McpDeskToolName = (typeof MCP_DESK_TOOLS)[number]['name']

/** Shown in Settings and in the downloadable skill. The MCP route must register these names. */
export const MCP_PUBLIC_TOOLS = [
  { name: 'start_image', line: `Makes one image. A prompt alone uses the usual picture (GPT Image 2.5 Flare). Optional model can name Seedream 5.5. ${MCP_IMAGE_PRICE_LINE}. Optional references are library image ids. workspaceId saves it under that brand, where it can be posted from the brand's Ads page; with several brands and none named, it asks which.` },
  { name: 'list_video_models', line: 'Lists video models. Free. A plain video request does not need this list.' },
  { name: 'estimate_video_cost', line: 'Quotes one video in one line and returns confirmedUsageCents. Free.' },
  { name: 'start_video', line: `A prompt alone is Kling 3.0, ${MCP_VIDEO.seconds}s, 720p, 16:9, silent. ${MCP_VIDEO_PRICE_LINE}. Any other option needs confirmedUsageCents. An account can have 2 videos generating at once. workspaceId files it under that brand, where it can be posted; with several brands and none named, it asks which. With a plan_ad planId and a brand, it is an ad: when the automatic ad check is on, it is checked at no charge once ready, like a make_ad ad.` },
  { name: 'list_ad_templates', line: 'Lists the nine hook patterns, the ad templates (one per format, slideshow and image included) and the styles they run in, tagged by category, audience and product needs. 9:16, 15 seconds by default, 6 to 20; talking head, presenter, storytime and routine to 30. Free.' },
  { name: 'plan_ad', line: 'Turns a template, a style, a hook pattern and a short brief into a prompt, the start_video arguments (start_image for the image template) and the captions. product is a name, not a URL: no product link is required. The plan is free and starts nothing. Enhancing a video prompt is on by default: it quotes first, then charges with confirmedUsageCents (enhance: false skips it). The image template is not enhanced. Optional music names the background music: instruments, feel and tempo, never an artist or a song.' },
  { name: 'make_ad', line: 'Makes one Seedance 2.5 ad from a product link, or three. 9:16, 15 seconds unless you name a length from 6 to 30. Optional template and style, the same names as plan_ad. Footwear and apparel default to reveal. Skincare and beauty default to talking head. One quote names the product, the image, the template, each ad’s opening line in your brand’s voice, and its on-screen lines from the product page. Pass confirmedUsageCents, quoteRef and the same hooks and benefits to start, or your own line in hooks to change it. Optional offer, word for word, goes on the ad and its end card; pass the same offer with the yes. Saves to your library. When the automatic check is on, each ad is then checked at no charge; get_generation_link shows the result. Nothing is posted.' },
  { name: 'resize_ad', line: 'Reframes or sharpens an ad from make_ad. 9:16, 1:1, 16:9 or 4:5, and 1080p when you ask to upscale. An explicit shape is up to 10 seconds. With no options, a longer clip is sharpened (up to 60.5 seconds). One quote. Pass quoteId and confirmedUsageCents to start. Saves to your library. Nothing is posted.' },
  { name: 'check_ad', line: `Checks an ad in your library before you post it: brand, hook, offer, call to action, length, captions, payoff, sound, AI-video mistakes, caption accuracy, product match and whether a plan_ad video follows its plan, with one short fix for each miss. Pass mediaId, the id from make_ad, start_video or list_library_links. The first call quotes and holds up to ${formatUsageDollars(AD_REVIEW_HOLD_CENTS)}. Pass that quoteId to run it. What it did not use comes back. A brand with no saved rules is skipped.` },
  { name: 'my_brand', line: 'Reads this account\'s colours, logo, fonts, voice and chosen style. Pass colors, logoUrl or voice to change those. With a brand\'s workspaceId it also lists, adds and switches off or on that brand\'s photos, reads and sets its narrator, reel look and ad music (adMusic: instruments, feel and tempo, never an artist or a song), and shows its rules and writing limits: its owner marks the rules checked and agrees the limits. fileVideos moves videos, and fileImages pictures, from this library into that brand. Free.' },
  { name: 'usage_left', line: 'How much usage this account has left this week, and how much it has used. Free. This account only.' },
  { name: 'list_workspaces', line: 'Lists the workspaces on this account: id, name, timezone, live, onboarded (all four Brand Setup parts set, with any missing ones named) and a link to open each one. Free. Leave workspace_id out of a tool when this account has one workspace, or one personal workspace.' },
  { name: 'save_chat_photo', line: 'Opens a card for the photo attached in this turn, including the first message of a new chat. The card continues. kind save only keeps the photo in this library. Do not ask for an id. Free until a generation starts.' },
  { name: 'latest_chat_photo', line: 'The photo saved for one drop token. Never another library image. Do not show the token. Free.' },
  { name: 'pick_reference', line: 'Opens a card of recent library pictures. They tap one or drop a new photo, then Generate. If the card is not visible, pass the number as referenceChoice. Do not show an id. Free until Generate.' },
  { name: 'list_voices', line: 'Lists stock voices. Free. A plain reading uses Maia and does not need this list.' },
  { name: 'start_speech', line: 'Reads text aloud. A plain request uses Maia. One yes: pass confirmedUsageCents. The same idempotencyKey on retry returns the same reading.' },
  { name: 'start_sound_scene', line: `Starts a ${MCP_SOUND_SECONDS}-second sound scene. ${MCP_SOUND_PRICE_LINE}.` },
  { name: 'cancel_generation', line: 'Cancels the only unfinished job, or the job id you pass. If several are unfinished, it names them and cancels none. A job that never started returns the usage. A job that already started is left to finish. A job that has gone on too long can be stopped, and the usage stays.' },
  { name: 'list_library_links', line: 'Links to your newest images, videos and voice files. Free.' },
  { name: 'show_media_gallery', line: 'Shows your library in the chat when the app can draw it. Codex CLI and Claude Code read structuredContent for titles and ids, then call get_generation_link. Free.' },
  { name: 'get_generation_link', line: 'The link to one image, video or voice clip. Free.' },
  { name: 'get_video_job_link', line: 'The link to a video once it is ready. Free.' },
  { name: 'get_sound_scene_link', line: 'The link to a sound scene once it is ready. Free.' },
] as const

export type McpHarness = 'claude' | 'cursor' | 'codex'

const SKILL_PATH: Record<McpHarness, string> = {
  claude: '~/.claude/skills/a47-generate/SKILL.md',
  cursor: '~/.cursor/skills/a47-generate/SKILL.md',
  codex: '~/.codex/skills/a47-generate/SKILL.md',
}

function askCards(harness: McpHarness): string {
  switch (harness) {
    case 'cursor':
    case 'claude':
    case 'codex':
      break
    default: {
      const _exhaustive: never = harness
      return _exhaustive
    }
  }
  return `## Pictures, video, and voice

A plain request just starts. Pick the usual model or voice. Do not offer a menu.

Offer 2 or 3 priced choices only when the request is genuinely ambiguous, or a named option costs notably more. One yes is enough. Pass \`confirmedUsageCents\` from the quote.

To use a picture already in this library, call \`pick_reference\` on that turn. The card shows recent pictures, the price, and Generate. If the card is not visible, pass the number as \`referenceChoice\`. When the person attached a photo, including the first message of a new chat, ChatGPT passes \`photo\` on \`start_video\` or \`start_image\`. On any other host, call \`save_chat_photo\` on that same turn. The card continues. Do not ask for an id. Do not show an id.`
}

/** ENG-1996: one block, used by the skill and by /llms.txt. */
export const ADS_USAGE_GUIDE = [
  'Casual asks are plain language: "make an ad for my product", "how much do I have left", "resize this". Call `make_ad`, `usage_left`, or `resize_ad`. Pick the usual defaults. Do not quiz them for a template, a style, a hook, or a workspace.',
  'Power users ask for `plan_ad`, `list_ad_templates`, a quote ref, hooks, workspace rules, or `check_ad`. Show those when they ask. `plan_ad` plans and starts nothing. It takes a product name, not a product link. `list_ad_templates` lists the hook patterns, templates and styles. A quote ref is `quoteRef` on `make_ad` and `quoteId` on `check_ad` and `resize_ad`. Pass the same `hooks` back when they confirm. Workspace rules are `list_workspaces` and `my_brand`. `check_ad` checks one ad already in the library.',
  'Leave `workspace_id` out when this account has one brand.',
].join('\n\n')

export function a47SkillFile(harness: McpHarness): { path: string; filename: 'SKILL.md'; body: string } {
  const tools = MCP_PUBLIC_TOOLS.map((tool) => `- \`${tool.name}\`: ${tool.line}`).join('\n')
  return {
    path: SKILL_PATH[harness],
    filename: 'SKILL.md',
    body: `---
name: a47-generate
description: >-
  Use the connected A47 MCP server to list this person's files and to start
  an image, a video, a voice reading, or a sound scene. Use when the user types /a47-generate,
  asks for their library, their brand, a file link, or to make an image, video, voice, or sound scene.
---

# A47 Generate

Use only the connected A47 tools. The MCP server name is \`a47\`. The account is whoever owns the key. A publisher id in the question does not switch accounts.

${tools}

## Workspaces

Call \`list_workspaces\` when you need a workspace id. It is free and lists only the workspaces on this account. Leave \`workspace_id\` out of a tool that asks for it when this account has one workspace, or one personal workspace. The reply names the workspace it used.

## Library gallery

When they ask to see their library, call \`show_media_gallery\`. claude.ai, Claude Desktop, ChatGPT, and Cursor draw the gallery in the chat. Codex CLI and Claude Code do not. For those, list title, id, type, and status from \`structuredContent\`, then call \`get_generation_link\` when they want one file. The JSON has no file URLs.

## How to answer

Lead with one plain sentence.

${ADS_USAGE_GUIDE}

Ad check: use the tool's one-sentence verdict, then each short fix. A skipped brand check is not a fail.
Show each file as a clickable link, with its type (Image, Video, Voice, or Sound scene) as the label.
Put the id on the next line.
If a picture appears in the tool result, leave it visible; still show the link and id.
If audio appears in the tool result, leave it playable; still show the link and id.
For a video, the picture is a poster (first frame or thumbnail), not a playable clip. Still show the video link.
If the text says captions are still being added, or could not be added, say that and still show the video link.
If the text says "Not ready", say the file is still being made and do not invent a link.
If the text says "Still copying", say the file is still being saved and to retry in a moment, and do not invent a link.
If the text says the source link has expired, say that and do not invent a link.
If the text says "could not be saved", say that in one sentence and do not invent a link.
If the text says "Could not open", say the clip could not be opened and to try again in a moment, and do not invent a link.
If the text says "Not found", say this account does not have that item.
If the text says "No ready files", say that in one sentence.
If the text says this key cannot spend usage, say that in one sentence.
If the text has a Check link, show that link so the person can open the job in the app.
If the text says the file link expires in 7 days, show the Check link as the lasting link and say the file link expires in 7 days.
Do not paste the tool text as a code block.

## When they ask for more than one

Start every requested job in the same turn, before you wait. Do not start the next one only after the previous one finishes.

Show each finished file as soon as that one is ready. Keep checking the others. A slow video must not hide an image that is already done.
If one job fails, say that in one sentence and still show the ones that worked.
When a reply includes a Check link, show that link. The person opens it to watch the job in the app.

${askCards(harness)}

## After you start something

- Image: call \`start_image\` with the prompt. To use a picture already in this library, call \`pick_reference\` with kind image on that turn. If the card is not visible, pass the number as \`referenceChoice\`. A photo from the chat is \`photo\` on ChatGPT. On any other host, call \`save_chat_photo\` with kind image on that same turn. The card continues. Do not show an id. The call waits. Leave any picture visible.
- Video: a prompt alone starts Kling 3.0, 3 seconds, 720p, 16:9, silent. For any other option, call \`estimate_video_cost\`, then \`start_video\` with that \`confirmedUsageCents\`. To use a picture already in this library, call \`pick_reference\` with kind video. If the card is not visible, pass \`referenceChoice\`. A chat photo becomes the first frame: pass \`photo\` on ChatGPT, or call \`save_chat_photo\` with kind video. The card shows progress and then the video. The tool text includes the generation id and a Check link. Show both when the card is not visible. When the card is visible, do not repeat the id. Do not say the file is missing. Pass the same \`idempotencyKey\` on retry. For a brand, pass its \`workspaceId\`: the video shows on that brand's Ads page and can be posted. A video already in this library moves into a brand with \`my_brand\`, \`workspaceId\` and \`fileVideos\`.
- Ad: a casual ask with a product link calls \`make_ad\`. One ad, Seedance 2.5, 9:16, 15 seconds, unless they asked for three or a length. Optional template and style use the same names as plan_ad. When they are left out, footwear and apparel use reveal, and skincare and beauty use talking head. The quote names the product, the image from that page, the template, each ad's opening line, written in the brand's voice, and its on-screen lines from the product page. If the page had no product image, nothing is quoted. Show the opening and on-screen lines with the price. Pass \`confirmedUsageCents\`, the quote's \`quoteRef\` and the same \`hooks\` and \`benefits\` to start, or the line they want in \`hooks\` to change it. The files land in the library. Nothing is posted. Pass the same \`idempotencyKey\` on retry. When they ask to plan first, or give a product name with no link, call \`plan_ad\` then \`start_video\` with that planId. To change the shape or sharpness of an ad already in the library, call \`resize_ad\` with its id. Pass \`quoteId\` and \`confirmedUsageCents\` from that quote. Nothing is posted.
- Usage left: when they ask how much usage they have left, call \`usage_left\`. Free. This account only.
- Voice: call \`start_speech\` with the text. It uses Maia unless they named a voice. Pass \`confirmedUsageCents\` from the one-line quote. Pass the same \`idempotencyKey\` on retry. A long script returns an id. Poll \`get_generation_link\` with kind \`voice\`.
- Sound scene: show the Check link from the first reply. That opens the job in the app.
- Cancel: if they say cancel, call \`cancel_generation\`. Pass the job id when you have it. With no id, it cancels the only unfinished job. A job that never started returns the usage. A job that has gone on too long is stopped and the usage stays. Do not show an id.

Publishing is out of scope.
`,
  }
}
