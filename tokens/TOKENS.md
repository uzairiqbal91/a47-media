# A47 tokens

<!-- GENERATED from tokens/a47.tokens.json by scripts/tokens/build-tokens.ts — the token table.
   Do not edit: change the JSON and run `npm run tokens:build`. `npm run tokens:check` fails on a hand edit. -->

One record: `tokens/a47.tokens.json`. Values follow design system D1–D10 (Fish, 20 Oct 2026). Fish approves every value; Haris reviews the PR.

## Base colours

| Token | Value | CSS | Use |
| --- | --- | --- | --- |
| `white` | `#FFFFFF` | `--color-white` |  |
| `paper` | `#F7F8F9` | `--color-paper` | Page background, light text on the charcoal stage. |
| `field` | `#EEF0F2` | `--color-field` | Fields, neutral panels. |
| `rule` | `#E2E5E9` | `--color-rule` | Default border. |
| `rule-strong` | `#CDD1D6` | `--color-rule-strong` | Outline buttons and stronger rules on the site pages. |
| `control` | `#8C9198` | `--color-control` | Control border: 3:1 on white (WCAG 1.4.11). |
| `soft` | `#8A8F96` | `--color-soft` | Site placeholders only. |
| `placeholder` | `#696D72` | `--color-placeholder` | Product placeholder text: 4.56:1 on the field. |
| `muted` | `#5F6368` | `--color-muted` | Secondary text, 5.9:1 on paper. |
| `charcoal` | `#242424` | `--color-charcoal` | Ink, and the stage (D3). |
| `charcoal-deep` | `#1C1C1C` | `--color-charcoal-deep` | Site dark bands and the footer ground. |
| `charcoal-raised` | `#141414` | `--color-charcoal-raised` | Blocks and cards on the stage. |
| `black` | `#000000` | `--color-black` |  |
| `rust` | `#973126` | `--color-rust` | The one accent (brand book Rust). |
| `rust-light` | `#D9735F` | `--color-rust-light` | Rust for text and accents on charcoal: 4.85:1. |
| `rust-pale` | `#EFA996` | `--color-rust-pale` | Power Studio port names on charcoal: 8:1. |
| `slate` | `#5C6670` | `--color-slate` | Brightest point of the stage mesh. |
| `sky` | `#A8C0CA` | `--color-sky` | Power Studio text port. |
| `yellow` | `#FFE8A3` | `--color-yellow` | Power Studio image port (brand book Yellow). |
| `error` | `#B42318` | `--color-error` | D7 error on light surfaces. |
| `error-light` | `#F97066` | `--color-error-light` | D7 error on the charcoal stage. |
| `success` | `#067647` | `--color-success` | D7 success on light surfaces. |
| `success-light` | `#47CD89` | `--color-success-light` | D7 success on the charcoal stage. |
| `warning` | `#B54708` | `--color-warning` | D7 warning on light surfaces. |
| `warning-light` | `#FDB022` | `--color-warning-light` | D7 warning on the charcoal stage. |
| `chart-1` | `#2A78D6` | `--color-chart-1` | Chart category, blue (Fish, 28 Oct). Charts only, never UI or status. |
| `chart-2` | `#EDA100` | `--color-chart-2` | Chart category, gold (Fish, 28 Oct). Charts only, never UI or status. |
| `chart-3` | `#1BAF7A` | `--color-chart-3` | Chart category, aqua (Fish, 28 Oct). Charts only, never UI or status. |
| `chart-4` | `#6250D6` | `--color-chart-4` | Chart category, violet (Fish, 28 Oct). Charts only, never UI or status. |
| `chart-5` | `#D55181` | `--color-chart-5` | Chart category, magenta (Fish, 28 Oct). Charts only, never UI or status. |
| `chart-6` | `#0E8FA3` | `--color-chart-6` | Chart category, teal (Fish, 28 Oct). Charts only, never UI or status. |
| `chart-other` | `#B8BDC3` | `--color-chart-other` | Chart category, grey for Other (Fish, 28 Oct). Charts only, never UI or status. |

