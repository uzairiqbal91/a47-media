/**
 * Backward-compatible imports for the model-facing definitions and chat labels.
 * The canonical schemas and execution metadata live in `tool-registry.ts`.
 */
export {
  AGENT_TOOL_DEFINITIONS,
  EXPECTED_AGENT_TOOLS,
  type AgentToolName,
  type OpenRouterToolDefinition,
} from './tool-registry'
export { TOOL_LABELS } from './tool-labels'
