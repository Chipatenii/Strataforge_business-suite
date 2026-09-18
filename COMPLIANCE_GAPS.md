# Compliance gap register

Generated from `npm run compliance` (`scripts/compliance-audit.mjs`), which checks
the invariants in [Compliance.md](Compliance.md) mechanically. Run it before any
backend PR; it exits non-zero while a FAIL remains.

**Status as of the last run: 9 FAIL, 3 WARN** (opened at 13 FAIL, 2 WARN).

## Decisions on record

Two architectural forks were put to Innocent Manda and answered. They are
recorded here because the audit cannot infer intent, and because a later reader
needs to know a gap is deferred by choice rather than missed.

| Decision | Choice | Consequence |
|---|---|---|
| **Money representation** (C5-MONEY-FLOAT) | Defer to `BigDecimal` when the Java backend lands | The FAIL stays open, deliberately. `lib/money.ts` `roundMoney` remains the documented mitigation and bounds the error at whole ngwee. This is only safe while the Java migration is real and scheduled; if it slips, revisit, because the gap is a Compliance.md 5 invariant. |
| **Tenant isolation** (C1-TENANT-SCHEMA / C1-TENANT-SCOPE) | RLS with JWT tenant context | The retrofit propagates the tenant claim per request and lets Postgres enforce, rather than scoping 53 routes by hand. Requires abandoning the service-role client for tenant data. `scripts/056` was a prerequisite: the `project_members` policy recursion made RLS-backed reads of `projects` fail outright for every role. |

## Closed since the first run

| ID | How |
|---|---|
| `C5-RATES-CONFIG` | `scripts/057_statutory_rates.sql` plus `lib/statutory/rates.ts`. Effective-dated, date-aware, ships empty. |
| `C5A-STATUTORY` | `lib/statutory/payroll.ts`. Progressive PAYE, NAPSA ceiling, employee/employer split, auditable derivation. Fails closed with no rates. |
| `C3-ERROR-LEAK` | `lib/api-errors.ts`. 56 sites now return a chosen message and log through `scrub()`. |
| `C3-SECRETS-PLAINTEXT` | `lib/crypto.ts`, AES-256-GCM. Downgraded to `C3-SECRETS-KMS` (WARN): encrypted, but with an environment key rather than a managed KMS. |
| RLS owner parity | `scripts/055`. 65 policies across 35 tables. Owner went from 0 to 3 invoices, 0 to 3 payments, 0 to 94 time logs. |
| `project_members` recursion | `scripts/056`. `SELECT` on `projects` raised 42P17 for every authenticated role. |

## Two false passes this audit caught in itself

Recorded because they are the characteristic failure of a grep-based gate, and
the fix generalises: **structural checks must read code, never prose.**

1. `C5A-STATUTORY` passed on its first run by matching the ledger account names
   `PAYE Payable` and `NAPSA Payable` seeded in `scripts/042`. An account to
   post a figure to is not a calculation of one. Fixed by scanning application
   code only.
2. `C2-VSDC-CLIENT` passed after `lib/crypto.ts` was added, because that file's
   doc comment quotes Compliance.md's own phrase "no credentials, ZRA keys, or
   VSDC keys in source control". Fixed with `grepCode`, which strips comments
   and string literals before matching.

An audit that passes because someone wrote a good comment is worse than no
audit. Any new check must use `grepCode` for structural questions.

This file is the honest register of what is not yet true. Compliance.md says it
is the source of truth for the target state; this file is the source of truth
for the distance to it. Update both in the same PR that closes a gap.

---

## The shape of the problem

Compliance.md governs "the in-progress migration of the backend to Java". There
is no Java in this repository: the backend is Next.js route handlers in
TypeScript on Supabase. Several invariants are written against a system that
does not exist yet, so the register below separates three very different things:

| Class | Meaning | Count |
|---|---|---|
| **Missing subsystem** | The feature has never been built. Not a bug, a programme of work. | 7 |
| **Architectural** | Built, but on a foundation the invariant forbids. Needs a decision before code. | 4 |
| **Fixable now** | Well-defined, no external input needed. | 4 |

Nothing here is a reason to slow down shipping internal features. It is the
reason not to sell this to a second Zambian tenant yet.

