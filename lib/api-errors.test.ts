import { describe, it, expect } from "vitest"
import { scrub } from "./api-errors"

// ---------------------------------------------------------------------------
// Compliance.md 3 ("No PII in logs") and 6.
//
// 56 route handlers returned error.message straight to the client. Postgres
// error text carries constraint names, column names, and for uniqueness and
// check violations the offending value, so a failed insert could echo a
// customer email or NRC back to the caller and into the logs.
// ---------------------------------------------------------------------------

describe("scrub", () => {
    it("removes email addresses from a unique-violation message", () => {
        const pgError =
            'duplicate key value violates unique constraint "profiles_email_key" ' +
            "DETAIL: Key (email)=(innocent@example.co.zm) already exists."
        const out = scrub(pgError)
        expect(out).not.toContain("innocent@example.co.zm")
        expect(out).toContain("[email]")
    })

    it("removes a Zambian NRC", () => {
        const out = scrub("Key (nrc)=(123456/78/1) already exists.")
        expect(out).not.toContain("123456/78/1")
        expect(out).toContain("[nrc]")
    })

    it("removes long digit runs such as phone numbers and TPINs", () => {
        const out = scrub("customer tpin 1002345678 rejected, phone 260977123456")
        expect(out).not.toContain("1002345678")
        expect(out).not.toContain("260977123456")
        expect(out).toContain("[number]")
    })

    it("removes JWTs", () => {
        const jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        const out = scrub(`auth failed for ${jwt}`)
        expect(out).not.toContain(jwt)
        expect(out).toContain("[jwt]")
    })

    it("removes Supabase publishable keys", () => {
        const out = scrub("used key sb_publishable_AbCdEf123456789")
        expect(out).not.toContain("sb_publishable_AbCdEf123456789")
        expect(out).toContain("[key]")
    })

    it("redacts a bearer token but keeps the marker", () => {
        const out = scrub("Authorization: Bearer abcdefghijklmnop1234567890")
        expect(out).not.toContain("abcdefghijklmnop1234567890")
        expect(out).toMatch(/Bearer \[redacted\]/i)
    })

    it("keeps the diagnostic shape so logs stay useful", () => {
        const out = scrub('duplicate key value violates unique constraint "invoices_invoice_number_key"')
        expect(out).toContain("unique constraint")
        expect(out).toContain("invoices_invoice_number_key")
    })

    it("handles Error instances, strings, objects and null", () => {
        expect(scrub(new Error("boom"))).toBe("Error: boom")
        expect(scrub("plain")).toBe("plain")
        expect(scrub({ code: "23505" })).toContain("23505")
        expect(scrub(null)).toBe("null")
        expect(scrub(undefined)).toBe("undefined")
    })

    it("scrubs several different secrets in one message", () => {
        const out = scrub("user a@b.zm nrc 123456/78/1 acct 987654321012")
        expect(out).toContain("[email]")
        expect(out).toContain("[nrc]")
        expect(out).toContain("[number]")
        expect(out).not.toContain("a@b.zm")
    })
})

describe("scrub never throws", () => {
    // Regression: JSON.stringify(undefined) returns undefined, not a string,
    // so scrub crashed on `.replace`. An error handler that throws turns a
    // handled 500 into an unhandled one.
    it("survives values JSON.stringify cannot represent", () => {
        expect(scrub(undefined)).toBe("undefined")
        expect(scrub(() => {})).toContain("=>")
        expect(scrub(Symbol("x"))).toContain("Symbol")
    })

    it("survives a circular structure", () => {
        const circular: Record<string, unknown> = { a: 1 }
        circular.self = circular
        expect(() => scrub(circular)).not.toThrow()
    })

    it("survives a throwing getter", () => {
        const hostile = { get boom(): string { throw new Error("nope") } }
        expect(() => scrub(hostile)).not.toThrow()
    })
})
