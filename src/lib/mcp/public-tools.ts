/** Shown in Settings and in the downloadable skill. The MCP route must register these names. */
export const MCP_PUBLIC_TOOLS = [
  { name: 'start_image', line: 'Makes one image. Costs 1 credit. Ask shape, model, quality, and how many first. Auto is a choice.' },
  { name: 'start_video', line: 'Starts a 3-second video. Costs 3 credits.' },
  { name: 'start_sound_scene', line: 'Starts a 5-second sound scene. Costs 1 credit.' },
  { name: 'list_library_links', line: 'Links to your newest images, videos and voice files. Free.' },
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

const SHAPE_OPTIONS = 'Square (1:1) · Portrait (9:16) · Landscape (16:9) · Auto'
const MODEL_OPTIONS = 'Auto · Seedream 5.0 · Seedream 5.0 Pro · GPT Image 2 · GPT Image 2.5 Flare · GPT Image 2.5 Sunburst · Nano Banana Flash · Nano Banana Pro'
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
- Model values: \`auto\`, \`seedream\`, \`seedream-pro\`, \`gpt-image-2\`, \`gpt-image-2.5-flare\`, \`gpt-image-2.5-sunburst\`, \`nano-banana-flash\`, \`nano-banana-pro\`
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
- Model values: \`auto\`, \`seedream\`, \`seedream-pro\`, \`gpt-image-2\`, \`gpt-image-2.5-flare\`, \`gpt-image-2.5-sunburst\`, \`nano-banana-flash\`, \`nano-banana-pro\`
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

## How to answer

Lead with one plain sentence.
Show each file as a clickable link, with its type (Image, Video, Voice, or Sound scene) as the label.
Put the id on the next line.
If the text says "Not ready", say the file is still being made and do not invent a link.
If the text says "Not found", say this account does not have that item.
If the text says "No ready files", say that in one sentence.
If the text says this key cannot spend credits, say that in one sentence.
If the text has a Check link, show that link so the person can open the job in the app.
Do not paste the tool text as a code block.

## When they ask for more than one

Start every requested job in the same turn, before you wait. Do not start the next one only after the previous one finishes.

Show each finished file as soon as that one is ready. Keep checking the others. A slow video must not hide an image that is already done.
If one job fails, say that in one sentence and still show the ones that worked.
When a reply includes a Check link, show that link. The person opens it to watch the job in the app.

${askCards(harness)}

## After you start something

- Image: after the cards (or answers), call \`start_image\`. The call waits. Show the link as soon as it returns. Do not stop before that link.
- Video: show the Check link from the first reply. That opens the job in the app.
- Sound scene: show the Check link from the first reply. That opens the job in the app.

Publishing is out of scope.
`,
  }
}
