/**
 * URL scheme allowlist for any href built from user-supplied text.
 *
 * SOP content and meeting links are written by users and rendered as anchors.
 * The SOP markdown renderer escaped HTML correctly, which stops attribute
 * breakout, but it built `<a href="...">` from whatever sat between the
 * parentheses with no check on the scheme. A `javascript:` URL needs no quotes
 * and no angle brackets, so escaping never touched it:
 *
 *     [click me](javascript:fetch('/api/admin/members').then(...))
 *
 * rendered an anchor that executes in the reader's session on click. Anyone
 * with `sops:write` (admin or VA) could plant it for every reader, which makes
 * it stored XSS rather than reflected.
 *
 * Allowlist, not denylist. `javascript:`, `data:` and `vbscript:` have too
 * many working obfuscations (embedded tabs and newlines, mixed case, leading
 * control characters) for a blocklist to hold.
 */

/** Schemes that cannot execute script, plus same-document and relative links. */
const SAFE_URL_SCHEME = /^(https?:|mailto:|tel:|\/|#)/i

/** Replacement for anything rejected: renders as a dead link, not a broken page. */
const NEUTRALISED = "#"

export function sanitizeUrl(rawUrl: string | null | undefined): string {
    if (typeof rawUrl !== "string") return NEUTRALISED

    // Browsers ignore control characters and whitespace when parsing a scheme,
    // so "java\tscript:alert(1)" and "\u0001javascript:alert(1)" both execute.
    // Strip them before testing rather than trying to match around them.
    const collapsed = Array.from(rawUrl.trim())
        .filter((ch) => ch.charCodeAt(0) > 0x20)
        .join("")

    if (collapsed === "") return NEUTRALISED
    if (!SAFE_URL_SCHEME.test(collapsed)) return NEUTRALISED

    return collapsed
}

/** True when the URL is safe to render as a link. */
export function isSafeUrl(rawUrl: string | null | undefined): boolean {
    return sanitizeUrl(rawUrl) !== NEUTRALISED
}
