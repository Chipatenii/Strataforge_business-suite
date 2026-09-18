import type { SupabaseClient } from "@supabase/supabase-js"
import { MissingRateError, type StatutoryRate } from "./payroll"

/**
 * Reads effective-dated statutory rates from `statutory_rates` (scripts/057).
 *
 * Compliance.md 5: "historical transactions and payroll runs keep the rate
 * that applied at their date". Every lookup therefore takes the document's own
 * date, never `now()`. Re-running a March payroll in June must produce March's
 * figures.
 *
 * The table ships empty. Every function here throws `MissingRateError` rather
 * than returning a default, so an unconfigured system refuses to compute
 * instead of inventing a rate. That is the whole point: Compliance.md 9.3
 * lists every Zambian figure as requiring verification against the current
 * budget before anything relies on it.
 */

const JURISDICTION = "ZM"

/**
 * Rows of one type in force on `asOf`.
 *
 * A row is in force when effective_from <= asOf and (effective_to is null or
 * effective_to > asOf). Rates are closed by setting effective_to and inserting
 * a successor, never by updating in place, so history stays intact.
 */
export async function getRates(
    client: SupabaseClient,
    rateType: StatutoryRate["rate_type"],
    asOf: string,
    jurisdiction: string = JURISDICTION
): Promise<StatutoryRate[]> {
    const { data, error } = await client
        .from("statutory_rates")
        .select("rate_type, effective_from, effective_to, band_lower, band_upper, rate, fixed_amount, ceiling, employee_share, employer_share, source")
        .eq("jurisdiction", jurisdiction)
        .eq("rate_type", rateType)
        .lte("effective_from", asOf)
        .or(`effective_to.is.null,effective_to.gt.${asOf}`)
        .order("band_lower", { ascending: true, nullsFirst: true })

    if (error) {
        throw new Error(`Could not read ${rateType} rates: ${error.message}`)
    }

    // Postgres `numeric` arrives as a string over PostgREST. Coerce once, here,
    // so nothing downstream multiplies a string by a number.
    return (data ?? []).map((row) => ({
        ...row,
        rate: Number(row.rate),
        fixed_amount: row.fixed_amount == null ? 0 : Number(row.fixed_amount),
        band_lower: row.band_lower == null ? null : Number(row.band_lower),
        band_upper: row.band_upper == null ? null : Number(row.band_upper),
        ceiling: row.ceiling == null ? null : Number(row.ceiling),
        employee_share: row.employee_share == null ? null : Number(row.employee_share),
        employer_share: row.employer_share == null ? null : Number(row.employer_share),
    })) as StatutoryRate[]
}

/** Exactly one row, for rate types that are not banded. Throws if absent. */
export async function getSingleRate(
    client: SupabaseClient,
    rateType: StatutoryRate["rate_type"],
    asOf: string
): Promise<StatutoryRate> {
    const rates = await getRates(client, rateType, asOf)
    if (rates.length === 0) throw new MissingRateError(rateType, asOf)
    if (rates.length > 1) {
        throw new Error(
            `${rates.length} overlapping ${rateType} rates are in force on ${asOf}. ` +
            `Close the superseded one by setting effective_to.`
        )
    }
    return rates[0]
}

/** The VAT rate in force on a date, as a fraction. */
export async function getVatRate(client: SupabaseClient, asOf: string): Promise<number> {
    return (await getSingleRate(client, "vat", asOf)).rate
}

/**
 * Everything a payroll run needs for one period, in one place, so a run cannot
 * half-resolve and compute with a stale mix.
 */
export async function getPayrollRates(client: SupabaseClient, asOf: string) {
    const [payeBands, napsa, nhima] = await Promise.all([
        getRates(client, "paye", asOf),
        getSingleRate(client, "napsa", asOf),
        getSingleRate(client, "nhima", asOf),
    ])

    if (payeBands.length === 0) throw new MissingRateError("paye", asOf)

    return { payeBands, napsa, nhima }
}

/**
 * Whether payroll can run for a period at all.
 *
 * Lets a UI disable the action and explain why, instead of surfacing a 500
 * from the first missing rate.
 */
export async function payrollRatesConfigured(
    client: SupabaseClient,
    asOf: string
): Promise<{ ready: boolean; missing: string[] }> {
    const missing: string[] = []

    const [paye, napsa, nhima] = await Promise.all([
        getRates(client, "paye", asOf),
        getRates(client, "napsa", asOf),
        getRates(client, "nhima", asOf),
    ])

    if (paye.length === 0) missing.push("PAYE bands")
    if (napsa.length === 0) missing.push("NAPSA rate and ceiling")
    if (nhima.length === 0) missing.push("NHIMA rate")

    return { ready: missing.length === 0, missing }
}
