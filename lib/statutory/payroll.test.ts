import { describe, it, expect } from "vitest"
import {
    computePayroll,
    computePaye,
    computeContribution,
    MissingRateError,
    type StatutoryRate,
} from "./payroll"

// ---------------------------------------------------------------------------
// Compliance.md 5A.
//
// EVERY NUMBER BELOW IS A FICTIONAL TEST FIXTURE. None of it asserts a Zambian
// statutory figure. Compliance.md 9.3 lists the real PAYE bands, the NAPSA rate
// and ceiling and the NHIMA rate as open items requiring verification against
// the current budget, and `statutory_rates` ships empty for that reason.
// These fixtures exist to pin the arithmetic, the rounding order and the
// fail-closed behaviour, not the rates.
// ---------------------------------------------------------------------------

const SRC = "TEST FIXTURE, not a statutory figure"

/** Fictional three-band progressive scale. */
const FIXTURE_PAYE: StatutoryRate[] = [
    { rate_type: "paye", effective_from: "2026-01-01", band_lower: 0, band_upper: 1000, rate: 0, fixed_amount: 0, source: SRC },
    { rate_type: "paye", effective_from: "2026-01-01", band_lower: 1000, band_upper: 3000, rate: 0.2, fixed_amount: 0, source: SRC },
    { rate_type: "paye", effective_from: "2026-01-01", band_lower: 3000, band_upper: null, rate: 0.3, fixed_amount: 400, source: SRC },
]

const FIXTURE_NAPSA: StatutoryRate = {
    rate_type: "napsa", effective_from: "2026-01-01", rate: 0.1,
    employee_share: 0.05, employer_share: 0.05, ceiling: 5000, source: SRC,
}

const FIXTURE_NHIMA: StatutoryRate = {
    rate_type: "nhima", effective_from: "2026-01-01", rate: 0.02,
    employee_share: 0.01, employer_share: 0.01, ceiling: null, source: SRC,
}

const ASOF = "2026-03-31"

describe("fails closed when rates are missing", () => {
    // The single most important behaviour in this module. statutory_rates
    // ships empty, so an unconfigured system must refuse to produce a payslip
    // rather than quietly computing with a zero or a default.
    it("refuses to compute PAYE with no bands", () => {
        expect(() => computePaye(5000, [], ASOF)).toThrow(MissingRateError)
    })

    it("refuses to compute NAPSA with no configuration", () => {
        expect(() => computeContribution(5000, null, "NAPSA", ASOF)).toThrow(MissingRateError)
    })

    it("refuses to run payroll with no rates at all", () => {
        expect(() =>
            computePayroll({ gross: 5000, asOf: ASOF, payeBands: [], napsa: null, nhima: null })
        ).toThrow(MissingRateError)
    })

    it("names the rate and the date so the message is actionable", () => {
        try {
            computePayroll({ gross: 5000, asOf: ASOF, payeBands: FIXTURE_PAYE, napsa: null, nhima: null })
            expect.unreachable("should have thrown")
        } catch (e) {
            expect(e).toBeInstanceOf(MissingRateError)
            expect((e as Error).message).toContain("napsa")
            expect((e as Error).message).toContain(ASOF)
            expect((e as Error).message).toContain("statutory_rates")
        }
    })

    it("refuses when the bands leave a hole below the lowest one", () => {
        const holed = FIXTURE_PAYE.filter((b) => (b.band_lower ?? 0) > 0)
        expect(() => computePaye(500, holed, ASOF)).toThrow(MissingRateError)
    })
})

describe("progressive PAYE", () => {
    it("charges nothing inside the zero band", () => {
        expect(computePaye(800, FIXTURE_PAYE, ASOF).tax).toBe(0)
    })

    it("charges the marginal rate on the excess over the band floor", () => {
        // 2000 is in [1000, 3000) at 20%: 0 + 0.20 * (2000 - 1000)
        expect(computePaye(2000, FIXTURE_PAYE, ASOF).tax).toBe(200)
    })

    it("uses the cumulative base for the top band", () => {
        // 4000 is in [3000, inf) at 30% with a 400 base: 400 + 0.30 * 1000
        expect(computePaye(4000, FIXTURE_PAYE, ASOF).tax).toBe(700)
    })

    it("is continuous at a band boundary", () => {
        // Immediately below and at 3000 must not jump.
        const below = computePaye(2999.99, FIXTURE_PAYE, ASOF).tax
        const at = computePaye(3000, FIXTURE_PAYE, ASOF).tax
        expect(Math.abs(at - below)).toBeLessThan(0.02)
    })

    it("accepts bands in any order", () => {
        const shuffled = [FIXTURE_PAYE[2], FIXTURE_PAYE[0], FIXTURE_PAYE[1]]
        expect(computePaye(4000, shuffled, ASOF).tax).toBe(700)
    })

    it("cites its source so a payslip can be defended", () => {
        expect(computePaye(2000, FIXTURE_PAYE, ASOF).steps[0].source).toBe(SRC)
    })
})

