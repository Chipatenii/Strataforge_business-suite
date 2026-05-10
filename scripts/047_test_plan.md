# Test plan — Invitation-based signup (Scope A)

Run against staging (or a fresh Supabase project) **after** applying:

```bash
supabase db push                          # or psql -f
psql -f scripts/047_invitation_based_signup.sql
psql -f scripts/048_backfill_invitation_setup.sql
```

Set `RESEND_API_KEY` (or accept that emails will be skipped — the API still
returns 200 because the send is fire-and-forget). Default `RESEND_FROM_EMAIL`
falls back to `onboarding@resend.dev` per [lib/email.ts:32](../lib/email.ts#L32).

---

## 1. Existing users still work (backfill)

- [ ] Log in as an existing pre-migration admin → dashboard loads.
- [ ] Verify in DB:
      `SELECT count(*) FROM memberships;` ≈ count of non-client profiles.
      `SELECT name, owner_user_id FROM organizations;` returns one row.
      The previously-`admin` user now has `profiles.role='owner'`.

## 2. Owner signup happy path

- [ ] Navigate to `/auth/sign-up`.
- [ ] Form shows full name, **business name**, email, password — **no role dropdown**.
- [ ] Submit with a fresh email + business "Test Co.".
- [ ] Confirm email link, then `SELECT * FROM organizations WHERE name='Test Co.'`
      returns a row, and `memberships.role = 'owner'` for that user.
- [ ] `profiles.role = 'owner'`.

## 3. Invite send (happy path)

- [ ] As the owner, navigate to `/settings/members`.
- [ ] Send invitation: `mate@example.com`, role `Bookkeeper`.
- [ ] Pending invitations list shows the row.
- [ ] DB: `invitations` row has `token_hash` (bytea, ~32 bytes) and `accepted_at IS NULL`.
- [ ] Email arrives (if Resend configured) with an `acceptUrl` containing `?token=...`.

## 4. Invite accept happy path

- [ ] Open the `acceptUrl` in an incognito window.
- [ ] Page shows email + role read-only.
- [ ] Submit name + password (≥8 chars).
- [ ] Redirected to `/auth/login?invited=1`.
- [ ] Sign in as the new user → dashboard loads.
- [ ] DB: `invitations.accepted_at IS NOT NULL`,
      `memberships(role='book_keeper')` exists for the new user in the same org.

## 5. Expired invite

- [ ] Manually expire: `UPDATE invitations SET expires_at = now() - interval '1 hour' WHERE id=...`.
- [ ] Hit `acceptUrl` → preview shows "Invitation expired".
- [ ] POST to `/api/invitations/accept` directly (curl) → returns 410.

## 6. Wrong-email invite

- [ ] Take a valid token. POST to `/api/invitations/accept` with `full_name`, `password`, valid token.
- [ ] Expected: API succeeds because **email is read from the DB invitation, not the body** —
      the user always gets an account with `invitation.email`. So this scenario can't
      actually surface unless an attacker has the plaintext token.
- [ ] Stronger test — token-confused-deputy: forge an `app_metadata.invitation_id` via a custom
      `auth.admin.createUser` (you'd need service-role key — represents a compromised server).
      Pass `email: 'attacker@x.com'` with `app_metadata.invitation_id` of a real invite for
      `victim@x.com`. **Trigger raises 'Invitation email mismatch'**, auth user creation
      rolls back. Verify with:
      `SELECT * FROM auth.users WHERE email='attacker@x.com';` returns no rows.

## 7. Revoked invite

- [ ] Send an invite. From `/settings/members`, click Revoke.
- [ ] DB: `revoked_at IS NOT NULL`.
- [ ] Hit the original `acceptUrl` → "Invitation revoked" message.
- [ ] POST to accept → 410.

## 8. Role escalation attempt (request body tampering)

- [ ] As owner, send `POST /api/invitations` with body `{ "email": "x@y.com", "role": "owner" }`.
      Expected: **400** "Role is not invitable" (the allowlist `invitable_roles` excludes `owner`).
- [ ] As a **non-owner-non-admin** member (e.g. developer), send `POST /api/invitations` →
      **403 Forbidden**.
- [ ] In accept body, try `{ "token": valid, "full_name": "X", "password": "...", "role": "owner" }` →
      role in body is **silently ignored**; new user gets `invitation.role` from DB
      (`book_keeper` in the test data above).

## 9. Anti-bypass: direct DB write attempts

- [ ] Logged in as a non-owner, run from the browser:
      ```js
      await supabase.from('invitations').insert({ email: 'x@y.com', ... })
      ```
      Expected: RLS error — there is no INSERT policy on `invitations`.
- [ ] Same for `memberships` and `organizations` insert/update — all denied.

## 10. Public signup CAN'T self-elevate

- [ ] Open `/auth/sign-up` and use browser devtools to call `supabase.auth.signUp` directly
      with no `signup_business_name` and no `invitation_id`.
- [ ] Expected: trigger path (3) creates a stub profile with `role='team_member'` but
      **no membership** → user can log in but `/dashboard` redirects them based on role,
      and they have no org access. RLS denies all org-scoped reads.
- [ ] (Cleanup hook for future: a middleware redirect to a "no workspace" page is recommended.)

## 11. Client portal invite flow still works

- [ ] As an existing admin/owner, open Clients → click the Key icon on a client →
      "Send invite". (Existing flow at [app/api/admin/clients/[id]/invite/route.ts](../app/api/admin/clients/[id]/invite/route.ts).)
- [ ] Verify: a `profiles` row is created with `role='client'` and `client_id` populated.
- [ ] Verify: **no** `memberships` row is created (clients are not org members in Scope A).
- [ ] The client can log in to `/client-portal` as before.

---

## Rollback rehearsal

- [ ] Run `psql -f scripts/047_invitation_based_signup_down.sql`.
- [ ] Verify: `organizations`, `memberships`, `invitations`, `invitable_roles` are gone;
      `profiles.role` constraint no longer includes `'owner'`;
      `handle_new_user()` matches the original from `001_create_tables.sql`.
- [ ] Existing logins still succeed (because `profiles` is untouched, except for the
      one user previously stamped `'owner'` in step 1 — restore manually with
      `UPDATE profiles SET role='admin' WHERE role='owner'`).

---

## Known limitations (deferred to follow-up)

- **Owner transfer flow** is not implemented. The prompt called for "explicit transfer flow"
  to promote a member to owner — left for a future PR; current state is one-owner-per-org.
- **Cross-org isolation (Scope B)** is not done. Existing per-feature RLS still uses
  `get_my_role()`. Single-org reality means there's nothing to isolate yet, but if you
  later support multiple tenants, `clients`/`invoices`/`projects`/`tasks`/etc. need an
  `organization_id` column and org-scoped RLS rewrites.
- **No middleware gate** for users without memberships. A user who somehow created an
  account without going through owner-signup or invite-accept can log in but has no org —
  add a dashboard-layout check that redirects them to a "no workspace" page if needed.
- **Invitation rate-limiting** is not enforced. Add Upstash/PG-based throttling if you
  see abuse.
- **`/app/settings/members` vs `/settings/members`**: the prompt named the route under
  `/app/`, but the existing app uses route segments at the project root (`/dashboard`,
  `/projects/[id]`). The page is at `/settings/members`. Move it under a route group
  like `(app)/` if you want path consistency.
