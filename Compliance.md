# COMPLIANCE.md

Compliance and architecture guardrails for the backend of the business management app (invoicing and accounting, plus HR and payroll). This file governs the platform in general and the **in-progress migration of the backend to Java** in particular.

**Read this before writing backend code.** The rules below are invariants, not suggestions. A change that breaks one of them does not merge, even if it passes functional tests. If a requirement here is wrong or out of date, fix it here in the same PR that changes the behaviour, so this file stays the source of truth.

**Not legal advice.** For anything touching money, licensing, or a regulator's current position, confirm with a Zambian lawyer / tax practitioner and, for Smart Invoice specifics, with ZRA (smartinvoice@zra.org.zm).

---

## 0. Posture: two things that must always be true

1. **We keep our tenants compliant.** The platform is a multi-tenant SaaS business management app for Zambian SMEs, covering invoicing and accounting plus HR and payroll. Every tenant is a separate taxpayer (typically VAT-registered) and, where they run payroll, an employer with statutory obligations. The system must keep each tenant compliant with ZRA (Smart Invoice above all, and PAYE), with NAPSA and NHIMA where payroll is used, and with the Data Protection Act.
2. **We stay a pure software provider.** We are not a lender, not a payment service provider, and not a tenant's tax agent. We provide software. The moment the code holds customer funds or files as an agent, that posture breaks. See Section 4.

Everything below serves one of those two goals.

---

## 1. The Java migration: what changes, what must not

**What is changing:** the backend business-logic / API layer becomes Java (target: Spring Boot on a current LTS JVM, e.g. 17 or 21). The database stays PostgreSQL (Supabase). The frontend is unaffected by this file except where it renders fiscal fields, price/consent UI, or payroll output (payslips, employee records, statutory figures).

**What is NOT changing, and must be re-proved after the migration:**

- **The VSDC stays a separate process.** The Virtual Sales Data Controller is a ZRA-provided WAR/JAR (Java 1.8). We do **not** fork it, patch it, or merge it into our backend. Our backend is a **client** of the VSDC over REST/HTTP/JSON. Going Java is convenient (one runtime, easy co-location) but the boundary is unchanged: our service, then HTTP, then VSDC, then ZRA. Our backend's JVM version is our choice; the VSDC's is ZRA's.
- **Every invariant in this file is transport-agnostic.** Rewriting the backend changes the language the rules are expressed in, not the rules. Each invariant below must hold in the Java implementation and be covered by a test that runs against the sandbox.
- **Migration parity is a gate.** Before the Java backend replaces the current one for any tenant, a compliance test suite must prove no regression on: fiscal output (Mark ID + QR persisted, correct totals/tax), tenant isolation, and data-subject-rights endpoints. See Section 8.

### Highest-risk item in this migration: tenant isolation

The current stack relies on Postgres **Row-Level Security (RLS)** for tenant isolation. A Java backend typically connects to Postgres through a **privileged role or a shared pool that bypasses RLS**. If that happens and nothing replaces it, **every tenant can read every other tenant's data**, which is exactly the class of authorization gap the prior security audit flagged.

**Invariant:** tenant scoping and authorization must be enforced **in the Java application layer** on every data access, not assumed from the database. Either propagate the tenant/JWT context so RLS still applies per request, or scope every query by `tenant_id` in code and cover it with tests that attempt cross-tenant reads and expect denial. Isolation is not optional and is not the database's job once a privileged connection is in play.

---

## 2. ZRA Smart Invoice / VSDC invariants

Legal basis: VAT (Amendment) Act No. 27 of 2023; VAT (Electronic Invoicing System) Regulations SI No. 58 of 2023. Built against **VSDC API Specification v1.0.7** (confirm current version with ZRA).

**Fiscalisation is mandatory and load-bearing:**

