---
title: "feat: Settings Page Command Center Redesign"
type: feat
status: completed
date: 2026-02-21
origin: docs/brainstorms/2026-02-21-settings-command-center-brainstorm.md
---

# Settings Page "Command Center" Redesign

## Overview

Transform the Settings page from a ~70% cosmetic prototype into a fully functional command center with 4 tabs: **Profile**, **Preferences**, **Integrations**, and **Billing**. Currently, phone/timezone fields don't persist, all preference toggles are local-state-only, integration buttons are non-functional, and there is no billing system. This plan addresses all gaps with 5 database migrations, a storage bucket, major component rewrites, sidebar addition, and header updates.

## Problem Statement / Motivation

The Settings page gives users the impression of functionality that doesn't exist:
- **Profile**: Phone and timezone render but don't save. Avatar color resets on reload. "Change Password" button does nothing.
- **Preferences**: All 4 toggles are cosmetic — toggling them has zero backend effect. No defaults for wizard.
- **Integrations**: All "Connect" buttons are non-functional. Shows Figma/n8n which aren't user-facing integrations.
- **Billing**: Doesn't exist. Credits display is hardcoded to "50" in the header.
- **Sidebar**: Automations page exists but has no sidebar entry — users can't discover it.

This erodes trust. A command center should be the single place where users configure their entire experience.

## Proposed Solution

Six-phase implementation (see brainstorm: `docs/brainstorms/2026-02-21-settings-command-center-brainstorm.md`):

1. **Database Foundation** — Migrations, RLS, storage, types
2. **Profile Tab** — Full persistence, avatar upload, hybrid interests, password modal, timezone selector
3. **Preferences Tab** — Notification persistence, default lens/format, wire NotificationBell
4. **Integrations Tab** — Social media platforms with placeholder OAuth
5. **Billing Tab** — Credit system UI + schema (Stripe deferred)
6. **Cross-cutting** — Sidebar, URL-driven tabs, dynamic header credits

## Technical Considerations

### Architecture Impacts
- **5 new/altered tables** with RLS: `publishers` (ALTER), `user_preferences` (CREATE), `social_connections` (CREATE), `credits` (CREATE), `credit_transactions` (CREATE)
- **Storage bucket**: `profile-avatars` (separate from existing `avatars` bucket used by brand-kit to avoid path conflicts)
- **SettingsForm.tsx rewrite**: From 3 tabs to 4, from `publisher: any` to typed `Publisher`, separated loading states per section
- **Wizard integration**: New `preselectedFormat` prop on ContentWizard + Step3SelectFormat
- **DashboardHeader changes**: Replace static bell with NotificationBell, make credits dynamic

### Performance Implications
- Settings page server component currently fetches only `publisher`. Will need to additionally fetch `user_preferences`, `credits`, and `lenses` (for default lens dropdown). Use parallel `Promise.all()` for concurrent fetches.
- Billing tab transaction/usage history should be **client-side fetched** (not server-side) to avoid loading data for tabs the user may never visit. Use pagination (20 per page).
- NotificationBell component already has visibility-gated polling (60s interval, pauses when tab hidden) — no additional performance concern.

### Security Considerations
- **Credits table**: SELECT-only for authenticated users. All balance modifications via service role API routes only. No client-side UPDATE/INSERT allowed. (see brainstorm: credit manipulation risk)
- **Avatar uploads**: Path-scoped storage policy — users can only write to `{user_id}/` prefix.
- **Social connections**: Access/refresh tokens stored encrypted. SELECT/INSERT/UPDATE/DELETE restricted to owner.
- **Error sanitization**: All new API routes must follow the pattern from `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md` — never return raw `error.message`, always null-check auth user.
- **Password change**: Supabase session-based (no current password required). Acceptable for v1 given active session requirement.

## System-Wide Impact