describe("contributions with a ceiling and a split", () => {
    it("splits employee and employer sides separately", () => {
        // Compliance.md 5A: "Do not conflate them."
        const { split } = computeContribution(4000, FIXTURE_NAPSA, "NAPSA", ASOF)
        expect(split.employee).toBe(200) // 5% of 4000
        expect(split.employer).toBe(200)
        expect(split.ceilingApplied).toBe(false)
    })

    it("caps at the insurable-earnings ceiling", () => {
        const { split } = computeContribution(9000, FIXTURE_NAPSA, "NAPSA", ASOF)
        expect(split.chargedOn).toBe(5000)
        expect(split.employee).toBe(250) // 5% of the 5000 ceiling, not of 9000
        expect(split.ceilingApplied).toBe(true)
    })

    it("does not cap when no ceiling is configured", () => {
        const { split } = computeContribution(9000, FIXTURE_NHIMA, "NHIMA", ASOF)
        expect(split.chargedOn).toBe(9000)
        expect(split.employee).toBe(90) // 1% of 9000
        expect(split.ceilingApplied).toBe(false)
    })

    it("puts the whole contribution on the employee when no split is given", () => {
        const noSplit: StatutoryRate = { ...FIXTURE_NHIMA, employee_share: null, employer_share: null }
        const { split } = computeContribution(1000, noSplit, "NHIMA", ASOF)
        expect(split.employee).toBe(20) // the full 2% rate
        expect(split.employer).toBe(0)
    })
})

describe("gross to net", () => {
    const run = () =>
        computePayroll({ gross: 4000, asOf: ASOF, payeBands: FIXTURE_PAYE, napsa: FIXTURE_NAPSA, nhima: FIXTURE_NHIMA })

    it("computes each statutory deduction from gross, not from a running balance", () => {
        // NAPSA must be 5% of 4000, not 5% of gross-minus-PAYE.
        const r = run()
        expect(r.paye).toBe(700)
        expect(r.napsa.employee).toBe(200)
        expect(r.nhima.employee).toBe(40)
    })

    it("nets to gross minus the employee side only", () => {
        const r = run()
        expect(r.totalEmployeeDeductions).toBe(940) // 700 + 200 + 40
        expect(r.net).toBe(3060)
        expect(r.net).toBe(r.gross - r.totalEmployeeDeductions)
    })

    it("keeps employer contributions off the payslip total", () => {
        const r = run()
        expect(r.totalEmployerContributions).toBe(240) // 200 + 40
        expect(r.net).not.toBe(r.gross - r.totalEmployeeDeductions - r.totalEmployerContributions)
    })

    it("is deterministic", () => {
        // Compliance.md 5A: "A run for a given period and set of inputs
        // produces the same figures every time."
        expect(run()).toEqual(run())
    })

    it("produces an auditable derivation citing each source", () => {
        const r = run()
        const steps = r.derivation.map((d) => d.step)
        expect(steps).toContain("Gross")
        expect(steps).toContain("PAYE")
        expect(steps).toContain("NAPSA (employee)")
        expect(steps).toContain("NAPSA (employer)")
        expect(steps).toContain("Net pay")
        // Every statutory step carries a citation.
        for (const step of r.derivation.filter((d) => /PAYE|NAPSA|NHIMA/.test(d.step))) {
            expect(step.source).toBe(SRC)
        }
    })

    it("handles zero gross without dividing by anything", () => {
        const r = computePayroll({ gross: 0, asOf: ASOF, payeBands: FIXTURE_PAYE, napsa: FIXTURE_NAPSA, nhima: FIXTURE_NHIMA })
        expect(r.net).toBe(0)
        expect(r.totalEmployeeDeductions).toBe(0)
    })

    it("rejects a negative or non-finite gross", () => {
        const base = { asOf: ASOF, payeBands: FIXTURE_PAYE, napsa: FIXTURE_NAPSA, nhima: FIXTURE_NHIMA }
        expect(() => computePayroll({ ...base, gross: -1 })).toThrow(RangeError)
        expect(() => computePayroll({ ...base, gross: NaN })).toThrow(RangeError)
    })

    it("rounds every figure to whole ngwee", () => {
        const r = computePayroll({ gross: 3333.333, asOf: ASOF, payeBands: FIXTURE_PAYE, napsa: FIXTURE_NAPSA, nhima: FIXTURE_NHIMA })
        for (const value of [r.gross, r.paye, r.net, r.napsa.employee, r.nhima.employer]) {
            expect(Math.round(value * 100)).toBe(value * 100)
        }
    })
})