- **No invoice is valid until Smart Invoice validates it.** An invoice is only legally a tax invoice once the VSDC returns a **Mark ID + QR code**, which must be persisted and rendered. Documents without them cannot be used for input-VAT claims. The system must never present an un-fiscalised document as a valid invoice.
- **Never edit an issued invoice.** Corrections happen through **credit notes** (receipt type `R`) or **debit notes** (`D`) referencing the original (`orgInvcNo`). No in-place mutation of a transmitted invoice, ever.

**Multi-tenant fiscal isolation (the number-one fiscal invariant):**

- Each tenant has its **own** `tpin`, branch(es) (`bhfId`), and device serial (`dvcSrlNo`). A sale for tenant A must **never** transmit under tenant B's TPIN. Every fiscal call is scoped by the acting tenant, and this is tested.
- **Device initialization** (`POST /initializer/selectInitInfo`) runs **once per tenant device**. The returned **API keys and config must be stored securely per tenant** (secrets store, not source, not plaintext DB columns). `"Device already installed"` means the params were already used.

**The fiscal outbox (already designed; carry it into Java):**

- All fiscal transmission goes through a **durable outbox**, not inline in the request path. A worker/scheduler drains it. This gives retry, ordering, and offline resilience.
- **Idempotency:** the CIS invoice number is unique; re-sending must not double-fiscalise. Handle response `924` (CIS invoice number already exists) as "already done", not as a hard failure.
- **Offline resilience:** when the VSDC/ZRA is unreachable (`838` connection not established), queue and transmit on reconnect. Handle retransmission states (`802`, `805`).
- **Sequence integrity:** do not fabricate or reorder sequence numbers. `836` means sequences were altered and must be re-synced from ZRA.

**Ordering and validation the code must respect:**

| Rule | Response code | What the code must do |
|---|---|---|
| Sales data must precede its invoice | `922` | Transmit sale, then invoice; enforce ordering in the outbox |
| Valid SalesType + ReceiptType combos: NS-NR-ND-TS-TR-TD-CS-CR-CD | `834` | Validate the combination before sending |
| CIS invoice number already exists | `924` | Treat as idempotent success |
| Customer TPIN invalid | `884` | Validate customer TPIN at capture |
| Credit note vs original invoice | `930`–`935` | Check `orgInvcNo` exists; amount/qty/item must not exceed or diverge from the original |
| Device not valid / already installed | `901` / `902` | Guard init; one device per tenant |

Success is `000`. Treat any non-`000` as unhandled until it is explicitly mapped and tested. Full table lives in the VSDC crib sheet.

**Standard/classification codes:**

- Item, tax, unit, and packaging data must conform to ZRA's **standard and classification codes**, fetched via the code-data endpoints. Sync codes before item registration; non-conforming data is rejected. Treat the code set as configuration that refreshes, not constants baked into the build.

**Open architectural question (see Section 9):** whether we run a **VSDC instance per tenant** inside our hosting or each tenant self-hosts. **Design for both:** put the VSDC client behind an interface resolved per tenant (base URL + credentials), so the deployment topology can change without touching business logic.

---

## 3. Data protection invariants (Data Protection Act No. 3 of 2021)

- **Roles:** each tenant is the **data controller** of its business/customer data; we are the **processor**. A Data Processing Agreement exists per tenant. The code acts only within that processor role.
- **Isolation:** see Section 1. No cross-tenant read path exists, and it is tested.
- **Data residency:** personal data, and **especially sensitive personal data**, is hosted in Zambia / in-region. Sensitive data effectively must not leave the country without consent. This constrains DB region, backups, logs, and every third-party service the Java backend calls. Document where data physically lives.
- **Data-subject rights are features, not manual work.** The backend exposes working mechanisms for: access/confirmation, rectification, **erasure** (real deletion, cascading to backups/logs/derived data, not a soft `deactivated` flag), restriction/objection, and **portability** (structured machine-readable export).
- **Retention:** each data category has a retention period with automated expiry/anonymisation. No indefinite default retention.
- **Security:** TLS in transit; encryption at rest for personal and fiscal data; RBAC (least privilege); dependency patching; breach-response plan.
- **Secrets:** no credentials, ZRA keys, or VSDC keys in source control or plaintext columns. Use a secrets manager. This includes per-tenant VSDC keys from device init.
- **Audit logging:** who accessed or changed personal data, and every fiscal transmission, with timestamps. Logs are queryable for audit.
- **No PII in logs:** never log NRC, full personal records, customer TPINs beyond what is necessary, or any security key. Scrub before logging.