### Interaction Graph
- **Profile save** → UPDATE `publishers` → triggers `updated_at` auto-update
- **Avatar upload** → INSERT to `profile-avatars` storage → UPDATE `publishers.avatar_url` → DashboardHeader avatar re-renders
- **Default lens/format save** → UPDATE `publishers` → Create page reads defaults → wizard pre-selects
- **Notification toggle save** → UPSERT `user_preferences` → (future: backend consumers read these before sending notifications)
- **Credits display** → SELECT `credits` in header layout → rendered in DashboardHeader
- **Sidebar addition** → UPDATE `navItems` array in DashboardNav.tsx → CLAUDE.md rule update

### Error Propagation
- Profile save failures: Supabase error → caught in handler → message state shows error banner → user can retry
- Avatar upload failures: Storage error OR DB update error → show error, don't update avatar display → existing photo/initials remain
- Credits fetch failure: Default to showing "—" or last known value, not "0" (to avoid false "no credits" impression)

### State Lifecycle Risks
- **Avatar upload + profile save are separate actions**: Upload is instant (changes avatar immediately), profile fields require explicit save. This is intentional — matches the brand-kit avatar pattern.
- **Interests auto-save has a reference equality bug** (arrays compared with `!==` always returns `true`): Fix by using `JSON.stringify` comparison before saving.
- **Preference toggles**: Auto-save with 500ms debounce to avoid excessive writes. Single UPSERT per save.

### API Surface Parity
- New API routes needed: `/api/settings/avatar` (POST upload), `/api/settings/preferences` (GET/PUT), `/api/credits` (GET balance)
- Existing routes unaffected: `/api/notifications/*` already works, just needs the component wired in

### Integration Test Scenarios
1. New user with no `publishers` row visits settings → should handle gracefully (no crash, show defaults)
2. User uploads avatar, then saves profile → both persist independently
3. User sets default lens, then deletes that lens → `default_lens_id` becomes NULL, wizard shows no pre-selection
4. User toggles preferences, switches tabs, comes back → preferences still show saved values
5. Credits display in header matches credits shown in Billing tab → single source of truth

## Acceptance Criteria

### Phase 1: Database Foundation
- [x] Migration: ALTER `publishers` adding `phone`, `timezone`, `avatar_url`, `avatar_color_index`, `default_lens_id` (FK to `lenses`, ON DELETE SET NULL), `default_format` (TEXT)
- [x]Migration: CREATE `user_preferences` table with notification toggles and RLS (owner SELECT/INSERT/UPDATE)
- [x]Migration: CREATE `social_connections` table with platform enum CHECK and RLS (owner CRUD)
- [x]Migration: CREATE `credits` table (single row per user, default balance 50) with RLS (owner SELECT only, service role for mutations)
- [x]Migration: CREATE `credit_transactions` table with type CHECK and RLS (owner SELECT only, service role INSERT)
- [x]Storage: Create `profile-avatars` bucket with path-scoped upload policy
- [x]TypeScript: Update `Publisher` interface in `database.ts` to match full schema
- [x]TypeScript: Add `UserPreferences`, `SocialConnection`, `Credits`, `CreditTransaction` interfaces

### Phase 2: Profile Tab
- [x]Wire `handleUpdateProfile` to save `phone`, `timezone`, `avatar_color_index` alongside `name`, `bio`, `interests`
- [x]Add avatar photo upload: file picker, validation (JPEG/PNG/WebP, max 5MB), upload to `profile-avatars/{user_id}/avatar.{ext}`, save `avatar_url` to publishers
- [x]Display uploaded photo in avatar circle, fall back to colored initials if no photo
- [x]Persist `avatar_color_index` so randomize color survives page reload
- [x]Replace InterestsModal with hybrid component: ~15-20 NYT-style preset category chips + free-text input for custom interests
- [x]Wire "Change Password" button to open a modal with new password + confirm fields, calling existing `handleChangePassword`
- [x]Replace timezone text input with searchable dropdown using `Intl.supportedValuesOf('timeZone')`, auto-detect on first visit
- [x]Separate `isLoading`/`message` state for profile save vs password change (prevent state collisions)
- [x]Fix interests auto-save reference equality bug (use `JSON.stringify` comparison)

