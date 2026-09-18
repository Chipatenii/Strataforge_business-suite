import crypto from "node:crypto"

/**
 * Signed, single-window OAuth state.
 *
 * The previous scheme was `base64url(userId) + "." + HMAC(userId)`. That value
 * is a pure function of the user id, so it never changes and never expires:
 * one capture from browser history, a Referer header, a proxy log or a shared
 * screenshot yields a state token that stays valid forever. An attacker who
 * holds it can complete an OAuth callback at any later time, and because the
 * callback upserts on `onConflict: "provider"` into a single global row, that
 * replaces the workspace's Google Drive connection with an account they
 * control.
 *
 * Three changes:
 *   1. A random nonce, so the same user gets a different state every time and
 *      a captured one is not a master key.
 *   2. An expiry, so a leaked state is useless after ten minutes.
 *   3. Constant-time comparison, so the signature cannot be probed byte by
 *      byte through timing.
 *
 * The key is `OAUTH_STATE_SECRET`, falling back to `SUPABASE_SERVICE_ROLE_KEY`
 * only so an existing deployment keeps working. Reusing the database
 * service-role key as an HMAC secret is key reuse across purposes: set the
 * dedicated variable. There is no "fallback" literal any more, because a
 * predictable signing key makes the signature decorative.
 */

const STATE_TTL_MS = 10 * 60 * 1000 // 10 minutes
const NONCE_BYTES = 16

export class OAuthStateError extends Error {
    constructor(message: string) {
        super(message)
        this.name = "OAuthStateError"
    }
}

function signingKey(): string {
    const key = process.env.OAUTH_STATE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!key) {
        throw new OAuthStateError(
            "OAUTH_STATE_SECRET is not set. Generate one with: " +
            `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
        )
    }
    return key
}

interface StatePayload {
    uid: string
    nonce: string
    exp: number
}

/** `base64url(payload).base64url(hmac)`. */
export function createOAuthState(userId: string, now: number = Date.now()): string {
    if (!userId) throw new OAuthStateError("A user id is required to sign OAuth state")

    const payload: StatePayload = {
        uid: userId,
        nonce: crypto.randomBytes(NONCE_BYTES).toString("base64url"),
        exp: now + STATE_TTL_MS,
    }

    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
    const signature = crypto.createHmac("sha256", signingKey()).update(encoded).digest("base64url")

    return `${encoded}.${signature}`
}

/**
 * Returns the user id the state was issued for, or throws.
 *
 * The signature is verified before the payload is parsed, so untrusted JSON is
 * never handed to JSON.parse on the strength of an unchecked claim.
 */
export function verifyOAuthState(state: string, now: number = Date.now()): string {
    if (typeof state !== "string" || !state.includes(".")) {
        throw new OAuthStateError("Malformed OAuth state")
    }

    const [encoded, signature] = state.split(".")
    if (!encoded || !signature) throw new OAuthStateError("Malformed OAuth state")

    const expected = crypto.createHmac("sha256", signingKey()).update(encoded).digest("base64url")

    const a = Buffer.from(signature)
    const b = Buffer.from(expected)
    // timingSafeEqual throws on a length mismatch, so compare lengths first,
    // which leaks only the length and not the contents.
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new OAuthStateError("OAuth state signature mismatch")
    }

    let payload: StatePayload
    try {
        payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))
    } catch {
        throw new OAuthStateError("Malformed OAuth state payload")
    }

    if (!payload?.uid || typeof payload.exp !== "number") {
        throw new OAuthStateError("Incomplete OAuth state payload")
    }
    if (payload.exp <= now) {
        throw new OAuthStateError("OAuth state has expired, start the connection again")
    }

    return payload.uid
}
