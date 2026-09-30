/** Shown in Settings and in the downloadable skill. The MCP route must register these names. */
export const MCP_PUBLIC_TOOLS = [
  { name: 'start_image', line: 'Makes one image. Costs 1 credit.' },
  { name: 'start_video', line: 'Starts a 3-second video. Costs 3 credits.' },
  { name: 'start_sound_scene', line: 'Starts a 5-second sound scene. Costs 1 credit.' },
  { name: 'list_library_links', line: 'Links to your newest images, videos and voice files. Free.' },
  { name: 'get_generation_link', line: 'The link to one image, video or voice clip. Free.' },
  { name: 'get_video_job_link', line: 'The link to a video once it is ready. Free.' },
  { name: 'get_sound_scene_link', line: 'The link to a sound scene once it is ready. Free.' },
] as const

export type McpHarness = 'claude' | 'cursor' | 'codex'

const SKILL_PATH: Record<McpHarness, string> = {
  claude: '~/.claude/skills/a47/SKILL.md',
  cursor: '~/.cursor/skills/a47/SKILL.md',
  codex: '~/.codex/skills/a47/SKILL.md',
}

export function a47SkillFile(harness: McpHarness): { path: string; filename: 'SKILL.md'; body: string } {
  const tools = MCP_PUBLIC_TOOLS.map((tool) => `- \`${tool.name}\`: ${tool.line}`).join('\n')
  return {
    path: SKILL_PATH[harness],
    filename: 'SKILL.md',
    body: `---
name: a47
description: >-
  Use the connected A47 MCP server to list this person's files and to start
  an image, a video, or a sound scene. Use when the user asks for their
  library, a file link, or to make an image, video, or sound scene.
---

# A47

Use only the connected A47 tools. The account is whoever owns the key. A publisher id in the question does not switch accounts.

${tools}

## How to answer

Lead with one plain sentence.
Show each file as a clickable link, with its type (Image, Video, Voice, or Sound scene) as the label.
Put the id on the next line.
If the text says "Not ready", say the file is still being made and do not invent a link.
If the text says "Not found", say this account does not have that item.
If the text says "No ready files", say that in one sentence.
If the text says this key cannot spend credits, say that in one sentence.
Do not paste the tool text as a code block.

## When they ask for more than one

Start every requested job in the same turn, before you wait. Do not start the next one only after the previous one finishes.

Show each finished file as soon as that one is ready. Keep checking the others. A slow video must not hide an image that is already done.
If one job fails, say that in one sentence and still show the ones that worked.

## After you start something

- Image: the start call waits. Show the link as soon as it returns. Do not stop before that link.
- Video: keep calling \`get_video_job_link\` with the id until it says Video ready, then show that link. Do not stop on the first Not ready.
- Sound scene: keep calling \`get_sound_scene_link\` with the id until it says Sound scene ready, then show that link.

Publishing is out of scope.
`,
  }
}
