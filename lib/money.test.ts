import { describe, it, expect } from "vitest"
import { resolveInvoiceTotal, roundMoney, lineSubtotal } from "./money"

// ---------------------------------------------------------------------------
// Regression tests for Critical #3: invoices with tax were stored and
// collected at the pre-tax amount.
//
// `invoice_items.total` is GENERATED ALWAYS AS (quantity * unit_price), so it
// carries no tax, no invoice-level discount and no adjustment. The old
// implementation returned that figure whenever it was > 0, which meant a
// taxed invoice was marked paid without its tax and a payment for the true
// total was rejected as an overpayment.
//
// These assertions must stay in lockstep with the sync_invoice_amount trigger
// in scripts/053_fix_invoice_total_excludes_tax.sql.
// ---------------------------------------------------------------------------

describe("resolveInvoiceTotal", () => {
    it("includes tax (the bug that lost the full VAT on every invoice)", () => {
        // K1,000 of work at Zambia's 16% VAT. The old code returned 1000.
        const total = resolveInvoiceTotal(
            { amount: 1160, discount_amount: 0, adjustment: 0 },
            [{ total: 1000, tax_amount: 160 }]
        )
        expect(total).toBe(1160)
    })

    it("would have failed against the old pre-tax behaviour", () => {
        // Guards the specific regression: the sum of `total` alone is 1000,
        // and anything that returns 1000 here has reintroduced the bug.
        const items = [{ total: 1000, tax_amount: 160 }]
        const preTaxOnly = items.reduce((s, i) => s + i.total, 0)

        expect(preTaxOnly).toBe(1000)
        expect(resolveInvoiceTotal({ amount: 1160 }, items)).not.toBe(preTaxOnly)
    })

    it("subtracts the invoice-level discount", () => {
        const total = resolveInvoiceTotal(
            { discount_amount: 100, adjustment: 0 },
            [{ total: 1000, tax_amount: 160 }]
        )
        expect(total).toBe(1060)
    })

    it("adds the adjustment", () => {
        const total = resolveInvoiceTotal(
            { discount_amount: 0, adjustment: 40 },
            [{ total: 1000, tax_amount: 160 }]
        )
        expect(total).toBe(1200)
    })

    it("applies discount and adjustment together", () => {
        const total = resolveInvoiceTotal(
            { discount_amount: 250, adjustment: 15.5 },
            [
                { total: 1000, tax_amount: 160 },
                { total: 500, tax_amount: 80 },
            ]
        )
        // 1500 subtotal + 240 tax - 250 discount + 15.50 adjustment
        expect(total).toBe(1505.5)
    })

    it("sums tax across every line", () => {
        const total = resolveInvoiceTotal({}, [
            { total: 100, tax_amount: 16 },
            { total: 200, tax_amount: 32 },
            { total: 300, tax_amount: 48 },
        ])
        expect(total).toBe(696)
    })

    it("falls back to the header amount for legacy invoices with no items", () => {
        expect(resolveInvoiceTotal({ amount: 4200 }, [])).toBe(4200)
        expect(resolveInvoiceTotal({ amount: 4200 }, null)).toBe(4200)
        expect(resolveInvoiceTotal({ amount: 4200 }, undefined)).toBe(4200)
    })

    it("does NOT fall back to the header when items exist but sum to zero", () => {
        // The old `itemsTotal > 0 ? itemsTotal : amount` shape silently
        // reverted to a stale header amount here.
        expect(resolveInvoiceTotal({ amount: 9999 }, [{ total: 0, tax_amount: 0 }])).toBe(0)
    })

    it("derives the line subtotal when `total` was not selected", () => {
        // POST /api/invoices computes the header amount before the rows exist,
        // so the generated column is not available yet.
        const total = resolveInvoiceTotal({}, [
            { quantity: 3, unit_price: 250, tax_amount: 120 },
        ])
        expect(total).toBe(870)
    })

    it("treats missing tax, discount and adjustment as zero", () => {
        expect(resolveInvoiceTotal({}, [{ total: 500 }])).toBe(500)
        expect(resolveInvoiceTotal(null, [{ total: 500 }])).toBe(500)
    })

    it("rounds to whole cents so the DB and the app agree", () => {
        // 3 x 10.10 @ 16% is 35.147999999999996 in IEEE-754.
        const total = resolveInvoiceTotal({}, [
            { total: 10.1, tax_amount: 1.616 },
            { total: 10.1, tax_amount: 1.616 },
            { total: 10.1, tax_amount: 1.616 },
        ])
        expect(total).toBe(35.15)
        // The exact displayed amount must be payable in full.
        expect(total - 35.15).toBe(0)
    })

    it("can go negative when the discount exceeds the line total", () => {
        // The API rejects this with a 400; the helper reports it truthfully
        // rather than clamping and hiding the data error.
        expect(resolveInvoiceTotal({ discount_amount: 500 }, [{ total: 100 }])).toBe(-400)
    })
})

