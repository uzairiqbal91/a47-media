'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { CountryOption } from '@/lib/compliance/jurisdiction-pairs'

/**
 * ENG-404 U4 (R5, R6; KD4) — country → regulator, chosen from approved rulebooks. No free text.
 *
 * ONE component for both surfaces (the onboarding Basics step and the client compliance page),
 * because the value it produces is a rules LOOKUP KEY and two hand-rolled pickers is two chances
 * to store something the gate cannot resolve. That is not hypothetical: the one regulated client in
 * production has a hand-typed jurisdiction ("United Arab Emirates (UAE) Mainland") that matches no
 * rulebook, so its rule lookup can never succeed.
 *
 * Picking a country presents its regulators, and a country is only offered once it has at least one
 * approved regulator — so no pick can land on an empty regulator list.
 */

export interface JurisdictionPairPickerProps {
  /** The stored key (e.g. "AE-DFSA"), or null/"" when unset. */
  value: string | null
  onChange: (next: { jurisdictionKey: string; countryName: string; regulatorName: string } | null) => void
  /** Where to fetch the selectable pairs from. */
  workspaceId: string
  disabled?: boolean
  /** Rendered under the picker when a stored value is not among the selectable pairs. */
  legacyValueNotice?: boolean
}

const NONE = '__none__'

export function JurisdictionPairPicker({
  value,
  onChange,
  workspaceId,
  disabled,
  legacyValueNotice = true,
}: JurisdictionPairPickerProps) {
  const [countries, setCountries] = useState<CountryOption[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [country, setCountry] = useState<string>(NONE)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/w/${workspaceId}/compliance-jurisdictions`)
        if (!res.ok) throw new Error(String(res.status))
        const data = (await res.json()) as { countries: CountryOption[] }
        if (!cancelled) setCountries(data.countries ?? [])
      } catch {
        // A failed load and "nothing approved yet" must not look the same — the first is not
        // something the operator can fix by approving a rulebook.
        if (!cancelled) {
          setCountries([])
          setLoadFailed(true)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  /** The country that owns the currently stored key, if it is still selectable. */
  const storedCountry = useMemo(() => {
    if (!value || !countries) return null
    return countries.find((c) => c.regulators.some((r) => r.jurisdictionKey === value)) ?? null
  }, [value, countries])

  useEffect(() => {
    if (storedCountry) setCountry(storedCountry.countryCode)
  }, [storedCountry])

  const selectedCountry = useMemo(
    () => countries?.find((c) => c.countryCode === country) ?? null,
    [countries, country],
  )

  const handleCountry = useCallback(
    (next: string) => {
      setCountry(next)
      // Changing country clears the regulator: the old key belongs to a different market and
      // leaving it selected would store a pair that does not exist.
      onChange(null)
    },
    [onChange],
  )

  const handleRegulator = useCallback(
    (key: string) => {
      const c = countries?.find((x) => x.countryCode === country)
      const r = c?.regulators.find((x) => x.jurisdictionKey === key)
      if (!c || !r) return
      onChange({
        jurisdictionKey: r.jurisdictionKey,
        countryName: c.countryName,
        regulatorName: r.regulatorName,
      })
    },
    [countries, country, onChange],
  )

  const nothingApproved = countries !== null && countries.length === 0 && !loadFailed
  // A stored value that is not among the selectable pairs: a legacy free-typed jurisdiction, or a
  // rulebook that has since been superseded or un-approved. Say so plainly — this is exactly the
  // state the gate refuses, and the operator can only fix it by re-picking.
  const storedValueUnselectable = Boolean(value) && countries !== null && !storedCountry

  return (
    <div className="space-y-4">
      <div>
        <Label className="font-sans text-sm mb-1.5 block">Country</Label>
        {/* Never disabled on `nothingApproved`. "Not regulated" is always a legitimate choice, and
            it is the ONLY way to clear a stored jurisdiction that is no longer selectable — the
            exact state a workspace is in when its rulebook was superseded, un-approved, or was
            free text to begin with. Disabling the whole control there left that client unable to
            save anything on this page. The notice below still explains why the list is empty. */}
        <Select value={country} onValueChange={handleCountry} disabled={disabled}>
          <SelectTrigger className="max-w-sm">
            <SelectValue placeholder={countries === null ? 'Loading…' : 'Select a country'} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not regulated</SelectItem>
            {(countries ?? []).map((c) => (
              <SelectItem key={c.countryCode} value={c.countryCode}>
                {c.countryName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label className="font-sans text-sm mb-1.5 block">Regulator</Label>
        <Select
          value={value ?? ''}
          onValueChange={handleRegulator}
          disabled={disabled || !selectedCountry}
        >
          <SelectTrigger className="max-w-sm">
            <SelectValue
              placeholder={selectedCountry ? 'Select a regulator' : 'Pick a country first'}
            />
          </SelectTrigger>
          <SelectContent>
            {(selectedCountry?.regulators ?? []).map((r) => (
              <SelectItem key={r.jurisdictionKey} value={r.jurisdictionKey}>
                {r.regulatorName} ({r.regulatorCode})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {nothingApproved && (
        <p className="font-sans text-xs text-warning">
          No regulator rulebooks are approved yet, so this client cannot be marked regulated. A
          rulebook becomes selectable once it has been reviewed and approved.
        </p>
      )}
      {loadFailed && (
        <p className="font-sans text-xs text-destructive">
          The list of regulators could not be loaded. Reload the page — do not leave the client
          part-configured.
        </p>
      )}
      {legacyValueNotice && storedValueUnselectable && (
        <div className="rounded-md border border-warning/30 bg-warning/[0.08] px-3 py-2">
          <p className="font-sans text-xs text-warning">
            This client is currently set to <span className="font-medium">{value}</span>, which is
            not an approved rulebook. Its compliance checks cannot run until you pick a country and
            regulator above.
          </p>
        </div>
      )}
    </div>
  )
}
