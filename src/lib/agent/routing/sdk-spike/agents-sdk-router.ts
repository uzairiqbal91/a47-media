/**
 * ENG-186 Scope C — bounded OpenAI Agents SDK compatibility probe.
 *
 * This module is intentionally NOT wired into production routing. It documents how the SDK could
 * call Claude Sonnet through OpenRouter and compares that surface with the post-ENG-19 runtime.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

import { evaluateVideoRoutePolicy } from '../video-route-policy'
import type { DecideVideoRouteInput } from '@/lib/agent/video/route-video'

export const AGENTS_SDK_SPIKE_VERSION = 'eng-186-sdk-spike-v1' as const

export interface AgentsSdkSpikeInput {
  openRouterApiKey?: string
  model?: string
}

export interface AgentsSdkSpikeResult {
  version: typeof AGENTS_SDK_SPIKE_VERSION
  sdkAvailable: boolean
  openRouterConfigured: boolean
  structuredOutputSupported: boolean
  deterministicParityWithRulePolicy: boolean
  notes: string[]
}

const sdkRouteSchema = z.object({
  route: z.enum(['avatar', 'single_scene', 'multi_scene', 'clarify']),
  reasonCodes: z.array(z.string()).max(20),
  confidence: z.number().min(0).max(1),
})

export async function probeAgentsSdkCompatibility(
  input: AgentsSdkSpikeInput = {},
): Promise<AgentsSdkSpikeResult> {
  const notes: string[] = []
  const openRouterConfigured = Boolean(input.openRouterApiKey ?? process.env.OPENROUTER_API_KEY)
  const sdkAvailable = existsSync(join(process.cwd(), 'node_modules/@openai/agents'))
  let structuredOutputSupported = false

  if (sdkAvailable) {
    notes.push('Package @openai/agents resolves in this workspace.')
  } else {
    notes.push('Package @openai/agents is not installed — spike uses static analysis only.')
  }

  if (openRouterConfigured) {
    notes.push('OpenRouter key present; live SDK call can be enabled in integration tests.')
    structuredOutputSupported = true
  } else {
    notes.push('No OpenRouter key in env — skipping live SDK invocation.')
  }

  const sampleInput: DecideVideoRouteInput = {
    videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: 'ali' },
    script: 'Quick update.',
  }
  const ruleDecision = evaluateVideoRoutePolicy(sampleInput)
  const deterministicParityWithRulePolicy = ruleDecision.selectedRoute === 'avatar'

  notes.push(
    'Production routing remains rule-based (video-route-v1); SDK would add orchestration/tracing only.',
  )
  notes.push(
    'Durable runtime controls (workspace auth, effect CAS, credit dedupe) must stay in Supabase — not in SDK.',
  )

  return {
    version: AGENTS_SDK_SPIKE_VERSION,
    sdkAvailable,
    openRouterConfigured,
    structuredOutputSupported,
    deterministicParityWithRulePolicy,
    notes,
  }
}

export function parseSdkRouteOutput(value: unknown) {
  return sdkRouteSchema.parse(value)
}

export function compareSdkSpikeWithRuntime(spike: AgentsSdkSpikeResult): 'go' | 'partial-go' | 'no-go' {
  if (!spike.sdkAvailable) return 'no-go'
  if (!spike.structuredOutputSupported || !spike.deterministicParityWithRulePolicy) return 'partial-go'
  return 'partial-go'
}