describe("roundMoney", () => {
    it("rounds to two decimal places", () => {
        expect(roundMoney(35.147999999999996)).toBe(35.15)
        expect(roundMoney(0.1 + 0.2)).toBe(0.3)
        expect(roundMoney(1234.5678)).toBe(1234.57)
    })

    it("rounds half up at the cent boundary", () => {
        expect(roundMoney(1.005)).toBe(1.01)
        expect(roundMoney(2.675)).toBe(2.68)
    })

    it("leaves exact values untouched", () => {
        expect(roundMoney(0)).toBe(0)
        expect(roundMoney(1160)).toBe(1160)
        expect(roundMoney(-400)).toBe(-400)
    })

    it("returns 0 for non-finite input instead of propagating NaN", () => {
        expect(roundMoney(NaN)).toBe(0)
        expect(roundMoney(Infinity)).toBe(0)
        expect(roundMoney(-Infinity)).toBe(0)
    })
})

describe("lineSubtotal", () => {
    it("prefers the stored generated column", () => {
        expect(lineSubtotal({ total: 999, quantity: 1, unit_price: 1 })).toBe(999)
    })

    it("falls back to quantity * unit_price", () => {
        expect(lineSubtotal({ quantity: 4, unit_price: 12.5 })).toBe(50)
    })

    it("treats a zero total as a real value, not as missing", () => {
        expect(lineSubtotal({ total: 0, quantity: 5, unit_price: 100 })).toBe(0)
    })

    it("handles missing factors", () => {
        expect(lineSubtotal({})).toBe(0)
        expect(lineSubtotal({ quantity: 3 })).toBe(0)
    })
})

// ---------------------------------------------------------------------------
// The overpayment guard in app/api/payments/route.ts is the reason the
// rounding above has to be exact. These assertions encode the arithmetic that
// guard performs.
// ---------------------------------------------------------------------------

describe("overpayment guard arithmetic", () => {
    const EPSILON = 0.005

    function isOverpayment(amount: number, invoiceTotal: number, alreadyPaid: number) {
        const balanceDue = roundMoney(invoiceTotal - roundMoney(alreadyPaid))
        return roundMoney(amount) > balanceDue + EPSILON
    }

    it("accepts payment of the full tax-inclusive total", () => {
        const total = resolveInvoiceTotal({}, [{ total: 1000, tax_amount: 160 }])
        expect(isOverpayment(1160, total, 0)).toBe(false)
    })

    it("rejects payment of more than the total", () => {
        const total = resolveInvoiceTotal({}, [{ total: 1000, tax_amount: 160 }])
        expect(isOverpayment(1200, total, 0)).toBe(true)
    })

    it("accepts the exact displayed amount on a float-lossy invoice", () => {
        // Previously rejected: 35.15 > 35.147999999999996
        const total = resolveInvoiceTotal({}, [
            { total: 10.1, tax_amount: 1.616 },
            { total: 10.1, tax_amount: 1.616 },
            { total: 10.1, tax_amount: 1.616 },
        ])
        expect(isOverpayment(35.15, total, 0)).toBe(false)
    })

    it("accounts for payments already recorded", () => {
        const total = resolveInvoiceTotal({}, [{ total: 1000, tax_amount: 160 }])
        expect(isOverpayment(160, total, 1000)).toBe(false)
        expect(isOverpayment(161, total, 1000)).toBe(true)
    })

    it("does not let the half-cent tolerance absorb a real overpayment", () => {
        const total = resolveInvoiceTotal({}, [{ total: 100, tax_amount: 0 }])
        expect(isOverpayment(100.01, total, 0)).toBe(true)
    })
})
