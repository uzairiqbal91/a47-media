'use client'

/**
 * The staff design-system catalogue (design system Phase 5, ENG-1715; D9: no Storybook).
 *
 * Every shared component in `src/components/ui/` in every kind and state, plus the tokens read from
 * `tokens/a47.tokens.json`. Served at `/internal/design-system` behind the staff gate in `layout.tsx`.
 * The page's own chrome uses the same kinds it shows, so the page passes `npm run check:design`.
 *
 * When a component gains a kind, add it to its section here in the same PR.
 */

import * as React from 'react'
import { ArrowLeft, ArrowRight, Heart, Plus, Settings, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button, type ButtonKind } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogLayoutPreview,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input, type FieldKind } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SearchField } from '@/components/ui/search-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { colourGroups, motion, radii, typeStyles } from './tokens'

const FIGMA_FILE = 'https://www.figma.com/design/EqAXCLtFdZJ3NY6hgVVzaI'
const LINEAR = 'https://linear.app/a47-media/issue'
const GITHUB_PR = 'https://github.com/A47-AI/a47-newsroom-platform-andre/pull'

/** `#2072` written as a PR number, built so the drift ratchet doesn't read it as a hex colour. */
const pr = (n: number) => `#${n}`

const figmaUrl = (node: string) => `${FIGMA_FILE}?node-id=${node.replace(':', '-')}`

/** The sections, in page order. The test checks each heading renders. */
export const CATALOGUE_SECTIONS = [
  { id: 'tokens', title: 'Tokens' },
  { id: 'button', title: 'Button' },
  { id: 'input', title: 'Input and Textarea' },
  { id: 'select', title: 'Select' },
  { id: 'tabs', title: 'Tabs' },
  { id: 'dialog', title: 'Dialog' },
  { id: 'search-field', title: 'SearchField' },
  { id: 'badge', title: 'Badge' },
  { id: 'tooltip', title: 'Tooltip' },
  { id: 'coming', title: 'Shipped, not drawn here yet' },
] as const

type SectionId = (typeof CATALOGUE_SECTIONS)[number]['id']

const PREVIEW_WIDTHS = [1440, 390] as const
type PreviewWidth = (typeof PREVIEW_WIDTHS)[number]

// ── Page ──────────────────────────────────────────────────────────────────────────────────────────

export function DesignSystemCatalogue() {
  const [width, setWidth] = React.useState<PreviewWidth>(1440)

  return (
    <TooltipProvider delayDuration={150}>
      <div className="min-h-dvh bg-background text-foreground">
        <header className="sticky top-0 z-40 border-b border-border bg-background">
          <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center justify-between gap-4 px-4 py-4 md:px-8">
            <div className="min-w-0">
              <h1 className="type-heading-sm">Design system</h1>
              <p className="type-body-sm text-muted-foreground">
                Every shared component in every kind and state. Staff only.
              </p>
            </div>
            <div role="group" aria-label="Preview width" className="flex items-center gap-2">
              <span className="type-label-sm text-muted-foreground">Width</span>
              {PREVIEW_WIDTHS.map((w) => (
                <Button
                  key={w}
                  kind={w === width ? 'secondary' : 'ghost'}
                  aria-pressed={w === width}
                  onClick={() => setWidth(w)}
                >
                  {w}
                </Button>
              ))}
            </div>
          </div>
          <nav aria-label="Sections" className="mx-auto max-w-screen-2xl overflow-x-auto px-4 pb-3 md:px-8">
            <ul className="flex gap-4 whitespace-nowrap">
              {CATALOGUE_SECTIONS.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="type-label-sm text-muted-foreground hover:text-foreground">
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </header>

        <main
          data-preview-width={width}
          style={{ width, maxWidth: '100%' }}
          className={cn(
            'mx-auto flex flex-col gap-16 px-4 py-10 md:px-8',
            width === 390 && 'border-x border-border bg-background md:px-4',
          )}
        >
          {width === 390 && (
            <p className="type-caption text-muted-foreground">
              390 narrows this area only. Breakpoints such as <code>sm:</code> still follow the window, so
              check a screen&apos;s phone layout in device mode too.
            </p>
          )}
          <TokensSection />
          <ButtonSection />
          <InputSection />
          <SelectSection />
          <TabsSection />
          <DialogSection />
          <SearchFieldSection />
          <BadgeSection />
          <TooltipSection />
          <ComingSection />
        </main>
      </div>
    </TooltipProvider>
  )
}

// ── Building blocks ───────────────────────────────────────────────────────────────────────────────

interface MetaProps {
  importLine: string
  figma: Array<{ label: string; node: string }> | string
  ticket: string | null
  ticketNote?: string
}

function Section({ id, meta, children }: { id: SectionId; meta?: MetaProps; children: React.ReactNode }) {
  const title = CATALOGUE_SECTIONS.find((s) => s.id === id)?.title ?? id
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-36 flex-col gap-6">
      <div className="flex flex-col gap-3 border-b border-border pb-4">
        <h2 id={`${id}-title`} className="type-heading-md">
          {title}
        </h2>
        {meta && <SectionMeta {...meta} />}
      </div>
      {children}
    </section>
  )
}

