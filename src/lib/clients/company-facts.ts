/**
 * ENG-404 U10/U11 (R17, R18, R27, R30; KD8, KTD8) — the company fact sheet.
 *
 * ─── Why each fact is its own addressable item ───
 *
 * Every other guideline field carries ONE status marker for the whole field. That works for a field
 * holding one statement. It does not work here: "key people" is a LIST, and an operator confirming
 * two of five researched names must not thereby confirm the other three. One marker per field would
 * force exactly that — confirm-all or confirm-nothing — and the thing being confirmed is a factual
 * claim about a real company, where a wrong one is worse than a missing one (KD8).
 *
 * So a fact is a record with its own id, its own marker, and its own citation. Confirm, edit and
 * delete all address a single fact.
 *
 * ─── Why an unconfirmed fact cannot reach the writer ───
 *
 * Research produces claims; a human decides they are true. Until someone does, a fact is inert:
 * `resolveConfirmedFacts` filters on the marker, and the section is deliberately EXCLUDED from
 * `GENERATION_VIEW_FIELD_KEYS` (KTD8) because that view is marker-blind and would render every
 * researched claim, confirmed or not, straight into the writer's prompt.
 *
 * ─── Why a fact with no source is dropped rather than stored ───
 *
 * A claim about a client with no citation cannot be checked by the person being asked to confirm
 * it, which makes the confirmation meaningless — they would be approving the researcher's memory.
 * The engine drops it instead.
 */

/** Which aspect of the company a fact describes. One field per member (KTD8). */
export const COMPANY_FACT_FIELDS = [
  'section_20.products',
  'section_20.key_people',
  'section_20.history',
  'section_20.milestones',
] as const

export type CompanyFactFieldKey = (typeof COMPANY_FACT_FIELDS)[number]

/** Is this guideline field a company-fact list? The saver keys its stamping on this. */
export function isCompanyFactField(fieldKey: string): fieldKey is CompanyFactFieldKey {
  return (COMPANY_FACT_FIELDS as readonly string[]).includes(fieldKey)
}

/** The marker a researched fact lands with. Nothing reads a fact carrying it. */
export const FACT_NEEDS_VALIDATION = 'INFERRED_NEEDS_VALIDATION' as const
/** The marker a human confirmation writes. Only facts carrying it reach the writer. */
export const FACT_CONFIRMED = 'confirmed by AM' as const

export interface CompanyFact {
  /** Stable within the field. Confirm/edit/delete address a fact by this. */
  id: string
  /** The claim, in a sentence. */
  value: string
  /**
   * Where the claim came from. REQUIRED — a fact without one is dropped by the engine rather than
   * stored, because a confirmer who cannot check a claim is not confirming it.
   */
  sourceUrl: string
  marker: typeof FACT_NEEDS_VALIDATION | typeof FACT_CONFIRMED
  /** Who confirmed it, and when. Written server-side from the verified session, never a request field. */
  confirmedBy?: string | null
  confirmedByName?: string | null
  confirmedAt?: string | null
  /** True when a human edited the wording. An edit re-confirms with the EDITOR's words (R27). */
  editedByHuman?: boolean
}

/** Runtime guard — payload rows are data and may predate any shape this code expects. */
export function isCompanyFact(value: unknown): value is CompanyFact {
  if (!value || typeof value !== 'object') return false
  const f = value as Record<string, unknown>
  return (
    typeof f.id === 'string' &&
    f.id.length > 0 &&
    typeof f.value === 'string' &&
    f.value.trim().length > 0 &&
    typeof f.sourceUrl === 'string' &&
    f.sourceUrl.length > 0 &&
    (f.marker === FACT_NEEDS_VALIDATION || f.marker === FACT_CONFIRMED)
  )
}

/** Every well-formed fact in a field value, ignoring anything malformed rather than throwing. */
export function readFacts(fieldValue: unknown): CompanyFact[] {
  if (!Array.isArray(fieldValue)) return []
  return fieldValue.filter(isCompanyFact)
}

/** Only the facts a human has confirmed. THE gate between research and the writer (R18). */
export function confirmedFacts(fieldValue: unknown): CompanyFact[] {
  return readFacts(fieldValue).filter((f) => f.marker === FACT_CONFIRMED)
}

/** Facts still awaiting a human. The agent may LIST these; it may never confirm one (R30). */
export function pendingFacts(fieldValue: unknown): CompanyFact[] {
  return readFacts(fieldValue).filter((f) => f.marker === FACT_NEEDS_VALIDATION)
}

/**
 * Confirm one fact.
 *
 * `confirmedBy` comes from the caller's VERIFIED session, never from a request body — this is the
 * record of who vouched for a claim about a real company, and a forgeable one is worth nothing.
 */
