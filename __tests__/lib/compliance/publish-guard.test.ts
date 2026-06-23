import { describe, expect, it } from 'vitest';
import { PublishBlockedError, publishBlockedToHttp } from '@/lib/compliance/publish-guard';
import { classifyChannels } from '@/lib/compliance/publish-state';

describe('publishBlockedToHttp', () => {
  it('maps hash mismatch / stale ruleset / not-approved to 409', () => {
    expect(publishBlockedToHttp(new PublishBlockedError('hash_mismatch', 'x'))!.status).toBe(409);
    expect(publishBlockedToHttp(new PublishBlockedError('ruleset_stale', 'x'))!.status).toBe(409);
    expect(publishBlockedToHttp(new PublishBlockedError('not_approved', 'x'))!.status).toBe(409);
  });
  it('maps no-approval / no-piece to 403', () => {
    expect(publishBlockedToHttp(new PublishBlockedError('no_approval', 'x'))!.status).toBe(403);
    expect(publishBlockedToHttp(new PublishBlockedError('no_compliance_piece', 'x'))!.status).toBe(403);
  });
  it('maps a broken audit chain to 409', () => {
    expect(publishBlockedToHttp(new Error('compliance audit chain verification failed for workspace ...'))!.status).toBe(409);
  });
  it('returns null for unrelated errors (caller rethrows)', () => {
    expect(publishBlockedToHttp(new Error('some other error'))).toBeNull();
  });
});

describe('classifyChannels (rollup, R9)', () => {
  it('all completed → published', () => {
    expect(classifyChannels([{ platform: 'linkedin', status: 'completed' }, { platform: 'x', status: 'completed' }]).rollup).toBe('published');
  });
  it('some completed, some failed → partially_published (LinkedIn ok, Instagram 429, X expired)', () => {
    const r = classifyChannels([
      { platform: 'linkedin', status: 'completed' },
      { platform: 'instagram', status: 'failed' },
      { platform: 'x', status: 'failed' },
    ]);
    expect(r.rollup).toBe('partially_published');
    expect(r.ok).toBe(1);
    expect(r.failed).toBe(2);
  });
  it('all failed → publish_failed', () => {
    expect(classifyChannels([{ platform: 'linkedin', status: 'failed' }]).rollup).toBe('publish_failed');
  });
  it('any still uploading → wait (null rollup)', () => {
    expect(classifyChannels([{ platform: 'linkedin', status: 'completed' }, { platform: 'x', status: 'uploading' }]).rollup).toBeNull();
  });
  it('an unknown/queued status counts as pending → wait, never premature published', () => {
    const r = classifyChannels([{ platform: 'linkedin', status: 'completed' }, { platform: 'x', status: 'queued' }]);
    expect(r.rollup).toBeNull();
    expect(r.pending).toBe(1);
  });
  it('no channels yet → wait (null rollup)', () => {
    expect(classifyChannels([]).rollup).toBeNull();
  });
});
