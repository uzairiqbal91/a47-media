import { z } from 'zod'

export const CAPABILITY_VIEW_SCHEMA_VERSION = '1.0.0' as const

export const routingCapabilitySchema = z.object({
  schemaVersion: z.literal(CAPABILITY_VIEW_SCHEMA_VERSION),
  capabilityId: z.string().trim().min(1).max(100),
  toolName: z.string().trim().min(1).max(100),
  mediaFamily: z.enum([
    'text',
    'image',
    'carousel',
    'graphic',
    'infographic',
    'audio',
    'video',
  ]),
  route: z.string().trim().min(1).max(100),
  lifecycle: z.enum(['synchronous', 'asynchronous']),
  effectClass: z.enum(['read', 'local', 'external', 'control']),
  availability: z.enum(['default', 'gated', 'always']),
  approval: z.enum(['never', 'human']),
  costClass: z.enum(['free', 'metered', 'paid_external']),
  operationalStatus: z.enum(['operational', 'planned', 'stubbed', 'disabled']),
  inputModes: z.array(z.string().trim().min(1).max(100)),
  policyVersion: z.string().trim().min(1).max(100),
})

export type RoutingCapability = z.infer<typeof routingCapabilitySchema>

/**
 * The minimum registration surface ENG-186 needs from the production tool
 * registry. ENG-19 can satisfy this through a small adapter after it lands.
 */
export interface ToolRegistrationCapabilitySource {
  name: string
  executionClass: 'read' | 'local_cas' | 'external_effect' | 'async_effect' | 'control'
  approval: 'never' | string
  availability: 'default' | 'gated' | 'always'
  maxCredits: number
}

export interface CapabilityOverlay {
  capabilityId: string
  toolName: string
  mediaFamily: RoutingCapability['mediaFamily']
  route: string
  operationalStatus: RoutingCapability['operationalStatus']
  inputModes: string[]
  policyVersion: string
}

/**
 * Derive the routing view from the canonical tool registry plus product routing
 * metadata. Missing tool registrations fail closed as disabled capabilities.
 */
export function deriveCapabilityView(
  registrations: readonly ToolRegistrationCapabilitySource[],
  overlays: readonly CapabilityOverlay[],
): RoutingCapability[] {
  const registrationsByName = new Map(
    registrations.map((registration) => [registration.name, registration]),
  )

  return overlays.map((overlay) => {
    const registration = registrationsByName.get(overlay.toolName)
    if (!registration) {
      return routingCapabilitySchema.parse({
        schemaVersion: CAPABILITY_VIEW_SCHEMA_VERSION,
        ...overlay,
        lifecycle: 'synchronous',
        effectClass: 'control',
        availability: 'gated',
        approval: 'human',
        costClass: 'free',
        operationalStatus: 'disabled',
      })
    }

    return routingCapabilitySchema.parse({
      schemaVersion: CAPABILITY_VIEW_SCHEMA_VERSION,
      ...overlay,
      lifecycle: registration.executionClass === 'async_effect'
        ? 'asynchronous'
        : 'synchronous',
      effectClass: normalizeEffectClass(registration.executionClass),
      availability: registration.availability,
      approval: registration.approval === 'never' ? 'never' : 'human',
      costClass: registration.maxCredits > 0 ? 'metered' : 'free',
    })
  })
}

function normalizeEffectClass(
  executionClass: ToolRegistrationCapabilitySource['executionClass'],
): RoutingCapability['effectClass'] {
  switch (executionClass) {
    case 'read':
      return 'read'
    case 'local_cas':
      return 'local'
    case 'external_effect':
    case 'async_effect':
      return 'external'
    case 'control':
      return 'control'
  }
}
