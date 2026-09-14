import { PREVIEW_SEED } from './fixtures'
import { PreviewSessionPatchSchema, PreviewSessionStateSchema } from './types'
import type { PreviewSessionPatch, PreviewSessionState } from './types'

export function createPreviewSessionState(clock: Date = new Date()): PreviewSessionState {
  const state = structuredClone(PREVIEW_SEED)
  const offset = clock.getTime() - Date.parse(PREVIEW_SEED.sessionStartedAt)
  state.sessionStartedAt = clock.toISOString()
  for (const client of Object.values(state.clients)) {
    for (const content of client.content) {
      if (content.scheduledFor) content.scheduledFor = new Date(Date.parse(content.scheduledFor) + offset).toISOString()
    }
  }
  return PreviewSessionStateSchema.parse(state)
}

createPreviewSessionState(new Date(PREVIEW_SEED.sessionStartedAt))

export function applyPreviewPatch(state: PreviewSessionState, patch: PreviewSessionPatch): PreviewSessionState {
  state = PreviewSessionStateSchema.parse(state)
  patch = PreviewSessionPatchSchema.parse(patch)
  if (patch.type === 'session.reset') return createPreviewSessionState(new Date(state.sessionStartedAt))
  const next = structuredClone(state)
  const client = next.clients[patch.clientSlug]

  switch (patch.type) {
    case 'content.saved': {
      const index = client.content.findIndex((item) => item.id === patch.content.id)
      const content = structuredClone(patch.content)
      if (index === -1) client.content.push(content)
      else client.content[index] = content
      break
    }
    case 'content.status.set': {
      const content = client.content.find((item) => item.id === patch.contentId)
      if (!content) throw new Error('Unknown preview content')
      content.status = patch.status
      content.scheduledFor = patch.scheduledFor
      break
    }
    case 'automation.saved': {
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
      const connector = client.connectors[patch.platform]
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
  return PreviewSessionStateSchema.parse(next)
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
