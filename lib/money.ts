/**
 * Money arithmetic shared by the API routes, the data layer and the tests.
 *
 * This module has no imports on purpose. It is the single definition of what
 * an invoice is worth, and it must stay in lockstep with the
 * `sync_invoice_amount` trigger in
 * scripts/053_fix_invoice_total_excludes_tax.sql.
 */

/**
 * Round to whole cents.
 *
 * Money moves through this codebase as IEEE-754 doubles, so a total like
 * 3 x 10.10 @ 16% lands on 35.147999999999996. Postgres stores these columns
 * as `numeric` and migration 053 rounds to 2dp on write, so the app has to
 * round identically or the overpayment guard rejects the exact amount the UI
 * displayed. `Number.EPSILON` nudges values sitting a hair below the .005
 * boundary (e.g. 1.005) up to the cent a human expects.
 */
export function roundMoney(value: number): number {
    if (!Number.isFinite(value)) return 0
    return Math.round((value + Number.EPSILON) * 100) / 100
}

export interface InvoiceTotalItem {
    /**
     * The generated column `invoice_items.total`, defined as
     * GENERATED ALWAYS AS (quantity * unit_price) STORED.
     * It excludes tax by definition.
     */
    total?: number | null
    quantity?: number | null
    unit_price?: number | null
    tax_amount?: number | null
}

export interface InvoiceTotalSource {
    amount?: number | null
    discount_amount?: number | null
    adjustment?: number | null
}

/**
 * The canonical invoice total.
 *
 *     SUM(quantity * unit_price) + SUM(tax_amount) - discount_amount + adjustment
 *
 * Shared by app/api/invoices/route.ts, the payments overpayment guard in
 * app/api/payments/route.ts, and the sync_invoice_amount trigger. All three
 * must agree; the database recomputes this figure on every line-item write,
 * so any divergence is silently overwritten rather than surfaced.
 *
 * Previously this returned `SUM(invoice_items.total)` whenever that was > 0.
 * Because that column is generated from quantity * unit_price it carries no
 * tax, no discount and no adjustment, so a taxed invoice was treated as fully
 * paid once the pre-tax amount arrived, and a payment for the true total was
 * rejected as an overpayment.
 *
 * With no line items the header `amount` is the only source of truth (legacy
 * flat-amount invoices), so it is returned as-is.
 */
export function resolveInvoiceTotal(
    invoice: InvoiceTotalSource | null | undefined,
    items: InvoiceTotalItem[] | null | undefined
): number {
    const lines = items ?? []

    if (lines.length === 0) {
        return roundMoney(invoice?.amount ?? 0)
    }

    const subtotal = lines.reduce((sum, item) => sum + lineSubtotal(item), 0)
    const tax = lines.reduce((sum, item) => sum + (item.tax_amount ?? 0), 0)

    return roundMoney(
        subtotal + tax - (invoice?.discount_amount ?? 0) + (invoice?.adjustment ?? 0)
    )
}

/**
 * Prefer the stored generated column; fall back to the raw factors for
 * callers that have not persisted the line yet (e.g. POST /api/invoices
 * computing the header amount before the items exist).
 */
export function lineSubtotal(item: InvoiceTotalItem): number {
    if (typeof item.total === "number" && Number.isFinite(item.total)) {
        return item.total
    }
    return (item.quantity ?? 0) * (item.unit_price ?? 0)
}
