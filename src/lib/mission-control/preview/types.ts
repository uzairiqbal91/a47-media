export const PREVIEW_CLIENT_SLUGS = ['meranti-coffee', 'lumen-health', 'northbank-homes', 'arc-and-stone'] as const
export type PreviewClientSlug = (typeof PREVIEW_CLIENT_SLUGS)[number]
export const PREVIEW_CONTENT_STATUSES = ['brief', 'draft', 'needs_edits', 'ready_for_review', 'scheduled'] as const
export type PreviewContentStatus = (typeof PREVIEW_CONTENT_STATUSES)[number]
export type PreviewClientTab = 'today' | 'chat' | 'content' | 'brand' | 'automations' | 'connectors'
export const PREVIEW_CONNECTOR_PLATFORMS = ['linkedin', 'instagram'] as const
export type PreviewConnectorPlatform = (typeof PREVIEW_CONNECTOR_PLATFORMS)[number]
export const PREVIEW_AUTOMATION_CADENCES = ['daily', 'weekly', 'monthly'] as const
export type PreviewAutomationCadence = (typeof PREVIEW_AUTOMATION_CADENCES)[number]

export interface PreviewBrand {
  voice: string
  audience: string
}

export interface PreviewClient {
  slug: PreviewClientSlug
  name: string
  industry: string
  health: 'Healthy' | 'Needs attention' | 'Setting up'
  brand: PreviewBrand
}

export interface PreviewContent {
  id: string
  clientSlug: PreviewClientSlug
  title: string
  body: string
  channel: PreviewConnectorPlatform
  status: PreviewContentStatus
  scheduledFor: string | null
}

export interface PreviewAutomation {
  id: string
  clientSlug: PreviewClientSlug
  name: string
  cadence: PreviewAutomationCadence
  channel: PreviewConnectorPlatform
  enabled: boolean
}

export interface PreviewConnector {
  platform: PreviewConnectorPlatform
  connected: boolean
  accountName: string | null
  accountChoices: string[]
}

export interface PreviewClientState extends PreviewClient {
  content: PreviewContent[]
  automations: PreviewAutomation[]
  connectors: Record<PreviewConnectorPlatform, PreviewConnector>
}

export type PreviewSessionPatch =
  | { type: 'session.reset' }
  | { type: 'content.saved'; clientSlug: PreviewClientSlug; content: PreviewContent }
  | { type: 'content.status.set'; clientSlug: PreviewClientSlug; contentId: string; status: PreviewContentStatus; scheduledFor: string | null }
  | { type: 'automation.saved'; clientSlug: PreviewClientSlug; automation: PreviewAutomation }
  | { type: 'automation.enabled.set'; clientSlug: PreviewClientSlug; automationId: string; enabled: boolean }
  | { type: 'connector.connection.set'; clientSlug: PreviewClientSlug; platform: PreviewConnectorPlatform; connected: boolean; accountName: string | null }
  | { type: 'brandDraft.saved'; clientSlug: PreviewClientSlug; brand: PreviewBrand }

export interface PreviewSessionState {
  sessionStartedAt: string
  clients: Record<PreviewClientSlug, PreviewClientState>
  brandDrafts: Record<PreviewClientSlug, PreviewBrand>
}
