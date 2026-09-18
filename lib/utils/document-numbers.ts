/**
 * Sequential document reference numbers: PREFIX-YYYYMM-NNNN, e.g. INV-202603-0001.
 *
 * The counter is MAX(existing number for this month) + 1, so deleted rows do
 * not cause reuse and the sequence resets each month.
 *
 * ON THE RACE, which the previous version documented and did not fix:
 *
 * MAX()+1 is read-then-write, so two concurrent requests can read the same
 * maximum and both claim the same number. Serialising in application code
 * cannot fix it, because the two requests may be in different serverless
 * instances.
 *
 * The fix is in the database. Migration 058 adds partial unique indexes on
 * `invoices.invoice_number` and `payments.receipt_number`, so the second
 * writer's INSERT fails with SQLSTATE 23505 instead of silently creating a
 * duplicate. `quote_number` already had a UNIQUE constraint.
 *
 * This module supplies the other half: `withDocumentNumber` retries on that
 * violation, re-reading the maximum each attempt. Under contention the loser
 * takes the next number rather than failing, and duplicate document numbers
 * are now structurally impossible rather than merely unlikely.
 */

const NUMBER_COLUMN: Record<'invoices' | 'quotes' | 'payments', string> = {
    invoices: 'invoice_number',
    quotes: 'quote_number',
    payments: 'receipt_number',
}

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = "23505"

export type DocumentTable = 'invoices' | 'quotes' | 'payments'

export async function generateDocumentNumber(
    adminClient: any,
    table: DocumentTable,
    prefix: string
): Promise<string> {
    const now = new Date()
    const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`

    const col = NUMBER_COLUMN[table]
    const monthPrefix = `${prefix}-${yyyymm}-`

    const { data, error } = await adminClient
        .from(table)
        .select(col)
        .like(col, `${monthPrefix}%`)
        .order(col, { ascending: false })
        .limit(1)

    if (error) {
        // Previously this fell back to a timestamp-derived suffix, which could
        // jump the sequence to an arbitrary value (e.g. INV-202603-8342) and
        // permanently strand every number below it. Failing is better than
        // corrupting the sequence: the caller retries or surfaces the error.
        throw new Error(`Could not allocate a ${table} document number: ${error.message}`)
    }

    const lastSuffix = data?.[0]?.[col]?.split('-').pop() ?? '0000'
    const parsed = parseInt(lastSuffix, 10)
    const next = Number.isFinite(parsed) ? parsed + 1 : 1

    return `${monthPrefix}${next.toString().padStart(4, '0')}`
}

/**
 * Allocate a document number and insert with it, retrying if another writer
 * took the same number first.
 *
 * `insert` receives the candidate number and must perform the insert, letting
 * any error propagate so the duplicate can be detected.
 *
 * Attempts are bounded: under heavy contention it is better to surface an
 * error than to spin.
 */
export async function withDocumentNumber<T>(
    adminClient: any,
    table: DocumentTable,
    prefix: string,
    insert: (documentNumber: string) => Promise<T>,
    maxAttempts = 5
): Promise<T> {
    let lastError: unknown

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const candidate = await generateDocumentNumber(adminClient, table, prefix)

        try {
            return await insert(candidate)
        } catch (err: any) {
            const code = err?.code ?? err?.details?.code
            const message = String(err?.message ?? "")

            const isDuplicate =
                code === UNIQUE_VIOLATION ||
                (message.includes("duplicate key") && message.includes(NUMBER_COLUMN[table]))

            if (!isDuplicate) throw err

            // Someone else took this number. Re-read the maximum and try again.
            lastError = err
        }
    }

    throw new Error(
        `Could not allocate a unique ${table} document number after ${maxAttempts} attempts: ` +
        `${lastError instanceof Error ? lastError.message : String(lastError)}`
    )
}

/** Exposed for tests. */
export const __internals = { NUMBER_COLUMN, UNIQUE_VIOLATION }
