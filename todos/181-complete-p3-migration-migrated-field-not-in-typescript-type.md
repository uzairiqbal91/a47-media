---
status: pending
priority: p3
issue_id: "181"
tags: [code-review, typescript, data-migration, podcast-merge]
---

# Migration adds `migrated: true` to audio_file JSONB but field not in TypeScript type

## Problem Statement

The migration JSONB includes `'migrated', true` but `AudioFileMetadata` in `src/types/database.ts` has no `migrated` field. The field is invisible to TypeScript and cannot be reliably checked.

## Proposed Solutions

Add `migrated?: boolean` to `AudioFileMetadata` interface.

- **Effort**: Small (1 line)

## Acceptance Criteria

- [ ] `AudioFileMetadata` interface includes optional `migrated` field
