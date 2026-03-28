---
date: 2026-03-27
topic: settings-page-redesign
---

# Settings Page Redesign

## Problem Frame

The `/dashboard/settings` page is functional but visually inconsistent with the DESIGN.md design system. It's a 939-line monolithic component with no clear visual hierarchy, and tabs are ordered by feature group rather than user priority. Operators visit settings primarily to buy credits, so billing should be front and center.

## Requirements

- R1. **Reorder tabs by usage priority**: Billing → Preferences → Integrations → Profile
- R2. **Visual alignment with DESIGN.md**: All colors, typography, spacing, shadows, borders, and component patterns must follow the design system tokens
- R3. **Decompose SettingsForm.tsx**: Split the 939-line monolith into per-tab components (BillingTab, PreferencesTab, IntegrationsTab, ProfileTab) for maintainability
- R4. **Move password change to Profile tab**: Currently buried in Preferences — relocate to Profile as a "Security" section alongside name, email, avatar
- R5. **Keep interests under Profile**: Interests selector stays as personal identity, not a preference
- R6. **Preserve all existing functionality**: No features added or removed — this is a pure visual/structural redesign
- R7. **Use impeccable plugin for design quality**: Apply critique, polish, audit, and other impeccable skills to ensure the redesign meets a high visual bar

## Success Criteria

- Every visual element on the settings page uses DESIGN.md tokens (no ad-hoc colors, sizes, or spacing)
- Billing tab is the default/first tab seen by operators
- SettingsForm.tsx is replaced by focused per-tab components (each under ~250 lines)
- Password change lives under Profile
- All existing save/connect/purchase flows work identically
- Passes an impeccable audit at P1 or better (no P0 issues)

## Scope Boundaries

- No new features (no new tabs, no new settings, no new integrations)
- No backend/API changes — only frontend component restructuring and restyling
- No changes to OAuth callback pages (they're separate routes)
- No changes to the dashboard layout/sidebar — only the settings page content area
- Mobile responsiveness: maintain current mobile support, improve if trivial, but not a primary goal

## Key Decisions

- **Tabs over sidebar nav**: Tabs are familiar and work well for 4 sections. Reordering by priority is sufficient.
- **Billing as default tab**: Most frequent use case — operators should land on it immediately.
- **Password under Profile, not Preferences**: Password is account identity, not a workflow preference.
- **Component decomposition included**: Visual redesign is the right time to clean up the monolith, since we're touching every line anyway.

## Outstanding Questions

### Deferred to Planning
- [Affects R3][Technical] How should shared state (save handlers, toast notifications, loading states) be managed across the decomposed tab components?
- [Affects R2][Needs research] Which shadcn/ui components are already available in the project vs. need to be added for the redesign?

## Next Steps

→ `/ce:plan` for structured implementation planning
