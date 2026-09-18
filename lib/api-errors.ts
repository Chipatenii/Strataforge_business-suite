import { NextResponse } from "next/server"

/**
 * Safe error responses for API routes.
 *
 * Compliance.md 3 ("No PII in logs") and 6 (reasonable security is a legal
 * duty under the Cyber Security and Cyber Crimes Act No. 2 of 2021).
 *
 * 56 route handlers returned `error.message` straight to the client. Postgres
 * error text carries constraint names, column names, and for uniqueness and
 * check violations the offending value itself, so a failed insert could echo a
 * customer email or TPIN back to whoever triggered it. It also hands an
 * attacker a free description of the schema.
 *
 * The detail still gets logged, because losing diagnostics to gain privacy is
 * a bad trade. It is scrubbed on the way out.
 */

/** Patterns that must never reach a log line. */
const SCRUB_RULES: Array<[RegExp, string]> = [
    // Email addresses.
    [/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]"],
    // Bearer tokens, API keys, JWTs.
    [/\b(eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,})\b/g, "[jwt]"],
    [/\b(sb_[a-z]+_[A-Za-z0-9_-]{10,})\b/g, "[key]"],
    [/(Bearer\s+)[A-Za-z0-9._~+/-]{10,}=*/gi, "$1[redacted]"],
    // Zambian NRC (######/##/#) and long digit runs: phone numbers, TPINs,
    // account numbers.
    [/\b\d{6}\/\d{2}\/\d\b/g, "[nrc]"],
    [/\b\d{9,}\b/g, "[number]"],
]

export function scrub(value: unknown): string {
    let text: string
    if (value instanceof Error) {
        text = `${value.name}: ${value.message}`
    } else if (typeof value === "string") {
        text = value
    } else {
        try {
            // JSON.stringify returns undefined for undefined, functions and
            // symbols, so fall back rather than handing `.replace` a non-string.
            // An error handler that throws is worse than the leak it prevents.
            text = JSON.stringify(value) ?? String(value)
        } catch {
            // Circular structures, throwing getters, BigInt.
            text = String(value)
        }
    }

    for (const [pattern, replacement] of SCRUB_RULES) {
        text = text.replace(pattern, replacement)
    }
    return text
}

/**
 * Log the real failure, return a message that reveals nothing.
 *
 * `publicMessage` is what the client sees, so it must be a description the
 * route author chose, never text that came out of the database.
 */
export function serverError(
    error: unknown,
    publicMessage = "Internal server error",
    status = 500
): NextResponse {
    // A stack identifies the route without the caller having to name it.
    const where = error instanceof Error && error.stack
        ? scrub(error.stack.split("\n").slice(0, 3).join(" | "))
        : "no stack"

    console.error(`[api] ${publicMessage}: ${scrub(error)} :: ${where}`)

    return NextResponse.json({ error: publicMessage }, { status })
}
