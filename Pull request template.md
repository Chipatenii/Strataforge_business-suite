<!--
Place this file at .github/PULL_REQUEST_TEMPLATE.md in the repo root.
GitHub auto-fills it into the description of every new pull request.
The compliance gate below mirrors Section 8 of COMPLIANCE.md, which is the authority.
If a check here and COMPLIANCE.md ever disagree, COMPLIANCE.md wins and this file gets fixed.
-->

## What this PR does

<!-- One or two sentences. What changed and why. -->

## Scope triage

Tick every area this PR touches. If none are ticked, the compliance gate does not apply and you can delete it.

- [ ] Fiscal / Smart Invoice / VSDC
- [ ] Tenant data or tenant isolation
- [ ] Auth / authorization
- [ ] Pricing / checkout / totals
- [ ] Tax computation (VAT, turnover tax, WHT)
- [ ] Payroll / HR (PAYE, NAPSA, NHIMA, employee data)
- [ ] None of the above (delete the gate below)

## Compliance gate

Required when any scope box above is ticked. Do not merge until every applicable box is checked, or an exception is justified in "Notes" and reflected in COMPLIANCE.md.

- [ ] **Tenant isolation** holds: a test attempts a cross-tenant read/write and is denied. No privileged DB path bypasses scoping. *(Applies to any data/auth change.)*
- [ ] **Fiscal correctness**: affected invoice flows persist Mark ID + QR from the sandbox VSDC, with correct totals and tax; no un-fiscalised document is treated as valid. *(Fiscal.)*
- [ ] **VSDC response codes** touched by the change are explicitly handled (esp. `922`, `834`, `924`, `836`, `930`–`935`), with tests. *(Fiscal.)*
- [ ] **Idempotency**: re-running a fiscal transmission does not double-fiscalise (`924` handled as success). *(Fiscal.)*
- [ ] **Payroll**: PAYE / NAPSA / NHIMA computed from effective-dated config; employee vs employer split correct; run is reproducible and immutable once finalised; derivation is auditable; employee/salary data is tenant-isolated and role-restricted. *(Payroll.)*
- [ ] **No hardcoded rates/codes/URLs**; new ones added as effective-dated config. *(Tax, payroll, fiscal.)*
- [ ] **Money** uses `BigDecimal`/Money type; no float/double in currency paths; ZMW assumed for domestic. *(Pricing, tax, payroll.)*
- [ ] **Displayed price equals charged price** where the change touches pricing/checkout. *(Pricing.)*
- [ ] **Secrets**: nothing sensitive added to source or plaintext columns; per-tenant VSDC keys in the secrets store. *(Any.)*
- [ ] **No PII/keys in logs** introduced by the change (NRC, salaries, bank details, customer TPINs, security keys). *(Any data change.)*
- [ ] **Data-subject rights** endpoints still function if the change touches personal data: access, erasure, export. *(Any personal-data change.)*
- [ ] **Boundary intact**: no fund custody, no file-as-agent, no remit-on-behalf, no merchant-of-record behaviour introduced. *(Any.)*
- [ ] **Migration parity** (while the Java and legacy backends coexist): behaviour matches the outgoing backend on the compliance suite, or the difference is intentional and noted below. *(Any.)*

## Testing

<!-- How this was verified. Note if it ran against the sandbox VSDC. CI must never hit the production VSDC. -->

## Notes / exceptions

<!-- Any gate box left unchecked with a reason, plus a link to the COMPLIANCE.md change that records it. -->