### Phase 3: Preferences Tab
- [x]Fetch `user_preferences` on page load (fallback to defaults if no row exists)
- [x]Auto-save notification toggles with 500ms debounce via UPSERT to `user_preferences`
- [x]Add "Default House Lens" dropdown populated from user's lenses (with `isLensUsable()` filter). Empty state: "Create your first House Lens" with link
- [x]Add "Default Content Format" dropdown populated from active `format_specs`
- [x]Save `default_lens_id` and `default_format` to `publishers` table on selection
- [x]Wire wizard: pass defaults from publisher data → `preselectedLens` and new `preselectedFormat` prop
- [x]Add `preselectedFormat` prop to `ContentWizard` and `Step3SelectFormat` components
- [x]Replace static bell icon in DashboardHeader with existing `NotificationBell` component

### Phase 4: Integrations Tab
- [x]Remove Figma, n8n cards and "Automated Content Plan" hero banner
- [x]Add 6 social platform cards: Facebook, X (Twitter), LinkedIn, Instagram, YouTube, TikTok
- [x]Each card shows platform icon, name, connection status (from `social_connections` table), and Connect/Disconnect button
- [x]"Connect" button opens a branded modal: "[Platform] integration coming soon. We'll notify you when it's available."
- [x]Fetch social connection status from DB on page load

### Phase 5: Billing Tab
- [x]Credit Balance hero section: large balance display with coin/zap icon, "Buy Credits" CTA
- [x]Buy Credits section: "10 credits for $10" pricing card. Button shows "Stripe integration coming soon" toast
- [x]Payment Methods section: "No payment method added" empty state with "Add Card" button (coming soon toast)
- [x]Transaction History table: date, description, amount, balance after, status. Paginated (20/page). Empty state for new users
- [x]Usage History table: filtered view of deductions from `credit_transactions` where `type = 'deduction'`. Shows content type, article title (via `related_run_id` JOIN to `runs`)
- [x]Invoices section: "No invoices yet" placeholder
- [x]Fetch credits balance and transactions client-side (only when Billing tab is active)

### Phase 6: Cross-cutting
- [x]Add "Automations" as 6th sidebar nav item in DashboardNav.tsx (icon: `Wand2` or `Zap`, href: `/dashboard/automations`)
- [x]Update CLAUDE.md sidebar constraint from "Exactly 5 items" to 6
- [x]Add URL-driven tab selection: `/dashboard/settings?tab=billing` opens Billing tab. Header credits link navigates to `?tab=billing`
- [x]Make header credits display dynamic: fetch from `credits` table, show actual balance
- [x]Add `role="alert"` to success/error message banners for screen reader accessibility

## Success Metrics

- **All profile fields persist across page reloads** (phone, timezone, avatar color, interests, bio, name)
- **Avatar photo upload works end-to-end** (upload → display → survives reload)
- **Preference toggles persist** (toggle → reload → same state)
- **Default lens/format pre-select in wizard** (set default → start new content → lens/format pre-selected)
- **NotificationBell shows real notifications** with unread count badge
- **Credits display is dynamic** in both header and Billing tab
- **All 6 social platforms shown** with placeholder connection flow
- **Automations discoverable** via sidebar

## Dependencies & Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| `publishers.publisher_id` vs `publishers.id` duality causes query confusion | Medium | Medium | Document the pattern clearly; query consistently via `publisher_id` for settings |
| Avatar upload storage policy misconfigured | Low | High | Test with two different users; verify one can't overwrite the other's avatar |
| Credits SELECT-only RLS too restrictive for future Stripe webhook | Low | Low | Stripe webhook will use service role client anyway |
| Wizard `preselectedFormat` prop breaks existing flow | Low | Medium | Default to `null` (no pre-selection) when no preference set |
| Notification preference toggles create false expectation | Medium | Medium | Add helper text: "Email delivery coming soon" under email toggle |

## Implementation Phases

### Phase 1: Database Foundation
**Goal**: All schema changes applied, types updated, storage ready.

**Tasks:**
1. Apply migration: ALTER `publishers` table

