# Settings Page "Command Center" Redesign

**Date**: February 21, 2026
**Status**: Brainstorm
**Scope**: Profile, Preferences, Integrations, Billing tabs + sidebar addition

---

## What We're Building

A fully functional Settings page that serves as the user's command center — where all profile data persists to the database, notification preferences are wired to the existing notification system, and social media integrations are scaffolded for future OAuth connections. Currently, the settings page is ~70% cosmetic (phone, timezone, preferences, integrations all non-functional).

### Profile Tab Overhaul
- **Fix persistence gaps**: Add `phone`, `timezone`, `avatar_url`, `avatar_color_index` columns to the `publishers` table. Wire the save handler to persist all fields.
- **Profile photo upload**: Allow users to upload a profile photo via Supabase Storage. Fall back to colored initials avatar when no photo exists. Persist the avatar color choice so it doesn't reset on reload.
- **Fix Change Password**: Wire the existing `handleChangePassword` function to the "Change Password" button's onClick handler (code exists, just not connected).
- **Hybrid interests system**: Replace the 120+ hardcoded interest modal with:
  - ~15-20 preset NYT-style news category chips (Politics, Business, Technology, Science, Health, Sports, Arts, World, Climate, Opinion, Lifestyle, Education, Real Estate, Food, Travel, etc.)
  - A free-text input below where users can type custom interests (e.g., "Cryptocurrency", "Formula 1", "Artificial Intelligence")
  - Both stored together in the existing `interests` JSONB column
- **Fix Publisher TypeScript interface**: Update the `Publisher` type in `database.ts` to match actual DB columns (add `name`, `bio`, `interests`, `publisher_id`, `phone`, `timezone`, `avatar_url`, `avatar_color_index`). Remove `publisher: any` workaround.

### Preferences Tab — Make Functional
- **Notification toggles**: Create `user_preferences` table to persist Email Notifications, Content Alerts, Weekly Digest, and Automation Rules settings.
- **Default House Lens**: Dropdown to select a default lens that auto-populates in the wizard's Step 2. References existing `lenses` table.
- **Default Content Format**: Dropdown to select preferred default format (Carousel 5, Carousel 7, Carousel 10, Quote Card, Single-page, Short Audio) so the wizard pre-selects it.
- **Wire NotificationBell**: Replace the static bell icon in `DashboardHeader` with the existing `NotificationBell` component that already has polling, unread counts, and mark-as-read functionality.

### Integrations Tab — Social Media Focus
- **Remove**: Figma card, n8n card, and "Automated Content Plan" hero banner.
- **Add 6 social platforms**: Facebook, X (Twitter), LinkedIn, Instagram, YouTube, TikTok.
- **Create `social_connections` table**: Schema ready for OAuth tokens, connected status, platform-specific metadata.
- **Placeholder OAuth flow**: "Connect" buttons open a modal explaining "OAuth integration coming soon" with the platform's branding. The DB table and UI are ready so real OAuth can be plugged in later.

### Billing Tab (New) — Credit System + Stripe Scaffold
Build the UI and database schema for a credit-based billing system. Stripe payment integration deferred to a separate phase.

**Sections:**
1. **Credit Balance** (hero) — Large display of current balance (matches header "50 credits" indicator). Prominent "Buy Credits" CTA.
2. **Buy Credits** — Purchase 10 credits for $10. UI for the purchase flow (Stripe Checkout will be wired later). For now, show the pricing and a button that explains Stripe integration is coming.
3. **Payment Methods** — Card management section (placeholder for Stripe Customer Portal). Show "No payment method added" state with "Add Card" button.
4. **Transaction History** — Table of credit purchases: date, amount, credits added, status, receipt link. Empty state for now.
5. **Usage History** — Table of credit deductions: date, content type, article title, credits used. Can pull from existing `runs` table data.
6. **Invoices** — List of Stripe-generated invoices (placeholder). Download as PDF when Stripe is connected.

**Database:** Create `credits` table for balance tracking and `credit_transactions` table for purchase/deduction history.

### Sidebar — Add Automations
- Add "Automations" as the 6th sidebar nav item, linking to existing `/dashboard/automations` page.
- Update CLAUDE.md sidebar constraint from "Exactly 5 items" to 6.

---

## Why This Approach

**Extend `publishers` table + separate tables for preferences and social connections (Approach A)**:
- Profile data (phone, timezone, avatar) belongs with the user record — no extra joins needed.
- Notification preferences are a distinct concern from identity, warranting their own `user_preferences` table.
- Social connections are inherently multi-row (one per platform), requiring a separate `social_connections` table.
- This matches the existing pattern where `publishers` is the single source of truth for user identity.

**Hybrid interests over pure free-text or pure preset**:
- Preset categories give users a starting point and ensure consistent taxonomy for potential future filtering/matching.
- Free-text lets power users add niche interests (Cryptocurrency, Formula 1) that preset lists can never fully cover.
- Both store in the same `interests` JSONB array — no schema change needed.