## Semantic (`.theme-product`, `.theme-site`, `.theme-creator`)

| Token | Value | CSS | Figma |
| --- | --- | --- | --- |
| `surface.background` | `#F7F8F9` | `--background` | `surface/background` |
| `surface.panel` | `#FFFFFF` | `--card` | `surface/panel` |
| `surface.popover` | `#FFFFFF` | `--popover` |  |
| `surface.field` | `#EEF0F2` | `--muted` | `surface/field` |
| `surface.input` | `#F7F8F9` | `--input-background` |  |
| `surface.stage` | `#242424` | `--stage` | `surface/stage` |
| `surface.stage-deep` | `#242424` | `--stage-deep` | `surface/stage-deep` |
| `surface.stage-mesh` | `#5C6670` | `--stage-mesh` | `surface/stage-mesh` |
| `surface.stage-raised` | `#141414` | `--stage-card` | `surface/stage-raised` |
| `surface.stage-control` | `#F7F8F9` @ 14% | `--stage-control` | `surface/stage-control` |
| `surface.overlay` | `#000000` @ 60% | `--overlay` | `surface/overlay` |
| `text.primary` | `#242424` | `--foreground` | `text/primary` |
| `text.on-panel` | `#242424` | `--card-foreground` |  |
| `text.on-popover` | `#242424` | `--popover-foreground` |  |
| `text.muted` | `#5F6368` | `--muted-foreground` | `text/muted` |
| `text.placeholder` | `#696D72` | `--placeholder` | `text/placeholder` |
| `text.on-stage` | `#F7F8F9` | `--stage-foreground` | `text/on-stage` |
| `text.on-stage-muted` | `#F7F8F9` @ 72% | `--stage-muted` | `text/on-stage-muted` |
| `text.on-action` | `#FFFFFF` | `--primary-foreground` | `text/on-action` |
| `text.on-secondary` | `#FFFFFF` | `--secondary-foreground` |  |
| `text.on-wash` | `#973126` | `--accent-foreground` |  |
| `text.on-destructive` | `#FFFFFF` | `--destructive-foreground` |  |
| `border.default` | `#E2E5E9` | `--border` | `border/default` |
| `border.control` | `#8C9198` | `--input` | `border/control` |
| `border.on-stage` | `#F7F8F9` @ 8% | `--stage-border` | `border/on-stage` |
| `border.on-stage-control` | `#F7F8F9` @ 40% | `--stage-input` | `border/on-stage-control` |
| `action.primary` | `#973126` | `--primary-dark` | `action/primary` |
| `action.primary-hover` | `#242424` | `--secondary` | `action/primary-hover` |
| `accent.brand` | `#973126` | `--primary` | `accent/brand` |
| `accent.wash` | `#973126` @ 8% | `--accent` | `accent/wash` |
| `accent.on-stage` | `#D9735F` | `--stage-accent` | `accent/on-stage` |
| `focus.ring` | `#973126` | `--ring` | `focus/ring` |
| `status.destructive` | `#B42318` | `--destructive` | `status/destructive` |
| `status.destructive-on-stage` | `#F97066` | `--stage-destructive` | `status/destructive-on-stage` |
| `status.success` | `#067647` | `--success` | `status/success` |
| `status.success-on-stage` | `#47CD89` | `--stage-success` | `status/success-on-stage` |
| `status.warning` | `#B54708` | `--warning` | `status/warning` |
| `status.warning-on-stage` | `#FDB022` | `--stage-warning` | `status/warning-on-stage` |
| `chart.1` | `#2A78D6` | `--chart-1` | `chart/1` |
| `chart.2` | `#EDA100` | `--chart-2` | `chart/2` |
| `chart.3` | `#1BAF7A` | `--chart-3` | `chart/3` |
| `chart.4` | `#6250D6` | `--chart-4` | `chart/4` |
| `chart.5` | `#D55181` | `--chart-5` | `chart/5` |
| `chart.6` | `#0E8FA3` | `--chart-6` | `chart/6` |
| `chart.other` | `#B8BDC3` | `--chart-other` | `chart/other` |
| `port.text` | `#A8C0CA` | `--port-text` | `port/text` |
| `port.image` | `#FFE8A3` | `--port-image` | `port/image` |
| `port.video` | `#D9735F` | `--port-video` | `port/video` |
| `port.video-text` | `#EFA996` | `--port-video-text` | `port/video-text` |
| `sidebar.background` | → `surface.panel` | `--sidebar-background` | `sidebar/background` |
| `sidebar.foreground` | → `text.muted` | `--sidebar-foreground` | `sidebar/foreground` |
| `sidebar.primary` | → `accent.brand` | `--sidebar-primary` | `sidebar/primary` |
| `sidebar.accent` | → `surface.field` | `--sidebar-accent` | `sidebar/accent` |
| `sidebar.border` | → `border.default` | `--sidebar-border` | `sidebar/border` |
| `sidebar.ring` | → `focus.ring` | `--sidebar-ring` |  |
| `opacity.node-border` | `0.18` | `--node-border-alpha` | `opacity/node-border` |
| `radius.card` | `8px` | `--radius` | `radius/card` |
| `radius.control` | `8px` | `--radius-control` | `radius/control` |
| `radius.pill` | `999px` | `--radius-pill` | `radius/pill` |
| `font.heading` | `var(--font-fraunces), Georgia, "Times New Roman", serif` | `--font-heading` | `font/heading` |
| `font-features.heading` | `normal` | `--font-heading-features` |  |

