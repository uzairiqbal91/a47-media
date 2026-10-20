import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import {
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

/** Shown in Settings and in the downloadable skill. The MCP route must register these names. */
export const MCP_PUBLIC_TOOLS = [
  { name: 'start_image', line: `Makes one image. ${MCP_IMAGE_PRICE_LINE}. Ask shape, model, quality, and how many first. Auto is a choice.` },
  { name: 'list_video_models', line: 'Lists the video models you can start, with durations, shapes, resolutions, audio, and reference roles. Free.' },
  { name: 'estimate_video_cost', line: 'Quotes the usage for one video. Free. Pass confirmedUsageCents to start_video when the call is not the default.' },
  { name: 'start_video', line: `Starts a video. A prompt alone is Kling 3.0, ${MCP_VIDEO.seconds}s, 720p, 16:9, silent. ${MCP_VIDEO_PRICE_LINE}.` },
  { name: 'start_sound_scene', line: `Starts a ${MCP_SOUND_SECONDS}-second sound scene. ${MCP_SOUND_PRICE_LINE}.` },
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

export const MCP_IMAGE_SHAPE_OPTIONS = 'Square (1:1), Portrait (9:16), Landscape (16:9), or Auto'
export const MCP_IMAGE_MODEL_OPTIONS = 'Auto, Seedream 5.0, Seedream 5.0 Pro, GPT Image 2.5 Flare, GPT Image 2.5 Sunburst, Nano Banana Flash, or Nano Banana Pro'
export const MCP_IMAGE_QUALITY_OPTIONS = 'Low, Medium, High, or Auto'
const SHAPE_OPTIONS = 'Square (1:1) · Portrait (9:16) · Landscape (16:9) · Auto'
const MODEL_OPTIONS = 'Auto · Seedream 5.0 · Seedream 5.0 Pro · GPT Image 2.5 Flare · GPT Image 2.5 Sunburst · Nano Banana Flash · Nano Banana Pro'
const QUALITY_OPTIONS = 'Low · Medium · High · Auto'
const COUNT_OPTIONS = '1 · 2 · 3 · 4 · Auto'

function askCards(harness: McpHarness): string {
  switch (harness) {
    case 'cursor':
      return `## Before you start an image

Unless they already answered, or said to just make it, open Cursor's **AskQuestion** choice cards. Do not type a numbered list instead of the cards.

Ask these four cards, one after another. Default each card to Auto when a default is allowed.

1. Shape — options: ${SHAPE_OPTIONS}
2. Model — options: ${MODEL_OPTIONS}
3. Quality — options: ${QUALITY_OPTIONS}
4. How many — options: ${COUNT_OPTIONS}

If they have not said what the picture shows, ask that in one short line first, then open the cards.

Pass the answers into \`start_image\` as \`shape\`, \`model\`, \`quality\`, and \`count\`.
- Shape values: \`1:1\`, \`9:16\`, \`16:9\`, or \`auto\`
- Model values: \`auto\`, \`seedream\`, \`seedream-pro\`, \`gpt-image-2.5-flare\`, \`gpt-image-2.5-sunburst\`, \`nano-banana-flash\`, \`nano-banana-pro\`
- Quality values: \`low\`, \`medium\`, \`high\`, or \`auto\`
- Count: a number 1–4, or \`auto\` mapped to count \`1\`

A photo attached in chat is not a reference yet. Describe it in the prompt instead.`
    case 'claude':
      return `## Before you start an image

Unless they already answered, or said to just make it, open Claude's **AskUserQuestion** choice cards. Do not type a numbered list instead of the cards.

Ask these four cards, one after another. Default each card to Auto when a default is allowed.

1. Shape — options: ${SHAPE_OPTIONS}
2. Model — options: ${MODEL_OPTIONS}
3. Quality — options: ${QUALITY_OPTIONS}
4. How many — options: ${COUNT_OPTIONS}

If they have not said what the picture shows, ask that in one short line first, then open the cards.

Pass the answers into \`start_image\` as \`shape\`, \`model\`, \`quality\`, and \`count\`.
- Shape values: \`1:1\`, \`9:16\`, \`16:9\`, or \`auto\`
- Model values: \`auto\`, \`seedream\`, \`seedream-pro\`, \`gpt-image-2.5-flare\`, \`gpt-image-2.5-sunburst\`, \`nano-banana-flash\`, \`nano-banana-pro\`
- Quality values: \`low\`, \`medium\`, \`high\`, or \`auto\`
- Count: a number 1–4, or \`auto\` mapped to count \`1\`

A photo attached in chat is not a reference yet. Describe it in the prompt instead.`
    case 'codex':
      return `## Before you start an image

Codex has no choice card. Ask these questions as a short list. Auto is always a choice. If they pick Auto, or say you choose, pass \`auto\`.

1. What should the picture show?
2. Shape: ${SHAPE_OPTIONS}
3. Model: ${MODEL_OPTIONS}
4. Quality: ${QUALITY_OPTIONS}
5. How many: ${COUNT_OPTIONS}

Pass the answers into \`start_image\` as \`shape\`, \`model\`, \`quality\`, and \`count\` with the same values as Cursor (\`1:1\` / \`auto\` / model ids / \`low\` / count 1–4).

A photo attached in chat is not a reference yet. Describe it in the prompt instead.`
    default: {
      const _exhaustive: never = harness
      return _exhaustive
    }
  }
}

export function a47SkillFile(harness: McpHarness): { path: string; filename: 'SKILL.md'; body: string } {
  const tools = MCP_PUBLIC_TOOLS.map((tool) => `- \`${tool.name}\`: ${tool.line}`).join('\n')
  return {
    path: SKILL_PATH[harness],
    filename: 'SKILL.md',
    body: `---
name: a47-generate
description: >-
  Use the connected A47 MCP server to list this person's files and to start
  an image, a video, or a sound scene. Use when the user types /a47-generate,
  asks for their library, a file link, or to make an image, video, or sound scene.
---

# A47 Generate

Use only the connected A47 tools. The MCP server name is \`a47\`. The account is whoever owns the key. A publisher id in the question does not switch accounts.

${tools}

## Library gallery

When they ask to see their library, call \`show_media_gallery\`. claude.ai, Claude Desktop, ChatGPT, and Cursor draw the gallery in the chat. Codex CLI and Claude Code do not. For those, list title, id, type, and status from \`structuredContent\`, then call \`get_generation_link\` when they want one file. The JSON has no file URLs.

## How to answer

Lead with one plain sentence.
Show each file as a clickable link, with its type (Image, Video, Voice, or Sound scene) as the label.
Put the id on the next line.
If a picture appears in the tool result, leave it visible; still show the link and id.
If audio appears in the tool result, leave it playable; still show the link and id.
For a video, the picture is a poster (first frame or thumbnail), not a playable clip. Still show the video link.
If the text says "Not ready", say the file is still being made and do not invent a link.
If the text says "Not found", say this account does not have that item.
If the text says "No ready files", say that in one sentence.
If the text says this key cannot spend usage, say that in one sentence.
If the text has a Check link, show that link so the person can open the job in the app.
Do not paste the tool text as a code block.

## When they ask for more than one

Start every requested job in the same turn, before you wait. Do not start the next one only after the previous one finishes.

Show each finished file as soon as that one is ready. Keep checking the others. A slow video must not hide an image that is already done.
If one job fails, say that in one sentence and still show the ones that worked.
When a reply includes a Check link, show that link. The person opens it to watch the job in the app.

${askCards(harness)}

## After you start something

- Image: after the cards (or answers), call \`start_image\`. The call waits. Leave any picture the tool returns visible, and still show the link and id. Do not stop before that link.
- Video: a prompt alone still starts Kling 3.0, 3 seconds, 720p, 16:9, silent. For any other model or option, call \`list_video_models\`, then \`estimate_video_cost\` with the same arguments, then \`start_video\` with that \`confirmedUsageCents\`. References are \`[{ id, role }]\` from this library, never a public URL. Quantity is 1. Pass the same \`idempotencyKey\` if you retry. Show the Check link from the first reply.
- Sound scene: show the Check link from the first reply. That opens the job in the app.

Publishing is out of scope.
`,
  }
}