export function confirmFact(
  facts: readonly CompanyFact[],
  factId: string,
  actor: { userId: string; displayName: string | null },
  now: string,
): CompanyFact[] {
  return facts.map((f) =>
    f.id === factId
      ? {
          ...f,
          marker: FACT_CONFIRMED,
          confirmedBy: actor.userId,
          confirmedByName: actor.displayName,
          confirmedAt: now,
        }
      : f,
  )
}

/**
 * Edit one fact's wording. An edit IS a confirmation, in the editor's words (R27).
 *
 * There is deliberately no "unconfirm": R27 says a confirmed fact can be edited or deleted, and
 * nothing else. A third state would need its own meaning at every reader, and "I no longer vouch for
 * this" is already expressible — delete it.
 */
export function editFact(
  facts: readonly CompanyFact[],
  factId: string,
  nextValue: string,
  actor: { userId: string; displayName: string | null },
  now: string,
): CompanyFact[] {
  return facts.map((f) =>
    f.id === factId
      ? {
          ...f,
          value: nextValue,
          marker: FACT_CONFIRMED,
          confirmedBy: actor.userId,
          confirmedByName: actor.displayName,
          confirmedAt: now,
          editedByHuman: true,
        }
      : f,
  )
}

/**
 * The actor a confirmation is recorded against, or `null` for a write with no human behind it.
 *
 * `null` is not a convenience default — it is a claim, and a load-bearing one: a system write (the
 * research merge) may never confirm anything, so a fact arriving confirmed under a null actor is
 * DOWNGRADED rather than trusted. Every caller states which it is.
 */
export type FactActor = { userId: string; displayName: string | null } | null

/**
 * Reconcile an incoming fact list against what is stored, stamping confirmations SERVER-SIDE.
 *
 * ─── Why the client cannot be trusted with any of this ───
 *
 * The confirm button sends the whole field back with one fact's marker flipped. Storing that
 * verbatim is what the code used to do, and it meant `confirmedBy` / `confirmedAt` /
 * `confirmedByName` were never written by anything: there was NO record of who vouched for a
 * factual claim about a real company — the stated purpose of the field — the panel's
 * "· confirmed by X" never rendered, and `byNewestConfirmation` compared undefined against
 * undefined, so which facts survived the prompt-block cap was decided by field iteration order.
 *
 * Nor can the stamps simply be accepted from the request: they are the audit record, and a
 * forgeable audit record is worth nothing (KTD6, the same rule the lens-review decision path
 * follows).
 *
 * ─── The four cases ───
 *
 *   - incoming is PENDING            → stored pending, stamps cleared
 *   - already confirmed, text same   → the ORIGINAL stamps are carried verbatim. Re-saving the
 *                                      field must not re-attribute a colleague's confirmation to
 *                                      whoever happened to touch the form next
 *   - newly confirmed, or the text changed → stamped with this actor and this timestamp; a changed
 *                                      value is an edit, which re-confirms in the editor's own
 *                                      words (R27)
 *   - newly confirmed with NO actor  → refused, and stored pending
 *
 * A fact that is absent from `incoming` is simply gone — that is how deletion works (R27), and why
 * this function is also the delete path.
 */
export function reconcileFactStamps(
  previous: unknown,
  incoming: unknown,
  actor: FactActor,
  now: string,
): CompanyFact[] {
  const prior = new Map(readFacts(previous).map((f) => [f.id, f]))

  return readFacts(incoming).map((raw) => {
    // Drop everything the client is not allowed to author before deciding anything.
    const { confirmedBy: _by, confirmedByName: _name, confirmedAt: _at, editedByHuman: _edited, ...rest } = raw
    void _by
    void _name
    void _at
    void _edited
    const clean: CompanyFact = { ...rest, marker: FACT_NEEDS_VALIDATION }

    if (raw.marker !== FACT_CONFIRMED) return clean

    const before = prior.get(raw.id)
    const unchanged = before?.marker === FACT_CONFIRMED && before.value.trim() === raw.value.trim()
    if (unchanged) return { ...clean, ...carriedStamps(before) }

    // A system write cannot vouch for anything. Storing it as confirmed would let the research
    // path manufacture the very approval the marker exists to record.
    if (!actor) return clean

    return before && before.value.trim() === raw.value.trim()
      ? confirmFact([clean], raw.id, actor, now)[0]
      : editFact([clean], raw.id, raw.value, actor, now)[0]
  })
}

/** The confirmation record already on a stored fact, carried forward untouched. */
function carriedStamps(before: CompanyFact): Partial<CompanyFact> {
  return {
    marker: FACT_CONFIRMED,
    confirmedBy: before.confirmedBy ?? null,
    confirmedByName: before.confirmedByName ?? null,
    confirmedAt: before.confirmedAt ?? null,
    ...(before.editedByHuman ? { editedByHuman: true } : {}),
  }
}
