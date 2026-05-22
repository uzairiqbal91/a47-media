## Design Context

### Users
Internal A47 operators who run AI-powered content workflows — monitoring news, generating multi-format content (video, audio, text, graphics), and distributing across social platforms. They are power users who need efficiency, speed, and control. The interface should make them feel **in command of a sophisticated system** without being overwhelmed by it.

### Brand Personality
**Dynamic, intelligent, sleek.** A47 is an AI engine for enterprises — it should feel like a precision instrument, not a toy. The coral (#ED2740) brings energy and confidence; the navy (#1A1D34) grounds it with authority. Together they create a brand that's both bold and trustworthy.

### Aesthetic Direction
- **Visual tone**: Clean, modern, high-contrast. Generous whitespace with purposeful density where data demands it. Motion is subtle and functional — it communicates state, not decoration.
- **References**: Notion (organized workspace feel, flexible layouts), Figma (collaborative polish, excellent component design), Jasper AI (AI-forward product surfaces, sleek dark accents), Clay.com (modern SaaS with personality, strong typography).
- **Anti-references**: Generic SaaS (cookie-cutter blue dashboards, stock photos, bland layouts), Enterprise legacy (dense cluttered UIs, too many tabs, tiny text, grey everything).
- **Theme**: Light mode primary. Dark mode tokens exist in CSS but are not actively used.
- **North star**: The marketing homepage (`src/app/(marketing)/page.tsx`) sets the visual benchmark.

### Design Principles

1. **Clarity over cleverness** — Every element earns its space. No decorative flourishes, no glassmorphism, no gradients for their own sake. If it doesn't help the operator complete a task, remove it.

2. **Systematic, not ad-hoc** — Use semantic tokens (`bg-primary`, `text-muted-foreground`), not raw Tailwind colors. One type scale, one spacing grid, one shadow system. Consistency compounds into trust.

3. **Motion with purpose** — Animate to communicate: entrance reveals, hover feedback, state transitions. Never animate to impress. Respect `prefers-reduced-motion`. Default: `transition-all duration-300 ease-out`.

4. **AI-native confidence** — The platform generates content autonomously. The UI should reflect that confidence — clear status indicators, silent loading (skeletons, not spinners), and empty states that guide rather than apologize.

5. **Coral is the spark, navy is the anchor** — Primary coral (#ED2740) for CTAs and active states only. Navy (#1A1D34) for structural surfaces (sidebar, dark sections). Never scatter coral across the interface — it should draw the eye to exactly one thing per viewport.

### Technical Stack
- **Framework**: Next.js 16 + React 19 + TypeScript
- **Component library**: shadcn/ui (new-york variant) + Radix primitives
- **Styling**: Tailwind CSS with CSS variable tokens, class merging via `cn()` from `@/lib/utils`
- **Icons**: Lucide React exclusively
- **Fonts**: Fraunces (`font-display`) for headings, Inter (`font-sans`) for body/UI; kicker/eyebrow is Inter 600 uppercase. Saira/Montserrat retired from the UI (carousel `@font-face` faces preserved for render parity only)
- **Motion**: CSS transitions + tailwindcss-animate + GSAP (marketing) + Framer Motion (dashboard)
- **Charts**: Custom (chart color palette defined in DESIGN.md)
- **Toast**: Sonner (`position="bottom-right" richColors closeButton`)

### Design System Source of Truth
All visual specifications live in `DESIGN.md` at project root. When code conflicts with DESIGN.md, DESIGN.md wins.
