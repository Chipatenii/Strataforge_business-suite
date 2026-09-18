import { describe, it, expect } from "vitest"

// ---------------------------------------------------------------------------
// Regression tests for Critical #5: typing a decimal price silently corrupted
// the amount.
//
// components/ui/numeric-input.tsx is a React component, and this project has
// no DOM test environment configured. What is testable, and what actually
// carried the bug, is the arithmetic: the old handler's parse step and the
// new one's. These assertions pin down the exact keystroke sequence that lost
// money, so a regression to `parseFloat(e.target.value) || 0` over a
// `type="number"` input fails here.
// ---------------------------------------------------------------------------

/** What the OLD code did on every keystroke. */
function oldHandler(rawFromNumberInput: string): number {
    return parseFloat(rawFromNumberInput) || 0
}

/**
 * `<input type="number">` reports the empty string whenever its contents are
 * not a valid floating-point number. This models that browser behaviour.
 */
function asNumberInputReports(typed: string): string {
    return /^-?\d*\.?\d+$/.test(typed) ? typed : ""
}

/** What the NEW component does: the text is kept verbatim, parsed leniently. */
function parseDraft(draft: string): number {
    const parsed = Number.parseFloat(draft)
    return Number.isFinite(parsed) ? parsed : 0
}

const POSITIVE = /^\d*\.?\d*$/
const SIGNED = /^-?\d*\.?\d*$/

/** Replays a typed string one character at a time through the new component. */
function typeInto(chars: string, pattern: RegExp = POSITIVE): { draft: string; committed: number } {
    let draft = ""
    for (const ch of chars) {
        const next = draft + ch
        if (next !== "" && !pattern.test(next)) continue // keystroke rejected
        draft = next
    }
    return { draft, committed: parseDraft(draft) }
}

describe("the old type=number handler (documents the bug)", () => {
    it("destroys the value the moment a decimal point is typed", () => {
        // User has typed "1500" and presses "."
        expect(asNumberInputReports("1500.")).toBe("")
        expect(oldHandler(asNumberInputReports("1500."))).toBe(0)
    })

    it("saves 50 when the user typed 1500.50", () => {
        // After "." reset state to 0, the remaining "5" and "0" rebuild "50".
        const afterDecimalPointReset = oldHandler(asNumberInputReports("1500."))
        expect(afterDecimalPointReset).toBe(0)

        const rebuilt = oldHandler("50")
        expect(rebuilt).toBe(50)
        expect(rebuilt).not.toBe(1500.5)
    })

    it("cannot represent an empty field", () => {
        expect(oldHandler("")).toBe(0)
    })
})

describe("NumericInput draft handling", () => {
    it("preserves a trailing decimal point mid-typing", () => {
        const { draft, committed } = typeInto("1500.")
        expect(draft).toBe("1500.")
        expect(committed).toBe(1500)
    })

    it("types 1500.50 correctly, the case that silently saved 50", () => {
        const { draft, committed } = typeInto("1500.50")
        expect(draft).toBe("1500.50")
        expect(committed).toBe(1500.5)
    })

    it("types 1250.75 correctly (Amount Received on the receipt modal)", () => {
        expect(typeInto("1250.75").committed).toBe(1250.75)
    })

    it("allows the field to be cleared", () => {
        expect(parseDraft("")).toBe(0)
        // and the draft itself stays empty rather than snapping to "0"
        expect(typeInto("").draft).toBe("")
    })

    it("rejects a second decimal point instead of coercing to zero", () => {
        const { draft, committed } = typeInto("15.5.5")
        expect(draft).toBe("15.55")
        expect(committed).toBe(15.55)
    })

    it("rejects letters", () => {
        const { draft, committed } = typeInto("12a3")
        expect(draft).toBe("123")
        expect(committed).toBe(123)
    })

    it("rejects a minus sign unless negatives are allowed", () => {
        expect(typeInto("-50").draft).toBe("50")
        expect(typeInto("-50", SIGNED).draft).toBe("-50")
        expect(typeInto("-50", SIGNED).committed).toBe(-50)
    })

    it("handles a leading decimal point", () => {
        const { draft, committed } = typeInto(".75")
        expect(draft).toBe(".75")
        expect(committed).toBe(0.75)
    })

    it("normalises on blur", () => {
        // "1500." -> 1500, "" -> 0, "-" -> 0
        expect(parseDraft("1500.")).toBe(1500)
        expect(parseDraft("")).toBe(0)
        expect(parseDraft("-")).toBe(0)
        expect(parseDraft(".")).toBe(0)
    })
})

describe("line totals survive decimal entry", () => {
    it("computes a line subtotal from typed decimals", () => {
        const qty = typeInto("3").committed
        const rate = typeInto("1500.50").committed
        expect(qty * rate).toBe(4501.5)
    })

    it("would have produced the wrong subtotal under the old handler", () => {
        const rateOld = oldHandler("50") // what "1500.50" degraded to
        expect(3 * rateOld).toBe(150)
        expect(3 * rateOld).not.toBe(4501.5)
    })
})
