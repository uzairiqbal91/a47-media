/**
 * ENG-1144 — a stand-in for `@/lib/usage/workspace-payer` in tests whose Supabase double does not
 * model `client_workspaces` / `publishers`. The decision logic stays REAL (`decideWorkspaceBilling`);
 * only the two reads are replaced, by a workspace staff own with a client billing account picked.
 *
 *   vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
 *     (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))
 *
 * Every charge then goes to {@link TEST_BILLING_ACCOUNT_ID}, never the acting human.
 */
import type * as Payer from '@/lib/usage/workspace-payer'

export const TEST_BILLING_ACCOUNT_ID = 'billing-account-client-1'
export const TEST_STAFF_OWNER_ID = 'staff-owner-1'

export function clientPaysDouble(actual: typeof Payer): typeof Payer {
  return {
    ...actual,
    resolveWorkspaceBilling: async (_service, input) => actual.decideWorkspaceBilling(
      {
        id: input.workspaceId,
        created_by: TEST_STAFF_OWNER_ID,
        is_test: false,
        is_personal: false,
        workspace_kind: 'standard',
        billing_publisher_id: TEST_BILLING_ACCOUNT_ID,
      },
      new Set([TEST_STAFF_OWNER_ID]),
      input.actorUserId ?? null,
    ),
  }
}
