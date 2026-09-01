// Single-source URLs and routes for the editorial marketing site.
// Imported across pages and components so any change ripples to one place.

// Shared cubic-bezier easing for editorial motion components (Framer Motion).
export const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1]

// Slugs of the how-it-works agents that keep a standalone deep page. The other
// four (Pulse, Canvas, Studio, Press) are explained in the hub's pipeline only.
export const DEEP_AGENT_SLUGS = new Set(['verify', 'editorial'])

export const CAL_BOOKING_URL = 'https://cal.com/alirizvi-a47/30min'
export const CAL_BOOKING_LINK = 'alirizvi-a47/30min'
export const A47_NEWS_URL = 'https://a47news.ai'
export const ALI_EMAIL = 'ali@a47.ae'
export const A47_LINKEDIN_URL = 'https://www.linkedin.com/company/a47-news-network/'

// Web path base for the optimized agent media (marks + animations). Per-agent
// assets follow `${AGENT_MEDIA_BASE}/${slug}.png` and `${slug}-anim.mp4`.
// See the adjacent marketing asset implementation.
export const AGENT_MEDIA_BASE = '/marketing/agentic-newstoom'

// Monochrome (#959597) customer logos served from /public/marketing/logos.
// Any partner not listed here falls back to a serif wordmark in <LogoStrip>.
export const PARTNER_LOGOS: Record<string, string> = {
  myco: '/marketing/logos/myco.png',
  daman: '/marketing/logos/daman.png',
  'mena-fintech': '/marketing/logos/mena-fintech.png',
  timebeam: '/marketing/logos/timebeam.svg',
}

export const AGENTS = [
  {
    slug: 'pulse',
    name: 'Pulse',
    blurb: 'Monitors 400+ sources continuously. Surfaces what matters to your masthead.',
  },
  {
    slug: 'verify',
    name: 'Verify',
    blurb:
      'Multi-source verification baked in at the platform layer. Defends against AI hallucination before generation, not after.',
  },
  {
    slug: 'canvas',
    name: 'Canvas',
    blurb: 'Researches, frames, and writes the story in your editorial voice.',
  },
  {
    slug: 'editorial',
    name: 'Editorial',
    blurb:
      "Your masthead's editorial DNA: voice, stance, audience, regional context. Cloned.",
  },
  {
    slug: 'studio',
    name: 'Studio',
    blurb:
      'One source. Every format. Article, video, podcast, carousel, newsletter, alert.',
  },
  {
    slug: 'press',
    name: 'Press',
    blurb: 'Publishes everywhere correctly formatted, on schedule.',
  },
] as const

export const SOLUTIONS = [
  {
    slug: 'news-publishing',
    name: 'News & Publishing',
    blurb:
      'Newsrooms shrinking faster than their audiences. We replace the wire-service-plus-freelancer-plus-internal-team stack with a single agent-driven service.',
  },
  {
    slug: 'ott-streaming',
    name: 'OTT & Streaming',
    blurb:
      'Platforms producing more original content than they can promote. One episode becomes thirty marketing assets per release.',
  },
  {
    slug: 'financial-trade',
    name: 'Financial & Trade Media',
    blurb:
      'Newsletter operators and B2B publications competing on speed and depth. Production cycles compressed from days to minutes without losing rigor.',
  },
] as const

// Per-partner scope copy. Source: A47 Customer Copy Update Brief (May 2026).
// `engagement` is the small uppercase subtitle under the partner name.
// `scope` is the two-sentence body paragraph; `outcome` is the punchline line.
// LogoStrip and other consumers only read `name` / `slug` — extra fields are inert there.
export const NAMED_PARTNERS = [
  {
    name: 'Myco',
    slug: 'myco',
    engagement: 'ICC × Myco: Sports Media Automation',
    scope:
      'Myco runs A47 across its sports streaming platform. We power the ICC × Myco AI Anthem, automate match-day social content across the cricket calendar (ICC and PSL Season 11), and operate a multi-region website content pipeline.',
    outcome:
      'Faster turnaround across every live event. One workflow, every match, every region.',
  },
  {
    name: 'Daman',
    slug: 'daman',
    engagement: 'AI Market Intelligence Articles',
    scope:
      "Daman uses A47 as the editorial production layer for its market analysis section: bilingual (English and Arabic) research-led articles, SEO-led topic selection, regulator-aligned sourcing, and drafts published directly into Daman's CMS.",
    outcome:
      'From discovery call to first published story in seven days: bilingual, compliant, and CMS-native by default.',
  },
  {
    name: 'MENA Fintech',
    slug: 'mena-fintech',
    engagement: 'Website Content Automation',
    scope:
      'The MENA Fintech Association runs A47 as its full editorial engine. News article generation, source monitoring, and a verification layer built for the integrity demands of fintech reporting, running end-to-end from source to publish.',
    outcome:
      'A self-running editorial operation. The site now publishes itself.',
  },
  {
    name: 'Timebeam',
    slug: 'timebeam',
    engagement: 'Brand Animation',
    scope:
      'Timebeam commissioned A47 for end-to-end creative production of a 2D brand spot: concept, character-led animation, and full sound design delivered as a finished master.',
    outcome:
      'A broadcast-ready brand asset, fully owned, produced inside one creative stack, with a forward roadmap into SEO and chatbot.',
  },
] as const
