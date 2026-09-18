#!/usr/bin/env node
/**
 * Compliance gate for Compliance.md.
 *
 * Compliance.md Section 8 is a PR merge checklist that was being evaluated by
 * reading code and judging. That is latent-space work for a question that has
 * one correct answer every time it is asked, which CLAUDE.md ("The two machine
 * spaces") says must be a script instead. This is that script.
 *
 * Static checks only: no network, no database, no secrets. Deterministic and
 * fast enough to be a gate test (<2s). The invariants that genuinely need the
 * live database live in scripts/compliance-audit.sql beside this file.
 *
 *   node scripts/compliance-audit.mjs          # human report
 *   node scripts/compliance-audit.mjs --json   # machine readable
 *
 * Exit code 0 when no FAIL-severity invariant is violated, 1 otherwise, so it
 * can sit in CI or a pre-commit hook.
 *
 * Every finding carries the Compliance.md section it comes from and a
 * file:line, because "there's an issue in the classifier" is not a finding.
 */

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..")
const JSON_OUT = process.argv.includes("--json")

const SKIP_DIRS = new Set([
    "node_modules", ".next", ".git", "out", "build", "coverage", "public", ".vscode", ".claude",
])

/** @type {{id:string,section:string,severity:'FAIL'|'WARN',title:string,detail:string,evidence:string[]}[]} */
const findings = []

function walk(dir, exts, out = []) {
    let entries
    try {
        entries = readdirSync(dir)
    } catch {
        return out
    }
    for (const entry of entries) {
        if (SKIP_DIRS.has(entry)) continue
        const full = join(dir, entry)
        let st
        try {
            st = statSync(full)
        } catch {
            continue
        }
        if (st.isDirectory()) walk(full, exts, out)
        else if (exts.some((e) => entry.endsWith(e))) out.push(full)
    }
    return out
}

const sourceFiles = walk(ROOT, [".ts", ".tsx"]).filter((f) => !f.endsWith(".test.ts"))
const sqlFiles = walk(join(ROOT, "scripts"), [".sql"])
const apiRoutes = sourceFiles.filter((f) => f.includes(`${sep}app${sep}api${sep}`) && f.endsWith("route.ts"))

const fileCache = new Map()
function read(file) {
    if (!fileCache.has(file)) fileCache.set(file, readFileSync(file, "utf8"))
    return fileCache.get(file)
}
function rel(file) {
    return relative(ROOT, file).split(sep).join("/")
}

/** Lines of `file` matching `regex`, as "path:line  trimmed-source". */
function grepFile(file, regex) {
    const hits = []
    const lines = read(file).split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) hits.push(`${rel(file)}:${i + 1}  ${lines[i].trim().slice(0, 120)}`)
    }
    return hits
}

function grepAll(files, regex) {
    return files.flatMap((f) => grepFile(f, regex))
}

/**
 * Strip comments and string literals before matching.
 *
 * Needed because a check that greps for a term matches the prose that
 * *describes* the missing feature as readily as an implementation of it. Both
 * of this file's early false passes were that mistake: C5A-STATUTORY matched
 * the ledger account names "PAYE Payable" seeded by scripts/042, and
 * C2-VSDC-CLIENT matched lib/crypto.ts quoting Compliance.md's own phrase
 * "no credentials, ZRA keys, or VSDC keys in source control".
 *
 * An audit that passes because someone wrote a good comment is worse than no
 * audit, so structural checks look at code only.
 */
