import { describe, it, expect, vi } from "vitest"
import { generateDocumentNumber, withDocumentNumber } from "./document-numbers"

// Regression tests for finding 11: document numbers could collide silently.
// MAX()+1 is read-then-write, so two concurrent requests claim the same
// number. The partial unique indexes in migration 058 make the loser's INSERT
// fail with 23505; withDocumentNumber is the retry half.

function mockClient(existing: string | null, column = "invoice_number") {
    return {
        from: () => ({
            select: () => ({
                like: () => ({
                    order: () => ({
                        limit: async () => ({
                            data: existing ? [{ [column]: existing }] : [],
                            error: null,
                        }),
                    }),
                }),
            }),
        }),
    }
}

function failingClient(message = "connection lost") {
    return {
        from: () => ({
            select: () => ({
                like: () => ({
                    order: () => ({
                        limit: async () => ({ data: null, error: { message } }),
                    }),
                }),
            }),
        }),
    }
}

const duplicateError = Object.assign(new Error("duplicate key value violates unique constraint"), {
    code: "23505",
})

describe("generateDocumentNumber", () => {
    it("starts at 0001 for an empty month", async () => {
        const n = await generateDocumentNumber(mockClient(null), "invoices", "INV")
        expect(n).toMatch(/^INV-\d{6}-0001$/)
    })

    it("increments the highest existing number", async () => {
        const now = new Date()
        const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`
        const n = await generateDocumentNumber(mockClient(`INV-${yyyymm}-0007`), "invoices", "INV")
        expect(n).toBe(`INV-${yyyymm}-0008`)
    })

    it("pads past four digits without truncating", async () => {
        const now = new Date()
        const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`
        const n = await generateDocumentNumber(mockClient(`INV-${yyyymm}-9999`), "invoices", "INV")
        expect(n).toBe(`INV-${yyyymm}-10000`)
    })

    it("throws instead of inventing a timestamp-based number on query failure", async () => {
        // The old fallback produced e.g. INV-202603-8342, permanently
        // stranding every number below it.
        await expect(generateDocumentNumber(failingClient(), "invoices", "INV")).rejects.toThrow(
            /Could not allocate/
        )
    })
})

describe("withDocumentNumber retries on collision", () => {
    it("returns the result when the first attempt succeeds", async () => {
        const insert = vi.fn(async (n: string) => ({ id: "a", invoice_number: n }))
        const result = await withDocumentNumber(mockClient(null), "invoices", "INV", insert)
        expect(insert).toHaveBeenCalledTimes(1)
        expect(result.invoice_number).toMatch(/^INV-\d{6}-0001$/)
    })

    it("retries when another writer took the number", async () => {
        let calls = 0
        const insert = vi.fn(async (n: string) => {
            calls += 1
            if (calls === 1) throw duplicateError
            return { id: "b", invoice_number: n }
        })

        const result = await withDocumentNumber(mockClient(null), "invoices", "INV", insert)
        expect(insert).toHaveBeenCalledTimes(2)
        expect(result.id).toBe("b")
    })

    it("recognises a duplicate reported only in the message", async () => {
        let calls = 0
        const insert = vi.fn(async (n: string) => {
            calls += 1
            if (calls === 1) throw new Error('duplicate key value violates unique constraint "uq_invoices_invoice_number"')
            return { id: "c", invoice_number: n }
        })
        const result = await withDocumentNumber(mockClient(null), "invoices", "INV", insert)
        expect(result.id).toBe("c")
    })

    it("rethrows a non-duplicate error immediately", async () => {
        const insert = vi.fn(async () => { throw new Error("null value in column client_id") })
        await expect(
            withDocumentNumber(mockClient(null), "invoices", "INV", insert)
        ).rejects.toThrow(/client_id/)
        expect(insert).toHaveBeenCalledTimes(1)
    })

    it("gives up after the attempt limit rather than spinning", async () => {
        const insert = vi.fn(async () => { throw duplicateError })
        await expect(
            withDocumentNumber(mockClient(null), "invoices", "INV", insert, 3)
        ).rejects.toThrow(/after 3 attempts/)
        expect(insert).toHaveBeenCalledTimes(3)
    })
})
