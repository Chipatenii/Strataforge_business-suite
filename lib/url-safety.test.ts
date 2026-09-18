import { describe, it, expect } from "vitest"
import { sanitizeUrl, isSafeUrl } from "./url-safety"

// Regression tests for finding 19: stored XSS via SOP and meeting links.
// Anyone with `sops:write` could plant a javascript: URL that executed in
// every reader's session on click.

describe("sanitizeUrl blocks executable schemes", () => {
    it("neutralises javascript:", () => {
        expect(sanitizeUrl("javascript:alert(1)")).toBe("#")
        expect(sanitizeUrl("javascript:fetch('/api/admin/members')")).toBe("#")
    })

    it("neutralises case and spacing variants", () => {
        expect(sanitizeUrl("JaVaScRiPt:alert(1)")).toBe("#")
        expect(sanitizeUrl("  javascript:alert(1)  ")).toBe("#")
        expect(sanitizeUrl("JAVASCRIPT:alert(1)")).toBe("#")
    })

    it("neutralises control-character obfuscation the browser ignores", () => {
        // Browsers strip these before parsing the scheme, so a naive
        // startsWith("javascript:") check misses them entirely.
        expect(sanitizeUrl("java\tscript:alert(1)")).toBe("#")
        expect(sanitizeUrl("java\nscript:alert(1)")).toBe("#")
        expect(sanitizeUrl("java\rscript:alert(1)")).toBe("#")
        expect(sanitizeUrl("\u0001javascript:alert(1)")).toBe("#")
        expect(sanitizeUrl("\u0000javascript:alert(1)")).toBe("#")
    })

    it("neutralises data: and vbscript:", () => {
        expect(sanitizeUrl("data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==")).toBe("#")
        expect(sanitizeUrl("vbscript:msgbox(1)")).toBe("#")
    })

    it("neutralises empty, whitespace and non-string input", () => {
        expect(sanitizeUrl("")).toBe("#")
        expect(sanitizeUrl("   ")).toBe("#")
        expect(sanitizeUrl(null)).toBe("#")
        expect(sanitizeUrl(undefined)).toBe("#")
        expect(sanitizeUrl(123 as unknown as string)).toBe("#")
    })

    it("neutralises an unknown scheme rather than guessing", () => {
        expect(sanitizeUrl("file:///etc/passwd")).toBe("#")
        expect(sanitizeUrl("ftp://example.com")).toBe("#")
    })
})

describe("sanitizeUrl preserves legitimate links", () => {
    it("keeps http and https", () => {
        expect(sanitizeUrl("https://meet.google.com/abc-defg-hij")).toBe("https://meet.google.com/abc-defg-hij")
        expect(sanitizeUrl("http://example.co.zm/sop")).toBe("http://example.co.zm/sop")
    })

    it("keeps mailto and tel", () => {
        expect(sanitizeUrl("mailto:hello@example.co.zm")).toBe("mailto:hello@example.co.zm")
        expect(sanitizeUrl("tel:+260977000000")).toBe("tel:+260977000000")
    })

    it("keeps relative and same-document links", () => {
        expect(sanitizeUrl("/dashboard")).toBe("/dashboard")
        expect(sanitizeUrl("#section-2")).toBe("#section-2")
    })

    it("keeps query strings and fragments intact", () => {
        const url = "https://example.com/a?b=c&d=e#f"
        expect(sanitizeUrl(url)).toBe(url)
    })

    it("trims surrounding whitespace", () => {
        expect(sanitizeUrl("  https://example.com  ")).toBe("https://example.com")
    })
})

describe("isSafeUrl", () => {
    it("agrees with sanitizeUrl", () => {
        expect(isSafeUrl("https://example.com")).toBe(true)
        expect(isSafeUrl("javascript:alert(1)")).toBe(false)
        expect(isSafeUrl(null)).toBe(false)
    })
})
