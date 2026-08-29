/**
 * ENG-404 U5 — conventions every staged regulator rulebook must follow.
 *
 * The rules themselves are content: their correctness is carried by the citations and by Andre's
 * approval, not by a test (KD10, KD15). What a test CAN hold is the shape — and the shape is what
 * silently goes wrong when seventeen of these are written over time:
 *
 *   - a rule row with neither a pattern nor disclaimer text checks nothing and looks fine;
 *   - a rule with no `Source:` comment is indistinguishable, later, from an invented one;
 *   - a seed that ships `is_approved = true` puts an unreviewed regime straight into the dropdown,
 *     which is the single thing the release-state column exists to prevent;
 *   - a UUID containing a non-hex letter fails only at apply time, against prod.
 *
 * This reads the staged .sql files as text on purpose. They are hand-applied, so there is no
 * migration run to hook, and a convention that is only checked by a human reading the diff is a
 * convention that lapses on the fourteenth file.
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * BOTH directories, on purpose. A rulebook starts in `prepared/` and is MOVED into `migrations/`
 * once it has been applied to prod — so scanning only `prepared/` would quietly stop checking a
 * rulebook at exactly the moment it became live. `AE-DFSA` is already on the far side of that move.
 */
const RULEBOOK_DIRS = ['supabase/prepared', 'supabase/migrations'] as const

function rulebookFiles(): Array<{ dir: string; file: string }> {
  return RULEBOOK_DIRS.flatMap((dir) =>
    readdirSync(join(process.cwd(), dir))
      .filter((f) => /_rulebook_.*\.sql$/.test(f))
      .map((file) => ({ dir, file })),
  ).sort((a, b) => a.file.localeCompare(b.file))
}

const files = rulebookFiles()