function SectionMeta({ importLine, figma, ticket, ticketNote }: MetaProps) {
  return (
    <dl className="grid gap-x-6 gap-y-2 md:grid-cols-[max-content_1fr]">
      <dt className="type-label-sm text-muted-foreground">Import</dt>
      <dd className="min-w-0">
        <Code>{importLine}</Code>
      </dd>
      <dt className="type-label-sm text-muted-foreground">Figma</dt>
      <dd className="type-body-sm flex flex-wrap gap-x-4 gap-y-1">
        {typeof figma === 'string' ? (
          <span className="text-muted-foreground">{figma}</span>
        ) : (
          figma.map((f) => (
            <ExternalLink key={f.node} href={figmaUrl(f.node)}>
              {f.label} {f.node}
            </ExternalLink>
          ))
        )}
      </dd>
      <dt className="type-label-sm text-muted-foreground">Ticket</dt>
      <dd className="type-body-sm flex flex-wrap gap-x-4">
        {ticket && <ExternalLink href={`${LINEAR}/${ticket}`}>{ticket}</ExternalLink>}
        {ticketNote && <span className="text-muted-foreground">{ticketNote}</span>}
      </dd>
    </dl>
  )
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">
      {children}
    </a>
  )
}

function Code({ children, stage = false }: { children: React.ReactNode; stage?: boolean }) {
  return (
    <code
      className={cn(
        'type-caption inline-block max-w-full break-words rounded-control px-2 py-1 font-mono',
        stage ? 'bg-stage-control text-stage-foreground' : 'bg-muted text-foreground',
      )}
    >
      {children}
    </code>
  )
}

/** A light panel (surface/panel) or the charcoal stage, where the stage kinds belong. */
function Panel({ tone, title, children }: { tone: 'light' | 'stage'; title: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-4 rounded-card p-6',
        tone === 'stage' ? 'bg-stage text-stage-foreground' : 'border border-border bg-card',
      )}
    >
      <h3 className={cn('type-title-md', tone === 'stage' ? 'text-stage-muted' : 'text-muted-foreground')}>{title}</h3>
      {children}
    </div>
  )
}

/** One item with its prop line under it. */
function Specimen({ label, stage = false, children }: { label: string; stage?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-3">{children}</div>
      <span className={cn('type-caption font-mono', stage ? 'text-stage-muted' : 'text-muted-foreground')}>{label}</span>
    </div>
  )
}

function SpecimenGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-6 gap-y-8">{children}</div>
}

// ── Tokens ────────────────────────────────────────────────────────────────────────────────────────