```sql
-- src/lib/supabase/migrations/2026-02-21-settings-publishers-columns.sql
ALTER TABLE publishers
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS timezone TEXT DEFAULT 'America/Los_Angeles',
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS avatar_color_index INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS default_lens_id UUID REFERENCES lenses(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS default_format TEXT;
```

2. Apply migration: CREATE `user_preferences` table

```sql
-- src/lib/supabase/migrations/2026-02-21-settings-user-preferences.sql
CREATE TABLE IF NOT EXISTS user_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email_notifications BOOLEAN DEFAULT true,
  content_alerts BOOLEAN DEFAULT true,
  weekly_digest BOOLEAN DEFAULT false,
  automation_rule TEXT DEFAULT 'ask_everytime' CHECK (automation_rule IN ('ask_everytime', 'notify_everytime', 'dont_ask')),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(publisher_id)
);

ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own preferences" ON user_preferences FOR SELECT USING (publisher_id = auth.uid());
CREATE POLICY "Users can insert own preferences" ON user_preferences FOR INSERT WITH CHECK (publisher_id = auth.uid());
CREATE POLICY "Users can update own preferences" ON user_preferences FOR UPDATE USING (publisher_id = auth.uid());
```

3. Apply migration: CREATE `social_connections` table

```sql
-- src/lib/supabase/migrations/2026-02-21-settings-social-connections.sql
CREATE TABLE IF NOT EXISTS social_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('facebook', 'x', 'linkedin', 'instagram', 'youtube', 'tiktok')),
  connected BOOLEAN DEFAULT false,
  access_token TEXT,
  refresh_token TEXT,
  platform_user_id TEXT,
  platform_username TEXT,
  connected_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(publisher_id, platform)
);

ALTER TABLE social_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own connections" ON social_connections FOR SELECT USING (publisher_id = auth.uid());
CREATE POLICY "Users can insert own connections" ON social_connections FOR INSERT WITH CHECK (publisher_id = auth.uid());
CREATE POLICY "Users can update own connections" ON social_connections FOR UPDATE USING (publisher_id = auth.uid());
CREATE POLICY "Users can delete own connections" ON social_connections FOR DELETE USING (publisher_id = auth.uid());
```

4. Apply migration: CREATE `credits` and `credit_transactions` tables

```sql
-- src/lib/supabase/migrations/2026-02-21-settings-credits.sql
CREATE TABLE IF NOT EXISTS credits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 50,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(publisher_id)
);

ALTER TABLE credits ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own credits" ON credits FOR SELECT USING (publisher_id = auth.uid());
-- No INSERT/UPDATE/DELETE for regular users. Service role only.

CREATE TABLE IF NOT EXISTS credit_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('purchase', 'deduction', 'bonus', 'refund')),
  amount INTEGER NOT NULL,
  description TEXT,
  related_run_id UUID REFERENCES runs(id) ON DELETE SET NULL,
  stripe_payment_id TEXT,
  balance_after INTEGER NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE credit_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own transactions" ON credit_transactions FOR SELECT USING (publisher_id = auth.uid());
-- No INSERT/UPDATE/DELETE for regular users. Service role only.
```

5. Create `profile-avatars` storage bucket with RLS upload policy scoped to `{user_id}/` path prefix.

6. Update `Publisher` interface in `/src/types/database.ts`:

```typescript
// src/types/database.ts
export interface Publisher {
  id: string
  publisher_id: string
  name: string | null
  display_name: string | null
  bio: string | null
  phone: string | null
  timezone: string | null
  avatar_url: string | null
  avatar_color_index: number
  default_lens_id: string | null
  default_format: string | null
  interests: string[]
  created_at: string
  updated_at: string
}

export interface UserPreferences {
  id: string
  publisher_id: string
  email_notifications: boolean
  content_alerts: boolean
  weekly_digest: boolean
  automation_rule: 'ask_everytime' | 'notify_everytime' | 'dont_ask'
  created_at: string
  updated_at: string
}

export interface SocialConnection {
  id: string
  publisher_id: string
  platform: 'facebook' | 'x' | 'linkedin' | 'instagram' | 'youtube' | 'tiktok'
  connected: boolean
  platform_user_id: string | null
  platform_username: string | null
  connected_at: string | null
  expires_at: string | null
  created_at: string
  updated_at: string
}

export interface Credits {
  id: string
  publisher_id: string
  balance: number
  created_at: string
  updated_at: string
}

export interface CreditTransaction {
  id: string
  publisher_id: string
  type: 'purchase' | 'deduction' | 'bonus' | 'refund'
  amount: number
  description: string | null
  related_run_id: string | null
  stripe_payment_id: string | null
  balance_after: number
  created_at: string
}
```

