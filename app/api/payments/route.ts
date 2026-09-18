import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"
import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { withDocumentNumber } from "@/lib/utils/document-numbers"
import { postPayment, reverseEntry } from "@/lib/ledger/post"
import { resolveInvoiceTotal, roundMoney } from "@/lib/money"
import { scrub } from "@/lib/api-errors"

export const dynamic = 'force-dynamic'

const createPaymentSchema = z.object({
    invoice_id: z.string().uuid(),
    amount: z.number().positive(),
    currency: z.string().default('ZMW'),
    method: z.enum(['cash', 'bank_transfer', 'mobile_money', 'card', 'other']),
    reference: z.string().optional(),
    receipt_number: z.string().optional(),
    // Date the money was actually received (the receipt modal lets the user
    // pick this) — without it Zod strips the field and the DB default wins.
    paid_at: z.string().optional()
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Columns every caller needs to compute the canonical invoice total.
// `invoice_items.total` is generated (quantity * unit_price) and carries no
// tax, so tax_amount / discount_amount / adjustment must be selected too.
const INVOICE_TOTAL_SELECT = "amount, discount_amount, adjustment, invoice_items(total, tax_amount)"

/**
 * Insert a payment row, letting the error propagate so `withDocumentNumber`
 * can recognise a receipt-number collision and retry.
 */
async function insertPayment(admin: any, paymentData: Record<string, any>, userId: string) {
    const { data, error } = await admin
        .from("payments")
        .insert({ ...paymentData, received_by_user_id: userId })
        .select()
        .single()

    if (error) throw error
    return data
}

/**
 * Re-derive an invoice's status from its payments.
 *
 * This deliberately mirrors the `sync_invoice_status` trigger installed by
 * scripts/053_fix_invoice_total_excludes_tax.sql, which fires on the same
 * writes. Both run, and both must produce the same value.
 *
 * Two prior bugs are fixed here:
 *   - It compared payments against the pre-tax subtotal, so a taxed invoice
 *     was marked 'paid' while the tax was still outstanding.
 *   - It wrote 'draft' whenever the paid total reached zero, so deleting the
 *     only payment on a sent invoice silently reverted it to a draft.
 */
async function reevaluateInvoiceStatus(admin: any, invoiceId: string) {
    const { data: invoice } = await admin
        .from("invoices")
        .select(`${INVOICE_TOTAL_SELECT}, status, due_date`)
        .eq("id", invoiceId)
        .single()

    if (!invoice) return

    // Never auto-promote a draft; it has not been issued yet.
    if (invoice.status === 'draft') return

    const { data: payments } = await admin
        .from("payments")
        .select("amount")
        .eq("invoice_id", invoiceId)

    if (!payments) return

    const totalDue = resolveInvoiceTotal(invoice, invoice.invoice_items)
    const totalPaid = roundMoney(payments.reduce((sum: number, p: any) => sum + (p.amount ?? 0), 0))

    let newStatus: string
    if (totalDue > 0 && totalPaid >= totalDue) {
        newStatus = 'paid'
    } else if (invoice.due_date && new Date(invoice.due_date) < new Date()) {
        newStatus = 'overdue'
    } else {
        newStatus = 'sent'
    }

    await admin.from("invoices").update({ status: newStatus }).eq("id", invoiceId)
}

// ---------------------------------------------------------------------------
// GET
// ---------------------------------------------------------------------------

export async function GET() {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const admin = await createAdminClient()
        const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()

        if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "payments:read")) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        }
        // FIX: join invoice and client so the view can render real invoice number and customer name in the PDF
        const { data: payments, error } = await admin
            .from("payments")
            .select("*, invoice:invoices(invoice_number, client:clients(name))")
            .order("paid_at", { ascending: false })

        if (error) throw error

        return NextResponse.json(payments)
    } catch (error) {
        console.error("Error fetching payments:", error)
        return NextResponse.json({ error: "Failed to fetch payments" }, { status: 500 })
    }
}