## Motion, shadow, space

| Token | Value | CSS |
| --- | --- | --- |
| `shadow.overlay` | `0 24px 64px 0 rgb(0 0 0 / 0.45)` | `--shadow-overlay` |
| `motion.duration.fast` | `120ms` | `--motion-fast` |
| `motion.duration.base` | `200ms` | `--motion-base` |
| `motion.duration.slow` | `320ms` | `--motion-slow` |
| `motion.ease.out` | `cubic-bezier(0.23, 1, 0.32, 1)` | `--ease-out` |
| `motion.ease.in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` | `--ease-in-out` |
| `space.4` | `4px` | `--space-4` |
| `space.8` | `8px` | `--space-8` |
| `space.12` | `12px` | `--space-12` |
| `space.16` | `16px` | `--space-16` |
| `space.24` | `24px` | `--space-24` |
| `space.32` | `32px` | `--space-32` |
| `space.48` | `48px` | `--space-48` |
| `space.64` | `64px` | `--space-64` |

## Text styles

| Class | Style | Note |
| --- | --- | --- |
| `.type-display-lg` | Fraunces 400 · 52/58 · -0.015em |  |
| `.type-heading-lg` | Fraunces 400 · 40/46 · -0.01em |  |
| `.type-heading-md` | Fraunces 400 · 30/36 · -0.01em |  |
| `.type-heading-sm` | Fraunces 400 · 24/30 · -0.005em |  |
| `.type-title-lg` | Inter 600 · 18/24 · -0.005em |  |
| `.type-title-md` | Inter 600 · 15/20 · -0.002em |  |
| `.type-body-lg` | Inter 400 · 17/26 |  |
| `.type-body-md` | Inter 400 · 15/22 |  |
| `.type-body-sm` | Inter 400 · 14/20 |  |
| `.type-body-xs` | Inter 400 · 12/18 | Small paragraphs (12/18): multi-line text at 11 to 13 px, such as chat bubbles, Today reasons and brand notes. Fish, 26 Oct (ENG-1697). |
| `.type-label-md` | Inter 500 · 14/20 |  |
| `.type-label-sm` | Inter 500 · 13/16 |  |
| `.type-nav-md` | Inter 500 · 16/20 · -0.002em |  |
| `.type-caption` | Inter 400 · 12/16 |  |
| `.type-micro` | Inter 500 · 11/14 | D6: badges, chips, meta (11/14). Weight 500 is a proposal for Fish. |
| `.type-eyebrow` | Inter 600 · 13/16 · 0.08em · uppercase |  |
| `.type-tab` | Inter 600 · 13/16 · 0.06em · uppercase |  |
