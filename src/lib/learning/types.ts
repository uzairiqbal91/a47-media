/**
 * ENG-39 · Workspace learning loop types.
 *
 * Single-table model: workspace_learning_rules holds the full lifecycle.
 * Rejection → proposed → operator approve → applied → agent prompt.
 */

export type LearningRuleStatus = 'proposed' | 'applied' | 'dismissed' | 'reverted'

export interface WorkspaceLearningRuleRow {
  id: string
  client_workspace_id: string
  content_output_id: string | null
  status: LearningRuleStatus
  rule_text: string
  origin_reason: string | null
  failure_signature: string
  created_by: string | null
  created_at: string
  resolved_by: string | null
  resolved_at: string | null
}

export interface ProposedRuleResult {
  rule_text: string
  failure_signature: string
}

export interface RejectionContext {
  reason: string
  content_snippet: string
}