---

## Blocked on facts we do not have

These cannot be built correctly without information Compliance.md Section 9
itself lists as unconfirmed. Building them on guessed values would be worse than
not building them, because wrong tax maths is a liability rather than a gap.

### C2-VSDC-CLIENT / C2-MARKID / C2-OUTBOX — no Smart Invoice integration
**Class:** missing subsystem. **Sections:** 2, 7.

There is no VSDC client, no Mark ID or QR column, and no fiscal outbox. Every
invoice this system produces is un-fiscalised, so under the VAT (Amendment) Act
No. 27 of 2023 and SI No. 58 of 2023 it is not legally a tax invoice and the
customer cannot use it for an input-VAT claim. `lib/pdf-service.ts` renders a
document that looks like a tax invoice and is not one.

**Needed before work starts:**
1. ZRA sandbox credentials: test TPIN, branch ID, device serial.
2. Confirmation of the current VSDC spec version (we hold v1.0.7).
3. An answer on VSDC hosting topology (Section 9.2, raised with ZRA, unanswered):
   one instance per tenant in our hosting, or tenant self-hosted. The client must
   be interface-based and resolved per tenant either way, but the deployment and
   the secret storage differ.

**Scope once unblocked:** VSDC client behind a per-tenant interface; `fiscal_outbox`
table plus a drain worker with retry and backoff; explicit handling and tests for
response codes `000`, `802`, `805`, `834`, `836`, `838`, `884`, `901`, `902`,
`922`, `924`, `930`–`935`; Mark ID + QR persisted and rendered; code-data sync for
standard and classification codes.

### C5-RATES-CONFIG / C5A-STATUTORY — no statutory rate engine
**Class:** missing subsystem. **Sections:** 5, 5A.

`app/api/admin/payroll/route.ts` accepts a free-form `amount` and stores it.
There is no PAYE band, no NAPSA rate or insurable-earnings ceiling, no NHIMA
rate, and no split between the employee deduction and the employer
contribution. `lib/config.ts:20` reads a single VAT rate from an environment
variable defaulting to `0`, which is a redeploy-to-change constant with no
history, so a rate change silently re-prices historical documents.

`scripts/042_add_gl_accounting.sql` seeds ledger accounts named "NAPSA Payable
(5%)" and "NHIMA Payable (1%)". Those percentages are prose in a column
description. Nothing reads them and nothing updates them (`C5A-RATE-IN-SEED`).

**Needed before work starts:** current, verified figures for VAT, turnover tax
rate and threshold, PAYE bands and the tax-free threshold, the NAPSA rate and
ceiling, the NHIMA rate, WHT, and the statutory retention period. Compliance.md
Section 9.3 flags every one of these as requiring confirmation against the
latest budget. **These must come from the statutory source or a Zambian tax
practitioner, not from a model.**

**Buildable before the numbers arrive:** the effective-dated `statutory_rates`
schema, the resolver that picks the rate applying at a document's date, and the
gross-to-net engine with its derivation audit trail. The tables ship empty and
the engine refuses to compute until a rate row covering the period exists, which
fails closed instead of guessing.

### C3-RETENTION — no retention or expiry policy
**Class:** missing subsystem. **Section:** 3, 5A.

Nothing in the schema expires. Needs the statutory retention period for tax and
payroll records (Section 9.3) before automated expiry can be set.

---

## Architectural: needs a decision, then a big migration

### C1-TENANT-SCHEMA / C1-TENANT-SCOPE — no tenant isolation
**Class:** architectural. **Sections:** 1, 3, 7. **This is the highest-risk item in Compliance.md.**

`organization_id` exists on exactly two tables, `invitations` and `memberships`.
Every business table is global: invoices, payments, clients, projects, tasks,
expenses, time_logs, payroll, chat. 50 of 53 service-role routes never reference
a tenant column, because there is none to reference.

Compliance.md Section 1 predicts this failure mode precisely: a backend on a
privileged connection that bypasses RLS, with nothing replacing it in the
application layer, means every tenant can read every other tenant's data —
including payroll, which is sensitive personal data under the Data Protection
Act No. 3 of 2021.

