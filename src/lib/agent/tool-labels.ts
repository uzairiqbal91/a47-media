import { AGENT_TOOL_REGISTRY, type AgentToolName } from './tool-registry'

export const TOOL_LABELS: Record<AgentToolName, string> = Object.freeze(
  Object.fromEntries(
    AGENT_TOOL_REGISTRY.map((tool) => [tool.name, tool.label]),
  ),
) as Record<AgentToolName, string>