function grepCode(files, regex) {
    return files.flatMap((file) => {
        const stripped = read(file)
            .replace(/\/\*[\s\S]*?\*\//g, "")   // block comments
            .replace(/(^|[^:])\/\/.*$/gm, "$1") // line comments, sparing http://
            .replace(/"(?:[^"\\]|\\.)*"/g, '""') // double-quoted strings
            .replace(/'(?:[^'\\]|\\.)*'/g, "''") // single-quoted strings
            .replace(/`(?:[^`\\]|\\.)*`/g, "``") // template literals
        const hits = []
        const lines = stripped.split(/\r?\n/)
        for (let i = 0; i < lines.length; i++) {
            if (regex.test(lines[i])) hits.push(`${rel(file)}:${i + 1}`)
        }
        return hits
    })
}

function report(id, section, severity, title, detail, evidence) {
    findings.push({ id, section, severity, title, detail, evidence })
}

// ---------------------------------------------------------------------------
// Section 2 - ZRA Smart Invoice / VSDC
// ---------------------------------------------------------------------------

function checkFiscalisation() {
    // A real integration needs: a VSDC client, persisted Mark ID + QR, and a
    // durable outbox. `tpin` as a client contact field does not count, so the
    // probe looks for the transmission surface, not the word.
    // Code only: a comment naming the VSDC is not a client for it.
    const clientHits = grepCode(sourceFiles, /selectInitInfo|dvcSrlNo|bhfId|trnsSalesSave|vsdcClient/)
    const markHits = [
        ...grepCode(sourceFiles, /\bmark_?id\b|receipt_signature/i),
        ...grepAll(sqlFiles, /\bmark_?id\b|receipt_signature/i),
    ]
    const outboxHits = [
        ...grepCode(sourceFiles, /fiscal_outbox|fiscal_queue/i),
        ...grepAll(sqlFiles, /fiscal_outbox|fiscal_queue/i),
    ]

    if (clientHits.length === 0) {
        report(
            "C2-VSDC-CLIENT", "2", "FAIL",
            "No VSDC client exists",
            "Compliance.md 2: an invoice is only legally a tax invoice once the VSDC returns a Mark ID + QR. " +
            "There is no VSDC client anywhere in the codebase, so every invoice this system issues is un-fiscalised " +
            "and cannot be used by the customer for an input-VAT claim.",
            ["no match for vsdc / selectInitInfo / dvcSrlNo / bhfId in any source file"]
        )
    }
    if (markHits.length === 0) {
        report(
            "C2-MARKID", "2", "FAIL",
            "Mark ID and QR code are never persisted",
            "Compliance.md 2 requires the Mark ID + QR returned by the VSDC to be persisted and rendered. " +
            "No column, type or template references them, and lib/pdf-service.ts renders invoices without either.",
            ["no mark_id / qr_code column in scripts/*.sql", "no mark_id / qr_code field in lib/types.ts"]
        )
    }
    if (outboxHits.length === 0) {
        report(
            "C2-OUTBOX", "2", "FAIL",
            "No durable fiscal outbox",
            "Compliance.md 2 requires all fiscal transmission to go through a durable outbox drained by a worker, " +
            "giving retry, ordering and offline resilience, with the CIS invoice number as the idempotency key.",
            ["no fiscal_outbox table or worker"]
        )
    }

    // "Never edit an issued invoice" - corrections must be credit/debit notes.
    const invoiceRoute = join(ROOT, "app", "api", "invoices", "route.ts")
    if (existsSync(invoiceRoute)) {
        const src = read(invoiceRoute)
        const hasPatch = /export async function PATCH/.test(src)
        const hasDelete = /export async function DELETE/.test(src)
        const hasCreditNote = /credit_?note|receipt_?type|orgInvcNo/i.test(src)
        if ((hasPatch || hasDelete) && !hasCreditNote) {
            report(
                "C2-NO-EDIT", "2", "FAIL",
                "Issued invoices are edited and deleted in place",
                "Compliance.md 2: 'No in-place mutation of a transmitted invoice, ever.' Corrections must be credit " +
                "notes (receipt type R) or debit notes (D) referencing orgInvcNo. This route mutates and deletes " +
                "invoices at any status, with no credit-note path in the codebase.",
                grepFile(invoiceRoute, /export async function (PATCH|DELETE)/)
            )
        }
    }
}

// ---------------------------------------------------------------------------
// Section 5 / 5A - money must be exact, rates must be configuration
// ---------------------------------------------------------------------------

const MONEY_WORDS = /amount|price|total|balance|salary|gross|net_pay|payroll|rate|tax|discount|adjustment|hourly/i

function checkMoneyPrecision() {
    // Compliance.md 5: "Use BigDecimal (or a dedicated Money type) for all
    // currency and tax maths. Never float/double for money."
    // In TypeScript every `number` is an IEEE-754 double, so any arithmetic on
    // a money field is a violation by construction. Flag the parse sites,
    // which is where an exact Postgres `numeric` becomes an inexact double.
    const parseHits = [...sourceFiles].flatMap((f) =>
        grepFile(f, /(parseFloat|Number\.parseFloat|parseInt)\s*\(/).filter((h) => MONEY_WORDS.test(h))
    )
    const arithmeticHits = apiRoutes.flatMap((f) =>
        grepFile(f, /(sum|total|amount|balance)\s*[+\-*/]=?\s*|reduce\(\(/).filter((h) => MONEY_WORDS.test(h))
    )

    if (parseHits.length || arithmeticHits.length) {
        report(
            "C5-MONEY-FLOAT", "5, 5A", "FAIL",
            "Currency maths runs on IEEE-754 doubles",
            "Compliance.md 5 and 5A both require BigDecimal or a dedicated Money type and explicitly forbid " +
            "float/double in currency paths. Every TypeScript `number` is a double. Postgres stores these columns " +
            "as exact `numeric`, and the precision is lost the moment the value is read into JS. " +
            "lib/money.ts:roundMoney mitigates the symptom at the boundary; it does not make the arithmetic exact.",
            [...parseHits.slice(0, 6), ...arithmeticHits.slice(0, 6)]
        )
    }
}

function checkRatesAreConfig() {
    // Compliance.md 5: "No hardcoded rate constants. A rate change must be a
    // data change, not a redeploy, and historical transactions keep the rate
    // that applied at their date."
    const hasRatesTable = sqlFiles.some((f) =>
        /create table[^;]*\b(tax_rates|statutory_rates|rate_schedule|paye_bands)\b/i.test(read(f))
    )
    const hasEffectiveDating = sqlFiles.some((f) => /effective_from|effective_date|valid_from/i.test(read(f)))

    if (!hasRatesTable) {
        report(
            "C5-RATES-CONFIG", "5, 5A", "FAIL",
            "No effective-dated rate configuration exists",
            "VAT, turnover tax, PAYE bands, NAPSA rate and ceiling, NHIMA rate and WHT all change with each national " +
            "budget and must be effective-dated configuration, with historical records keeping the rate that applied " +
            "at their date. There is no rates table. lib/config.ts reads a single VAT rate from an environment " +
            "variable, defaulting to 0, which is a redeploy-to-change constant with no history.",
            grepAll([join(ROOT, "lib", "config.ts")], /DEFAULT_TAX_RATE|DEFAULT_DISCOUNT_RATE/)
        )
    } else if (!hasEffectiveDating) {
        report(
            "C5-RATES-DATING", "5", "WARN",
            "Rate table exists but is not effective-dated",
            "A rate table without effective_from means historical documents silently re-price when a rate changes.",
            ["no effective_from / valid_from column found in scripts/*.sql"]
        )
    }

    // Chart-of-accounts codes are baked into the build.
    const accountConstants = grepAll([join(ROOT, "lib", "ledger", "accounts.ts")], /:\s*"\d{4}"/)
    if (accountConstants.length) {
        report(
            "C5-CODES-CONST", "5, 7", "WARN",
            "Account codes are compile-time constants",
            "Compliance.md 7 requires configuration over constants for rates, codes, thresholds and endpoint URLs. " +
            "ZRA standard and classification codes in particular are described as configuration that refreshes, not " +
            "constants baked into the build.",
            accountConstants.slice(0, 5)
        )
    }
}

// ---------------------------------------------------------------------------
// Section 5A - payroll statutory computation
// ---------------------------------------------------------------------------

function checkPayroll() {
    const payrollFiles = sourceFiles.filter((f) => /payroll/i.test(f))
    if (payrollFiles.length === 0) return

    // Discriminate computation from vocabulary. scripts/042_add_gl_accounting.sql
    // seeds ledger accounts NAMED "PAYE Payable", "NAPSA Payable" etc, which
    // are somewhere to post a figure, not a calculation of one. Statutory
    // computation would live in application code, so only source files count.
    const statutory = grepAll(sourceFiles, /\bPAYE\b|\bNAPSA\b|\bNHIMA\b/)
    if (statutory.length === 0) {
        report(
            "C5A-STATUTORY", "5A", "FAIL",
            "Payroll performs no statutory computation",
            "Compliance.md 5A requires PAYE on effective-dated ZRA bands, NAPSA on its rate and insurable-earnings " +
            "ceiling, and NHIMA at its rate, with the employee deduction and employer contribution tracked " +
            "separately. app/api/admin/payroll/route.ts accepts a single free-form `amount` and stores it. No band, " +
            "rate, ceiling or employer/employee split exists anywhere.",
            [
                ...grepAll(payrollFiles, /amount:\s*z\.number/),
                "scripts/042_add_gl_accounting.sql seeds PAYE/NAPSA/NHIMA ledger accounts, but nothing computes a figure to post to them",
            ]
        )
    }

    // Rates written into seed data as prose are stale by the next budget.
    const ratesInSeedText = grepAll(sqlFiles, /(NAPSA|NHIMA|PAYE)[^,)]*\(\s*\d+(\.\d+)?\s*%\s*\)/i)
    if (ratesInSeedText.length) {
        report(
            "C5A-RATE-IN-SEED", "5, 5A", "WARN",
            "Statutory rates written into seed data as prose",
            "These percentages sit in account descriptions, where nothing reads them and nothing updates them. " +
            "Compliance.md 5A requires every rate and ceiling to be effective-dated configuration, verified against " +
            "the statutory source each budget cycle. A number in a comment is neither.",
            ratesInSeedText
        )
    }

    const immutable = grepAll(sqlFiles, /payroll[^;]*finali[sz]ed|payroll_runs/i)
    if (immutable.length === 0) {
        report(
            "C5A-IMMUTABLE-RUN", "5A", "FAIL",
            "Payroll runs are not immutable or reproducible",
            "Compliance.md 5A requires a payroll run to be deterministic, stored immutably once finalised, and " +
            "corrected only by a new adjustment or reversal. There is no payroll_runs table and no finalised state, " +
            "so rows are editable in place and a run's derivation cannot be reconstructed for audit.",
            ["no payroll_runs table with a finalised state in scripts/*.sql"]
        )
    }
}

// ---------------------------------------------------------------------------
// Section 3 - data protection
// ---------------------------------------------------------------------------

function checkDataSubjectRights() {
    // "Data-subject rights are features, not manual work."
    const apiDir = join(ROOT, "app", "api")
    const routeNames = apiRoutes.map((f) => rel(f))
    const hasExport = routeNames.some((r) => /export|portability/i.test(r))
    const hasErasure = routeNames.some((r) => /erasure|delete-account|forget/i.test(r))

    if (!hasExport || !hasErasure) {
        const missing = [
            !hasExport ? "portability / structured export" : null,
            !hasErasure ? "erasure (real cascading deletion, not a deactivated flag)" : null,
        ].filter(Boolean)
        report(
            "C3-DSR", "3", "FAIL",
            "Data-subject-rights endpoints do not exist",
            `Compliance.md 3 requires working backend mechanisms for access, rectification, erasure, ` +
            `restriction/objection and portability, for employees as well as customers. Missing: ${missing.join("; ")}. ` +
            `Note app/api/admin/members/[memberId] DELETE removes an auth user but does not cascade to that ` +
            `person's derived data (time_logs, comments, activity_log, chat_messages), so it is not erasure.`,
            [`searched ${routeNames.length} API routes under app/api`]
        )
    }
}