**Success criteria**: All migrations applied without errors. Types compile. Storage bucket accessible.

---

### Phase 2: Profile Tab

**Goal**: All profile fields persist. Avatar upload works. Password change works. Interests redesigned.

**Tasks:**

1. **Update `handleUpdateProfile`** in `SettingsForm.tsx` to save all fields:
   - Add `phone`, `timezone`, `avatar_color_index` to the UPDATE query
   - Change prop type from `publisher: any` to `publisher: Publisher`

2. **Build avatar upload** — `/src/components/settings/AvatarUpload.tsx`:
   - File picker triggered by clicking avatar or "Upload Photo" button
   - Client-side validation: JPEG/PNG/WebP only, max 5MB
   - Upload to `profile-avatars/{user_id}/avatar.{ext}` via Supabase Storage
   - On success: save public URL to `publishers.avatar_url`, update display immediately
   - On failure: show error toast, keep existing avatar
   - Delete button to remove photo and revert to initials
   - Follow existing pattern from `/src/app/api/brand-kit/avatar/route.ts`

3. **Build avatar API route** — `/src/app/api/settings/avatar/route.ts`:
   - POST: Accept FormData, validate, upload to storage, update `publishers.avatar_url`
   - DELETE: Remove from storage, set `publishers.avatar_url` to null
   - Auth guard + error sanitization per security learnings

4. **Replace InterestsModal** with `HybridInterestsSelector` — `/src/components/settings/HybridInterestsSelector.tsx`:
   - Top section: ~18 NYT-style category chips (Politics, Business, Technology, Science, Health, Sports, Arts & Culture, World, Climate & Environment, Opinion, Lifestyle, Education, Real Estate, Food & Dining, Travel, Fashion, Automotive, Cryptocurrency)
   - Bottom section: free-text input with "Add" button. Enter key submits. Max 50 chars per interest, max 30 total interests. Case-insensitive duplicate prevention.
   - Both stored together in `interests` JSONB array
   - Fix auto-save bug: use `JSON.stringify(interests) !== JSON.stringify(publisher?.interests || [])` comparison

5. **Build password change modal** — `/src/components/settings/ChangePasswordModal.tsx`:
   - Modal dialog (consistent with InterestsModal pattern)
   - Fields: New Password, Confirm Password
   - Validation: min 8 chars, must match
   - Calls existing `supabase.auth.updateUser({ password })` logic
   - Success: close modal, show success banner
   - Wire to "Change Password" button's `onClick`

6. **Replace timezone text input** with searchable dropdown:
   - Use `Intl.supportedValuesOf('timeZone')` for options list
   - Auto-detect on first visit via `Intl.DateTimeFormat().resolvedOptions().timeZone`
   - Searchable combobox (shadcn Popover + Command pattern)

7. **Separate loading/message state**:
   - `profileLoading` / `profileMessage` for profile form
   - `passwordLoading` / `passwordMessage` for password change
   - Prevents "Password changed" showing on profile save section

**Files touched:**
- `src/components/settings/SettingsForm.tsx` (major rewrite)
- `src/components/settings/AvatarUpload.tsx` (new)
- `src/components/settings/HybridInterestsSelector.tsx` (new, replaces InterestsModal)
- `src/components/settings/ChangePasswordModal.tsx` (new)
- `src/app/api/settings/avatar/route.ts` (new)
- `src/app/dashboard/settings/page.tsx` (update props)
- `src/types/database.ts` (Publisher interface)