// ---------------------------------------------------------------------------
// POST
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        // Check Role: Only Admin or Bookkeeper can record funds
        const admin = await createAdminClient()
        const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()

        if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "payments:write")) {
            return NextResponse.json({ error: "Forbidden: Only Admin/Bookkeeper can record payments" }, { status: 403 })
        }

        const body = await request.json()
        const validation = createPaymentSchema.safeParse(body)
        if (!validation.success) {
            return NextResponse.json({ error: "Validation failed", details: validation.error.format() }, { status: 400 })
        }

        const { invoice_id, amount } = validation.data

        // 0. Prevent Overpayments — use the canonical tax-inclusive total.
        const { data: invoice } = await admin
            .from("invoices")
            .select(`${INVOICE_TOTAL_SELECT}, invoice_number, client_id, project_id`)
            .eq("id", invoice_id)
            .single()
        if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 })

        const { data: existingPayments } = await admin.from("payments").select("amount").eq("invoice_id", invoice_id)
        const totalPaid = roundMoney((existingPayments || []).reduce((sum: number, p: any) => sum + (p.amount ?? 0), 0))
        const invoiceTotal = resolveInvoiceTotal(invoice, invoice.invoice_items)
        const balanceDue = roundMoney(invoiceTotal - totalPaid)

        // Compare at cent precision. Both sides are rounded, so a half-cent
        // tolerance only absorbs float drift, never a real overpayment.
        if (roundMoney(amount) > balanceDue + 0.005) {
            return NextResponse.json({
                error: "Unprocessable Entity",
                details: `Payment amount exceeds balance due (balance: ${balanceDue.toFixed(2)})`,
            }, { status: 422 })
        }

        // 1. Record Payment.
        // The receipt number is allocated by MAX()+1, which races. A partial
        // unique index on payments.receipt_number (migration 058) makes the
        // loser's INSERT fail with 23505, and withDocumentNumber retries with
        // the next number instead of writing a duplicate.
        const paymentData = { ...validation.data }

        const payment = paymentData.receipt_number
            ? await insertPayment(admin, paymentData, user.id)
            : await withDocumentNumber(admin, 'payments', 'RCT', (receiptNumber) =>
                insertPayment(admin, { ...paymentData, receipt_number: receiptNumber }, user.id)
              )

        // 2. Post to General Ledger (cash-basis: Dr Cash/Bank, Cr Revenue)
        //
        // A ledger failure used to be console.error'd and swallowed: the money
        // was recorded, the journal entry was not, and nobody was told. The
        // trial balance then drifted from the payments table with no signal
        // that it had. Compliance.md 2 treats the ledger as load-bearing, so
        // the response now reports the failure while keeping the payment,
        // which is the safer half to retain: the cash physically arrived.
        let ledgerPosted = true
        let ledgerError: string | null = null
        try {
            await postPayment(admin, payment, {
                invoice_number: invoice.invoice_number,
                client_id: invoice.client_id,
                project_id: invoice.project_id,
            })
        } catch (ledgerErr) {
            ledgerPosted = false
            ledgerError = scrub(ledgerErr)
            console.error(`[ledger] posting failed for payment ${payment.id}: ${ledgerError}`)

            // Leave a durable marker. A console line in a serverless log is not
            // a reconciliation trail; this row is queryable.
            await admin.from("activity_logs").insert({
                actor_user_id: user.id,
                action: "ledger_posting_failed",
                entity_type: "payment",
                entity_id: payment.id,
                metadata: { reason: ledgerError, amount: payment.amount },
            })
        }

        // 3. Update Invoice Status
        await reevaluateInvoiceStatus(admin, invoice_id)

        // 207: the payment was recorded, part of the operation did not
        // complete. Silently returning 200 is what let the ledger drift.
        if (!ledgerPosted) {
            return NextResponse.json(
                {
                    ...payment,
                    warning: "Payment recorded, but it could not be posted to the general ledger. " +
                             "The trial balance will not include it until an admin reposts it.",
                    ledger_posted: false,
                },
                { status: 207 }
            )
        }

        return NextResponse.json(payment)

    } catch (error) {
        console.error("Error creating payment:", error)
        return NextResponse.json({ error: "Failed to record payment" }, { status: 500 })
    }
}

// ---------------------------------------------------------------------------
// PATCH
// ---------------------------------------------------------------------------

