// ENG-2298: the Markdown an agent gets for a public page when it sends `Accept: text/markdown`. Each one is
// a short summary built from the same copy modules the HTML page renders, so prices and claims match.
// Browsers keep getting the HTML page (see src/lib/agent-ready/respond.ts).
import { FAQ as ABOUT_FAQ, OPENING_SENTENCE } from '@/components/about/about-content'
import { HERO as MCP_HERO, META as MCP_META, STEPS as MCP_STEPS } from '@/components/mcp-landing/mcp-content'
import {
  EVERY_PLAN_INCLUDES,
  FAQ as PRICING_FAQ,
  MISSION_CONTROL,
  PLANS,
  USAGE,
  yearlyLabel,
} from '@/components/pricing/pricing-content'
import { SITE_DESCRIPTION } from '@/lib/seo/site'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'
import { developerPageMarkdown } from './developer-guide'
import {
  HELP_CENTER_URL,
  developerResourcesMarkdown,
  howToCallMarkdown,
  pageLinksMarkdown,
  whenToUseMarkdown,
} from './site-guide'

function base(origin: string): string {
  return origin.replace(/\/$/, '')
}

function faqMarkdown(items: { q: string; a: string }[]): string {
  return items.map((item) => `### ${item.q}\n\n${item.a}`).join('\n\n')
}

function homeMarkdown(origin: string): string {
  const o = base(origin)
  const pricing = isPricingPageEnabled()
  return `# A47 Media

> ${SITE_DESCRIPTION}

## What A47 Media offers

- **A47 Studio** (also called A47 Creator Suite): make AI video, images, voiceovers and scene sound yourself. Direct, animate and extend video shots; generate, place and retouch pictures; add a voiceover and background sound. Every plan includes ${EVERY_PLAN_INCLUDES} [Start free](${o}/auth/sign-up).
- **Mission Control**: a done-for-you content team for ${MISSION_CONTROL.who} It plans the week, drafts the posts and gets them ready to go. Nothing is posted until the client approves it. The first week is free. [Talk to us](${o}/contact).
- **A47 for Claude and ChatGPT**: connect A47 to an AI assistant through the A47 MCP server and make on-brand videos, images, voiceovers and ads from one chat. [See how](${o}/mcp).

${whenToUseMarkdown(o)}

${howToCallMarkdown(o)}

${developerResourcesMarkdown(o)}

${pageLinksMarkdown(o, { pricing })}

Help: [A47 Help Center](${HELP_CENTER_URL}).
`
}

function pricingMarkdown(origin: string): string {
  const o = base(origin)
  const plans = PLANS.map((plan) => {
    const price = plan.price === 0 ? 'Free' : `$${plan.price} a month, ${yearlyLabel(plan)}`
    const weekly = plan.weekly
      ? ` About ${plan.weekly.images} images, ${plan.weekly.short} short videos or ${plan.weekly.premium} premium videos a week.`
      : ' A small weekly usage amount to try every model and feature.'
    return `- **${plan.name}**: ${price}. Best for: ${plan.bestFor}.${weekly}`
  }).join('\n')
  return `# A47 Media Pricing

> Two ways to get content made: A47 Media's content team does it for you (Mission Control), or you make it yourself in A47 Creator Suite (A47 Studio). Prices are in US dollars.

## A47 Creator Suite plans

Every plan includes every model and feature: ${EVERY_PLAN_INCLUDES} Higher plans include more usage each week.

${plans}

[Start free](${o}/auth/sign-up) or compare plans at [${o}/pricing](${o}/pricing).

## Usage

${USAGE.map((item) => `- **${item.title}**: ${item.body}`).join('\n')}

## Mission Control (done for you)

For ${MISSION_CONTROL.who} ${MISSION_CONTROL.priceLine}

${MISSION_CONTROL.get.map((line) => `- ${line}`).join('\n')}

[${MISSION_CONTROL.cta.label}](${o}${MISSION_CONTROL.cta.href})

## Questions

${faqMarkdown(PRICING_FAQ)}
`
}

function aboutMarkdown(origin: string): string {
  const o = base(origin)
  return `# About A47 Media

> ${OPENING_SENTENCE}

${faqMarkdown(ABOUT_FAQ)}

## Next steps

- [Get your first week, done for you](${o}/contact)
- [Start A47 Studio free](${o}/auth/sign-up)
- [A47 Media API and MCP](${o}/developers)
`
}

function mcpMarkdown(origin: string): string {
  const o = base(origin)
  return `# A47 for Claude and ChatGPT

> ${MCP_META.description}

${MCP_HERO.sub}

## What it does

${MCP_STEPS.map((step) => `- **${step.label}${step.soon ? ' (coming soon)' : ''}**: ${step.title} ${step.body}`).join('\n')}

## Connect

- MCP server: ${o}/api/mcp (Streamable HTTP)
- Claude.ai and ChatGPT: add a custom connector with that URL and sign in on A47. No key.
- Cursor, Claude Code, Codex and Grok Bot: create a key in [Settings → API & MCP](${o}/dashboard/settings?tab=api) and send it as \`Authorization: Bearer <key>\`.
- Step-by-step setup for each app: [${o}/llms.txt](${o}/llms.txt)

[Start free](${o}/auth/sign-up?next=${encodeURIComponent('/dashboard/settings?tab=api')}) · [Developers](${o}/developers)
`
}

type PageBuilder = (origin: string) => string

const PAGES: Record<string, { build: PageBuilder; enabled?: () => boolean }> = {
  '/': { build: homeMarkdown },
  '/pricing': { build: pricingMarkdown, enabled: isPricingPageEnabled },
  '/about-us': { build: aboutMarkdown },
  '/mcp': { build: mcpMarkdown },
  '/developers': { build: developerPageMarkdown },
}

/** Every path that can answer with Markdown (llms.txt marks these pages "(Markdown)"). */
export const MARKDOWN_PATHS = Object.keys(PAGES)

function normalise(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
}

/** Markdown for a public page, or null when the page has no Markdown version (or is switched off). */
export function pageMarkdown(pathname: string, origin: string): string | null {
  const page = PAGES[normalise(pathname)]
  if (!page || (page.enabled && !page.enabled())) return null
  return page.build(origin)
}

/** True when the path has a Markdown version, even while it is switched off (it then answers a Markdown 404). */
export function hasMarkdownVersion(pathname: string): boolean {
  return normalise(pathname) in PAGES
}

/** The body of a 404 for an agent: what happened and where to go next. */
export function notFoundMarkdown(pathname: string, origin: string): string {
  const o = base(origin)
  // The path is echoed inside a code span, so strip backticks and line breaks it could use to break out.
  const shown = pathname.replace(/[`\r\n]/g, '').slice(0, 200)
  return `# Page not found (404)

There is no page at \`${shown}\` on A47 Media. The link may be old, or the address may have a typo.

Try one of these instead:

- [Home](${o}/)
- [Sitemap](${o}/sitemap.xml): every public page.
- [llms.txt](${o}/llms.txt): what A47 does and how agents connect to it.
- [A47 Media API and MCP for Developers](${o}/developers): the API, the MCP server, their tools and keys.
- [A47 Help Center](${HELP_CENTER_URL})
`
}
