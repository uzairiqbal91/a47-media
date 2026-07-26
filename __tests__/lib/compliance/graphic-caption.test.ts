/**
 * ENG-185 — the pure helpers behind a graphic's disclaimer-bearing caption.
 */
import { describe, expect, it } from 'vitest';
import {
  captionCarriesDisclaimers,
  composeDisclosedCaption,
  graphicCaption,
  graphicScanContent,
  isGraphicContent,
  mergeGraphicScanContent,
  stripDisclaimerTexts,
} from '@/lib/compliance/graphic-caption';
import { COMPLIANCE_DISCLAIMER_KEY, type DisclaimerBlock } from '@/lib/compliance/disclaimers';
import type { ComplianceRule } from '@/lib/compliance/ruleset';

const DISCLAIMER = 'Capital at risk.';

function rule(text: string | null): ComplianceRule {
  return {
    id: 'd1', jurisdiction: 'UAE', format: null, category: null,
    ruleType: 'required_disclaimer', pattern: null, disclaimerText: text,
    severity: 'fail', overridable: false, source: 'baseline',
  };
}

function block(...texts: string[]): DisclaimerBlock {
  return {
    kind: 'compliance_disclaimer',
    rulesetSnapshotId: 's1',
    items: texts.map((text, i) => ({ ruleId: `r${i}`, text })),
    contentHash: 'h',
  };
}

describe('isGraphicContent', () => {
  it('recognises the sentinel, with or without stray whitespace', () => {
    expect(isGraphicContent('INFOGRAPHIC_FORMAT')).toBe(true);
    expect(isGraphicContent('  INFOGRAPHIC_FORMAT ')).toBe(true);
  });
  it('is false for the carousel sentinel, prose, and structured content', () => {
    expect(isGraphicContent('CAROUSEL_FORMAT')).toBe(false);
    expect(isGraphicContent('an article about infographic_format')).toBe(false);
    expect(isGraphicContent({ body: 'x' })).toBe(false);
    expect(isGraphicContent(null)).toBe(false);
  });
});

describe('graphicCaption', () => {
  it('returns the caption, or null when it is absent/blank/not a string', () => {
    expect(graphicCaption({ caption: 'hi' })).toBe('hi');
    expect(graphicCaption({ caption: '   ' })).toBeNull();
    expect(graphicCaption({ caption: 42 })).toBeNull();
    expect(graphicCaption({})).toBeNull();
    expect(graphicCaption(null)).toBeNull();
  });
});

describe('graphicScanContent', () => {
  it('projects to the caption alone — machine fields never reach the checker', () => {
    const scan = graphicScanContent({
      caption: 'hi',
      prompt_used: 'guaranteed returns, cinematic',
      image_url: 'https://cdn/x.png',
      model: 'seedream',
    });
    expect(scan).toEqual({ caption: 'hi' });
  });

  it('carries an existing disclaimer block through so it can be validated', () => {
    const b = block(DISCLAIMER);
    expect(graphicScanContent({ caption: 'hi', [COMPLIANCE_DISCLAIMER_KEY]: b })[COMPLIANCE_DISCLAIMER_KEY]).toEqual(b);
  });
});