function checkSecretsAtRest() {
    // "no credentials, ZRA keys, or VSDC keys in source control or plaintext columns"
    const credentialCols = sqlFiles.flatMap((f) =>
        grepFile(f, /\b(refresh_token|access_token|api_key|secret|private_key|password)\b\s+text/i)
    )
    if (credentialCols.length === 0) return

    // A credential column is only a finding if nothing encrypts on the way in.
    // The column type cannot change (ciphertext is still text), so the check
    // has to look at the write path, not the schema.
    const encryptsOnWrite = grepCode(sourceFiles, /encryptSecret\s*\(/)
    const decryptsOnRead = grepCode(sourceFiles, /decryptSecret\s*\(|readSecret\s*\(/)

    if (encryptsOnWrite.length === 0 || decryptsOnRead.length === 0) {
        report(
            "C3-SECRETS-PLAINTEXT", "3", "FAIL",
            "Credentials stored in plaintext database columns",
            "Compliance.md 3: secrets belong in a secrets manager, never in plaintext columns. These columns hold " +
            "live third-party credentials in clear text, readable by anything with the service-role key.",
            credentialCols
        )
    } else {
        report(
            "C3-SECRETS-KMS", "3", "WARN",
            "Credentials encrypted with an environment key, not a secrets manager",
            "The credential columns are encrypted at the application layer (lib/crypto.ts, AES-256-GCM) rather than " +
            "held in clear text, so the database is no longer a single point of compromise. Compliance.md 3 asks for " +
            "a secrets manager: the key still lives in the host environment and there is no rotation story beyond " +
            "re-encrypting. The payload carries a version tag so a KMS-backed scheme can replace it without a flag day.",
            [...credentialCols.slice(0, 2), ...encryptsOnWrite.slice(0, 2)]
        )
    }
}

function checkErrorLeakage() {
    // "No PII in logs" and, by extension, no raw database errors to clients:
    // constraint and column names describe the schema and can echo row values.
    const leaks = apiRoutes.flatMap((f) => grepFile(f, /error:\s*(error|err)\.message|details:\s*(error|err)\.message/))
    if (leaks.length > 8) {
        report(
            "C3-ERROR-LEAK", "3, 6", "WARN",
            `Raw database errors returned to clients in ${leaks.length} places`,
            "Postgres error text carries constraint names, column names and sometimes the offending value. " +
            "Returning it to the client leaks schema shape and can leak row data. Map to a generic message and log " +
            "the detail server-side with PII scrubbed.",
            leaks.slice(0, 6)
        )
    }
}

function checkRetention() {
    const retention = sqlFiles.some((f) => /retention|anonymi[sz]e|expire_after|purge_after/i.test(read(f)))
    if (!retention) {
        report(
            "C3-RETENTION", "3, 5A", "FAIL",
            "No retention or expiry policy",
            "Compliance.md 3 requires each data category to have a retention period with automated expiry or " +
            "anonymisation, and no indefinite default retention. Payroll and tax records additionally have a " +
            "statutory retention period (5A). Nothing in the schema expires.",
            ["no retention / anonymise / purge logic in scripts/*.sql"]
        )
    }
}

// ---------------------------------------------------------------------------
// Sections 1 and 7 - tenant isolation
// ---------------------------------------------------------------------------

function checkTenantIsolation() {
    // The highest-risk item in the whole file. A privileged connection that
    // bypasses RLS, with no tenant_id scoping in code, is exactly the gap
    // Compliance.md 1 names.
    const adminClientRoutes = apiRoutes.filter((f) => /createAdminClient/.test(read(f)))
    const scopedRoutes = adminClientRoutes.filter((f) => /organization_id|tenant_id/.test(read(f)))
    const unscoped = adminClientRoutes.length - scopedRoutes.length

    if (unscoped > 0) {
        report(
            "C1-TENANT-SCOPE", "1, 3, 7", "FAIL",
            `${unscoped} of ${adminClientRoutes.length} service-role routes do not scope by tenant`,
            "Compliance.md 1 names this the highest-risk item: the service-role connection bypasses RLS, so tenant " +
            "scoping must be enforced in the application layer on every data access. These routes use the " +
            "service-role client and never reference organization_id or tenant_id, so they read and write across " +
            "every tenant. Business tables have no organization_id column to scope by, so this cannot be fixed " +
            "route-by-route without a schema change.",
            adminClientRoutes.filter((f) => !/organization_id|tenant_id/.test(read(f))).slice(0, 8).map(rel)
        )
    }

    // Does the schema even support tenancy?
    const orgScoped = sqlFiles.filter((f) => /organization_id/.test(read(f))).map(rel)
    report(
        "C1-TENANT-SCHEMA", "1, 3", orgScoped.length <= 2 ? "FAIL" : "WARN",
        "Business tables carry no tenant column",
        "organization_id exists only on the invitations and memberships tables. Every business table (invoices, " +
        "payments, clients, projects, tasks, expenses, time_logs, payroll) is global. A second tenant on this " +
        "deployment would read the first tenant's data, including payroll. Compliance.md 0 describes the product " +
        "as a multi-tenant SaaS, so this is a foundational gap rather than a bug.",
        orgScoped
    )
}

function checkRouteAuth() {
    // Compliance.md 6/7: authn/authz on every endpoint.
    const unauthenticated = apiRoutes.filter((f) => {
        const src = read(f)
        if (/\/cron\//.test(rel(f))) return false // cron uses a shared secret
        if (/invitations\/accept/.test(rel(f))) return false // public by design, token-gated
        if (/integrations\/google\/callback/.test(rel(f))) return false // OAuth redirect, state-gated
        return !/auth\.getUser\(\)/.test(src)
    })
    if (unauthenticated.length) {
        report(
            "C6-ROUTE-AUTH", "6, 7", "FAIL",
            `${unauthenticated.length} API route(s) do not authenticate`,
            "Compliance.md 6 and 7 require authn/authz on every endpoint. middleware.ts excludes /api/ from its " +
            "redirect, so a route without an explicit getUser() check is reachable unauthenticated.",
            unauthenticated.map(rel)
        )
    }
}

// ---------------------------------------------------------------------------
// Section 4 - software-provider boundary
// ---------------------------------------------------------------------------

function checkProviderBoundary() {
    const custody = grepAll(sourceFiles, /escrow|settle_funds|pool_funds|hold_funds|wallet_balance|merchant_of_record/i)
    if (custody.length) {
        report(
            "C4-FUND-CUSTODY", "4", "FAIL",
            "Possible fund-custody implementation",
            "Compliance.md 4: the platform must never receive, hold, pool, escrow or settle customer money. " +
            "Holding funds triggers Bank of Zambia payment-system designation.",
            custody
        )
    }
}

// ---------------------------------------------------------------------------

function main() {
    checkFiscalisation()
    checkMoneyPrecision()
    checkRatesAreConfig()
    checkPayroll()
    checkDataSubjectRights()
    checkSecretsAtRest()
    checkErrorLeakage()
    checkRetention()
    checkTenantIsolation()
    checkRouteAuth()
    checkProviderBoundary()

    const fails = findings.filter((f) => f.severity === "FAIL")
    const warns = findings.filter((f) => f.severity === "WARN")

    if (JSON_OUT) {
        console.log(JSON.stringify({ fails: fails.length, warns: warns.length, findings }, null, 2))
        process.exit(fails.length ? 1 : 0)
    }

    const line = "=".repeat(78)
    console.log(line)
    console.log("COMPLIANCE AUDIT - Compliance.md invariants (static checks)")
    console.log(`scanned ${sourceFiles.length} source files, ${apiRoutes.length} API routes, ${sqlFiles.length} migrations`)
    console.log(line)

    for (const f of findings) {
        console.log(`\n[${f.severity}] ${f.id}  (Compliance.md ${f.section})`)
        console.log(`  ${f.title}`)
        for (const sentence of f.detail.split(". ")) {
            if (sentence.trim()) console.log(`    ${sentence.trim()}${sentence.endsWith(".") ? "" : "."}`)
        }
        if (f.evidence.length) {
            console.log("  evidence:")
            for (const e of f.evidence) console.log(`    - ${e}`)
        }
    }

    console.log(`\n${line}`)
    console.log(`RESULT: ${fails.length} FAIL, ${warns.length} WARN`)
    console.log(line)
    process.exit(fails.length ? 1 : 0)
}

main()