---

## Key Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Interest system | Hybrid (preset chips + free-text) | Best of both — guided discovery + flexibility |
| DB architecture | Extend `publishers` + new `user_preferences` + new `social_connections` | Profile data stays together, concerns separated |
| Social media integrations | DB table now, placeholder OAuth UI | Schema-ready for real OAuth without blocking current work |
| Avatar | Photo upload + persistent color initials fallback | Professional profiles need photos; color fallback keeps it fun |
| Sidebar Automations | 6th nav item linking to existing page | Automations page already exists, just needs discoverability |
| Notification bell | Wire existing `NotificationBell` component | Component is fully built but disconnected from header |
| Default lens/format | On Preferences tab | Reduces wizard friction for repeat users |
| Billing tab | Schema + UI now, Stripe later | Get the UX and data model right before wiring payments |
| Credit model | 10 credits for $10, 1 credit per generation, no expiry | Simple, transparent pricing |
| Auto-refill | Deferred | Good feature, not needed for initial launch |
| Usage/Analytics tab | Deferred | Good idea, not priority — noted for future |

---

## Database Changes Required

### Alter `publishers` table
```
phone TEXT
timezone TEXT DEFAULT 'America/Los_Angeles'
avatar_url TEXT
avatar_color_index INTEGER DEFAULT 0
default_lens_id UUID REFERENCES lenses(id)
default_format TEXT
```

### New `user_preferences` table
```
id UUID PRIMARY KEY DEFAULT gen_random_uuid()
publisher_id UUID REFERENCES auth.users(id) UNIQUE
email_notifications BOOLEAN DEFAULT true
content_alerts BOOLEAN DEFAULT true
weekly_digest BOOLEAN DEFAULT false
automation_rule TEXT DEFAULT 'ask_everytime'
created_at TIMESTAMPTZ DEFAULT now()
updated_at TIMESTAMPTZ DEFAULT now()
```

### New `social_connections` table
```
id UUID PRIMARY KEY DEFAULT gen_random_uuid()
publisher_id UUID REFERENCES auth.users(id)
platform TEXT NOT NULL CHECK (platform IN ('facebook', 'x', 'linkedin', 'instagram', 'youtube', 'tiktok'))
connected BOOLEAN DEFAULT false
access_token TEXT  -- encrypted, for future OAuth
refresh_token TEXT -- encrypted, for future OAuth
platform_user_id TEXT
platform_username TEXT
connected_at TIMESTAMPTZ
expires_at TIMESTAMPTZ
created_at TIMESTAMPTZ DEFAULT now()
updated_at TIMESTAMPTZ DEFAULT now()
UNIQUE(publisher_id, platform)
```

### New `credits` table
```
id UUID PRIMARY KEY DEFAULT gen_random_uuid()
publisher_id UUID REFERENCES auth.users(id) UNIQUE
balance INTEGER NOT NULL DEFAULT 50  -- new users start with 50 free credits
created_at TIMESTAMPTZ DEFAULT now()
updated_at TIMESTAMPTZ DEFAULT now()
```

### New `credit_transactions` table
```
id UUID PRIMARY KEY DEFAULT gen_random_uuid()
publisher_id UUID REFERENCES auth.users(id)
type TEXT NOT NULL CHECK (type IN ('purchase', 'deduction', 'bonus', 'refund'))
amount INTEGER NOT NULL  -- positive for additions, negative for deductions
description TEXT  -- e.g., "Purchased 10 credits", "Generated Carousel 7 content"
related_run_id UUID REFERENCES runs(id)  -- for deductions
stripe_payment_id TEXT  -- for purchases, when Stripe is wired
balance_after INTEGER NOT NULL  -- snapshot of balance after this transaction
created_at TIMESTAMPTZ DEFAULT now()
```

### Storage
- New Supabase Storage bucket `avatars` for profile photos (or subfolder in existing bucket).
- RLS: users can only upload/read their own avatar.

---

## Open Questions

None — all key decisions resolved during brainstorm dialogue.

---

## Future Enhancements (Not In Scope)

- **Usage/Analytics tab**: Show generation stats, quota usage, activity history. Noted for future.
- **Real Stripe integration**: Wire Stripe Checkout, webhooks for credit allocation, Stripe Customer Portal for payment methods.
- **Auto-refill credits**: Auto-buy when balance drops below threshold. Requires saved Stripe payment method.
- **Bulk credit packs**: Discount tiers (e.g., 50 credits for $40, 100 for $70).
- **Real OAuth for social platforms**: Start with LinkedIn and X when ready. Schema supports it.
- **Google Sign-In**: OAuth button exists in login/signup but has no handler. Could wire up separately.
- **Email delivery for notifications**: Current notification system is in-app only. Email/webhook delivery would need a service like Resend or SendGrid.
- **Credit deduction enforcement**: Gate content generation on credit balance (reject if balance < 1).
- **Multiple GoTrueClient warning**: Singleton pattern for Supabase client (low priority cosmetic fix).
