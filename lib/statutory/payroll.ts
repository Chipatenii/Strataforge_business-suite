/**
 * Gross-to-net payroll computation.
 *
 * Compliance.md 5A. Every rate, band and ceiling is supplied by the caller
 * from `statutory_rates` (scripts/057), resolved for the period being paid.
 * Nothing in this file knows a Zambian tax figure, and that is deliberate:
 * Compliance.md 9.3 lists all of them as requiring verification against the
 * current budget, so a constant here would be a guess with a long half-life.
 *
 * The module is pure. No database, no clock, no environment. Same inputs give
 * the same payslip every time, which is what Compliance.md 5A means by
 * "deterministic, reproducible payroll runs", and it makes the arithmetic
 * testable without fixtures that assert a rate.
 *
 * KNOWN GAP, recorded in COMPLIANCE_GAPS.md: Compliance.md 5 and 5A require
 * BigDecimal or a dedicated Money type and forbid float/double for currency.
 * These are TypeScript `number`s, which are IEEE-754 doubles. The decision on
 * record is to defer exact money to BigDecimal when the Java backend lands, so
 * every figure here is rounded to whole ngwee at each statutory step via
 * `roundMoney`, and the rounding order is defined once (below) rather than
 * varying per caller. That bounds the error; it does not remove it.
 */

import { roundMoney } from "@/lib/money"

export class MissingRateError extends Error {
    constructor(rateType: string, asOf: string) {
        super(
            `No ${rateType} rate is configured for ${asOf}. ` +
            `Add a verified row to statutory_rates covering that date before running payroll.`
        )
        this.name = "MissingRateError"
    }
}

/** One row from `statutory_rates`. */
export interface StatutoryRate {
    rate_type: "vat" | "turnover_tax" | "paye" | "napsa" | "nhima" | "wht"
    effective_from: string
    effective_to?: string | null
    band_lower?: number | null
    band_upper?: number | null
    rate: number
    fixed_amount?: number | null
    ceiling?: number | null
    employee_share?: number | null
    employer_share?: number | null
    source: string
}

export interface PayrollInput {
    /** Gross pay for the period, in ZMW. */
    gross: number
    /** Period date, used only for the audit trail; rate selection happens upstream. */
    asOf: string
    /** PAYE bands effective for the period, any order. */
    payeBands: StatutoryRate[]
    /** Single NAPSA row, or null if not applicable to this employee. */
    napsa: StatutoryRate | null
    /** Single NHIMA row, or null. */
    nhima: StatutoryRate | null
}

export interface ContributionSplit {
    employee: number
    employer: number
    /** The earnings the contribution was actually charged on, after any ceiling. */
    chargedOn: number
    ceilingApplied: boolean
}

export interface PayrollResult {
    gross: number
    paye: number
    napsa: ContributionSplit
    nhima: ContributionSplit
    totalEmployeeDeductions: number
    net: number
    /** What the employer owes on top of gross. */
    totalEmployerContributions: number
    /**
     * Compliance.md 5A: "For each payslip, the derivation from gross to net
     * (each deduction, each contribution, the config version and effective date
     * used) is reconstructable for audit."
     */
    derivation: DerivationStep[]
}

export interface DerivationStep {
    step: string
    detail: string
    amount: number
    /** Citation from statutory_rates.source, so a payslip can be defended. */
    source?: string
}

/**
 * Progressive PAYE.
 *
 * Bands are [band_lower, band_upper) with `fixed_amount` the cumulative tax at
 * band_lower, so only the band containing `gross` is evaluated. A top band has
 * band_upper null.
 */
export function computePaye(gross: number, bands: StatutoryRate[], asOf: string): { tax: number; steps: DerivationStep[] } {
    if (!bands || bands.length === 0) throw new MissingRateError("paye", asOf)

    const sorted = [...bands].sort((a, b) => (a.band_lower ?? 0) - (b.band_lower ?? 0))

    // The lowest band must start at 0, otherwise there is a hole below it and
    // the tax-free threshold is ambiguous rather than zero.
    if ((sorted[0].band_lower ?? 0) > 0) {
        throw new MissingRateError("paye (no band covering the tax-free threshold)", asOf)
    }

    const band = sorted.find((b) => {
        const lower = b.band_lower ?? 0
        const upper = b.band_upper ?? Number.POSITIVE_INFINITY
        return gross >= lower && gross < upper
    })

    if (!band) throw new MissingRateError(`paye (no band covering gross ${gross})`, asOf)

    const lower = band.band_lower ?? 0
    const base = band.fixed_amount ?? 0
    const taxable = Math.max(0, gross - lower)
    const tax = roundMoney(base + taxable * band.rate)

    return {
        tax,
        steps: [{
            step: "PAYE",
            detail:
                `gross ${gross.toFixed(2)} falls in band from ${lower.toFixed(2)}` +
                `${band.band_upper != null ? ` to ${band.band_upper.toFixed(2)}` : " and above"}; ` +
                `${base.toFixed(2)} + ${(band.rate * 100).toFixed(2)}% of ${taxable.toFixed(2)}`,
            amount: tax,
            source: band.source,
        }],
    }
}