Field-level detail: see the DPA compliance checklist (companion doc). Apply it per tenant.

---

## 4. Software-provider boundary (do not let the code cross these)

- **No fund custody.** The platform does **not** receive, hold, pool, escrow, or settle customer money. If a payments feature exists, it routes through a **licensed bank / PSP / mobile-money rail under the tenant's own account**; funds never land in an account the platform controls. Holding funds triggers Bank of Zambia payment-system designation. (See the software-only lending guide for the fund-custody test.)
- **Prepare, do not file.** The ERP computes tax and produces return-ready output. It does **not** file returns as the tenant's agent by default, and does not act as their tax representative. Filing is the tenant's action.
- **No tax advice as a service in code.** The system applies rules; it does not dispense individualised tax advice.
- **Not merchant of record** for tenant sales.
- **Fees** are B2B SaaS charges invoiced to the tenant, never a cut skimmed from tenant sales or from money moving through the system (because none does). Note: our own invoices to VAT-registered tenants must themselves go through Smart Invoice if we are VAT-registered.

These are mostly product/legal lines, but the code must not implement fund-pooling, auto-filing-as-agent, or a merchant-of-record flow.

---

## 5. Wider tax and consumer invariants

- **Money is exact.** Use `BigDecimal` (or a dedicated Money type) for all currency and tax maths. **Never** `float`/`double` for money. Domestic currency is **ZMW** throughout (pricing, storage, settlement), consistent with Bank of Zambia's kwacha-for-domestic-transactions direction.
- **Displayed price equals charged price.** Under the Competition and Consumer Protection Act (as amended 2023, with administrative penalties), the amount charged must match what was shown. Checkout/total logic must not diverge from the displayed price. No hidden fees or surprise line items.
- **Rates and thresholds are configuration, effective-dated, server-side.** VAT (currently 16%, verify), turnover-tax rate/threshold, PAYE bands, WHT rates, and the NAPSA rate/ceiling and NHIMA rate (payroll, Section 5A) change with each national budget. In Java, externalise them to config/DB with effective dates and versioning. **No hardcoded rate constants.** A rate change must be a data change, not a redeploy, and historical transactions and payroll runs keep the rate that applied at their date.
- **Electronic records / signatures (ECTA No. 4 of 2021):** anything users agree to or sign in-app (terms, consents, e-signed documents) must be structured to be valid and tamper-evident under ECTA. Keep the record and its timestamp.
- **Time:** store timestamps in UTC internally. Be aware the VSDC uses a 14-character `yyyyMMddHHmmss` timestamp format (`resultDt`) and convert at the boundary.

---

## 5A. Payroll and HR invariants

Payroll turns the app into a statutory computation engine and makes it hold the most sensitive personal data in the system. Both facts drive hard rules.

**Statutory computations must be correct and current:**

- **PAYE** (Pay As You Earn) is computed on ZRA's current income-tax bands and remitted by the employer-tenant. Bands and the tax-free threshold change with each national budget, so they are **effective-dated configuration**, never hardcoded (Section 5). A payslip generated for a past period must use the bands that applied in that period.
- **NAPSA** (National Pension Scheme Authority): compute the statutory pension contribution on the current rate and the **ceiling** on insurable earnings. The ceiling is revised periodically, so rate and ceiling are both configuration with effective dates.
- **NHIMA** (National Health Insurance): compute the statutory health-insurance contribution at the current rate.
- **Employer vs employee split:** for each of the above, track the employee deduction and the employer contribution separately. A payslip shows the employee side; the tenant's total liability includes the employer side. Do not conflate them.
- **Verify every rate, ceiling, and band with the current statutory source before relying on it.** Treat the numbers in code/config as needing confirmation each budget cycle, and record the effective date on each.

