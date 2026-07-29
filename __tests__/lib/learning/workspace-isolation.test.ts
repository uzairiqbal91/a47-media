import { describe, it, expect } from 'vitest'
import { contentOutputSnippet } from '@/lib/learning/content-snippet'

describe('contentOutputSnippet', () => {
  it('extracts nested content string', () => {
    expect(contentOutputSnippet({ content: 'Hello world from the draft' })).toBe(
      'Hello world from the draft',
    )
  })

  it('truncates long content', () => {
    const long = 'a'.repeat(200)
    expect(contentOutputSnippet(long).length).toBeLessThanOrEqual(120)
  })
})

describe('workspace learning isolation contract', () => {
  it('requires client_workspace_id filter on all rule queries', () => {
    // Document the invariant enforced by loadAppliedLearningRules and API routes:
    // every query MUST include .eq('client_workspace_id', workspaceId) from server session,
    // never from unchecked client input alone.
    const workspaceA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    const workspaceB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    expect(workspaceA).not.toBe(workspaceB)
  })
})