function TokensSection() {
  const groups = React.useMemo(() => colourGroups(), [])
  const styles = React.useMemo(() => typeStyles(), [])
  const radiusTokens = React.useMemo(() => radii(), [])
  const { durations, easings } = React.useMemo(() => motion(), [])
  const [played, setPlayed] = React.useState(false)

  return (
    <Section
      id="tokens"
      meta={{
        importLine: 'tokens/a47.tokens.json → npm run tokens:build → src/styles/tokens.css',
        figma: [{ label: '00 · Tokens', node: '15:2' }],
        ticket: 'ENG-1459',
        ticketNote: 'Full table: tokens/TOKENS.md',
      }}
    >
      <div className="flex flex-col gap-8">
        <h3 className="type-title-lg">Colour</h3>
        {groups.map((group) => (
          <div key={group.id} className="flex flex-col gap-3">
            <h4 className="type-label-md text-muted-foreground">
              {group.title} <span className="type-caption font-mono">{group.id}</span>
            </h4>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
              {group.tokens.map((t) => {
                const onStage = t.cssVar.startsWith('--stage') || t.name.includes('on-stage')
                return (
                  <li key={t.path} className="flex items-start gap-3 rounded-card border border-border bg-card p-3">
                    <span
                      className={cn('flex size-12 shrink-0 rounded-control p-1', onStage ? 'bg-stage' : 'bg-card')}
                      aria-hidden="true"
                    >
                      <span className="size-full rounded-control border border-border" style={{ background: t.swatch }} />
                    </span>
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="type-label-md">{t.name}</span>
                      <span className="type-caption font-mono text-muted-foreground">{t.cssVar}</span>
                      <span className="type-caption font-mono">
                        {t.hex}
                        {t.alpha != null && ` @ ${Math.round(t.alpha * 100)}%`}
                        {t.ref && <span className="text-muted-foreground"> · {t.ref.split('.').pop()}</span>}
                      </span>
                      {t.description && <span className="type-caption text-muted-foreground">{t.description}</span>}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="type-title-lg">Type</h3>
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border bg-card">
          {styles.map((s) => (
            <li key={s.name} className="flex flex-col gap-2 p-4 md:flex-row md:items-baseline md:gap-6">
              <span className="flex w-56 shrink-0 flex-col gap-1">
                <Code>.{s.className}</Code>
                <span className="type-caption text-muted-foreground">
                  {s.fontFamily} {s.fontWeight} · {s.fontSize}/{s.lineHeight}
                  {s.letterSpacing !== '0' && ` · ${s.letterSpacing}`}
                  {s.uppercase && ' · uppercase'}
                </span>
              </span>
              <span className={cn(s.className, 'min-w-0 break-words')}>An 8-second clip, ready to post</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-8 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <h3 className="type-title-lg">Radius</h3>
          <ul className="flex flex-wrap gap-6">
            {radiusTokens.map((r) => (
              <li key={r.path} className="flex flex-col gap-2">
                <span aria-hidden="true" className={cn('size-20 border border-input bg-muted', r.tailwind)} />
                <span className="type-label-md">{r.name}</span>
                <span className="type-caption font-mono text-muted-foreground">
                  {r.tailwind} · {r.css} · {r.value}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
            <h3 className="type-title-lg">Motion</h3>
            <Button kind="secondary" aria-pressed={played} onClick={() => setPlayed((p) => !p)}>
              {played ? 'Play back' : 'Play'}
            </Button>
          </div>
          <ul className="flex flex-col gap-3">
            {durations.map((d) => (
              <li key={d.path} className="flex flex-col gap-1">
                <span className="flex flex-wrap items-baseline gap-x-3">
                  <span className="type-label-md">{d.name}</span>
                  <span className="type-caption font-mono text-muted-foreground">
                    {d.value} · {d.css} · {d.tailwind}
                  </span>
                </span>
                {d.description && <span className="type-caption text-muted-foreground">{d.description}</span>}
                <span aria-hidden="true" className="relative h-3 w-full rounded-pill bg-muted">
                  <span
                    className={cn(
                      'absolute left-0 top-0 size-3 rounded-pill bg-primary transition-[left] ease-motion-out motion-reduce:transition-none',
                      played && 'left-[calc(100%-0.75rem)]',
                    )}
                    style={{ transitionDuration: `var(${d.css})` }}
                  />
                </span>
              </li>
            ))}
            {easings.map((e) => (
              <li key={e.path} className="flex flex-wrap items-baseline gap-x-3">
                <span className="type-label-md">ease {e.name}</span>
                <span className="type-caption font-mono text-muted-foreground">
                  {e.value} · {e.css} · {e.tailwind}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  )
}

// ── Button ────────────────────────────────────────────────────────────────────────────────────────

const LIGHT_BUTTONS: Array<{ kind: ButtonKind; label?: string; icon?: React.ReactNode; ground?: 'field' }> = [
  { kind: 'primary', label: 'Create variation' },
  { kind: 'primary-pill', label: 'Create' },
  { kind: 'secondary', label: 'Use as reference' },
  { kind: 'destructive', label: 'Delete' },
  { kind: 'ghost', label: 'Edit image' },
  { kind: 'icon-light', icon: <Plus />, ground: 'field' },
  { kind: 'icon-ghost', icon: <Settings /> },
]

const STAGE_BUTTONS: Array<{ kind: ButtonKind; label?: string; icon?: React.ReactNode }> = [
  { kind: 'outline', label: 'Retry' },
  { kind: 'outline-pill', label: 'Browse all templates' },
  { kind: 'link', label: 'View template' },
  { kind: 'icon-stage', icon: <ArrowLeft /> },
  { kind: 'icon-ghost-stage', icon: <X /> },
]

function ButtonSpecimen({ kind, label, icon, stage }: { kind: ButtonKind; label?: string; icon?: React.ReactNode; stage?: boolean }) {
  const content = icon ?? (
    <>
      {label}
      {kind === 'link' && <ArrowRight />}
    </>
  )
  const name = icon ? `${kind} icon` : label
  return (
    <Specimen label={`kind="${kind}" · disabled`} stage={stage}>
      <Button kind={kind} aria-label={icon ? name : undefined}>
        {content}
      </Button>
      <Button kind={kind} disabled aria-label={icon ? `${name}, disabled` : undefined}>
        {content}
      </Button>
    </Specimen>
  )
}

function ButtonSection() {
  return (
    <Section
      id="button"
      meta={{
        importLine: "import { Button } from '@/components/ui/button'",
        figma: [
          { label: 'Button', node: '20:21' },
          { label: 'Icon button', node: '20:72' },
        ],
        ticket: 'ENG-1592',
        ticketNote: 'Use kind. variant is the old look; add no new uses.',
      }}
    >
      <Panel tone="light" title="Light surfaces">
        <SpecimenGrid>
          {LIGHT_BUTTONS.map((b) =>
            b.ground === 'field' ? (
              <div key={b.kind} className="flex flex-col items-start gap-2">
                <div className="rounded-control bg-muted p-2">
                  <div className="flex items-center gap-3">
                    <Button kind={b.kind} aria-label={`${b.kind} icon`}>
                      {b.icon}
                    </Button>
                    <Button kind={b.kind} disabled aria-label={`${b.kind} icon, disabled`}>
                      {b.icon}
                    </Button>
                  </div>
                </div>
                <span className="type-caption font-mono text-muted-foreground">kind=&quot;{b.kind}&quot; · disabled · on the field</span>
              </div>
            ) : (
              <ButtonSpecimen key={b.kind} {...b} />
            ),
          )}
        </SpecimenGrid>
      </Panel>
      <Panel tone="stage" title="On the stage">
        <SpecimenGrid>
          {STAGE_BUTTONS.map((b) => (
            <ButtonSpecimen key={b.kind} {...b} stage />
          ))}
        </SpecimenGrid>
      </Panel>
    </Section>
  )
}

// ── Input and Textarea ────────────────────────────────────────────────────────────────────────────

const FIELD_STATES = ['default', 'disabled', 'error'] as const

function FieldColumn({ kind, element }: { kind: FieldKind; element: 'input' | 'textarea' }) {
  return (
    <div className="flex flex-col gap-6">
      {FIELD_STATES.map((state) => {
        const id = `ds-${element}-${kind}-${state}`
        const errorId = `${id}-error`
        const common = {
          id,
          kind,
          disabled: state === 'disabled',
          'aria-invalid': state === 'error' ? true : undefined,
          'aria-describedby': state === 'error' ? errorId : undefined,
          placeholder: element === 'input' ? 'you@studio.com' : 'Describe the clip you want',
        }
        return (
          <div key={state} className="flex flex-col gap-2">
            <Label htmlFor={id} className="type-label-md">
              {element === 'input' ? 'Email' : 'Brief'} <span className="type-caption font-mono text-muted-foreground">· {state}</span>
            </Label>
            {element === 'input' ? (
              <Input {...common} defaultValue={state === 'error' ? 'you@studio' : undefined} />
            ) : (
              <Textarea {...common} rows={3} defaultValue={state === 'error' ? 'Too short' : undefined} />
            )}
            {state === 'error' && (
              <p id={errorId} className="type-caption text-destructive">
                {element === 'input' ? 'Enter a full email address.' : 'Write at least 20 characters.'}
              </p>
            )}
          </div>
        )
      })}
      <span className="type-caption font-mono text-muted-foreground">
        &lt;{element === 'input' ? 'Input' : 'Textarea'} kind=&quot;{kind}&quot; /&gt;
      </span>
    </div>
  )
}

function InputSection() {
  return (
    <Section
      id="input"
      meta={{
        importLine: "import { Input } from '@/components/ui/input' · import { Textarea } from '@/components/ui/textarea'",
        figma: [
          { label: 'Text field', node: '87:1012' },
          { label: 'Prompt box', node: '21:166' },
        ],
        ticket: 'ENG-1604',
        ticketNote: 'Focus: tab into a field. Error: aria-invalid plus aria-describedby.',
      }}
    >
      <div className="grid gap-6 md:grid-cols-2">
        <Panel tone="light" title='Input kind="field" (forms)'>
          <FieldColumn kind="field" element="input" />
        </Panel>
        <Panel tone="light" title='Input kind="filled" (studio briefs)'>
          <FieldColumn kind="filled" element="input" />
        </Panel>
        <Panel tone="light" title='Textarea kind="field"'>
          <FieldColumn kind="field" element="textarea" />
        </Panel>
        <Panel tone="light" title='Textarea kind="filled"'>
          <FieldColumn kind="filled" element="textarea" />
        </Panel>
      </div>
    </Section>
  )
}

// ── Select ────────────────────────────────────────────────────────────────────────────────────────

function SelectSection() {
  return (
    <Section
      id="select"
      meta={{
        importLine: "import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'",
        figma: [{ label: 'Select', node: '21:86' }],
        ticket: 'ENG-1613',
        ticketNote: 'kind goes on SelectTrigger. field has no call site yet (Build note).',
      }}
    >
      <div className="grid gap-6 md:grid-cols-2">
        <Panel tone="stage" title='SelectTrigger kind="stage"'>
          <Specimen label='kind="stage" · disabled' stage>
            <Select defaultValue="newest">
              <SelectTrigger kind="stage" aria-label="Sort creations">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="theme-creator theme-a47">
                <SelectItem value="newest">Newest</SelectItem>
                <SelectItem value="oldest">Oldest</SelectItem>
              </SelectContent>
            </Select>
            <Select defaultValue="newest" disabled>
              <SelectTrigger kind="stage" aria-label="Sort creations, disabled">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="theme-creator theme-a47">
                <SelectItem value="newest">Newest</SelectItem>
              </SelectContent>
            </Select>
          </Specimen>
        </Panel>
        <Panel tone="light" title='SelectTrigger kind="field"'>
          <Specimen label='kind="field" · disabled'>
            <Select defaultValue="16:9">
              <SelectTrigger kind="field" aria-label="Aspect ratio">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="theme-creator theme-a47">
                <SelectItem value="16:9">16:9</SelectItem>
                <SelectItem value="9:16">9:16</SelectItem>
                <SelectItem value="1:1">1:1</SelectItem>
              </SelectContent>
            </Select>
            <Select defaultValue="16:9" disabled>
              <SelectTrigger kind="field" aria-label="Aspect ratio, disabled">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="theme-creator theme-a47">
                <SelectItem value="16:9">16:9</SelectItem>
              </SelectContent>
            </Select>
          </Specimen>
        </Panel>
      </div>
    </Section>
  )
}

// ── Tabs ──────────────────────────────────────────────────────────────────────────────────────────

function TabsSection() {
  return (
    <Section
      id="tabs"
      meta={{
        importLine: "import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'",
        figma: [{ label: 'Stage tab', node: '21:76' }],
        ticket: 'ENG-1614',
        ticketNote: 'kind goes on TabsList and TabsTrigger; the two must match. segmented = ENG-1310 option B, not drawn in Figma.',
      }}
    >
      <Panel tone="stage" title='kind="stage"'>
        <Specimen label='kind="stage" · label and bar are the call site’s children (StageTabTrigger)' stage>
          <Tabs defaultValue="creations" className="w-full">
            <div className="flex border-b border-stage-border">
              <TabsList kind="stage">
                {[
                  ['creations', 'Creations'],
                  ['templates', 'Video templates'],
                ].map(([value, label]) => (
                  <TabsTrigger key={value} value={value} kind="stage">
                    <span className="flex h-16 flex-col justify-end gap-4">
                      <span className="type-title-lg whitespace-nowrap">{label}</span>
                      <span aria-hidden="true" className="h-0.5 w-full group-data-[state=active]:bg-primary" />
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
          </Tabs>
        </Specimen>
      </Panel>
      <Panel tone="stage" title='kind="segmented"'>
        <Specimen label='kind="segmented" · last one disabled' stage>
          <Tabs defaultValue="video">
            <TabsList kind="segmented">
              <TabsTrigger value="video" kind="segmented">
                Video
              </TabsTrigger>
              <TabsTrigger value="image" kind="segmented">
                Image
              </TabsTrigger>
              <TabsTrigger value="audio" kind="segmented">
                Audio
              </TabsTrigger>
              <TabsTrigger value="music" kind="segmented" disabled>
                Music
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </Specimen>
      </Panel>
    </Section>
  )
}

// ── Dialog ────────────────────────────────────────────────────────────────────────────────────────

function FormDialogBody() {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Change password</DialogTitle>
        <DialogDescription>Use at least 8 characters.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-2">
        <Label htmlFor="ds-dialog-password" className="type-label-md">
          New password
        </Label>
        <Input id="ds-dialog-password" kind="field" type="password" autoComplete="off" />
      </div>
      <DialogFooter>
        <Button kind="secondary">Cancel</Button>
        <Button kind="primary">Save password</Button>
      </DialogFooter>
    </>
  )
}

function ConfirmDialogBody() {
  return (
    <>
      <DialogTitle>Not enough credits</DialogTitle>
      <DialogDescription>This clip costs 40 credits. You have 12 left.</DialogDescription>
      <DialogFooter>
        <Button kind="secondary">Not now</Button>
        <Button kind="primary">Add credits</Button>
      </DialogFooter>
    </>
  )
}

function DialogSection() {
  return (
    <Section
      id="dialog"
      meta={{
        importLine: "import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog'",
        figma: [{ label: 'Dialog', node: '88:1150' }],
        ticket: 'ENG-1615',
        ticketNote: 'The fullscreen preview is RecipeDialogFrame (creation/recipe-dialog.tsx). confirm has no call site yet (Build note).',
      }}
    >
      <div className="grid gap-6 md:grid-cols-2">
        <Panel tone="light" title='DialogContent kind="form"'>
          <div className="rounded-card bg-muted p-4">
            <DialogLayoutPreview kind="form">
              <FormDialogBody />
            </DialogLayoutPreview>
          </div>
          <Dialog>
            <DialogTrigger asChild>
              <Button kind="secondary" className="self-start">
                Open form dialog
              </Button>
            </DialogTrigger>
            <DialogContent kind="form" className="theme-a47">
              <FormDialogBody />
            </DialogContent>
          </Dialog>
        </Panel>
        <Panel tone="light" title='DialogContent kind="confirm"'>
          <div className="rounded-card bg-muted p-4">
            <DialogLayoutPreview kind="confirm">
              <ConfirmDialogBody />
            </DialogLayoutPreview>
          </div>
          <Dialog>
            <DialogTrigger asChild>
              <Button kind="secondary" className="self-start">
                Open confirm dialog
              </Button>
            </DialogTrigger>
            <DialogContent kind="confirm" className="theme-a47">
              <ConfirmDialogBody />
            </DialogContent>
          </Dialog>
        </Panel>
      </div>
    </Section>
  )
}

// ── SearchField ───────────────────────────────────────────────────────────────────────────────────

function SearchFieldSection() {
  return (
    <Section
      id="search-field"
      meta={{
        importLine: "import { SearchField } from '@/components/ui/search-field'",
        figma: [{ label: 'Search field', node: '21:122' }],
        ticket: 'ENG-1616',
      }}
    >
      <div className="grid gap-6 md:grid-cols-2">
        <Panel tone="stage" title='kind="stage"'>
          <div className="flex flex-col gap-4">
            <SearchField kind="stage" label="Search video templates" placeholder="Search templates" />
            <SearchField kind="stage" label="Search video templates, with a query" defaultValue="product hero" />
            <span className="type-caption font-mono text-stage-muted">kind=&quot;stage&quot; · empty · with a query</span>
          </div>
        </Panel>
        <Panel tone="light" title='kind="light"'>
          <div className="flex flex-col gap-4">
            <SearchField kind="light" label="Search creations" placeholder="Search creations" />
            <SearchField kind="light" label="Search creations, with a query" defaultValue="gold gown" />
            <span className="type-caption font-mono text-muted-foreground">kind=&quot;light&quot; · empty · with a query</span>
          </div>
        </Panel>
      </div>
    </Section>
  )
}

// ── Badge ─────────────────────────────────────────────────────────────────────────────────────────

function BadgeSection() {
  const variants = ['default', 'secondary', 'destructive', 'outline'] as const
  return (
    <Section
      id="badge"
      meta={{
        importLine: "import { Badge } from '@/components/ui/badge'",
        figma: 'Not drawn yet. Chip (614:1814) shipped in ENG-1714 and is not drawn on this page.',
        ticket: null,
        ticketNote: 'No kinds yet: these are the shadcn variants.',
      }}
    >
      <Panel tone="light" title="variant">
        <SpecimenGrid>
          {variants.map((v) => (
            <Specimen key={v} label={`variant="${v}"`}>
              <Badge variant={v}>Ready</Badge>
            </Specimen>
          ))}
        </SpecimenGrid>
      </Panel>
    </Section>
  )
}

// ── Tooltip ───────────────────────────────────────────────────────────────────────────────────────

function TooltipSection() {
  return (
    <Section
      id="tooltip"
      meta={{
        importLine: "import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'",
        figma: 'Not drawn yet. kind="product" shipped in ENG-1714.',
        ticket: null,
        ticketNote: 'Without a kind, the base tooltip is unchanged. kind="product" carries the product theme, because the tooltip portals onto body.',
      }}
    >
      <Panel tone="light" title="Hover or focus">
        <SpecimenGrid>
          <Specimen label="closed · hover or focus the button">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button kind="icon-ghost" aria-label="Favourite">
                  <Heart />
                </Button>
              </TooltipTrigger>
              <TooltipContent className="theme-creator theme-a47">Favourite</TooltipContent>
            </Tooltip>
          </Specimen>
          <Specimen label="open">
            <Tooltip open>
              <TooltipTrigger asChild>
                <Button kind="icon-ghost" aria-label="Settings">
                  <Settings />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" hideWhenDetached className="theme-creator theme-a47">
                Settings
              </TooltipContent>
            </Tooltip>
          </Specimen>
          <Specimen label='open · kind="product"'>
            <Tooltip open>
              <TooltipTrigger asChild>
                <Button kind="icon-ghost" aria-label="Product tooltip">
                  <Settings />
                </Button>
              </TooltipTrigger>
              <TooltipContent kind="product" side="right" className="theme-creator theme-a47">
                Product
              </TooltipContent>
            </Tooltip>
          </Specimen>
        </SpecimenGrid>
      </Panel>
    </Section>
  )
}

// ── Coming next ───────────────────────────────────────────────────────────────────────────────────

const COMING: Array<{ pr: number; what: string }> = [
  { pr: 2072, what: 'Chip kinds.' },
  { pr: 2073, what: 'Toast in the Figma look (88:1132).' },
  { pr: 2074, what: 'patterns/: MediaCard, PanelShell, StudioHeader.' },
  { pr: 2075, what: 'Dialog step two: RecipeDialogFrame as the one fullscreen preview, and Sheet kinds panel and bottom.' },
]

function ComingSection() {
  return (
    <Section id="coming">
      <p className="type-body-md text-muted-foreground">
        These shipped on staging with ENG-1714. This page does not draw them yet.
      </p>
      <ul className="flex flex-col gap-2">
        {COMING.map((c) => (
          <li key={c.pr} className="type-body-md flex flex-wrap gap-x-3">
            <ExternalLink href={`${GITHUB_PR}/${c.pr}`}>{pr(c.pr)}</ExternalLink>
            <span>{c.what}</span>
          </li>
        ))}
      </ul>
    </Section>
  )
}
