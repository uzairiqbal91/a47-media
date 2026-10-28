'use client'

import { PlainButton } from '@/components/ui/plain-button'
import { useEffect, useRef, useState } from 'react'
import {
  buildCharacterLockPrompt,
  CHARACTER_AGES,
  CHARACTER_BUILDS,
  CHARACTER_DESCRIPTION_MAX,
  CHARACTER_DETAILS_MAX,
  CHARACTER_GENDERS,
  CHARACTER_OPTION_KEY,
  CHARACTER_STANCES,
  CHARACTER_STYLES,
  CHARACTER_TEXT_MAX,
  CHARACTER_TYPES,
  characterLockSummary,
  isCharacterLockReady,
  kindChoicesFor,
  OTHER_KIND,
  resolveCharacterLockSpec,
  type Choice,
} from '@/lib/studio/character-lock'
import type { PowerNodeOptionValue } from './power-studio-graph'

type Options = Record<string, PowerNodeOptionValue>
type Key = keyof typeof CHARACTER_OPTION_KEY

const fieldClass =
  'nodrag nopan w-full rounded-control border border-input bg-background px-2.5 py-2 text-sm text-foreground placeholder:text-placeholder'


function Tiles({
  label,
  choices,
  value,
  onPick,
  large,
  columns = 3,
}: {
  label: string
  choices: readonly Choice[]
  value: string
  onPick: (value: string) => void
  large?: boolean
  columns?: 2 | 3
}) {
  const grid = columns === 2 ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-3 gap-2'
  return (
    <div role="group" aria-label={label} className={large ? grid : 'flex flex-wrap gap-1.5'}>
      {choices.map(choice => {
        const on = choice.value === value
        return (
          <PlainButton
            key={choice.value}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(choice.value)}
            className={[
              'nodrag nopan rounded-control border text-sm transition-colors',
              large ? 'flex flex-col items-center gap-1 px-2 py-3' : 'px-2.5 py-1.5',
              on ? 'border-primary bg-primary/10 text-foreground' : 'border-input bg-background text-muted-foreground hover:text-foreground',
            ].join(' ')}
          >
            {choice.icon ? <span aria-hidden className={large ? 'text-2xl' : ''}>{choice.icon}</span> : null}
            <span>{choice.label}</span>
          </PlainButton>
        )
      })}
    </div>
  )
}

/**
 * ENG-1190 — Character lock questions, one step at a time: what kind, what style, two or three
 * questions about that kind, then anything else. "Describe it yourself" swaps the last two steps for
 * one description box. The block writes the prompt from the answers.
 */
