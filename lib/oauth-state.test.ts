import { describe, it, expect, beforeAll } from "vitest"
import crypto from "node:crypto"
import { createOAuthState, verifyOAuthState, OAuthStateError } from "./oauth-state"

// Regression tests for finding 17: the OAuth state was HMAC(user_id) with no
// nonce and no expiry, so a single captured value stayed valid forever and
// could be replayed to rebind the workspace's Drive connection.

const USER = "175d7c40-1e0c-45a9-a126-17e9699ffff9"

beforeAll(() => {
    process.env.OAUTH_STATE_SECRET = crypto.randomBytes(32).toString("base64")
})

describe("createOAuthState", () => {
    it("round-trips the user id", () => {
        expect(verifyOAuthState(createOAuthState(USER))).toBe(USER)
    })

    it("is different every time for the same user", () => {
        // The old scheme was a pure function of the user id, so one capture
        // was a permanent credential.
        const a = createOAuthState(USER)
        const b = createOAuthState(USER)
        expect(a).not.toBe(b)
        expect(verifyOAuthState(a)).toBe(verifyOAuthState(b))
    })

    it("refuses to sign an empty user id", () => {
        expect(() => createOAuthState("")).toThrow(OAuthStateError)
    })
})

describe("expiry", () => {
    it("rejects a state past its lifetime", () => {
        const issued = Date.now()
        const state = createOAuthState(USER, issued)
        // 10 minutes and change later.
        expect(() => verifyOAuthState(state, issued + 11 * 60 * 1000)).toThrow(/expired/i)
    })

    it("accepts a state inside its lifetime", () => {
        const issued = Date.now()
        const state = createOAuthState(USER, issued)
        expect(verifyOAuthState(state, issued + 5 * 60 * 1000)).toBe(USER)
    })

    it("rejects a state exactly at expiry", () => {
        const issued = Date.now()
        const state = createOAuthState(USER, issued)
        expect(() => verifyOAuthState(state, issued + 10 * 60 * 1000)).toThrow(/expired/i)
    })
})

describe("tamper resistance", () => {
    it("rejects a forged payload with a stale signature", () => {
        const state = createOAuthState(USER)
        const [, signature] = state.split(".")
        const forged = Buffer.from(
            JSON.stringify({ uid: "attacker", nonce: "x", exp: Date.now() + 60_000 })
        ).toString("base64url")
        expect(() => verifyOAuthState(`${forged}.${signature}`)).toThrow(OAuthStateError)
    })

    it("rejects a state signed with another key", () => {
        const state = createOAuthState(USER)
        process.env.OAUTH_STATE_SECRET = crypto.randomBytes(32).toString("base64")
        expect(() => verifyOAuthState(state)).toThrow(/signature mismatch/i)
    })

    it("rejects malformed input", () => {
        expect(() => verifyOAuthState("")).toThrow(OAuthStateError)
        expect(() => verifyOAuthState("no-dot")).toThrow(OAuthStateError)
        expect(() => verifyOAuthState(".")).toThrow(OAuthStateError)
        expect(() => verifyOAuthState("a.b")).toThrow(OAuthStateError)
        expect(() => verifyOAuthState(null as unknown as string)).toThrow(OAuthStateError)
    })

    it("verifies the signature before parsing the payload", () => {
        // Untrusted JSON must never reach JSON.parse on an unchecked claim.
        const garbage = Buffer.from("{not json").toString("base64url")
        expect(() => verifyOAuthState(`${garbage}.deadbeef`)).toThrow(/signature mismatch/i)
    })
})
