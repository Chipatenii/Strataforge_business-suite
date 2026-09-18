"use client"

import * as React from "react"
import { Input } from "@/components/ui/input"

/**
 * A numeric field that can actually be typed into.
 *
 * The money inputs across the finance modals were written as
 *
 *     <Input type="number" value={someNumber}
 *            onChange={e => setNumber(parseFloat(e.target.value) || 0)} />
 *
 * which silently corrupts amounts. On `<input type="number">` the browser
 * reports `value` as the empty string whenever the field's contents are not a
 * valid floating-point number, and a partially-typed "1500." is not valid. So
 * pressing "." yielded "" -> parseFloat("") -> NaN -> `|| 0` -> 0, React wrote
 * "0" back into the DOM node, and the typed text was destroyed mid-keystroke.
 * Typing 1500.50 saved 50. Backspacing to empty snapped to 0, so a field could
 * never be cleared.
 *
 * The fix is the pattern already used by components/modals/create-deal-modal.tsx:
 * hold the raw string while editing and parse only when reporting upward. The
 * field is `type="text"` with `inputMode="decimal"` so the browser surfaces a
 * numeric keypad on mobile without applying the number-input value coercion.
 *
 * The committed value is always a finite number, so callers keep doing plain
 * arithmetic on it.
 */

type NumericInputProps = Omit<
    React.ComponentProps<typeof Input>,
    "value" | "onChange" | "type" | "inputMode"
> & {
    value: number
    onValueChange: (value: number) => void
    /** Permit a leading minus. Off by default; quantities and rates are positive. */
    allowNegative?: boolean
}

function parseDraft(draft: string): number {
    const parsed = Number.parseFloat(draft)
    return Number.isFinite(parsed) ? parsed : 0
}

function formatValue(value: number): string {
    return Number.isFinite(value) ? String(value) : "0"
}

export function NumericInput({
    value,
    onValueChange,
    allowNegative = false,
    onBlur,
    ...props
}: NumericInputProps) {
    const [draft, setDraft] = React.useState(() => formatValue(value))

    // Re-sync when the value changes from the outside: a modal reopened on a
    // different record, or the parent reset the form. Keyed only on `value`,
    // and skipped when the current draft already parses to it, so an
    // in-progress "1500." is never clobbered by the round trip through the
    // parent's state.
    React.useEffect(() => {
        if (parseDraft(draft) !== value) {
            setDraft(formatValue(value))
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value])

    const pattern = allowNegative ? /^-?\d*\.?\d*$/ : /^\d*\.?\d*$/

    const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const next = event.target.value

        // Reject a keystroke that would make the field non-numeric rather than
        // accepting it and coercing to 0.
        if (next !== "" && !pattern.test(next)) return

        setDraft(next)
        onValueChange(parseDraft(next))
    }

    const handleBlur = (event: React.FocusEvent<HTMLInputElement>) => {
        // Tidy trailing punctuation and empty fields once editing is done:
        // "1500." -> "1500", "" -> "0", "-" -> "0".
        setDraft(formatValue(parseDraft(draft)))
        onBlur?.(event)
    }

    return (
        <Input
            {...props}
            type="text"
            inputMode="decimal"
            value={draft}
            onChange={handleChange}
            onBlur={handleBlur}
        />
    )
}
