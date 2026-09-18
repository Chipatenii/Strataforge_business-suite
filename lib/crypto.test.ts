import { describe, it, expect, beforeAll, afterEach } from "vitest"
import crypto from "node:crypto"
import {
    encryptSecret,
    decryptSecret,
    isEncrypted,
    readSecret,
    encryptionConfigured,
    CredentialEncryptionError,
} from "./crypto"

// ---------------------------------------------------------------------------
// Compliance.md 3: "no credentials ... in plaintext columns."
//
// scripts/044_add_google_integration.sql stored Google OAuth refresh and access
// tokens as clear text. These assertions cover the encryption that replaces it
// and, importantly, the mixed-state read path used during the rollout window.
// ---------------------------------------------------------------------------

const TEST_KEY = crypto.randomBytes(32).toString("base64")
const REFRESH_TOKEN = "1//0eXaMpLe-refresh-token_value.with-punctuation"

beforeAll(() => {
    process.env.CREDENTIAL_ENCRYPTION_KEY = TEST_KEY
})

afterEach(() => {
    process.env.CREDENTIAL_ENCRYPTION_KEY = TEST_KEY
})

describe("encryptSecret / decryptSecret", () => {
    it("round-trips a value", () => {
        expect(decryptSecret(encryptSecret(REFRESH_TOKEN))).toBe(REFRESH_TOKEN)
    })

    it("never emits the plaintext in the payload", () => {
        const payload = encryptSecret(REFRESH_TOKEN)
        expect(payload).not.toContain(REFRESH_TOKEN)
        expect(payload).not.toContain("refresh-token_value")
    })

    it("produces a different ciphertext each time (random IV)", () => {
        const a = encryptSecret(REFRESH_TOKEN)
        const b = encryptSecret(REFRESH_TOKEN)
        expect(a).not.toBe(b)
        expect(decryptSecret(a)).toBe(decryptSecret(b))
    })

    it("round-trips unicode and long values", () => {
        const odd = "ZMW ✓ ключ 🔐 " + "x".repeat(4000)
        expect(decryptSecret(encryptSecret(odd))).toBe(odd)
    })

    it("refuses to encrypt an empty value", () => {
        expect(() => encryptSecret("")).toThrow(CredentialEncryptionError)
    })
})

describe("tamper resistance", () => {
    it("rejects a modified ciphertext instead of returning garbage", () => {
        const payload = encryptSecret(REFRESH_TOKEN)
        const parts = payload.split(".")
        // Flip a character in the ciphertext segment.
        const data = parts[3]
        parts[3] = (data[0] === "A" ? "B" : "A") + data.slice(1)
        expect(() => decryptSecret(parts.join("."))).toThrow(CredentialEncryptionError)
    })

    it("rejects a modified auth tag", () => {
        const parts = encryptSecret(REFRESH_TOKEN).split(".")
        parts[2] = (parts[2][0] === "A" ? "B" : "A") + parts[2].slice(1)
        expect(() => decryptSecret(parts.join("."))).toThrow(CredentialEncryptionError)
    })

    it("rejects a payload encrypted under a different key", () => {
        const payload = encryptSecret(REFRESH_TOKEN)
        process.env.CREDENTIAL_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64")
        expect(() => decryptSecret(payload)).toThrow(CredentialEncryptionError)
    })

    it("rejects a malformed payload", () => {
        expect(() => decryptSecret("not-a-payload")).toThrow(CredentialEncryptionError)
        expect(() => decryptSecret("v1.only.three")).toThrow(CredentialEncryptionError)
        expect(() => decryptSecret("v2.a.b.c")).toThrow(CredentialEncryptionError)
    })
})

describe("key configuration", () => {
    it("fails closed when no key is set", () => {
        delete process.env.CREDENTIAL_ENCRYPTION_KEY
        expect(encryptionConfigured()).toBe(false)
        expect(() => encryptSecret(REFRESH_TOKEN)).toThrow(/CREDENTIAL_ENCRYPTION_KEY is not set/)
    })

    it("rejects a key of the wrong length", () => {
        process.env.CREDENTIAL_ENCRYPTION_KEY = crypto.randomBytes(16).toString("base64")
        expect(encryptionConfigured()).toBe(false)
        expect(() => encryptSecret(REFRESH_TOKEN)).toThrow(/must decode to 32 bytes/)
    })

    it("reports configured for a valid key", () => {
        expect(encryptionConfigured()).toBe(true)
    })
})

describe("isEncrypted", () => {
    it("recognises its own output", () => {
        expect(isEncrypted(encryptSecret(REFRESH_TOKEN))).toBe(true)
    })

    it("does not mistake a plaintext Google token for ciphertext", () => {
        expect(isEncrypted(REFRESH_TOKEN)).toBe(false)
        expect(isEncrypted("ya29.a0AfH6SMB-example-access-token")).toBe(false)
        expect(isEncrypted(null)).toBe(false)
        expect(isEncrypted(undefined)).toBe(false)
        expect(isEncrypted("")).toBe(false)
    })
})

describe("readSecret (rollout window)", () => {
    it("decrypts an encrypted value and reports no migration needed", () => {
        const result = readSecret(encryptSecret(REFRESH_TOKEN))
        expect(result.value).toBe(REFRESH_TOKEN)
        expect(result.needsMigration).toBe(false)
    })

    it("passes through a legacy plaintext value and flags it for re-encryption", () => {
        // The case that keeps Drive working when the app deploys before
        // migration 056 runs.
        const result = readSecret(REFRESH_TOKEN)
        expect(result.value).toBe(REFRESH_TOKEN)
        expect(result.needsMigration).toBe(true)
    })

    it("handles an absent credential", () => {
        expect(readSecret(null)).toEqual({ value: null, needsMigration: false })
        expect(readSecret(undefined)).toEqual({ value: null, needsMigration: false })
    })
})
