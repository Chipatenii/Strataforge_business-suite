import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { hasPermission, type Permission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"
import { type NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { generateDocumentNumber, withDocumentNumber } from "@/lib/utils/document-numbers"
import { resolveInvoiceTotal } from "@/lib/money"

const createInvoiceSchema = z.object({
    client_id: z.string().uuid(),
    project_id: z.string().uuid().optional().nullable(),
    amount: z.number().min(0),
    currency: z.string().default('ZMW'),
    status: z.enum(['draft', 'sent', 'paid', 'overdue', 'cancelled']).default('draft'),
    due_date: z.string().optional(), // Date string
    invoice_number: z.string().optional(),
    order_number: z.string().optional(),
    terms: z.string().optional(),
    customer_notes: z.string().optional(),
    discount_rate: z.number().min(0).default(0),
    discount_amount: z.number().min(0).default(0),
    adjustment: z.number().default(0),
    is_tax_inclusive: z.boolean().default(false)
})

const updateInvoiceSchema = createInvoiceSchema.partial()

async function checkPermission(_request: NextRequest, required: Permission) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return { error: "Unauthorized", status: 401 }

        const admin = await createAdminClient()
        const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()

        if (!hasPermission(profile?.role as UserProfile["role"] | undefined, required)) {
            return { error: "Forbidden", status: 403 }
        }
        return { user }
    } catch (error) {
        console.error("Auth permission check failed:", error)
        return { error: "Internal Server Error", status: 500 }
    }
}

export async function GET(request: NextRequest) {
    const perm = await checkPermission(request, "invoices:read")
    if (perm.error) return NextResponse.json({ error: perm.error }, { status: perm.status })

    try {
        const admin = await createAdminClient()
        const { searchParams } = new URL(request.url)
        const id = searchParams.get('id')
        const clientId = searchParams.get('client_id')
        const status = searchParams.get('status')

        if (id) {
            // Fetch single invoice with details
            const { data: invoice, error } = await admin
                .from("invoices")
                .select(`
                    *,
                    client:clients(name, location, phone, email),
                    project:projects(name),
                    items:invoice_items(*),
                    payments(*)
                `)
                .eq('id', id)
                .single()

            if (error) throw error
            return NextResponse.json(invoice)
        }

        let query = admin.from("invoices").select(`
            *,
            client:clients(name, location, phone, email),
            project:projects(name)
        `).order("created_at", { ascending: false })

        if (clientId) query = query.eq('client_id', clientId)
        if (status) query = query.eq('status', status)

        const { data: invoices, error } = await query

        if (error) throw error
        return NextResponse.json(invoices)
    } catch (error) {
        console.error("Error fetching invoices:", error)
        return NextResponse.json({ error: "Failed to fetch invoices" }, { status: 500 })
    }
}

export async function POST(request: NextRequest) {
    const perm = await checkPermission(request, "invoices:write")
    if (perm.error || !perm.user) return NextResponse.json({ error: perm.error || "Unauthorized" }, { status: perm.status || 401 })

    try {
        const body = await request.json()

        // Extended schema for Line Items validation
        const createInvoiceWithItems = createInvoiceSchema.extend({
            items: z.array(z.object({
                description: z.string(),
                quantity: z.number().min(0),
                unit_price: z.number().min(0),
                tax_rate: z.number().min(0).default(0),
                tax_amount: z.number().min(0).default(0)
            })).optional()
        })

        const validation = createInvoiceWithItems.safeParse(body)
        if (!validation.success) {
            return NextResponse.json({ error: "Validation failed", details: validation.error.format() }, { status: 400 })
        }

        const { items, ...invoiceData } = validation.data
        const admin = await createAdminClient()

        // Auto-generate invoice number if not supplied.
        // Allocation races (MAX()+1), so a partial unique index on
        // invoices.invoice_number (migration 058) rejects a duplicate and the
        // insert below is retried with the next number.
        const needsGeneratedNumber = !invoiceData.invoice_number

        // 1. Create Invoice
        // Calculate total amount correctly on server side to ensure data integrity.
        // Must stay identical to resolveInvoiceTotal() and to the
        // sync_invoice_amount trigger (scripts/053), which recomputes this
        // value the moment the line items below are inserted.
        if (items && items.length > 0) {
            invoiceData.amount = resolveInvoiceTotal(invoiceData, items)

            if (invoiceData.amount < 0) {
                return NextResponse.json({ error: "Validation failed", details: "Calculated final amount cannot be negative" }, { status: 400 })
            }
        }

        const insertInvoice = async (invoiceNumber?: string) => {
            const { data, error } = await admin
                .from("invoices")
                .insert({
                    ...invoiceData,
                    ...(invoiceNumber ? { invoice_number: invoiceNumber } : {}),
                    created_by_user_id: perm.user.id,
                })
                .select()
                .single()

            if (error) throw error
            return data
        }

        const invoice = needsGeneratedNumber
            ? await withDocumentNumber(admin, 'invoices', 'INV', insertInvoice)
            : await insertInvoice()

        // 2. Create Line Items
        if (items && items.length > 0 && invoice) {
            // `total` is omitted on purpose: invoice_items.total is
            // GENERATED ALWAYS AS (quantity * unit_price) STORED, so Postgres
            // computes it. Sending an explicit value is rejected with 428C9.
            const itemsWithId = items.map(item => ({
                invoice_id: invoice.id,
                description: item.description,
                quantity: item.quantity,
                unit_price: item.unit_price,
                tax_rate: item.tax_rate,
                tax_amount: item.tax_amount,
            }))

            const { error: itemsError } = await admin
                .from("invoice_items")
                .insert(itemsWithId)

            if (itemsError) {
                // Compensating rollback: delete the orphaned invoice header so we don't leave partial data
                await admin.from("invoices").delete().eq("id", invoice.id)
                console.error("Failed to insert items for invoice " + invoice.id + " — invoice rolled back", itemsError)
                throw itemsError
            }
        }

        return NextResponse.json(invoice)
    } catch (error) {
        console.error("Error creating invoice:", error)
        return NextResponse.json({ error: "Failed to create invoice" }, { status: 500 })
    }
}