---

### Phase 3: Preferences Tab

**Goal**: Notification toggles persist. Default lens/format selectable and consumed by wizard.

**Tasks:**

1. **Fetch preferences on page load** in `settings/page.tsx`:
   - Query `user_preferences` table for current user
   - If no row: pass `null` → SettingsForm uses defaults
   - Pass as new `preferences: UserPreferences | null` prop

2. **Auto-save preference toggles** with debounce:
   - 500ms debounce using `useRef` timer pattern (per learnings from `docs/solutions/ui-bugs/`)
   - UPSERT to `user_preferences` (handles both insert and update)
   - Visual feedback: subtle checkmark animation on save, error toast on failure

3. **Default House Lens dropdown**:
   - Fetch user's lenses in `settings/page.tsx` (already available in some routes)
   - Filter with `isLensUsable()` (same filter as wizard Step 2)
   - Empty state: "Create your first House Lens to set a default" with link to `/dashboard/lens/create`
   - On change: save `default_lens_id` to `publishers` table

4. **Default Content Format dropdown**:
   - Fetch active `format_specs` in `settings/page.tsx`
   - Dropdown lists format names
   - On change: save `default_format` (text) to `publishers` table

5. **Wire wizard pre-selection**:
   - In `create/page.tsx`: fetch publisher's `default_lens_id` and `default_format`
   - Pass `preselectedLens` prop (already exists) with the default lens data
   - Add `preselectedFormat` prop to `ContentWizard` (new)
   - In `Step3SelectFormat.tsx`: accept `preselectedFormatId` and set as initial `selectedFormatId`
   - Default to `null` when no preference set (no pre-selection)

6. **Wire NotificationBell into DashboardHeader**:
   - Remove inline `<Button variant="ghost">` bell icon (lines 91-99 of DashboardHeader.tsx)
   - Import and render `<NotificationBell />` component
   - The component already handles polling, unread count, dropdown, mark-as-read

7. **Add helper text under Email Notifications toggle**: "Email delivery coming soon — in-app notifications are active now"

**Files touched:**
- `src/components/settings/SettingsForm.tsx` (preferences section rewrite)
- `src/app/dashboard/settings/page.tsx` (fetch preferences, lenses, format_specs)
- `src/components/dashboard/DashboardHeader.tsx` (NotificationBell swap)
- `src/components/wizard/ContentWizard.tsx` (add preselectedFormat prop)
- `src/components/wizard/Step3SelectFormat.tsx` (accept preselectedFormatId)
- `src/app/dashboard/create/page.tsx` (fetch and pass defaults)

---

### Phase 4: Integrations Tab

**Goal**: 6 social platforms with placeholder OAuth. Figma/n8n/hero removed.

**Tasks:**

1. **Replace hardcoded integrations array** with 6 social platforms:
   - Facebook, X (Twitter), LinkedIn, Instagram, YouTube, TikTok
   - Each with SVG icon (use lucide-react icons where available: `Facebook`, `Twitter`, `Linkedin`, `Instagram`, `Youtube`; custom SVG for TikTok)

2. **Fetch connection status** from `social_connections` table on page load

3. **Build placeholder connection modal** — `/src/components/settings/SocialConnectModal.tsx`:
   - Shows platform icon and name
   - Message: "Connect your [Platform] account to publish content directly. This integration is coming soon — we'll notify you when it's available."
   - Close button
   - Branded accent color per platform

4. **Remove** "Automated Content Plan" hero banner from Integrations tab

5. **Card layout**: 2-column grid on desktop, single column on mobile. Each card: icon, platform name, status badge (Connected/Not connected), Connect button.

**Files touched:**
- `src/components/settings/SettingsForm.tsx` (integrations section rewrite)
- `src/components/settings/SocialConnectModal.tsx` (new)
- `src/app/dashboard/settings/page.tsx` (fetch social_connections)

---

### Phase 5: Billing Tab

**Goal**: Credit balance visible. Transaction/usage history tables. Placeholder purchase flow.