/**
 * A contribution with an optional ceiling on insurable earnings and an
 * employee/employer split.
 *
 * `rate` is the combined rate; `employee_share` and `employer_share` are the
 * fractions of the charged earnings each side pays. When the shares are absent
 * the whole contribution falls on the employee, which is the conservative
 * reading for a payslip: it never understates the deduction.
 */
export function computeContribution(
    gross: number,
    config: StatutoryRate | null,
    label: string,
    asOf: string
): { split: ContributionSplit; steps: DerivationStep[] } {
    if (!config) throw new MissingRateError(label.toLowerCase(), asOf)

    const ceiling = config.ceiling ?? null
    const ceilingApplied = ceiling != null && gross > ceiling
    const chargedOn = roundMoney(ceilingApplied ? (ceiling as number) : gross)

    const employeeRate = config.employee_share ?? config.rate
    const employerRate = config.employer_share ?? 0

    const employee = roundMoney(chargedOn * employeeRate)
    const employer = roundMoney(chargedOn * employerRate)

    return {
        split: { employee, employer, chargedOn, ceilingApplied },
        steps: [
            {
                step: `${label} (employee)`,
                detail:
                    `${(employeeRate * 100).toFixed(2)}% of ${chargedOn.toFixed(2)}` +
                    (ceilingApplied ? ` (capped at the ${(ceiling as number).toFixed(2)} ceiling)` : ""),
                amount: employee,
                source: config.source,
            },
            {
                step: `${label} (employer)`,
                detail: `${(employerRate * 100).toFixed(2)}% of ${chargedOn.toFixed(2)}`,
                amount: employer,
                source: config.source,
            },
        ],
    }
}

/**
 * Full gross-to-net.
 *
 * Rounding order, defined once here so every caller matches (Compliance.md 5A:
 * "Ordering and rounding for statutory deductions defined once and reused"):
 *   1. Round gross to whole ngwee.
 *   2. Compute each statutory deduction independently from that rounded gross,
 *      rounding each to whole ngwee. Deductions are NOT chained, so NAPSA is
 *      not charged on gross-minus-PAYE.
 *   3. Net = rounded gross minus the sum of the rounded employee deductions.
 */
export function computePayroll(input: PayrollInput): PayrollResult {
    const { asOf } = input

    if (!Number.isFinite(input.gross) || input.gross < 0) {
        throw new RangeError(`Gross pay must be a non-negative number, got ${input.gross}`)
    }

    const gross = roundMoney(input.gross)
    const derivation: DerivationStep[] = [
        { step: "Gross", detail: `gross pay for period ${asOf}`, amount: gross },
    ]

    const paye = computePaye(gross, input.payeBands, asOf)
    derivation.push(...paye.steps)

    const napsa = computeContribution(gross, input.napsa, "NAPSA", asOf)
    derivation.push(...napsa.steps)

    const nhima = computeContribution(gross, input.nhima, "NHIMA", asOf)
    derivation.push(...nhima.steps)

    const totalEmployeeDeductions = roundMoney(
        paye.tax + napsa.split.employee + nhima.split.employee
    )
    const totalEmployerContributions = roundMoney(
        napsa.split.employer + nhima.split.employer
    )
    const net = roundMoney(gross - totalEmployeeDeductions)

    derivation.push(
        { step: "Total employee deductions", detail: "PAYE + NAPSA + NHIMA employee side", amount: totalEmployeeDeductions },
        { step: "Net pay", detail: "gross minus employee deductions", amount: net },
        { step: "Total employer contributions", detail: "NAPSA + NHIMA employer side, payable on top of gross", amount: totalEmployerContributions },
    )

    return {
        gross,
        paye: paye.tax,
        napsa: napsa.split,
        nhima: nhima.split,
        totalEmployeeDeductions,
        net,
        totalEmployerContributions,
        derivation,
    }
}