describe('mergeGraphicScanContent', () => {
  it('writes only the two keys the gate owns and preserves the rest', () => {
    const merged = mergeGraphicScanContent(
      { caption: 'old', status: 'completed', image_url: 'u', attempts: 3, news_id: 'n1' },
      { caption: 'new', [COMPLIANCE_DISCLAIMER_KEY]: block(DISCLAIMER) },
    );
    expect(merged).toMatchObject({ caption: 'new', status: 'completed', image_url: 'u', attempts: 3, news_id: 'n1' });
    expect(merged[COMPLIANCE_DISCLAIMER_KEY]).toBeDefined();
  });

  it('leaves the caption alone when the update does not mention it', () => {
    expect(mergeGraphicScanContent({ caption: 'keep' }, {}).caption).toBe('keep');
  });

  it('drops the block when the update clears it, rather than leaving a stale one', () => {
    const merged = mergeGraphicScanContent(
      { caption: 'c', [COMPLIANCE_DISCLAIMER_KEY]: block(DISCLAIMER) },
      { caption: 'c', [COMPLIANCE_DISCLAIMER_KEY]: null },
    );
    expect(merged).not.toHaveProperty(COMPLIANCE_DISCLAIMER_KEY);
  });

  it('survives a null/garbage current value', () => {
    expect(mergeGraphicScanContent(null, { caption: 'c' })).toEqual({ caption: 'c' });
    expect(mergeGraphicScanContent('not an object', { caption: 'c' })).toEqual({ caption: 'c' });
  });
});

describe('captionCarriesDisclaimers', () => {
  it('passes when nothing is required', () => {
    expect(captionCarriesDisclaimers(null, [])).toEqual({ ok: true, missing: [] });
    // A rule with no disclaimer text requires nothing — it cannot be "missing".
    expect(captionCarriesDisclaimers(null, [rule('  ')])).toEqual({ ok: true, missing: [] });
  });

  it('fails on a null/blank caption when a disclaimer IS required', () => {
    expect(captionCarriesDisclaimers(null, [rule(DISCLAIMER)])).toMatchObject({ ok: false, missing: [DISCLAIMER] });
    expect(captionCarriesDisclaimers('   ', [rule(DISCLAIMER)]).ok).toBe(false);
  });

  it('matches case- and whitespace-insensitively, anywhere in the caption', () => {
    expect(captionCarriesDisclaimers(`news. ${DISCLAIMER.toUpperCase()}`, [rule(DISCLAIMER)]).ok).toBe(true);
    expect(captionCarriesDisclaimers(`CAPITAL   AT\n RISK.  news`, [rule(DISCLAIMER)]).ok).toBe(true);
  });

  it('reports every missing disclaimer, not just the first', () => {
    const check = captionCarriesDisclaimers('news only', [rule('A required.'), rule('B required.')]);
    expect(check.missing).toEqual(['A required.', 'B required.']);
  });
});