**Tasks:**

1. **Build Billing tab section** in SettingsForm (or extract to `/src/components/settings/BillingTab.tsx` if large):

2. **Credit Balance hero**:
   - Large number display with Zap icon
   - "Buy 10 Credits — $10" CTA button
   - Button shows toast: "Stripe payment integration coming soon"

3. **Payment Methods section**:
   - Empty state card: "No payment method on file"
   - "Add Card" button → coming soon toast

4. **Transaction History table**:
   - Columns: Date, Description, Amount (+/-), Balance After, Status
   - Client-side fetch from `credit_transactions` (paginated, 20 per page)
   - Empty state: "No transactions yet. Your purchase history will appear here."

5. **Usage History table**:
   - Filtered view: `credit_transactions WHERE type = 'deduction'`
   - Columns: Date, Content Type, Article Title (JOIN runs), Credits Used
   - Empty state: "No usage yet. Credits used for content generation will appear here."

6. **Invoices section**:
   - "No invoices yet" placeholder with PDF icon
   - Text: "Invoices will be available here once Stripe billing is connected."

7. **Credits API route** — `/src/app/api/credits/route.ts`:
   - GET: Return current balance from `credits` table (or initialize with 50 if no row)
   - Auth guard + error sanitization

8. **Credit transactions API route** — `/src/app/api/credits/transactions/route.ts`:
   - GET: Return paginated transactions, supports `?type=deduction` filter and `?page=1&limit=20`

**Files touched:**
- `src/components/settings/BillingTab.tsx` (new)
- `src/components/settings/SettingsForm.tsx` (add Billing tab)
- `src/app/api/credits/route.ts` (new)
- `src/app/api/credits/transactions/route.ts` (new)

---

### Phase 6: Cross-cutting

**Goal**: Sidebar, URL tabs, dynamic header, accessibility.

**Tasks:**

1. **Add Automations to sidebar** in `DashboardNav.tsx`:
   ```typescript
   { label: 'Automations', href: '/dashboard/automations', icon: Wand2 }
   ```
   Add after Templates (6th item). Update CLAUDE.md sidebar rule.

2. **URL-driven tab selection**:
   - Read `?tab=` search param in SettingsForm
   - Set as `defaultValue` on Tabs component
   - Update URL on tab change via `router.replace` (no history entry)
   - Header credits link: navigate to `/dashboard/settings?tab=billing`

3. **Dynamic header credits**:
   - In `DashboardHeader.tsx`: fetch credits balance (or receive as prop from layout)
   - Replace hardcoded `50` with actual value
   - Show "—" on loading, actual number when loaded

4. **Accessibility**:
   - Add `role="alert"` and `aria-live="polite"` to success/error message banners
   - Ensure all form fields have proper `<Label>` associations
   - Verify interest chip keyboard navigation (Enter/Space to toggle)

5. **Update CLAUDE.md**:
   - Sidebar nav: Update from "Exactly 5 items" to "Exactly 6 items (Dashboard, Create, Library, House Lens, Templates, Automations)"
   - Add Settings page notes to Key File Paths section

**Files touched:**
- `src/components/dashboard/DashboardNav.tsx` (add nav item)
- `src/components/settings/SettingsForm.tsx` (URL tab sync)
- `src/components/dashboard/DashboardHeader.tsx` (dynamic credits)
- `src/app/dashboard/layout.tsx` (potentially pass credits to header)
- `CLAUDE.md` (update conventions)

---

## Alternative Approaches Considered

| Approach | Why Rejected |
|----------|-------------|
| **Separate `user_settings` JSONB table** for all preferences | Extra join for every settings fetch. JSONB harder to validate. Extending `publishers` + dedicated tables is cleaner. (see brainstorm) |
| **Multiple normalized tables** (profiles, preferences, connections, credits) | Over-engineered for current scale. 4 extra queries on settings load. (see brainstorm) |
| **Free-text only interests** | No guided discovery. Users don't know what to type. Hybrid gives structure + flexibility. (see brainstorm) |
| **Real Stripe integration now** | Premature. Get UX and data model right first. Stripe can be layered on without schema changes. (see brainstorm) |
| **Real OAuth for social platforms now** | Significantly more work (each platform has different OAuth flow). Schema + placeholder is the right v1. (see brainstorm) |

