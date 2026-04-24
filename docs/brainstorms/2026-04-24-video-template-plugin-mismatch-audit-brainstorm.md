# Video Template vs Plugin Mismatch Audit

**Date**: 2026-04-24
**Status**: Findings captured, ready for implementation

## What We're Building

Align the A47 website's video template command builder with the plugin's SKILL.md so that generated commands include all supported flags and match the plugin's expected syntax.

## Audit Findings

### Commands Match
- Website: `/video news-presenter` + `/video daily-highlight` -- matches plugin triggers exactly.
- Template names (`weekly-replay`, `daily-highlight`) match plugin presets.

### Flags That Match Perfectly
| Flag | Template | Plugin | Status |
|------|----------|--------|--------|
| `--format weekly-replay` | trailing flag | news-presenter preset | Match |
| `--broll ai\|youtube\|hybrid` | pill selector (weekly-replay) | news-presenter flag | Match |
| `--mode checkpoint\|auto` | pill selector (both) | both templates | Match |
| `--lipsync-resolution 720p\|1080p` | pill selector (weekly-replay) | news-presenter flag | Match |
| `--presenter <slug/url>` | selector (weekly-replay) | news-presenter flag | Match |
| `--voice <elevenlabs-id>` | voice selector (both) | both templates | Match |
| `--from-script <path>` | supported (both) | both templates | Match |

### Mismatches to Fix

#### 1. `--no-review` toggle (MISSING from website)
- **Plugin**: Both `news-presenter` and `daily-highlight` accept `--no-review` (boolean flag, skips script review gate)
- **Website**: Not exposed in UI
- **Fix**: Add `supportsNoReview` to manifest options + toggle in VideoCommandBuilder
- **Applies to**: Both templates

#### 2. `--no-premiere` toggle (MISSING from website)
- **Plugin**: `news-presenter` accepts `--no-premiere` (uses FFmpeg stitch instead of Premiere Pro)
- **Website**: Not exposed in UI
- **Fix**: Add `supportsNoPremiere` to manifest options + toggle in VideoCommandBuilder
- **Applies to**: weekly-replay only (news-presenter template)

#### 3. Daily-highlight SKILL.md doc inconsistency
- **SKILL.md**: Example shows `--presenter ali` in daily-highlight invocation
- **Manifest**: Correctly marks `supportsPresenter: false` (daily-highlight has no presenter face)
- **Fix**: Remove `--presenter ali` from daily-highlight example in SKILL.md

#### 4. `--broll` default divergence (INTENTIONAL -- confirm)
- **Website manifest**: `defaultFlags: {"broll": "ai"}` for weekly-replay
- **Plugin SKILL.md**: `--broll` default is `hybrid` for news-presenter
- **Analysis**: Weekly-replay intentionally overrides the news-presenter default to `ai` because the AE template swap engine handles all visuals (no YouTube clips needed). This is correct per-template behavior, not a bug.
- **Action**: No change needed. Document as intentional.

### Deliberate Exclusions (NOT mismatches)

#### `--layout` (intentionally removed)
- Per CLAUDE.md: "Layout flag removed -- irrelevant with native 1080x1920 HeyGen output (full-frame, no letterboxing needed)."
- The plugin still accepts it but the default (`black-bars`) is irrelevant for current HeyGen Engine IV output.

#### `--logo <path>` (not surfaced)
- Custom logo path is a power-user feature. Website uses bundled A47 logo.
- Not worth UI complexity for internal templates.

#### `--preflight` (not surfaced)
- Developer/debugging tool. Not user-facing.

#### `--font <path>` (future flag)
- Documented in SKILL.md as future. Not implemented yet.

## Key Decisions

1. **Add `--no-review` and `--no-premiere` as toggle switches** (not pill selectors) in the VideoCommandBuilder
2. **Fix SKILL.md daily-highlight example** to remove `--presenter ali`
3. **`--broll ai` default for weekly-replay is intentional** -- no change
4. **`--layout`, `--logo`, `--preflight` stay excluded** from website UI

## Changes Required

### Plugin repo (`S-W-Leong/a47-10x-team-plugins`)
1. `templates/manifest.json` -- add `supportsNoReview` and `supportsNoPremiere` to options
2. SKILL.md -- fix daily-highlight example (remove `--presenter ali`)

### Website repo (`a47-newsroom-platform-andre`)
1. `src/components/video-templates/a47-internal-templates-types.ts` -- add new option types
2. `src/components/video-templates/VideoCommandBuilder.tsx` -- add toggle switches for new flags
3. `src/lib/templates/manifest-data.ts` -- update snapshot to match new manifest

## Open Questions

None -- all decisions resolved.
