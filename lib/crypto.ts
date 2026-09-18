import crypto from "node:crypto"

/**
 * Authenticated encryption for credentials held at rest.
 *
 * Compliance.md 3: "no credentials, ZRA keys, or VSDC keys in source control
 * or plaintext columns. Use a secrets manager."
 *
 * scripts/044_add_google_integration.sql stores Google OAuth `refresh_token`
 * and `access_token` as clear text. A refresh token is a long-lived bearer
 * credential for the connected Drive account, so anything that can read the
 * table -- the service-role key, a database backup, a support export, a log of
 * a failed query -- holds that account until it is manually revoked.
 *
 * AES-256-GCM, so the ciphertext is tamper-evident as well as confidential: a
 * flipped byte fails the auth tag instead of decrypting to garbage that the
 * caller then sends to Google.
 *
 * KEY MANAGEMENT, STATED PLAINLY: the key comes from `CREDENTIAL_ENCRYPTION_KEY`
 * in the environment. That is an improvement on plaintext columns and it is NOT
 * the secrets manager Compliance.md 3 asks for. It removes the database as a
 * single point of compromise; it does not remove the host environment as one,
 * and it has no rotation story beyond re-encrypting. The target is envelope
 * encryption with a managed KMS key. This is the interim, and the payload
 * carries a version tag so a later scheme can be introduced without a flag day.
 *
 * Generate a key with:
 *   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */

const VERSION = "v1"
const ALGORITHM = "aes-256-gcm"
const IV_BYTES = 12 // 96-bit nonce, the GCM standard
const KEY_BYTES = 32

export class CredentialEncryptionError extends Error {
    constructor(message: string) {
        super(message)
        this.name = "CredentialEncryptionError"
    }
}

function loadKey(): Buffer {
    const raw = process.env.CREDENTIAL_ENCRYPTION_KEY
    if (!raw) {
        throw new CredentialEncryptionError(
            "CREDENTIAL_ENCRYPTION_KEY is not set. Generate one with: " +
            `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
        )
    }

    let key: Buffer
    try {
        key = Buffer.from(raw, "base64")
    } catch {
        throw new CredentialEncryptionError("CREDENTIAL_ENCRYPTION_KEY is not valid base64")
    }

    if (key.length !== KEY_BYTES) {
        throw new CredentialEncryptionError(
            `CREDENTIAL_ENCRYPTION_KEY must decode to ${KEY_BYTES} bytes, got ${key.length}`
        )
    }
    return key
}

/**
 * Returns `v1.<iv>.<authTag>.<ciphertext>`, all base64url.
 *
 * Self-describing so `isEncrypted` can tell an encrypted value from a legacy
 * plaintext one during the migration window, and so the version can change
 * later without ambiguity.
 */
export function encryptSecret(plaintext: string): string {
    if (typeof plaintext !== "string" || plaintext.length === 0) {
        throw new CredentialEncryptionError("Refusing to encrypt an empty value")
    }

    const key = loadKey()
    const iv = crypto.randomBytes(IV_BYTES)
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv)

    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
    const authTag = cipher.getAuthTag()

    return [
        VERSION,
        iv.toString("base64url"),
        authTag.toString("base64url"),
        ciphertext.toString("base64url"),
    ].join(".")
}

export function decryptSecret(payload: string): string {
    if (typeof payload !== "string") {
        throw new CredentialEncryptionError("Encrypted payload must be a string")
    }

    const parts = payload.split(".")
    if (parts.length !== 4) {
        throw new CredentialEncryptionError("Malformed encrypted payload")
    }

    const [version, ivB64, tagB64, dataB64] = parts
    if (version !== VERSION) {
        throw new CredentialEncryptionError(`Unsupported payload version: ${version}`)
    }

    const key = loadKey()
    const iv = Buffer.from(ivB64, "base64url")
    const authTag = Buffer.from(tagB64, "base64url")
    const ciphertext = Buffer.from(dataB64, "base64url")

    if (iv.length !== IV_BYTES) {
        throw new CredentialEncryptionError("Malformed encrypted payload: bad IV length")
    }

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv)
    decipher.setAuthTag(authTag)

    try {
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8")
    } catch {
        // GCM auth failure: wrong key, or the ciphertext was tampered with.
        throw new CredentialEncryptionError("Could not decrypt credential (wrong key or tampered payload)")
    }
}

/** True for values produced by `encryptSecret`. */
export function isEncrypted(value: string | null | undefined): boolean {
    return typeof value === "string" && value.startsWith(`${VERSION}.`) && value.split(".").length === 4
}

/**
 * Read a column that may still hold a legacy plaintext credential.
 *
 * Migration 056 encrypts existing rows, but a deploy where the app is newer
 * than the database, or a row written by an older instance mid-rollout, can
 * still be plaintext. Returning it rather than throwing keeps Drive working
 * during the rollout; `needsMigration` lets the caller re-encrypt on write.
 */
export function readSecret(stored: string | null | undefined): { value: string | null; needsMigration: boolean } {
    if (!stored) return { value: null, needsMigration: false }
    if (!isEncrypted(stored)) return { value: stored, needsMigration: true }
    return { value: decryptSecret(stored), needsMigration: false }
}

/** True when a key is configured, so callers can fail closed with a clear message. */
export function encryptionConfigured(): boolean {
    try {
        loadKey()
        return true
    } catch {
        return false
    }
}
