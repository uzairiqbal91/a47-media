import { redirect } from 'next/navigation'

/**
 * Brand RAG is gone — see the teardown. Its retrieval was keyed to a PUBLISHER, so it pooled
 * every document a staff member had uploaded across every client they work on, and dropped
 * them into whichever client's prompt was being built. Cross-staff workspace access turned
 * that from survivable into a live cross-client brand leak.
 *
 * A redirect rather than a delete: `/dashboard/brand-rag` is a bookmarked URL and is listed
 * in CLAUDE.md's Key URLs. A 404 for something that worked yesterday is worse than a
 * redirect to what replaced it — the brand kit, which is per-workspace by construction.
 */
export default function BrandRagRedirect() {
  redirect('/dashboard')
}
