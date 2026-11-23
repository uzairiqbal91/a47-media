// ENG-2298: copy for /developers ("A47 Media for Developers"). The HTML page (src/app/(site)/developers) and
// its Markdown version both render from here. Every tool named is one a customer account can call
// (the descriptions are MCP_PUBLIC_TOOLS, the same lines Settings shows). There is no public REST API yet: a
// customer's a47_live_ key works on the MCP server only.
import { claudeCodeCommand, codexAddCommand, mcpServerUrl } from '@/lib/mcp/connect'
import { MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'
import { brandsOpenToCustomers } from '@/lib/workspace/brand-launch'
import { HELP_CENTER_URL } from './site-guide'

export const DEVELOPERS_META = {
  title: 'A47 Media for Developers: MCP server, keys and tools',
  description:
    'Connect Claude, ChatGPT, Cursor, Codex or Grok Bot to A47 Media through the A47 MCP server, and make on-brand AI video, images, voice and ads from any agent.',
}

export const DEVELOPERS_H1 = 'A47 Media for Developers'

export const DEVELOPERS_INTRO =
  'The A47 MCP server lets an AI agent make video, images, voiceovers, scene sound and video ads in a person’s A47 account, on brand. It works in Claude, ChatGPT, Cursor, Codex, Claude Code and Grok Bot.'

export type ToolGroup = { heading: string; tools: { name: string; does: string }[] }

/** Tool names per heading. Every customer tool in MCP_PUBLIC_TOOLS sits in exactly one group (tested). */
export const TOOL_GROUP_NAMES: { heading: string; names: readonly string[] }[] = [
  {
    heading: 'Make files',
    names: ['start_video', 'estimate_video_cost', 'list_video_models', 'start_image', 'start_speech', 'list_voices', 'start_sound_scene', 'pick_reference', 'save_chat_photo', 'latest_chat_photo'],
  },
  { heading: 'Make ads', names: ['list_ad_templates', 'plan_ad', 'make_ad', 'check_ad', 'resize_ad'] },
  { heading: 'Brand', names: ['my_brand'] },
  {
    heading: 'Library and account',
    names: ['list_library_links', 'show_media_gallery', 'get_generation_link', 'get_video_job_link', 'get_sound_scene_link', 'cancel_generation', 'usage_left', 'list_workspaces'],
  },
]

// Open to customers only with the brands launch switch (ENG-2119); MCP_PUBLIC_TOOLS does not list them.
const BRAND_TOOLS = [
  { name: 'add_brand', does: 'Sets up another brand from its website, so each client keeps its own look and voice.' },
  { name: 'set_up_brand_voice', does: 'Writes and saves a brand\u2019s written voice.' },
  { name: 'archive_brand', does: 'Archives a brand that is no longer used.' },
]

export function toolGroups(): ToolGroup[] {
  const lines = new Map<string, string>(MCP_PUBLIC_TOOLS.map((tool) => [tool.name, tool.line]))
  return TOOL_GROUP_NAMES.map((group) => ({
    heading: group.heading,
    tools: [
      ...group.names.map((name) => ({ name, does: lines.get(name) ?? '' })),
      ...(group.heading === 'Brand' && brandsOpenToCustomers() ? BRAND_TOOLS : []),
    ],
  }))
}

export type ConnectStep = { client: string; how: string; command?: string }

export function connectSteps(origin: string): ConnectStep[] {
  const o = origin.replace(/\/$/, '')
  return [
    { client: 'Claude.ai and Claude Desktop', how: `Add a custom connector with the server URL, then sign in on A47 and click Allow (OAuth). No key.` },
    { client: 'ChatGPT', how: 'Turn on developer mode, add a custom connector with the server URL, and sign in on A47 when asked. No key.' },
    { client: 'Cursor', how: `Create a key in Settings → API & MCP, then click Add to Cursor. The fallback is ~/.cursor/mcp.json with the server URL and an Authorization header.` },
    { client: 'Claude Code', how: 'Set A47_API_KEY, then run:', command: claudeCodeCommand(mcpServerUrl(o)).replace(/\s*\\\n\s*/g, ' ') },
    { client: 'Codex', how: 'Set A47_API_KEY, then run:', command: codexAddCommand(mcpServerUrl(o)) },
    { client: 'Grok Bot', how: 'Add a custom connector named A47, choose Remote HTTPS, paste the server URL and add the header Authorization: Bearer <key>.' },
  ]
}

export const USAGE_RULES = [
  'Every file uses the account’s weekly usage, counted in US dollars. Tools marked Free cost nothing.',
  'A prompt-only start_video uses the default video. Any other video option is quoted first: call estimate_video_cost, show the person the price, then pass confirmedUsageCents to start.',
  'Pass the same idempotencyKey when retrying a start, so a retry never charges twice.',
  'Files save to the person’s A47 library. Nothing is posted to social media.',
  'A file that is not ready yet returns an id. Poll get_video_job_link for a video, get_sound_scene_link for a sound scene, and get_generation_link for an image or a voice clip.',
]

export const REST_API_NOTE =
  'A47 has no public REST API yet. Use the MCP server: any MCP client can call the tools above with an a47_live_ key or OAuth.'

export function developerResources(origin: string): { label: string; href: string; note: string }[] {
  const o = origin.replace(/\/$/, '')
  return [
    { label: 'llms.txt', href: `${o}/llms.txt`, note: 'Full setup steps for every app, and how to use each tool.' },
    { label: 'OAuth protected resource metadata', href: `${o}/.well-known/oauth-protected-resource`, note: 'Lets MCP clients find A47’s sign-in (RFC 9728).' },
    { label: 'A47 for Claude and ChatGPT', href: `${o}/mcp`, note: 'What the MCP can make, with examples.' },
    { label: 'A47 Help Center', href: HELP_CENTER_URL, note: 'Using A47 Studio, plans and usage.' },
  ]
}

/** The Markdown version of /developers. */
export function developerPageMarkdown(origin: string): string {
  const o = origin.replace(/\/$/, '')
  const tools = toolGroups()
    .map((group) => `### ${group.heading}\n\n${group.tools.map((tool) => `- \`${tool.name}\`: ${tool.does}`).join('\n')}`)
    .join('\n\n')
  return `# ${DEVELOPERS_H1}

> ${DEVELOPERS_META.description}

${DEVELOPERS_INTRO}

## A47 MCP server

- Server URL: ${o}/api/mcp
- Transport: Streamable HTTP
- Sign-in: OAuth on Claude.ai and ChatGPT. Every other client sends \`Authorization: Bearer <a47_live_ key>\`.
- Scopes: \`media:read\` to list and read, \`media:write\` to spend usage.
- Keys: create one in [Settings → API & MCP](${o}/dashboard/settings?tab=api). The full key is shown once. Never commit it.

## Connect

${connectSteps(o).map((step) => `- **${step.client}**: ${step.how}${step.command ? ` \`${step.command}\`` : ''}`).join('\n')}

## Tools

${tools}

## Usage and cost

${USAGE_RULES.map((rule) => `- ${rule}`).join('\n')}

## REST API

${REST_API_NOTE}

## Resources

${developerResources(o).map((item) => `- [${item.label}](${item.href}): ${item.note}`).join('\n')}
`
}
