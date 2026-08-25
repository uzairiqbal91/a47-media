# Design-System Migration — Verification Notes (U5)

*Created: 2026-05-20 · Phase 1 foundation migration (plan `2026-05-20-001-feat-master-design-system-website-revamp-plan.md`)*

Findings from the visual-regression / verification pass (U5) over the U2–U4 token + font migration. Records what is verified analytically and what still needs a rendered review (Vercel preview / authed dashboard).

---

## 1. Grep gates — PASS

- `grep -rn 'Saira_Semi_Condensed\|--font-saira-sc' src tailwind.config.ts` → **0 UI hits** (Saira fully removed from the UI type system).
- Carousel `@font-face` faces intact: **7** (`Saira SemiCondensed Carousel` ×4 + `Montserrat Carousel` ×3) — the ComfyUI render-parity contract is untouched.
- Old brand HSL/hex (`353 100% 62%`, `240 44% 13%`, `#FF3C51`, `#12122E`) survive only in the **`.dark`** block of `globals.css` (intentionally left — light mode only).
- Editorial bg = `#F9FAFB` (was `#FBFAF7`).
- `tsc --noEmit` clean (exit 0).

## 2. Contrast — PASS (improved, no regression)

WCAG ratios computed for the new brand colors. The migration **improves** brand contrast because the new coral (`#ED2740`) is darker than the old (`#FF3C51`).

| Pairing | New value | Old value | AA threshold | Result |
|---|---|---|---|---|
| White on coral button (`#ED2740`) | **4.23:1** | 3.49:1 (`#FF3C51`) | 3:1 large / 4.5:1 normal | Passes for large/bold (north-star CTA is `text-lg` bold). 14px non-bold labels on coral are borderline (4.23 < 4.5) — keep button labels ≥16px or bold. |
| Coral text on white (`#ED2740`) | **4.23:1** | 3.49:1 | 4.5:1 normal | Small coral text (<16px regular) still needs the documented mitigation (≥16px bold / ≥18px regular, or use `--destructive` `#DA1241`). **Now less severe than before.** |
| Coral focus ring vs white | **4.23:1** | — | 3:1 (non-text) | Passes (≥3px ring). |
| White on navy (`#1A1D34`) | **16.5:1** | ~17:1 (`#12122E`) | 4.5:1 | Passes (AAA). |

**Net:** no new contrast regressions; the pre-existing "coral on white needs ≥16px bold" caveat (DESIGN.md §3.3) is carried forward and is now milder. Destructive (`#DA1241`) now sits ~4° in hue from coral (`#ED2740`) — distinguishable by lightness; keep them non-adjacent without labels (DESIGN.md §3.1 note).

## 3. Hardcoded brand-color literals — §3a + §3b SWEPT; §3c left

The plan's blast-radius mitigation was "token-level repoint (no per-file edits)," based on the belief that brand colors lived only in tokens. Discovery found **~22 files** with hardcoded coral/navy literals that the token migration does **not** reach. U2 (token repoint) plus the §3a/§3b sweep below cover the active product brand values; the generation/parity values (§3c) are intentionally left.

### 3a. UI chrome shadow tints — `rgba(255,60,81,…)` (old coral) — 8 files — ✅ SWEPT
`src/components/ui/button.tsx`, `src/components/auth/AuthLayout.tsx`, `src/app/auth/{login,sign-up,forgot-password,reset-password}/page.tsx`, `src/components/settings/ProfileTab.tsx`, `src/components/ai-videos/VideoGeneratorForm.tsx`.
→ Replaced `255,60,81` → `237,39,64` (new coral). Matches master doc §6.2 button shadow.

