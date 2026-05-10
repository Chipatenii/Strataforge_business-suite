# Migration Apply Order

This is the canonical source of truth for the StrataForge database schema.
Apply files in alphabetical order — the naming scheme guarantees that's also
the correct dependency order.

## Apply order convention

- Files named `NNN_*.sql` (e.g. `001_create_tables.sql`).
- When two or more migrations were authored under the same number, the second
  and later get a single-letter suffix (`NNNa_…`, `NNNb_…`, …) in the order
  they were created. Lexical sort then matches authorial order because `_`
  (0x5F) sorts before any letter.
- **Rollback / down scripts are kept under [`rollback/`](rollback/) and are
  NOT part of the apply chain.** Run them manually only when reverting a
  specific migration.
- `production_bundle.sql.snapshot` is a frozen schema dump from 2025-12-15. It
  is **not** in the apply chain. It exists only as a reference for what the
  database looked like at that point. Do not run it on top of an existing DB.

## Fresh deployment

Apply every `*.sql` file in `scripts/` in alphabetical order:

```bash
# psql (recommended)
for f in scripts/*.sql; do
  echo "Applying $f"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f" || exit 1
done

# Or, via Supabase CLI:
supabase db reset                     # if starting from scratch
psql "$(supabase status -o json | jq -r .DB_URL)" -f scripts/001_create_tables.sql
# … repeat for each file in order
```

Then seed an admin user (legacy seeder, pre-invitation flow):

```bash
node scripts/seed-admin.js
```

Then run the test plan in [`047_test_plan.md`](047_test_plan.md) against your
fresh deployment.

## Upgrading an existing deployment

Apply only the files newer than the highest-numbered migration already in the
target database. If you're not sure what's been applied, the safest signal is
to inspect the schema directly (e.g. does `public.invitations` exist?
`public.organizations`? `public.journal_entries`?).

## Rolling back a migration

Each rollback script in [`rollback/`](rollback/) is the inverse of one apply
script:

```bash
# Example: revert the invite-only signup change
psql "$DATABASE_URL" -f scripts/rollback/047_invitation_based_signup_down.sql
```

Rollbacks are destructive — they drop tables and re-create the prior state.
Coordinate with backfill scripts (`048_*.sql`) before running.

## Adding a new migration

1. Pick the next unused number. If you must collide on an existing number
   (e.g. you're shipping a hotfix on top of `046_multi_assignment.sql` after
   `046a_…` already exists), use the next available letter suffix
   (`046b_…`).
2. Make the SQL idempotent (`CREATE TABLE IF NOT EXISTS`, `DROP POLICY IF
   EXISTS … CREATE POLICY …`) so re-applying is safe.
3. If the change is not trivially reversible, add a companion file under
   [`rollback/`](rollback/).
