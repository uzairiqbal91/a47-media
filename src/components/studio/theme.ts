/**
 * Studio's look (ENG-721), as class fragments so every surface reads the same. ENG-1486: the
 * fragments read the A47 tokens instead of the warm-paper hex, so the Studio follows the shell it
 * sits in. ENG-1663: every clickable is a `Button`, every size a `type-*` style (D6), every status
 * colour a D7 token. Media that has not loaded sits on one grey wash, like every loading tile in the
 * app (Fish, 26 Oct: the six warm-paper tints are gone).
 */
export const ui = {
  ink: 'text-foreground',
  muted: 'text-muted-foreground',
  faint: 'text-muted-foreground/70',
  rust: 'text-primary',
  /** D7 warning: a job rendering, a prompt that no longer matches, a line that is full. */
  warning: 'text-warning',
  card: 'bg-card border border-border',
  cardActive: 'bg-accent border border-primary',
  line: 'border-border',
  chip: 'inline-flex items-center rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground',
  label: 'type-micro uppercase text-muted-foreground',
  segment: 'flex gap-1 rounded-lg bg-card p-1',
  /** One option in a segment track, on `<Button kind="ghost">`. The track stays 12 px, as signed. */
  segmentOn: 'h-auto rounded-md bg-muted px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted hover-fine:bg-muted',
  segmentOff: 'h-auto rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover-fine:bg-transparent',
  /**
   * Studio's sizes inside a `Button` kind. The kind brings colour, focus ring, press and hover; these
   * keep the 36 px buttons the Studio was signed with (the kind alone draws them at 40–44 px).
   */
  fit: 'h-9 px-3.5 type-label-sm [&_svg]:size-4',
  fitSm: 'h-8 px-3 text-xs font-medium [&_svg]:size-3.5',
  fitIcon: 'size-9 [&_svg]:size-4',
  /**
   * A `Button` with no kind that is not drawn as a button: a card, a thumbnail, an inline link. It keeps
   * the focus ring and the disabled state, and drops the base's centring, nowrap and 14 px medium text.
   */
  bare: 'h-auto justify-start gap-0 whitespace-normal rounded-none p-0 text-left font-normal',
  /** Download links and the model `<select>`, drawn like the secondary button. */
  button: 'inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 type-label-sm text-foreground hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed',
  buttonInk: 'inline-flex items-center justify-center gap-2 rounded-lg bg-foreground px-3.5 py-2 type-label-sm text-background hover:bg-foreground/90',
  /** Behind media that has not loaded, and the progress tile. */
  placeholder: 'bg-muted',
  /** In-tool titles are Inter (D5); only the page title, the top bar's "Studio", is Fraunces. */
  display: 'font-sans',
}
