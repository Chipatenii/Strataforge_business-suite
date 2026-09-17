import { createClient } from "@/lib/supabase/server"
import { Invoice } from "@/lib/types"
import { resolveInvoiceTotal, roundMoney } from "@/lib/money"

export async function getInvoices(filters?: { status?: string, projectId?: string }) {
    const supabase = await createClient()

    let query = supabase
        .from("invoices")
        .select("*, client:clients(name), project:projects(name)")
        .order("created_at", { ascending: false })

    if (filters?.status) {
        query = query.eq("status", filters.status)
    }
    if (filters?.projectId) {
        query = query.eq("project_id", filters.projectId)
    }

    const { data, error } = await query

    if (error) {
        console.error("Error fetching invoices:", error)
        return []
    }

    return data as Invoice[]
}

export async function getInvoiceById(id: string) {
    const supabase = await createClient()

    const { data, error } = await supabase
        .from("invoices")
        .select("*, items:invoice_items(*), payments:payments(*), client:clients(*), project:projects(*)")
        .eq("id", id)
        .single()

    if (error) {
        console.error(`Error fetching invoice ${id}:`, error)
        return null
    }

    return data as Invoice
}

/**
 * Compute the outstanding balance for an invoice.
 */
export async function getOutstandingBalance(invoiceId: string) {
    const invoice = await getInvoiceById(invoiceId)
    if (!invoice) return 0

    const total = computeInvoiceTotal(invoice)
    const paid = roundMoney(invoice.payments?.reduce((sum, p) => sum + (p.amount ?? 0), 0) ?? 0)

    return roundMoney(total - paid)
}

/**
 * Convenience wrapper for a fully-hydrated Invoice row.
 */
export function computeInvoiceTotal(invoice: Invoice): number {
    return resolveInvoiceTotal(invoice, invoice.items)
}

// The money arithmetic lives in lib/money.ts (a leaf module with no imports,
// so it is unit-testable without pulling in next/headers). Re-exported here
// so the existing call sites keep working.
export { roundMoney, resolveInvoiceTotal }
export type { InvoiceTotalItem, InvoiceTotalSource } from "@/lib/money"