**Payroll correctness rules:**

- **Money is exact** (Section 5): `BigDecimal`/Money type for all gross-to-net maths, statutory deductions, and employer contributions. Never float/double. **ZMW** throughout.
- **Deterministic, reproducible payroll runs.** A run for a given period and set of inputs produces the same figures every time and is stored immutably once finalised. Corrections happen as a new adjustment/reversal, not by editing a finalised run (mirrors the never-edit-an-issued-document rule in Section 2).
- **Auditable derivation.** For each payslip, the derivation from gross to net (each deduction, each contribution, the config version and effective date used) is reconstructable for audit.
- **Ordering and rounding** for statutory deductions defined once and reused across the payroll code, consistent with the VAT rounding policy.

**Payroll and the boundary (Section 4):**

- The app **computes and prepares** payroll and produces the figures the tenant needs to pay staff and remit PAYE/NAPSA/NHIMA. It does **not** disburse wages and does **not** remit contributions on the tenant's behalf out of funds it controls. **No fund custody**: any actual payment runs on a licensed bank/PSP rail under the tenant's own account. The tenant pays and files; the app prepares.

**Employee data is sensitive personal data (Section 3):**

- Employee records (identity, NRC, salary, bank details, next of kin, and anything health-related such as sick leave or medical deductions) are **personal data, and partly sensitive personal data**, under the Data Protection Act. The strict-handling rules apply in full: **in-country/in-region storage**, encryption at rest, tight RBAC, and no sensitive employee data leaving the country without a lawful basis.
- **Tenant isolation extends to payroll** (Section 1): one tenant's employee and payroll data is never readable by another. Cross-tenant denial is tested here too.
- **Access within a tenant is least-privilege.** Payroll and salary data is among the most access-sensitive data in the app; not every user of a tenant should see it. Enforce role-based restriction, not just tenant scoping.
- **No PII in logs** (Section 3): never log salaries, NRCs, bank details, or payslip contents.
- **Data-subject rights** (Section 3) apply to employees as data subjects: access, rectification, retention limits. Note the tenant-employer is the controller of its employees' data; the app is the processor.
- **Retention:** payroll and tax records are kept for the statutory retention period (verify current period) and then expired, accessible for audit in the meantime.

---

## 6. Cyber and conduct

- **Cyber Security and Cyber Crimes Act No. 2 of 2021:** reasonable security is a legal duty, not a maturity goal. Access control, audit trails, patching, and incident handling apply regardless of team size.
- Build security in at the Java layer: authn/authz on every endpoint, input validation, parameterised queries, no secrets in code, dependency scanning in CI.

---

## 7. Java-specific guardrails (migration correctness)

- **Tenant context is a first-class request concern.** Resolve the acting tenant early (from the authenticated principal), carry it through the call, and scope every DB query and every VSDC call by it. Do not rely on RLS alone once the backend uses a privileged DB connection (Section 1).
- **VSDC client is an interface, resolved per tenant** (base URL + per-tenant credentials), so topology (shared vs per-tenant VSDC) is swappable.
- **Fiscal transmission is idempotent and outboxed.** Idempotency key = CIS invoice number. Worker drains the outbox with retry/backoff; map every VSDC response code explicitly.
- **CI points at the sandbox VSDC only.** Never let automated tests or non-prod builds hit the production VSDC or real ZRA endpoints. Test TPIN/device only.
- **Money type + rounding policy** defined once and reused. Consistent VAT rounding across the codebase.
- **Configuration over constants** for all rates, codes, thresholds, and endpoint URLs.
- **Structured logging with PII scrubbing** as a shared utility, so no service logs personal data or keys by accident.

