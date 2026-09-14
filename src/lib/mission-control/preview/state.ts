import { PREVIEW_SEED, getPreviewClient } from './fixtures'
import { PREVIEW_AUTOMATION_CADENCES, PREVIEW_CONNECTOR_PLATFORMS, PREVIEW_CONTENT_STATUSES } from './types'
import type { PreviewClientSlug, PreviewContentStatus, PreviewSessionPatch, PreviewSessionState } from './types'

export function createPreviewSessionState(clock: Date = new Date()): PreviewSessionState {
  const state = structuredClone(PREVIEW_SEED)
  const offset = clock.getTime() - Date.parse(PREVIEW_SEED.sessionStartedAt)
  state.sessionStartedAt = clock.toISOString()
  for (const client of Object.values(state.clients)) {
    for (const content of client.content) {
      if (content.scheduledFor) content.scheduledFor = new Date(Date.parse(content.scheduledFor) + offset).toISOString()
    }
  }
  return state
}

function validateSchedule(status: PreviewContentStatus, scheduledFor: string | null) {
  if (!PREVIEW_CONTENT_STATUSES.includes(status)) throw new Error('Unknown preview content status')
  if (status === 'scheduled' ? !scheduledFor || !Number.isFinite(Date.parse(scheduledFor)) : scheduledFor !== null) {
    throw new Error('Preview content requires a time only when scheduled')
  }
}

function validateSavedEntity(
  state: PreviewSessionState,
  clientSlug: PreviewClientSlug,
  entity: { id: string; clientSlug: PreviewClientSlug },
  collection: 'content' | 'automations',
) {
  if (!entity.id.trim() || entity.clientSlug !== clientSlug || Object.values(state.clients).some(
    (client) => client.slug !== clientSlug && client[collection].some((item) => item.id === entity.id),
  )) throw new Error('Entity does not belong to this preview client')
}

export function applyPreviewPatch(state: PreviewSessionState, patch: PreviewSessionPatch): PreviewSessionState {
  if (patch.type === 'session.reset') return createPreviewSessionState(new Date(state.sessionStartedAt))
  if (!getPreviewClient(patch.clientSlug)) throw new Error('Unknown preview client')
  const next = structuredClone(state)
  const client = next.clients[patch.clientSlug]

  switch (patch.type) {
    case 'content.saved': {
      validateSavedEntity(state, patch.clientSlug, patch.content, 'content')
      validateSchedule(patch.content.status, patch.content.scheduledFor)
      if (!PREVIEW_CONNECTOR_PLATFORMS.includes(patch.content.channel)) throw new Error('Unknown preview channel')
      const index = client.content.findIndex((item) => item.id === patch.content.id)
      const content = structuredClone(patch.content)
      if (index === -1) client.content.push(content)
      else client.content[index] = content
      break
    }
    case 'content.status.set': {
      const content = client.content.find((item) => item.id === patch.contentId)
      if (!content) throw new Error('Unknown preview content')
      validateSchedule(patch.status, patch.scheduledFor)
      content.status = patch.status
      content.scheduledFor = patch.scheduledFor
      break
    }
    case 'automation.saved': {
      validateSavedEntity(state, patch.clientSlug, patch.automation, 'automations')
      if (!patch.automation.name.trim() || !PREVIEW_AUTOMATION_CADENCES.includes(patch.automation.cadence)
        || !PREVIEW_CONNECTOR_PLATFORMS.includes(patch.automation.channel)) throw new Error('Invalid preview automation')
      const index = client.automations.findIndex((item) => item.id === patch.automation.id)
      const automation = structuredClone(patch.automation)
      if (index === -1) client.automations.push(automation)
      else client.automations[index] = automation
      break
    }
    case 'automation.enabled.set': {
      const automation = client.automations.find((item) => item.id === patch.automationId)
      if (!automation) throw new Error('Unknown preview automation')
      automation.enabled = patch.enabled
      break
    }
    case 'connector.connection.set': {
      if (!PREVIEW_CONNECTOR_PLATFORMS.includes(patch.platform)) throw new Error('Unknown preview connector')
      const connector = client.connectors[patch.platform]
      if (patch.connected ? !patch.accountName || !connector.accountChoices.includes(patch.accountName) : patch.accountName !== null) {
        throw new Error('Invalid preview account selection')
      }
      connector.connected = patch.connected
      connector.accountName = patch.accountName
      break
    }
    case 'brandDraft.saved':
      next.brandDrafts[patch.clientSlug] = structuredClone(patch.brand)
      break
    default: {
      const unexpected: never = patch
      throw new Error(`Unknown preview patch: ${String(unexpected)}`)
    }
  }
  return next
}

export function previewOverviewTotals(state: PreviewSessionState) {
  const clients = Object.values(state.clients)
  const content = clients.flatMap((client) => client.content)
  return {
    activeClients: clients.length,
    needsReview: content.filter((item) => item.status === 'ready_for_review' || item.status === 'needs_edits').length,
    scheduled: content.filter((item) => item.status === 'scheduled').length,
  }
}