describe('staged regulator rulebooks', () => {
  it('there is at least one — the UAE batch KD17 puts first', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it('an APPLIED rulebook states its RELEASE STATE explicitly, either way', () => {
    // The distinction the release-state column exists for. A migration sitting in the tree reads,
    // to a future reader, like a decision that was made — so the header has to say which decision.
    // Approved and not-approved are both fine; SILENCE is not, because silence defaults to the
    // reader's assumption, and the assumption is "it shipped, so someone signed it off".
    //
    // The database row is the authority (`is_approved`), never this comment. The comment exists so
    // a person reading the file learns the state without querying prod.
    for (const { dir, file } of files) {
      if (dir !== 'supabase/migrations') continue
      const sql = readFileSync(join(process.cwd(), dir, file), 'utf8')
      expect(sql).toMatch(/APPLIED TO PROD/)
      const declaresUnapproved = /APPLIED IS NOT APPROVED|PENDING ANDRE'S APPROVAL/.test(sql)
      const declaresApproved = /APPROVED BY [A-Z]/.test(sql)
      expect(
        declaresUnapproved || declaresApproved,
        `${file} does not state whether it is approved`,
      ).toBe(true)
      // Never both — a header claiming the regime is simultaneously approved and awaiting approval
      // is worse than one that says nothing, because it looks authoritative.
      expect(declaresUnapproved && declaresApproved).toBe(false)
    }
  })

  describe.each(files)('$dir/$file', ({ dir, file }) => {
    const sql = readFileSync(join(process.cwd(), dir, file), 'utf8')

    it('never ships approved — approval is a separate operator action (KD10, KD15)', () => {
      // The INSERT must land is_approved false. An `is_approved = true` anywhere outside a commented
      // line would put an unreviewed regime into the operator's dropdown on apply.
      const live = sql
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('--'))
        .join('\n')
      expect(live).not.toMatch(/is_approved\s*=\s*true/i)
      expect(live).not.toMatch(/is_approved[^,)]*\btrue\b/i)
    })

    it('sets the country/regulator pair the dropdown renders from', () => {
      expect(sql).toMatch(/country_code/)
      expect(sql).toMatch(/regulator_code/)
      expect(sql).toMatch(/regulator_name/)
    })

    it('uses hex-only UUIDs — a stray letter fails only at apply time, against prod', () => {
      const uuids = sql.match(/'[0-9a-zA-Z]{8}-[0-9a-zA-Z]{4}-[0-9a-zA-Z]{4}-[0-9a-zA-Z]{4}-[0-9a-zA-Z]{12}'/g) ?? []
      expect(uuids.length).toBeGreaterThan(0)
      for (const raw of uuids) {
        expect(raw).toMatch(/^'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'$/)
      }
    })

    it('every rule row carries either a pattern or disclaimer text, never neither', () => {
      // A row with both columns null passes the database and checks nothing at all.
      // `compliance_rules` is a PREFIX of `compliance_rulesets`, so an unanchored match also
      // catches the ruleset INSERT — which has neither column and would fail this check forever.
      const ruleInserts = sql.match(
        /INSERT INTO public\.compliance_rules\s*\n[\s\S]*?ON CONFLICT/g,
      ) ?? []
      expect(ruleInserts.length).toBeGreaterThan(0)
      for (const block of ruleInserts) {
        const isPhraseBlock = /rule_type,\s*pattern/.test(block)
        const isDisclaimerBlock = /rule_type,\s*disclaimer_text/.test(block)
        expect(isPhraseBlock || isDisclaimerBlock).toBe(true)
        // Every value tuple in the block must actually carry a non-empty string for that column.
        const tuples = block.match(/'(prohibited_phrase|required_disclaimer)',\s*\n?\s*'[^']+'/g) ?? []
        const rowCount = (block.match(/'(prohibited_phrase|required_disclaimer)'/g) ?? []).length
        expect(tuples.length).toBe(rowCount)
      }
    })

    it('cites a source for its rules', () => {
      expect(sql).toMatch(/SOURCES/)
      expect(sql).toMatch(/Source:/)
      // At least one resolvable document URL, so "cited" cannot mean a bare rule number.
      expect(sql).toMatch(/https?:\/\/\S+/)
    })

    it('every required disclaimer declares WHOSE WORDING it injects', () => {
      // A `required_disclaimer` is INJECTED into the client's published piece — its text is not a
      // pattern to search for, it is wording that appears verbatim in a regulated financial
      // promotion. So the one fact a reviewer always needs is whether the regulator wrote it or we
      // did, and that fact has to be in the file rather than in someone's memory.
      const disclaimerBlocks = sql.match(
        /rule_type,\s*disclaimer_text[\s\S]*?ON CONFLICT/g,
      ) ?? []
      for (const block of disclaimerBlocks) {
        expect(
          /WORDING IS OURS|WORDING IS THE REGULATOR'S/.test(block),
          'each required_disclaimer must say WORDING IS OURS or WORDING IS THE REGULATOR\'S',
        ).toBe(true)
      }
    })

    it('a disclaimer is only enforced as fail when the REGULATOR prescribed its wording', () => {
      // The DFSA prescribes two exact strings, so refusing a piece that lacks one is enforcing the
      // regulator's rule. Everywhere else the regulator prescribes SUBSTANCE and we drafted the
      // words — and refusing a client's publication for missing OUR drafting is us enforcing our own
      // prose as though it were law. A firm may extend a mandated disclosure but never drop it;
      // ours must stay advisory until a lawyer settles the wording.
      const disclaimerBlocks = sql.match(
        /rule_type,\s*disclaimer_text[\s\S]*?ON CONFLICT/g,
      ) ?? []
      for (const block of disclaimerBlocks) {
        if (/WORDING IS OURS/.test(block)) {
          expect(block, 'our own wording must not be enforced as fail').not.toMatch(/'fail'/)
        }
        // The converse is NOT asserted: regulator-worded disclaimers may still ship 'warn' when the
        // rule is conditional and nothing detects the condition (see SA-CMA NEEDS-LEGAL 6).
      }
      const phraseBlocks = sql.match(/rule_type,\s*pattern[\s\S]*?ON CONFLICT/g) ?? []
      for (const block of phraseBlocks) {
        expect(block).toMatch(/'warn',\s*true/)
        expect(block).not.toMatch(/'fail'/)
      }
    })

    it('supersedes any existing current baseline for its own key, in the same transaction', () => {
      // The partial unique index permits exactly one current baseline per jurisdiction, so an INSERT
      // without the flip fails — and a flip in a separate transaction leaves a window with none.
      expect(sql).toMatch(/SET is_current = false/)
      expect(sql.indexOf('BEGIN;')).toBeLessThan(sql.indexOf('SET is_current = false'))
      expect(sql.indexOf('SET is_current = false')).toBeLessThan(sql.indexOf('COMMIT;'))
    })

    it('a rulebook with a NEEDS-LEGAL gap says what is missing and how to resolve it', () => {
      if (!/NEEDS-LEGAL/.test(sql)) return
      expect(sql).toMatch(/TO RESOLVE:/)
    })

    it('is listed in the source register', () => {
      const key = file.match(/_rulebook_([A-Z0-9-]+)\.sql$/)?.[1]
      expect(key).toBeTruthy()
      const register = readFileSync(join(process.cwd(), 'supabase/prepared/compliance-rulebooks.md'), 'utf8')
      expect(register).toContain(`\`${key}\``)
    })
  })
})