export function CharacterLockFields({
  options,
  onChange,
  onRun,
  runLabel,
  running,
  onEditingChange,
}: {
  options: Options
  onChange: (next: Options) => void
  /** Runs the block, same as its Run button. */
  onRun: () => void
  /** e.g. "$0.54". */
  runLabel: string
  running: boolean
  /** True while the questions are open, so the panel can hide its own Run button. */
  onEditingChange?: (editing: boolean) => void
}) {
  const spec = resolveCharacterLockSpec(options)
  const answered = typeof options[CHARACTER_OPTION_KEY.type] === 'string'
  const [step, setStep] = useState<number | 'summary'>(answered ? 'summary' : 0)
  const prompt = buildCharacterLockPrompt(spec)
  const ready = isCharacterLockReady(spec)
  const human = spec.type === 'human'
  const custom = answered && spec.type === 'custom'
  const stepCount = custom ? 3 : 4
  const editing = step !== 'summary'
  const onEditingChangeRef = useRef(onEditingChange)
  onEditingChangeRef.current = onEditingChange
  useEffect(() => {
    onEditingChangeRef.current?.(editing)
  }, [editing])

  function set(patch: Partial<Record<Key, string>>) {
    const next = { ...options }
    for (const [key, value] of Object.entries(patch) as Array<[Key, string]>) {
      const optionKey = CHARACTER_OPTION_KEY[key]
      if (value) next[optionKey] = value
      else delete next[optionKey]
    }
    onChange(next)
  }

  const raw = (key: Key) => {
    const value = options[CHARACTER_OPTION_KEY[key]]
    return typeof value === 'string' ? value : ''
  }

  if (step === 'summary') {
    return (
      <div className="grid gap-3" aria-label="Character lock settings">
        <div className="rounded-control border border-input px-3 py-2 text-sm">
          <p className="text-muted-foreground">Your character</p>
          <p aria-label="Character summary" className="font-medium text-foreground">
            {characterLockSummary(spec)}
          </p>
        </div>
        <PlainButton type="button" className="nodrag nopan w-fit text-sm text-primary underline" onClick={() => setStep(0)}>
          Change answers
        </PlainButton>
        {prompt ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Prompt it will send</summary>
            <p aria-label="Character lock prompt" className="mt-1 whitespace-pre-wrap rounded-control bg-muted px-3 py-2 text-xs leading-snug text-foreground">
              {prompt}
            </p>
          </details>
        ) : null}
      </div>
    )
  }

  const kinds = kindChoicesFor(spec.type)
  const pickedKind = raw('kind')

  return (
    <div className="grid gap-3" aria-label="Character lock settings">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Step {step + 1} of {stepCount}
      </p>

      {step === 0 ? (
        <>
          <p className="text-sm font-medium text-foreground">What kind of character?</p>
          <Tiles
            large
            columns={2}
            label="Character type"
            choices={CHARACTER_TYPES}
            value={answered ? spec.type : ''}
            onPick={value => {
              // A new kind clears the old kind's pick, so a dog never carries over into a creature.
              set({ type: value, kind: value === spec.type ? pickedKind : '', kindOther: value === spec.type ? raw('kindOther') : '' })
              setStep(1)
            }}
          />
        </>
      ) : null}

      {step === 1 ? (
        <>
          <p className="text-sm font-medium text-foreground">What style?</p>
          <Tiles
            large
            label="Style"
            choices={CHARACTER_STYLES}
            value={raw('style') ? spec.style : ''}
            onPick={value => {
              set({ style: value })
              setStep(2)
            }}
          />
        </>
      ) : null}

      {step === 2 && human ? (
        <>
          <p className="text-sm font-medium text-foreground">About them</p>
          <Tiles label="Gender" choices={CHARACTER_GENDERS} value={spec.gender} onPick={value => set({ gender: value })} />
          <Tiles label="Age" choices={CHARACTER_AGES} value={spec.age} onPick={value => set({ age: value })} />
          <Tiles label="Build" choices={CHARACTER_BUILDS} value={spec.build} onPick={value => set({ build: value })} />
        </>
      ) : null}

      {step === 2 && custom ? (
        <label className="grid gap-1 text-sm">
          <span className="text-sm font-medium text-foreground">Describe your character</span>
          <textarea
            aria-label="Describe your character"
            className={`${fieldClass} min-h-32`}
            value={raw('description')}
            maxLength={CHARACTER_DESCRIPTION_MAX}
            placeholder="e.g. A tall robot chef with a shiny copper body, round glass head, white chef hat and a red apron."
            onChange={event => set({ description: event.target.value })}
          />
          <span className="text-right text-xs text-muted-foreground">
            {raw('description').length} / {CHARACTER_DESCRIPTION_MAX}
          </span>
          <span className="text-xs text-muted-foreground">
            Say what it is, its colours and what it wears. Make it up: not a real or famous person.
          </span>
        </label>
      ) : null}

      {step === 2 && !human && !custom ? (
        <>
          <p className="text-sm font-medium text-foreground">
            {spec.type === 'animal' ? 'Which animal?' : 'What is it?'}
          </p>
          <Tiles label="Kind" choices={kinds} value={pickedKind} onPick={value => set({ kind: value })} />
          {pickedKind === OTHER_KIND ? (
            <input
              aria-label="Type it"
              className={fieldClass}
              value={raw('kindOther')}
              maxLength={CHARACTER_TEXT_MAX}
              placeholder={spec.type === 'animal' ? 'e.g. red panda' : 'e.g. moss golem'}
              onChange={event => set({ kindOther: event.target.value })}
            />
          ) : null}
          <p className="text-sm font-medium text-foreground">How does it stand?</p>
          <Tiles label="Stance" choices={CHARACTER_STANCES} value={spec.stance} onPick={value => set({ stance: value })} />
        </>
      ) : null}

      {step === 3 && human ? (
        <>
          <p className="text-sm font-medium text-foreground">Anything else? (optional)</p>
          {(
            [
              ['skin', 'Skin tone and background', 'e.g. warm brown skin, West African'],
              ['hair', 'Hair', 'e.g. short curly black hair'],
              ['clothing', 'Clothes', 'e.g. white T-shirt, blue jeans, white trainers'],
            ] as const
          ).map(([key, label, placeholder]) => (
            <label key={key} className="grid gap-1 text-sm">
              <span className="text-muted-foreground">{label}</span>
              <input
                aria-label={label}
                className={fieldClass}
                value={raw(key)}
                maxLength={CHARACTER_TEXT_MAX}
                placeholder={placeholder}
                onChange={event => set({ [key]: event.target.value })}
              />
            </label>
          ))}
        </>
      ) : null}

      {step === 3 && !human ? (
        <label className="grid gap-1 text-sm">
          <span className="text-sm font-medium text-foreground">Anything else? (optional)</span>
          <textarea
            aria-label="Anything else"
            className={`${fieldClass} min-h-20`}
            value={raw('details')}
            maxLength={CHARACTER_DETAILS_MAX}
            placeholder="e.g. orange fur, big ears, blue scarf"
            onChange={event => set({ details: event.target.value })}
          />
        </label>
      ) : null}

      <div className="flex items-center gap-2">
        {step > 0 ? (
          <PlainButton type="button" className="nodrag nopan rounded-control border border-input px-3 py-2 text-sm" onClick={() => setStep(step - 1)}>
            Back
          </PlainButton>
        ) : null}
        {step === 2 && !custom ? (
          <PlainButton
            type="button"
            disabled={!ready}
            className="nodrag nopan rounded-control bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
            onClick={() => setStep(3)}
          >
            Next
          </PlainButton>
        ) : null}
        {step === 3 || (step === 2 && custom) ? (
          <PlainButton
            type="button"
            disabled={!ready || running}
            className="nodrag nopan rounded-control bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            onClick={() => {
              setStep('summary')
              onRun()
            }}
          >
            Make sheet · {runLabel}
          </PlainButton>
        ) : null}
      </div>
    </div>
  )
}
