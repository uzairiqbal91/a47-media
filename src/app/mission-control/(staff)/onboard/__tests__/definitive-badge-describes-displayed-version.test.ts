/**
 * ENG-404 — the Definitive badge must describe the version on screen.
 *
 * ─── The bug this pins, observed on production ───
 *
 * `masterLensDefinitiveSet` was set from the mere EXISTENCE of a promoted version anywhere on the
 * lens. `MasterLensStep`'s prop contract says it means "whether the CURRENT master version is
 * Definitive". Those readings agree only while the promoted version and the current one are the
 * same row — and U13 made them diverge routinely, because applying a lens review writes a new
 * current version that inherits `is_definitive` from the version it replaced.
 *
 * andre-trungphan, 2026-08-25: v1 Definitive, v3 current. The header badged v3 "Definitive" — the
 * label that means the writer agent may publish it autonomously — while the writer was still
 * reading v1. And because the badge HIDES the "Mark as Definitive" block, the operator could not
 * promote v3 at all: the screen claimed the job was done and removed the control that would do it.
 *
 * The predicate is reproduced here rather than imported because it lives inline in an async RSC
 * page that cannot be invoked in a unit test. That is a real weakness — this test pins the RULE,
 * not the page's use of it — so it also asserts the page still contains the identity comparison.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The rule: the flag is true only when the promoted version IS the one being displayed. */
const badgeIsDefinitive = (
  promotedVersionId: string | null,
  currentVersionId: string | null,
): boolean => promotedVersionId != null && promotedVersionId === currentVersionId

describe('the Definitive badge describes the displayed version', () => {
  it('a lens whose PROMOTED version is an OLDER one does not badge the current draft', () => {
    // The production case: v1 promoted, v3 current.
    expect(badgeIsDefinitive('v1-id', 'v3-id')).toBe(false)
  })

  it('badges when the promoted version IS the current one', () => {
    expect(badgeIsDefinitive('v3-id', 'v3-id')).toBe(true)
  })

  it('a lens with NO promoted version never badges', () => {
    expect(badgeIsDefinitive(null, 'v1-id')).toBe(false)
  })

  it('the saver stranding window (promoted row, no current row) does not badge', () => {
    // A process death mid-save can leave a Definitive version with no current row. Not badging is
    // the safe direction: it shows the promote control rather than claiming a signed-off voice.
    expect(badgeIsDefinitive('v1-id', null)).toBe(false)
  })

  it('the page actually compares IDENTITY, not mere existence', () => {
    // Guards the gap between the rule above and the page that has to apply it.
    const src = readFileSync(
      join(process.cwd(), 'src/app/mission-control/(staff)/onboard/[workspaceId]/page.tsx'),
      'utf8',
    )
    expect(src).toContain('masterLensDefinitiveSet = masterLens?.versionId === approvedResolution.version.id')
    // The old form set it unconditionally to true inside the same branch.
    expect(src).not.toMatch(/masterLensDefinitiveSet = true/)
  })
})
