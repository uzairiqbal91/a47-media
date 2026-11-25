// ENG-2298: what an AI agent reads about a47media.com before it decides to use A47, in one place. llms.txt,
// the Markdown pages and /developers all build from these, so the "when to use" guidance cannot drift
// between them. Plain strings only: the middleware imports this file.
import { API_TOOL_PATH_PREFIX, OPENAPI_JSON_PATH } from '@/lib/api/public/constants'
import { SITE_DESCRIPTION } from '@/lib/seo/site'
import { brandsOpenToCustomers } from '@/lib/workspace/brand-launch'

export const HELP_CENTER_URL = 'https://docs.a47media.com/'

function base(origin: string): string {
  return origin.replace(/\/$/, '')
}

/** One "when to use" job: a link an agent can follow, then what the job is and how to call it. */
export type UseCase = { title: string; href: string; body: string }

export function useCases(origin: string): UseCase[] {
  const o = base(origin)
  const brandSetup = brandsOpenToCustomers()
    ? ' To set up another brand from its website, call `add_brand`, then `set_up_brand_voice`. Each brand keeps its own look and voice, so clients never mix.'
    : ''
  return [
    {
      title: 'Make AI video, images and voice',
      href: `${o}/mcp`,
      body:
        'Use A47 when someone asks for a short video, a picture, a voiceover or background sound and wants the file made, not described. Call `start_video`, `start_image`, `start_speech` or `start_sound_scene` on the A47 MCP server, or POST to the same tool on the A47 Media API. A prompt-only `start_video` uses the default video; any other video option is quoted first: call `estimate_video_cost`, show the price, then start with `confirmedUsageCents`.',
    },
    {
      title: 'Make video ads for a product or brand',
      href: `${o}/ads`,
      body:
        'Use A47 when someone wants ads for a product or brand. `make_ad` writes and makes 9:16 video ads from a product page (the page must have a product image). `plan_ad` plans from a short brief: `product` is a name, not a URL. `check_ad` checks one before it is posted, and `resize_ad` turns it into 1:1, 16:9 or 4:5. Every claim on an ad comes from the brief or the product page.',
    },
    {
      title: 'Keep every file on brand',
      href: `${o}/mcp`,
      body: `Use A47 when the work must match a brand's colours, logo, fonts and written voice. \`my_brand\` reads and updates them, and later files use them.${brandSetup}`,
    },
    {
      title: 'Hire a done-for-you content team',
      href: `${o}/contact`,
      body:
        'Use A47 Mission Control when a B2B company wants its social posts made for it, not a tool. A47 picks stories from its industry news every morning, checks each one against a published source, learns its voice and makes LinkedIn posts and Instagram carousels, with a human editor. There is no API for this: send the person to the contact page.',
    },
  ]
}

/** Jobs A47 is not for, so an agent does not reach for it by mistake. */
export const NOT_FOR = [
  'Posting to social media for a customer account. Files are saved to the A47 library and nothing is posted.',
  'Reading or searching news. The A47 News site is a separate product.',
  'Long films. Each video is a short clip (seconds, not minutes).',
]

function linkList(items: UseCase[]): string {
  return items.map((item) => `- [${item.title}](${item.href}): ${item.body}`).join('\n')
}

export function whenToUseMarkdown(origin: string): string {
  return `## When to use A47

${linkList(useCases(origin))}

A47 is not the right tool for:

${NOT_FOR.map((line) => `- ${line}`).join('\n')}`
}

export function howToCallMarkdown(origin: string): string {
  const o = base(origin)
  return `## How an agent should call A47

- [A47 MCP server](${o}/api/mcp): Streamable HTTP. On Claude.ai and ChatGPT the person signs in on A47 (OAuth) and no key is needed. Cursor, Claude Code, Codex and Grok Bot send \`Authorization: Bearer <a47_live_ key>\`. The key is made in [Settings → API & MCP](${o}/dashboard/settings?tab=api).
- [A47 Media API](${o}/developers#api): for code. \`POST ${o}${API_TOOL_PATH_PREFIX}/{tool}\` runs the same tool as the MCP, with the same \`a47_live_\` key as a Bearer token and a JSON object of arguments. Errors are JSON with a code, a message and a hint.
- [OpenAPI 3.1 description](${o}${OPENAPI_JSON_PATH}): every API endpoint; each operationId is the tool name, ready for function calling.

Every file uses the account's weekly usage, counted in US dollars. Quote before spending when the tool offers a quote, and pass the same \`idempotencyKey\` on a retry so nothing is charged twice.`
}

/** `inLlmsTxt`: the list is printed inside llms.txt itself, where the setup steps follow it. */
export function developerResourcesMarkdown(origin: string, { inLlmsTxt = false }: { inLlmsTxt?: boolean } = {}): string {
  const o = base(origin)
  const guide = inLlmsTxt
    ? 'this file. Setup steps for Claude, ChatGPT, Cursor, Codex and Grok Bot are below.'
    : 'setup steps for Claude, ChatGPT, Cursor, Codex and Grok Bot, and how to use each tool.'
  return `## Developer resources

- [A47 Media API and MCP for Developers](${o}/developers): the A47 Media API and the A47 MCP server, their tools, keys and limits on one page.
- [OpenAPI 3.1 description](${o}${OPENAPI_JSON_PATH}): machine-readable description of the A47 Media API.
- [OAuth protected resource metadata](${o}/.well-known/oauth-protected-resource): how MCP clients find A47's sign-in (RFC 9728).
- [A47 MCP connection guide](${o}/llms.txt): ${guide}
- [A47 Help Center](${HELP_CENTER_URL}): how to use A47 Studio, plans and usage.`
}

export function pageLinksMarkdown(origin: string, { pricing }: { pricing: boolean }): string {
  const o = base(origin)
  const lines = [
    `- [Home](${o}/): what A47 Media is, A47 Studio and Mission Control. (Markdown)`,
    ...(pricing ? [`- [Pricing](${o}/pricing): A47 Studio plans (free to start) and Mission Control. (Markdown)`] : []),
    `- [About A47 Media](${o}/about-us): the company, the team and the services. (Markdown)`,
    `- [A47 for Claude and ChatGPT](${o}/mcp): what the MCP can make. (Markdown)`,
    `- [A47 Media API and MCP for Developers](${o}/developers): the API, the MCP server, their tools and keys. (Markdown)`,
    `- [Showcase](${o}/showcase): work made with A47.`,
    `- [Contact](${o}/contact): talk to the team about Mission Control.`,
    `- [Sitemap](${o}/sitemap.xml): every public page.`,
  ]
  return `## Pages

Pages marked (Markdown) also answer \`Accept: text/markdown\` with a Markdown version. The others are HTML only.

${lines.join('\n')}`
}

/**
 * The top of llms.txt in the llmstxt.org shape: an H1 with the name, a blockquote summary, a short
 * paragraph, then H2 sections that list links. The MCP connection guide follows it (src/lib/mcp/connect.ts).
 */
export function llmsTxtHeader(origin: string, { pricing }: { pricing: boolean }): string {
  return `# A47 Media

> ${SITE_DESCRIPTION}

A47 Media makes AI video, images, voiceovers, scene sound and video ads, on brand, through the A47 MCP server (for Claude, ChatGPT, Cursor, Codex and Grok Bot) and the A47 Media API (for code). Its done-for-you content team, Mission Control, makes social posts for B2B companies.

${whenToUseMarkdown(origin)}

${howToCallMarkdown(origin)}

${developerResourcesMarkdown(origin, { inLlmsTxt: true })}

${pageLinksMarkdown(origin, { pricing })}
`
}