### 3b. UI / data-viz hex — `#FF3C51` / `#12122E` rendered in the dashboard — ✅ SWEPT
`src/components/library/LibraryAnalytics.tsx` (recharts series), `src/app/dashboard/lens/page.tsx` (`ICON_COLORS`), `src/components/wizard/Step2SelectLens.tsx` (`ICON_COLORS`), `src/components/lens/LensSummaryCard.tsx` + `src/components/wizard/right-panels/LensDetailView.tsx` (`iconColor` default), `src/components/settings/BillingTab.tsx` (chart color array), `src/components/settings/ProfileTab.tsx` (avatar palette), `src/components/wizard/right-panels/FormatPreviewCard.tsx` (format icon colors).
→ Replaced `#FF3C51`→`#ED2740` / `#12122E`→`#1A1D34` (the documented data-viz palette, DESIGN.md §9). **Chart/icon colors are full-opacity — confirm in the rendered review (§4).**

### 3c. Generation / parity values — LEFT (out of scope, like the carousel fonts)
`src/lib/carousel/template-layers.ts` (carousel slide fill/default colors — render-parity, like the carousel fonts), `src/lib/ai/template-generation-prompt.ts`, `src/components/figma/generate-dialog/{types.ts,BrandPreviewStep.tsx}`, `src/app/api/social-post/generate-template/route.ts`, `src/app/api/figma/customize-template/route.ts`.
→ These bake brand color into **generated artifacts** (carousels, figma/social templates), not the dashboard skin. Treat like the carousel-font parity contract — a deliberate, separate decision; not part of the UI re-tokenization.

## 4. Visual-rendering review — PENDING (needs Vercel preview / authed dashboard)

Saira→Fraunces is a real metric change (Saira Semi Condensed is condensed/narrow; Fraunces is a wider serif — headings get wider and taller). This needs a rendered review with auth; the items below could not be verified analytically.

**Walk these for Fraunces overflow / clipping / leading fallout:**
- Heading-dense dashboard pages: `/dashboard`, `/dashboard/library`, `/dashboard/templates`, `/dashboard/video-templates`, `/dashboard/ai-videos`, `/dashboard/ai-images`, `/mission-control`.
- **Constrained `font-display` slots** (Fraunces is wider — watch for truncation/wrap): tabs, badges, breadcrumbs, sidebar nav labels, table column headers, dropdown triggers, wizard step titles (`WizardAccordion`), the `MissionControlDashboard` stat numbers (`text-3xl font-bold font-display`).
- **Stat blocks**: confirm `tabular-nums` alignment holds after the swap.
- **Legacy legal pages** `/privacy-policy`, `/terms-of-service` — `font-display` against the retained `--marketing-navy` (now `#1A1D34`), an untested combination.
- **Marketing pages** (`/`, `/customers`, `/company`): editorial bg `#FBFAF7`→`#F9FAFB` (subtle cool shift) renders correctly; Fraunces headlines unchanged (marketing already used Fraunces).

**Retune to apply if fallout is found:** lighter Fraunces weight (500–600, not 700), size caps on constrained slots, or per-slot leading adjustments (DESIGN.md §4.2 note).

---

## 5. `--marketing-*` token family — KEPT (staged removal, U6 audit)

The legacy `--marketing-*` color family is **not dead** — it has **48 class usages** across two legacy legal pages:
- `src/app/(marketing)/privacy-policy/page.tsx`
- `src/app/(marketing)/terms-of-service/page.tsx`

Per the plan's staged-cleanup rule, the family is **retained** (its values were migrated to the new brand colors in U2, so the legal pages render correctly). **Exit condition for removal:** migrate those two legal pages off `marketing-*` classes (to `editorial-*` tokens — they live under `(marketing)/` — or restructure as editorial pages), then drop the `--marketing-*` block from `globals.css` and the `marketing` color group from `tailwind.config.ts`. Defer until then (DESIGN.md §19 / plan "Deferred to Follow-Up Work").

## Sign-off

- [x] Grep gates, carousel intact, tsc clean — agent-verified.
- [x] Contrast — agent-verified analytically (improved, no regression).
- [x] Hardcoded-literal sweep (§3a shadows + §3b UI/data-viz hex) — done; §3c generation/parity left.
- [ ] Visual-rendering review (§4) — **needs Vercel preview / authed dashboard + human sign-off** before U6 doc deletion. Includes confirming the §3b chart/icon color changes look right.
