import { z } from 'zod'
import { PREVIEW_CLIENTS } from './fixtures'

export const PREVIEW_SEED_VERSION = 'mission-control-preview-v1'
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

// Check the raw value before Zod can strip keys or traverse circular/non-JSON objects.
function boundedJson(maxBytes: number) {
  return z.unknown().superRefine((value, ctx) => {
    const ancestors = new Set<object>()
    let nodes = 0
    const visit = (item: unknown, depth: number): boolean => {
      if (++nodes > 20000 || depth > 20) return false
      if (item === null || typeof item === 'boolean') return true
      if (typeof item === 'string') return item.length <= maxBytes
      if (typeof item === 'number') return Number.isFinite(item)
      if (typeof item !== 'object' || ancestors.has(item)) return false
      const prototype = Object.getPrototypeOf(item)
      if (Array.isArray(item) ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return false
      ancestors.add(item)
      for (const key of Reflect.ownKeys(item)) {
        if (Array.isArray(item) && key === 'length') continue
        if (typeof key !== 'string' || ['__proto__', 'constructor', 'prototype'].includes(key)) return false
        const descriptor = Object.getOwnPropertyDescriptor(item, key)!
        if (!descriptor.enumerable || !('value' in descriptor) || !visit(descriptor.value, depth + 1)) return false
      }
      ancestors.delete(item)
      return true
    }
    try {
      if (visit(value, 0) && new TextEncoder().encode(JSON.stringify(value)).length <= maxBytes) return
    } catch { /* Invalid input must become a validation error, never escape safeParse. */ }
    ctx.addIssue({ code: 'custom', message: `Expected plain JSON of at most ${maxBytes} bytes` })
  })
}

const text = (max: number) => z.string().max(max).refine((value) => !/(?:\/\/[^\s/]|\bwww\.|\b(?:https?|ftp|javascript|data|mailto):)/i.test(value), 'External URLs are not supported in preview state')
const label = (max: number) => text(max).refine((value) => value.trim().length > 0, 'Text cannot be blank')
const slug = z.enum(PREVIEW_CLIENT_SLUGS)
const platform = z.enum(PREVIEW_CONNECTOR_PLATFORMS)
const status = z.enum(PREVIEW_CONTENT_STATUSES)
const timestamp = z.iso.datetime({ offset: true })
const entityId = z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const brand = z.strictObject({ voice: label(2000), audience: label(2000) })
const schedule = (value: { status: PreviewContentStatus; scheduledFor: string | null }) => value.status === 'scheduled' ? value.scheduledFor !== null : value.scheduledFor === null
const content = z.strictObject({
  id: entityId, clientSlug: slug, title: label(300), body: text(20000), channel: platform, status, scheduledFor: timestamp.nullable(),
}).refine(schedule, 'Content requires a time only when scheduled')
const automation = z.strictObject({ id: entityId, clientSlug: slug, name: label(200), cadence: z.enum(PREVIEW_AUTOMATION_CADENCES), channel: platform, enabled: z.boolean() })
const connector = z.strictObject({ platform, connected: z.boolean(), accountName: label(200).nullable(), accountChoices: z.array(label(200)).min(1).max(5) })
  .refine((value) => value.connected ? value.accountName !== null && value.accountChoices.includes(value.accountName) : value.accountName === null, 'Invalid preview account selection')
const client = z.strictObject({
  slug, name: label(200), industry: label(200), health: z.enum(['Healthy', 'Needs attention', 'Setting up']), brand,
  content: z.array(content).max(50), automations: z.array(automation).max(20),
  connectors: z.strictObject({ linkedin: connector, instagram: connector }),
})

function belongsToClient(id: string, clientSlug: PreviewClientSlug, collection: 'content' | 'automation') {
  return id.startsWith(`${clientSlug}-${collection}-`)
}

const stateContract = z.strictObject({ sessionStartedAt: timestamp, clients: z.record(slug, client), brandDrafts: z.record(slug, brand) })
  .superRefine((state, ctx) => {
    for (const fixed of PREVIEW_CLIENTS) {
      const value = state.clients[fixed.slug]
      if (value.slug !== fixed.slug || value.name !== fixed.name || value.industry !== fixed.industry || value.health !== fixed.health
        || value.brand.voice !== fixed.brand.voice || value.brand.audience !== fixed.brand.audience) {
        ctx.addIssue({ code: 'custom', message: 'Fixed preview client context cannot change' })
      }
      for (const collection of ['content', 'automations'] as const) {
        const items = value[collection]
        if (new Set(items.map((item) => item.id)).size !== items.length || items.some((item) => item.clientSlug !== fixed.slug || !belongsToClient(item.id, fixed.slug, collection === 'content' ? 'content' : 'automation'))) {
          ctx.addIssue({ code: 'custom', message: 'Invalid preview entity ownership or duplicate ID' })
        }
      }
      for (const channel of PREVIEW_CONNECTOR_PLATFORMS) {
        const connection = value.connectors[channel]
        const account = channel === 'linkedin' ? fixed.name : `@${fixed.slug.replaceAll('-', '')}`
        if (connection.platform !== channel || connection.accountChoices.length !== 1 || connection.accountChoices[0] !== account) {
          ctx.addIssue({ code: 'custom', message: 'Fixed preview connector accounts cannot change' })
        }
      }
    }
  })

export const PreviewSessionStateSchema = boundedJson(262144).pipe(stateContract)

const patchContract = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('session.reset') }),
  z.strictObject({ type: z.literal('content.saved'), clientSlug: slug, content }),
  z.strictObject({ type: z.literal('content.status.set'), clientSlug: slug, contentId: entityId, status, scheduledFor: timestamp.nullable() }).refine(schedule, 'Invalid schedule'),
  z.strictObject({ type: z.literal('automation.saved'), clientSlug: slug, automation }),
  z.strictObject({ type: z.literal('automation.enabled.set'), clientSlug: slug, automationId: entityId, enabled: z.boolean() }),
  z.strictObject({ type: z.literal('connector.connection.set'), clientSlug: slug, platform, connected: z.boolean(), accountName: label(200).nullable() }),
  z.strictObject({ type: z.literal('brandDraft.saved'), clientSlug: slug, brand }),
]).superRefine((patch, ctx) => {
  let valid = true
  if (patch.type === 'content.saved') valid = patch.content.clientSlug === patch.clientSlug && belongsToClient(patch.content.id, patch.clientSlug, 'content')
  if (patch.type === 'automation.saved') valid = patch.automation.clientSlug === patch.clientSlug && belongsToClient(patch.automation.id, patch.clientSlug, 'automation')
  if (patch.type === 'content.status.set') valid = belongsToClient(patch.contentId, patch.clientSlug, 'content')
  if (patch.type === 'automation.enabled.set') valid = belongsToClient(patch.automationId, patch.clientSlug, 'automation')
  if (patch.type === 'connector.connection.set') {
    const fixed = PREVIEW_CLIENTS.find((item) => item.slug === patch.clientSlug)!
    valid = patch.connected ? patch.accountName === (patch.platform === 'linkedin' ? fixed.name : `@${fixed.slug.replaceAll('-', '')}`) : patch.accountName === null
  }
  if (!valid) ctx.addIssue({ code: 'custom', message: 'Invalid preview entity or account' })
})

export const PreviewSessionPatchSchema = boundedJson(32768).pipe(patchContract)