describe('composeDisclosedCaption', () => {
  it('appends the disclaimer to the editorial caption', () => {
    expect(composeDisclosedCaption('News.', block(DISCLAIMER))).toBe(`News.\n\n${DISCLAIMER}`);
  });

  it('is idempotent — re-composing does not stack a second copy', () => {
    const once = composeDisclosedCaption('News.', block(DISCLAIMER));
    expect(composeDisclosedCaption(once, block(DISCLAIMER))).toBe(once);
  });

  it('does not re-append a disclaimer the operator already wrote in their own casing', () => {
    expect(composeDisclosedCaption('CAPITAL AT RISK. News.', block(DISCLAIMER))).toBe('CAPITAL AT RISK. News.');
  });

  it('returns just the disclaimer when there is no caption', () => {
    expect(composeDisclosedCaption(null, block(DISCLAIMER))).toBe(DISCLAIMER);
    expect(composeDisclosedCaption('  ', block(DISCLAIMER))).toBe(DISCLAIMER);
  });

  it('returns the caption unchanged when there is no block', () => {
    expect(composeDisclosedCaption('News.', null)).toBe('News.');
    expect(composeDisclosedCaption('News.', block())).toBe('News.');
  });

  it('clamps the EDITORIAL text, never the disclaimer, to stay under the ceiling', () => {
    const max = 100;
    const composed = composeDisclosedCaption('x'.repeat(500), block(DISCLAIMER), max);
    expect(composed.length).toBeLessThanOrEqual(max);
    expect(composed.endsWith(DISCLAIMER)).toBe(true);
    expect(composed).toMatch(/^x+\n\n/);
  });

  it('keeps the whole disclaimer even when it alone exceeds the ceiling', () => {
    // Truncating a legal disclaimer to fit a platform limit is the one thing this must never do
    // silently in the other direction — the body goes first, entirely, before the disclaimer is cut.
    //
    // `maxChars` is deliberately BELOW the disclaimer's own length. The original test used exactly
    // `DISCLAIMER.length`, the one value at which the old `tail.slice(0, maxChars)` was a no-op — so
    // the branch the test names was never executed and the truncation it forbids went unnoticed.
    const composed = composeDisclosedCaption('News.', block(DISCLAIMER), DISCLAIMER.length - 20);
    expect(composed).toBe(DISCLAIMER);
  });

  it('never emits a caption that fails its own disclaimer check, and KEEPS the editorial copy', () => {
    // The body slice cuts from the END, which is where a PREVIOUSLY appended disclaimer sits. A
    // caption already at the ceiling that gains a second required disclaimer would have the first
    // one clipped; the next submit would clip the second, and the piece could never be approved.
    //
    // The answer is to lift the disclaimers out and re-append the whole set — NOT to drop the body.
    // Dropping it silently destroys the operator's copy, and submit persists that. The body
    // assertion is the point of this test: without it, returning disclaimers-only also passes.
    const FIRST = 'Capital at risk.';
    const SECOND = 'Issued by an entity regulated by the DFSA.';
    const body = `${'x'.repeat(60)}\n\n${FIRST}`;
    const composed = composeDisclosedCaption(body, block(FIRST, SECOND), 140);

    expect(composed.length).toBeLessThanOrEqual(140);
    expect(composed).toContain(FIRST);
    expect(composed).toContain(SECOND);
    expect(composed).toContain('xxxxx'); // the editorial body survived
  });

  it('is stable across a re-submit once a second disclaimer is added', () => {
    // Feed the previous result back in, as `submitForApproval` would after persisting it. The
    // oscillation this guards against was: round 1 clips FIRST, round 2 clips SECOND, forever.
    const FIRST = 'Capital at risk.';
    const SECOND = 'Issued by an entity regulated by the DFSA.';
    const once = composeDisclosedCaption(`${'x'.repeat(60)}\n\n${FIRST}`, block(FIRST, SECOND), 140);
    const twice = composeDisclosedCaption(once, block(FIRST, SECOND), 140);

    expect(twice).toBe(once);
  });

  it('stripping a disclaimer does not splice a prohibited phrase across the gap', () => {
    // `buildPhraseRegex` joins words with `\s+`, so replacing the removed span with a SPACE would
    // fuse the surrounding fragments into a phrase nobody wrote — and at the publish chokepoint that
    // is a blocking `caption_prohibited` refusal on invented text.
    const rule = {
      id: 'd1', jurisdiction: 'UAE', format: null, category: null,
      ruleType: 'required_disclaimer' as const, pattern: null, disclaimerText: DISCLAIMER,
      severity: 'fail' as const, overridable: false, source: 'baseline' as const,
    };
    const stripped = stripDisclaimerTexts(`guaranteed ${DISCLAIMER} returns`, [rule]);

    expect(stripped).not.toContain(DISCLAIMER);
    expect(/\bguaranteed\s+returns?\b/i.test(stripped)).toBe(false);
  });

  it('leaves text alone when the rule carries no disclaimer text', () => {
    const rule = {
      id: 'p1', jurisdiction: 'UAE', format: null, category: null,
      ruleType: 'prohibited_phrase' as const, pattern: 'no risk', disclaimerText: null,
      severity: 'fail' as const, overridable: true, source: 'baseline' as const,
    };
    expect(stripDisclaimerTexts('there is no risk here', [rule])).toBe('there is no risk here');
  });

  it('does not clamp when no ceiling is given', () => {
    expect(composeDisclosedCaption('x'.repeat(5000), block(DISCLAIMER)).length).toBeGreaterThan(5000);
  });
});
