import type { PreviewClient, PreviewClientSlug, PreviewClientState, PreviewClientTab, PreviewContentStatus, PreviewSessionState } from './types'

export const PREVIEW_CLIENTS: readonly PreviewClient[] = [
  {
    slug: 'meranti-coffee', name: 'Meranti Coffee', industry: 'Food & beverage', health: 'Healthy',
    brand: { voice: 'Warm, curious, and grounded in the craft of coffee.', audience: 'Everyday coffee drinkers discovering independent Malaysian roasters.' },
  },
  {
    slug: 'lumen-health', name: 'Lumen Health', industry: 'Healthcare', health: 'Needs attention',
    brand: { voice: 'Clear, reassuring, and evidence-led. Explain without jargon.', audience: 'Busy adults and families looking for approachable everyday health information.' },
  },
  {
    slug: 'northbank-homes', name: 'Northbank Homes', industry: 'Property', health: 'Healthy',
    brand: { voice: 'Practical, welcoming, and specific about the neighbourhood.', audience: 'First-home buyers and growing families exploring their next move.' },
  },
  {
    slug: 'arc-and-stone', name: 'Arc & Stone', industry: 'Design studio', health: 'Setting up',
    brand: { voice: 'Thoughtful, tactile, and quietly confident.', audience: 'Design-conscious homeowners making the most of small spaces.' },
  },
]

for (const client of PREVIEW_CLIENTS) {
  Object.freeze(client.brand)
  Object.freeze(client)
}
Object.freeze(PREVIEW_CLIENTS)

export const PREVIEW_AGENT_BRAND_CONTEXT: Readonly<Record<PreviewClientSlug, Readonly<PreviewClient['brand']>>> = Object.freeze(
  Object.fromEntries(PREVIEW_CLIENTS.map((client) => [client.slug, Object.freeze({ ...client.brand })])) as Record<PreviewClientSlug, Readonly<PreviewClient['brand']>>,
)

const SEED_CLOCK = '2026-01-01T08:00:00.000Z'
const DAY_MS = 24 * 60 * 60 * 1000
const seedDetails: Record<PreviewClientSlug, { needsReview: number; scheduled: number; instagram: string; titles: string[] }> = {
  'meranti-coffee': {
    needsReview: 2, scheduled: 4, instagram: '@meranticoffee',
    titles: ['Brew guide', 'Weekend tasting', 'Cold-brew launch', 'Meet the roaster', 'A better morning cup', 'Inside the tasting room', 'Choosing your grind', 'Coffee for slow weekends'],
  },
  'lumen-health': {
    needsReview: 3, scheduled: 2, instagram: '@lumenhealth',
    titles: ['Sleep myths', 'Hydration checklist', 'Clinic hours', 'Building a bedtime routine', 'Questions for your next visit', 'Meet the care team', 'Making time for a check-in'],
  },
  'northbank-homes': {
    needsReview: 1, scheduled: 5, instagram: '@northbankhomes',
    titles: ['First-home deposit guide', 'Market update', 'Open home', 'Meet the neighbourhood', 'Your viewing checklist', 'A room to grow', 'Local weekend favourites', 'Preparing for moving day'],
  },
  'arc-and-stone': {
    needsReview: 2, scheduled: 3, instagram: '@arcandstone',
    titles: ['Material spotlight', 'Studio tour', 'Small-space brief', 'A palette of natural textures', 'Storage that fits', 'Sketchbook to room', 'Meet the makers'],
  },
}

function seedClient(client: PreviewClient, index: number): PreviewClientState {
  const details = seedDetails[client.slug]
  const statuses: PreviewContentStatus[] = [
    'brief', 'draft', 'ready_for_review',
    ...Array<PreviewContentStatus>(details.needsReview - 1).fill('needs_edits'),
    ...Array<PreviewContentStatus>(details.scheduled).fill('scheduled'),
  ]
  let scheduledDay = 0
  const linkedinConnected = index % 2 === 1
  return {
    ...client,
    content: statuses.map((status, contentIndex) => ({
      id: `${client.slug}-content-${contentIndex + 1}`,
      clientSlug: client.slug,
      title: details.titles[contentIndex],
      body: `${details.titles[contentIndex]}\n\nShare a practical perspective from ${client.name}. Keep the message focused on one useful takeaway and invite the audience to share their experience.`,
      channel: contentIndex % 2 === 0 ? 'linkedin' : 'instagram',
      status,
      scheduledFor: status === 'scheduled' ? new Date(Date.parse(SEED_CLOCK) + ++scheduledDay * DAY_MS).toISOString() : null,
    })),
    automations: [
      { id: `${client.slug}-automation-1`, clientSlug: client.slug, name: 'Weekly content ideas', cadence: 'weekly', channel: 'linkedin', enabled: true },
      { id: `${client.slug}-automation-2`, clientSlug: client.slug, name: 'Monthly community roundup', cadence: 'monthly', channel: 'instagram', enabled: false },
    ],
    connectors: {
      linkedin: { platform: 'linkedin', connected: linkedinConnected, accountName: linkedinConnected ? client.name : null, accountChoices: [client.name] },
      instagram: { platform: 'instagram', connected: !linkedinConnected, accountName: !linkedinConnected ? details.instagram : null, accountChoices: [details.instagram] },
    },
  }
}

export const PREVIEW_SEED: PreviewSessionState = {
  sessionStartedAt: SEED_CLOCK,
  clients: Object.fromEntries(PREVIEW_CLIENTS.map((client, index) => [client.slug, seedClient(client, index)])) as PreviewSessionState['clients'],
  brandDrafts: Object.fromEntries(PREVIEW_CLIENTS.map((client) => [client.slug, { ...client.brand }])) as PreviewSessionState['brandDrafts'],
}

export function getPreviewClient(slug: string): PreviewClient | undefined {
  return PREVIEW_CLIENTS.find((client) => client.slug === slug)
}

export function previewClientHref(clientSlug: PreviewClientSlug): string {
  return `/mission-control/preview/${clientSlug}`
}

export function previewTabHref(clientSlug: PreviewClientSlug, tab: PreviewClientTab): string {
  return `${previewClientHref(clientSlug)}${tab === 'today' ? '' : `/${tab}`}`
}