Today there is one organisation, so nothing is currently leaking. The gap is
foundational rather than active: **onboarding a second tenant exposes the first.**

**The decision to make:** propagate the tenant/JWT context so RLS applies per
request, or scope every query by `tenant_id` in application code. Compliance.md
Section 1 permits either and requires cross-tenant denial tests for whichever is
chosen. The two lead to very different codebases and the choice cannot be
deferred, because the retrofit touches every table and every route.

### C5-MONEY-FLOAT — currency maths on IEEE-754 doubles
**Class:** architectural. **Sections:** 5, 5A.

Compliance.md forbids float/double in currency paths twice, and in TypeScript
every `number` is a double. Postgres stores these columns as exact `numeric`;
the precision is lost the moment a value is read into JS. `lib/money.ts`
`roundMoney` rounds at the boundary, which is why the overpayment guard now
accepts the exact displayed amount, but it is a mitigation and not exactness.

**The decision to make:** a Money type in TypeScript over integer minor units,
a decimal library, or defer to `BigDecimal` when the Java backend lands. The
first two are weeks of work that the Java migration would then discard.

### C2-NO-EDIT — issued invoices are mutated in place
**Class:** architectural. **Section:** 2.

`app/api/invoices/route.ts` PATCH and DELETE mutate and delete invoices at any
status. Compliance.md Section 2: "No in-place mutation of a transmitted invoice,
ever." Corrections must be credit notes (receipt type `R`) or debit notes (`D`)
referencing `orgInvcNo`.

The guard is one conditional. The replacement is not: until credit and debit
notes exist, blocking edits removes the only way staff can correct a mistake.
Sequencing this behind the fiscalisation work is deliberate, not an oversight.

---

## Fixable now

### C3-SECRETS-PLAINTEXT — fixed
**Status: CLOSED.** `scripts/044_add_google_integration.sql` stored Google OAuth
`refresh_token` and `access_token` as clear text. Now encrypted with AES-256-GCM
via `lib/crypto.ts`, written encrypted at `app/api/integrations/google/callback`
and read through `readSecret` in `lib/google/drive.ts`, which tolerates a legacy
plaintext row and re-encrypts it on the next refresh.

The `integration_credentials` table was empty when this shipped, so no
production credential was ever exposed and no backfill was required.

**Residual gap:** the key comes from `CREDENTIAL_ENCRYPTION_KEY` in the
environment, not the secrets manager Compliance.md Section 3 asks for. This
removes the database as a single point of compromise, not the host environment,
and has no rotation story beyond re-encrypting. The payload carries a `v1` tag
so a KMS-backed scheme can replace it without a flag day.

### C3-DSR — data-subject-rights endpoints
**Class:** fixable now. **Section:** 3.

No access, export, or erasure endpoint exists. `app/api/admin/members/[memberId]`
DELETE removes an auth user but does not cascade to that person's derived data
(`time_logs`, `comments`, `activity_log`, `chat_messages`), so it is deletion of
an account, not erasure of a data subject. Portability needs a structured
machine-readable export.

Well-defined and unblocked. Not yet built.

### C3-ERROR-LEAK — raw database errors returned to clients
**Class:** fixable now, WARN. **Sections:** 3, 6. 56 sites.

Postgres error text carries constraint and column names and sometimes the
offending value. Map to a generic message and log the detail server-side with
PII scrubbed. Mechanical; touches many routes.

### C5-CODES-CONST — account codes compiled in
**Class:** fixable now, WARN. **Sections:** 5, 7.

`lib/ledger/accounts.ts` hardcodes the chart of accounts. ZRA standard and
classification codes in particular are described in Compliance.md Section 2 as
configuration that refreshes.

---

## Not applicable yet

**Section 1 and 7, Java migration parity.** No Java backend exists, so the
migration-parity gate has nothing to compare. The invariants still bind whatever
language the backend is written in; the audit checks them against the
TypeScript backend that is actually deployed.

**C4-FUND-CUSTODY — passing.** No escrow, pooling, settlement, wallet or
merchant-of-record code. The software-provider boundary in Section 4 is intact.

**C6-ROUTE-AUTH — passing.** Every API route authenticates, following the fix to
`app/api/team/stats/route.ts`, which previously had no check at all.
