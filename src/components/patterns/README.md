# patterns/

A47 pieces built from `ui/` bricks (design system Phase 3, Fish's call C6, 22 Oct): one implementation
each, used by every screen. `ui/` holds the shadcn-based bricks with their `kind` props; `patterns/`
holds what A47 composes from them.

| Piece | Call | Was |
|---|---|---|
| `MediaCard` | C2 · the one media card on the #1608 rules; `ui/card` stays plain | `creation/media-card.tsx` |
| `PanelShell` | C3 · the create-panel frame (432 wide, surface/panel, padding 24) | the `<section>` inside `shell/studio-shell.tsx` |
| `StudioHeader` | C5 · the stage header (tabs, count, sort, view toggle) + `StagePanel`, `StageGrid` | `creation/stage-header.tsx` |

Next in here: `PreviewFrame` (RecipeDialogFrame, C1 step two), `EmptyState`, `GenerateBar`.