export async function PATCH(request: NextRequest) {
    const perm = await checkPermission(request, "invoices:write")
    if (perm.error || !perm.user) return NextResponse.json({ error: perm.error || "Unauthorized" }, { status: perm.status || 401 })

    try {
        const { searchParams } = new URL(request.url)
        const id = searchParams.get('id')
        if (!id) return NextResponse.json({ error: "Missing ID" }, { status: 400 })

        const body = await request.json()

        // Extended schema for Line Items validation
        const updateInvoiceWithItems = updateInvoiceSchema.extend({
            items: z.array(z.object({
                description: z.string(),
                quantity: z.number().min(0),
                unit_price: z.number().min(0),
                tax_rate: z.number().min(0).default(0),
                tax_amount: z.number().min(0).default(0)
            })).optional()
        })

        const validation = updateInvoiceWithItems.safeParse(body)
        if (!validation.success) {
            return NextResponse.json({ error: "Validation failed", details: validation.error.format() }, { status: 400 })
        }

        const { items, ...invoiceData } = validation.data
        const admin = await createAdminClient()

        // Marking an invoice paid is a money decision, not an edit. The
        // `invoices:mark_paid` permission exists and is deliberately withheld
        // from virtual_assistant (lib/permissions.ts, "Can send reminders,
        // cannot mark paid"), but nothing enforced it: the whole route was
        // gated on `invoices:write`, so a VA could PATCH {status:'paid'} and
        // settle an invoice nobody had paid.
        if (invoiceData.status !== undefined) {
            const { data: current } = await admin
                .from("invoices")
                .select("status")
                .eq("id", id)
                .maybeSingle()

            if (!current) return NextResponse.json({ error: "Invoice not found" }, { status: 404 })

            if (invoiceData.status !== current.status && invoiceData.status === "paid") {
                const { data: profile } = await admin
                    .from("profiles").select("role").eq("id", perm.user.id).single()

                if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "invoices:mark_paid")) {
                    return NextResponse.json(
                        { error: "Forbidden: marking an invoice paid requires the invoices:mark_paid permission" },
                        { status: 403 }
                    )
                }
            }
        }

        // 1. Recalculate if items provided.
        // The schema is `.partial()`, so a caller may send items without
        // resending discount_amount / adjustment. The sync_invoice_amount
        // trigger always reads those from the stored row, so fall back to the
        // stored values here too -- otherwise the API would return a total
        // computed with a zero discount while the database stored a different
        // one.
        if (items && items.length > 0) {
            const { data: storedInvoice } = await admin
                .from("invoices")
                .select("discount_amount, adjustment")
                .eq("id", id)
                .single()

            const header = {
                discount_amount: invoiceData.discount_amount ?? storedInvoice?.discount_amount ?? 0,
                adjustment: invoiceData.adjustment ?? storedInvoice?.adjustment ?? 0,
            }

            invoiceData.amount = resolveInvoiceTotal(header, items)

            if (invoiceData.amount < 0) {
                return NextResponse.json({ error: "Validation failed", details: "Calculated final amount cannot be negative" }, { status: 400 })
            }
        }

        // 2. Update Invoice
        const { data: invoice, error } = await admin
            .from("invoices")
            .update(invoiceData)
            .eq('id', id)
            .select()
            .single()

        if (error) throw error

        // 3. Update Items (Safe Replace strategy)
        if (items !== undefined) {
            // FIX: delete old items first so a failed insert leaves zero items (not doubled); tradeoff documented in commit
            const { error: deleteError } = await admin
                .from("invoice_items")
                .delete()
                .eq("invoice_id", id)
            if (deleteError) throw deleteError

            if (items.length > 0) {
                // `total` omitted: generated column, see POST above.
                const itemsWithId = items.map(item => ({
                    invoice_id: id,
                    description: item.description,
                    quantity: item.quantity,
                    unit_price: item.unit_price,
                    tax_rate: item.tax_rate || 0,
                    tax_amount: item.tax_amount || 0,
                }))
                const { error: itemsError } = await admin
                    .from("invoice_items")
                    .insert(itemsWithId)
                if (itemsError) throw itemsError
            }
        }

        return NextResponse.json(invoice)
    } catch (error) {
        console.error("Error updating invoice:", error)
        return NextResponse.json({ error: "Failed to update invoice" }, { status: 500 })
    }
}

export async function DELETE(request: NextRequest) {
    const perm = await checkPermission(request, "invoices:write")
    if (perm.error) return NextResponse.json({ error: perm.error }, { status: perm.status })

    try {
        const { searchParams } = new URL(request.url)
        const id = searchParams.get('id')
        if (!id) return NextResponse.json({ error: "Missing ID" }, { status: 400 })

        const admin = await createAdminClient()

        // Delete items first (though FK should handle it, explicit is safer)
        await admin.from("invoice_items").delete().eq('invoice_id', id)

        const { error } = await admin
            .from("invoices")
            .delete()
            .eq('id', id)

        if (error) throw error
        return NextResponse.json({ success: true })
    } catch (error) {
        console.error("Error deleting invoice:", error)
        return NextResponse.json({ error: "Failed to delete invoice" }, { status: 500 })
    }
}