## ERD Diagram

```mermaid
erDiagram
    AUTH_USERS {
        uuid id PK
        text email
        jsonb user_metadata
    }

    PUBLISHERS {
        uuid id PK
        text publisher_id
        text name
        text display_name
        text bio
        text phone
        text timezone
        text avatar_url
        int avatar_color_index
        uuid default_lens_id FK
        text default_format
        jsonb interests
        timestamptz created_at
        timestamptz updated_at
    }

    USER_PREFERENCES {
        uuid id PK
        uuid publisher_id FK
        bool email_notifications
        bool content_alerts
        bool weekly_digest
        text automation_rule
        timestamptz created_at
        timestamptz updated_at
    }

    SOCIAL_CONNECTIONS {
        uuid id PK
        uuid publisher_id FK
        text platform
        bool connected
        text access_token
        text refresh_token
        text platform_user_id
        text platform_username
        timestamptz connected_at
        timestamptz expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    CREDITS {
        uuid id PK
        uuid publisher_id FK
        int balance
        timestamptz created_at
        timestamptz updated_at
    }

    CREDIT_TRANSACTIONS {
        uuid id PK
        uuid publisher_id FK
        text type
        int amount
        text description
        uuid related_run_id FK
        text stripe_payment_id
        int balance_after
        timestamptz created_at
    }

    LENSES {
        uuid id PK
        uuid publisher_id FK
        text name
        jsonb json_payload
    }

    RUNS {
        uuid id PK
        uuid publisher_id FK
        text format
    }

    AUTH_USERS ||--|| PUBLISHERS : "id = id"
    AUTH_USERS ||--o| USER_PREFERENCES : "id = publisher_id"
    AUTH_USERS ||--o{ SOCIAL_CONNECTIONS : "id = publisher_id"
    AUTH_USERS ||--o| CREDITS : "id = publisher_id"
    AUTH_USERS ||--o{ CREDIT_TRANSACTIONS : "id = publisher_id"
    PUBLISHERS ||--o| LENSES : "default_lens_id = id"
    CREDIT_TRANSACTIONS ||--o| RUNS : "related_run_id = id"
```

## Sources & References

### Origin

- **Brainstorm document:** [docs/brainstorms/2026-02-21-settings-command-center-brainstorm.md](docs/brainstorms/2026-02-21-settings-command-center-brainstorm.md) — Key decisions carried forward: hybrid interests, extend publishers table + separate tables, schema + UI now / Stripe later, 6th sidebar item for Automations.

### Internal References

- Current SettingsForm: `src/components/settings/SettingsForm.tsx`
- Current InterestsModal: `src/components/settings/InterestsModal.tsx`
- Settings page server component: `src/app/dashboard/settings/page.tsx`
- NotificationBell component: `src/components/notifications/NotificationBell.tsx`
- DashboardHeader: `src/components/dashboard/DashboardHeader.tsx`
- DashboardNav sidebar: `src/components/dashboard/DashboardNav.tsx`
- Brand-kit avatar upload pattern: `src/app/api/brand-kit/avatar/route.ts`
- Wizard ContentWizard: `src/components/wizard/ContentWizard.tsx`
- Wizard Step2SelectLens: `src/components/wizard/Step2SelectLens.tsx`
- Wizard Step3SelectFormat: `src/components/wizard/Step3SelectFormat.tsx`
- Create page: `src/app/dashboard/create/page.tsx`
- TypeScript types: `src/types/database.ts`
- Security patterns: `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`
- UX patterns: `docs/solutions/ui-bugs/house-lens-creation-ux-interactive-feedback.md`

### Related Work

- Notification system migration: `src/lib/supabase/migrations/2026-02-12-automation-execution.sql`
- Notification API routes: `src/app/api/notifications/`