---

## 8. Definition of done: PR merge gate

A backend PR that touches fiscal, tenant-data, auth, pricing, tax, or payroll logic does not merge unless:

- [ ] **Tenant isolation** holds: a test attempts a cross-tenant read/write and is denied. No privileged DB path bypasses scoping.
- [ ] **Fiscal correctness**: affected invoice flows persist Mark ID + QR from the sandbox VSDC, with correct totals and tax; no un-fiscalised document is treated as valid.
- [ ] **VSDC response codes** touched by the change are explicitly handled (esp. `922`, `834`, `924`, `836`, `930`–`935`), with tests.
- [ ] **Idempotency**: re-running a fiscal transmission does not double-fiscalise (`924` handled as success).
- [ ] **No hardcoded rates/codes/URLs**; new ones added as effective-dated config.
- [ ] **Money** uses `BigDecimal`/Money type; no float/double in currency paths; ZMW assumed for domestic.
- [ ] **Payroll** (if touched): PAYE/NAPSA/NHIMA computed from effective-dated config; employee vs employer split correct; run is reproducible and immutable once finalised; derivation is auditable; employee/salary data is tenant-isolated and role-restricted.
- [ ] **Displayed price equals charged price** where the change touches pricing/checkout.
- [ ] **Secrets**: nothing sensitive added to source or plaintext columns; per-tenant VSDC keys in the secrets store.
- [ ] **No PII/keys in logs** introduced by the change.
- [ ] **Data-subject-rights** endpoints still function if the change touches personal data (access, erasure, export).
- [ ] **Boundary intact**: the change introduces no fund custody, no file-as-agent, no merchant-of-record behaviour.
- [ ] **Migration parity** (while both backends coexist): behaviour matches the outgoing backend on the compliance suite, or the difference is intentional and documented here.

---

## 9. Open items to confirm (do not block on assumptions)

1. **Current VSDC spec version** and certification steps. We are building against v1.0.7; newer versions add provisional/final invoice endpoints. Confirm with ZRA which the sandbox expects.
2. **Multi-tenant VSDC hosting**: per-tenant instance in our hosting vs tenant self-hosted. Raised with ZRA (smartinvoice@zra.org.zm). Until answered, keep the VSDC client topology-agnostic.
3. **Current rates/thresholds**: VAT rate, turnover-tax rate/threshold, PAYE bands and tax-free threshold, NAPSA rate and insurable-earnings ceiling, NHIMA rate, WHT, and the statutory record-retention period for tax and payroll records. Verify against the latest budget / statutory source before relying on any figure.
4. **Data hosting/transfer structure** for personal and sensitive data, documented and, where needed, agreed with the Data Protection Commissioner.
5. **Any payments feature**: re-confirm it keeps us outside Bank of Zambia payment-system designation (fund-custody test).

---

## 10. References

- **VSDC API Specification v1.0.7** (ZRA) and the VSDC developer crib sheet (companion doc). Full spec is authoritative for field schemas, lengths, and per-endpoint prerequisites.
- ZRA Smart Invoice portal and integration contact: smartinvoice@zra.org.zm.
- Companion compliance docs held with the project: ZRA-compliant ERP guide; DPA compliance checklist; software-only lending-platform guide; general software-compliance reference.
- Primary law: VAT (Amendment) Act No. 27 of 2023; SI No. 58 of 2023; Data Protection Act No. 3 of 2021; Cyber Security and Cyber Crimes Act No. 2 of 2021; Electronic Communications and Transactions Act No. 4 of 2021; Competition and Consumer Protection Act No. 24 of 2010 (am. Act No. 21 of 2023); Bank of Zambia / National Payment System Act, 2026 (for the fund-custody boundary).

_Keep this file current. When a regulator's position or a rate changes, update the relevant invariant and the open-items list in the same PR that changes the code._