export async function PATCH(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const admin = await createAdminClient()
        const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()

        if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "payments:write")) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        }

        const { searchParams } = new URL(request.url)
        const id = searchParams.get('id')
        if (!id) return NextResponse.json({ error: "Missing ID" }, { status: 400 })

        const body = await request.json()
        const validation = createPaymentSchema.partial().safeParse(body)
        if (!validation.success) {
            return NextResponse.json({ error: "Validation failed" }, { status: 400 })
        }

        const { data: currentPayment } = await admin
            .from("payments")
            .select("invoice_id, amount, method, paid_at, journal_entry_id")
            .eq("id", id)
            .single()

        if (!currentPayment) {
            return NextResponse.json({ error: "Payment not found" }, { status: 404 })
        }

        // Overpayment guard: re-check the balance whenever the amount or the
        // target invoice is changing (moving a payment can also overpay).
        if (validation.data.amount !== undefined || validation.data.invoice_id !== undefined) {
            const invoiceId = validation.data.invoice_id ?? currentPayment.invoice_id
            const effectiveAmount = validation.data.amount ?? currentPayment.amount
            const { data: invoice } = await admin
                .from("invoices")
                .select(INVOICE_TOTAL_SELECT)
                .eq("id", invoiceId)
                .single()

            if (invoice) {
                const { data: allPayments } = await admin
                    .from("payments")
                    .select("amount")
                    .eq("invoice_id", invoiceId)
                    .neq("id", id) // exclude current payment from the sum

                const otherPaid = roundMoney((allPayments ?? []).reduce((s: number, p: any) => s + (p.amount ?? 0), 0))
                const invoiceTotal = resolveInvoiceTotal(invoice, invoice.invoice_items)
                const balanceDue = roundMoney(invoiceTotal - otherPaid)

                if (roundMoney(effectiveAmount) > balanceDue + 0.005) {
                    return NextResponse.json(
                        {
                            error: "Unprocessable Entity",
                            details: `Updated amount would exceed balance due (balance: ${balanceDue.toFixed(2)})`,
                        },
                        { status: 422 }
                    )
                }
            }
        }

        const { data: payment, error } = await admin
            .from("payments")
            .update(validation.data)
            .eq('id', id)
            .select()
            .single()

        if (error) throw error

        // Keep the general ledger in sync: if any field that feeds the journal
        // entry changed, reverse the old entry and repost from the updated row.
        const ledgerFieldsChanged =
            payment.amount !== currentPayment.amount ||
            payment.method !== currentPayment.method ||
            payment.paid_at !== currentPayment.paid_at ||
            payment.invoice_id !== currentPayment.invoice_id

        if (currentPayment.journal_entry_id && ledgerFieldsChanged) {
            try {
                await reverseEntry(admin, currentPayment.journal_entry_id, "Payment edited", user.id)
                const { data: invoice } = await admin
                    .from("invoices")
                    .select("invoice_number, client_id, project_id")
                    .eq("id", payment.invoice_id)
                    .single()
                await postPayment(admin, { ...payment, journal_entry_id: null }, {
                    invoice_number: invoice?.invoice_number,
                    client_id: invoice?.client_id,
                    project_id: invoice?.project_id,
                })
            } catch (ledgerErr) {
                console.error("Ledger re-posting failed for payment:", payment.id, ledgerErr)
            }
        }

        if (payment.invoice_id) {
            await reevaluateInvoiceStatus(admin, payment.invoice_id)
        }
        // If the payment moved to a different invoice, the old invoice's
        // status must be re-evaluated too (it may no longer be 'paid').
        if (currentPayment.invoice_id && currentPayment.invoice_id !== payment.invoice_id) {
            await reevaluateInvoiceStatus(admin, currentPayment.invoice_id)
        }

        return NextResponse.json(payment)
    } catch (error) {
        console.error("Error updating payment:", error)
        return NextResponse.json({ error: "Failed to update payment" }, { status: 500 })
    }
}

// ---------------------------------------------------------------------------
// DELETE
// ---------------------------------------------------------------------------

export async function DELETE(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const admin = await createAdminClient()
        const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()

        if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "payments:delete")) {
            return NextResponse.json({ error: "Forbidden: Admin Only" }, { status: 403 })
        }

        const { searchParams } = new URL(request.url)
        const id = searchParams.get('id')
        if (!id) return NextResponse.json({ error: "Missing ID" }, { status: 400 })

        const { data: payment } = await admin
            .from("payments")
            .select("invoice_id, journal_entry_id")
            .eq("id", id)
            .single()

        // Reverse the ledger entry before deleting the payment (FK cascades wipe lines)
        if (payment?.journal_entry_id) {
            try {
                await reverseEntry(admin, payment.journal_entry_id, "Payment deleted", user.id)
            } catch (revErr) {
                console.error("Failed to reverse payment entry:", revErr)
            }
        }

        const { error } = await admin.from("payments").delete().eq("id", id)
        if (error) throw error

        if (payment?.invoice_id) {
            await reevaluateInvoiceStatus(admin, payment.invoice_id)
        }

        return NextResponse.json({ success: true })
    } catch (error) {
        console.error("Error deleting payment:", error)
        return NextResponse.json({ error: "Failed to delete payment" }, { status: 500 })
    }
}
