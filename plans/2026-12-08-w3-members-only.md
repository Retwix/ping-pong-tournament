# Plan: W3 — Only members see and use their company's ladder

**Branch**: (one per PR, below)
**Status**: Approved 2026-12-09 (decisions 1–4 as written), after the PR #88 review.
**Parent**: `plans/2026-11-09-make-it-worldwide.md` (decisions 2, 5, 11, 17; story W3)

## Goal

Recovr's data stops being public. A signed-out visitor sees only a sign-in screen, and the public (anon) key reads and writes nothing. A signed-in member uses everything as today, including the TV after one sign-in. Each member reads and writes only the rows of the company in their token, so a second company (W5) is isolated from the start.

## Acceptance Criteria

- [ ] With the anon key, every one of `players`, `tournaments`, `matches`, `rating_events`, `predictions`, `orgs` and `memberships` returns 0 rows, and every insert, update and delete is refused.
- [ ] A signed-in member whose token carries org X reads, inserts and updates only X's rows. Inserting or moving a row into another org is refused, and a token without `org_id` reads nothing.
- [ ] Deleting a player or tournament still needs an account linked to a player, now a player of the same org. The claim and bio guards behave as today.
- [ ] Rows inserted without an org in the token are refused: `recovr_org_id()` and the Recovr default are gone, and the default is `current_org_id()`.
- [ ] Avatars: only a member of the player's org uploads, replaces or removes that player's avatar, and the anon key lists no objects. Existing avatar URLs keep loading (decision 2).
- [ ] Every route shows a sign-in screen when signed out, and the screen still shows the "workspace not on Ping-Pong" banner.
- [ ] After signing in, the visitor lands back on the page they asked for (a shared `/live` or `/t/<id>` link, or `/tv`), not on `/`.
- [ ] Signed in: the ladder, a new 1v1, live scoring on two devices (realtime), predictions, avatar upload and the TV all work, the TV still showing live scores more than an hour after its sign-in.
- [ ] A rollback script restores W1's open access, and the harness proves it.
- [ ] Every SQL change is proven in `scripts/test-sql.sh` (applied twice) before it touches production.

Out of W3: creating orgs for new workspaces and per-org uniqueness (W5), privacy page (W4), tying bets to the member (parking lot).

## Design

- **New file `supabase/members-migration.sql`**, appended to the harness's migration list. It replaces the open policies on the five tables with one set per table, all `to authenticated`:
  - select / update `using (org_id = public.current_org_id())`, update and insert `with check (org_id = public.current_org_id())`;
  - delete `using (org_id = current_org_id() and exists (select 1 from players p where p.auth_user_id = auth.uid() and p.org_id = current_org_id()))` on players and tournaments, and the org rule alone on matches, rating_events and predictions (as today, where they are open).
  - anon gets no policy at all, so it reads and writes nothing.
- **The org comes from the token** (`current_org_id()`), which the access-token hook only issues after writing the membership (decision 1).
- **The delete check stays a plain subquery.** The old warning (`schema.sql:228`) was that the subquery runs through the players read policy; that policy no longer reads `players`, so it can't recurse. A harness test proves it.
- **The transitional fallback goes:** `org_id` defaults become `current_org_id()`, then `recovr_org_id()` is dropped.
- **Avatars** (decision 2): the bucket stays public, so `getPublicUrl` links keep working. The `storage.objects` policies become `to authenticated`, and insert, update, delete and select require that the object's player belongs to `current_org_id()`. The player id is read from the path `players/<id>.webp` with `split_part(name, '/', 2)`, so the policy needs no storage helper.
- **Realtime** needs no change: `postgres_changes` applies the subscriber's RLS, and supabase-js passes the session token to the socket. Known Supabase limit, accepted: delete events reach subscribers with only the row's primary key, unfiltered.
- **Client:** a sign-in screen (product name, "Se connecter avec Slack", the refusal banner) that `App.tsx` renders on every route while there's no session. Nothing mounts, and so nothing queries or subscribes, until a session exists. `signIn` redirects back to the requested path instead of `window.location.origin`, and Supabase's redirect URLs allow the app's paths (a wildcard on the production origin).
- **The TV** used the anon key, which never expires; after W3 it runs on a session that renews every hour through its refresh token. That holds as long as no session time limit or inactivity timeout is set in Supabase (Auth → Sessions), which step 8 checks.
- **`supabase/members-rollback.sql`** restores the open W1 policies and the Recovr default. It is the undo if production breaks, and it is tested, never applied in CI.
- `schema.sql`'s RLS comment points to `members-migration.sql`.

## Decisions (approved 2026-12-09)

1. **Policies read the org from the token, not from `memberships`.** The hook writes the membership before it issues an `org_id`, so the claim is proof of membership, and policies need no join. Cost: someone removed from the company keeps access until their token expires (≤ 1 hour), like decision 5's accepted risk. Alternative: `exists (select 1 from memberships …)` in every policy, with RLS read access on memberships.
2. **Avatars stay public by URL; listing and writes become members-only.** URLs contain the player's random id, so they can't be guessed or listed. Alternative: a private bucket with signed URLs, which changes every place an avatar renders, including the TV, expires cached images, and breaks the nightly avatar backup, which downloads by public URL.
3. **Ship the client first, then the SQL.** Merging the sign-in screen while data is still open harms nothing; applying the SQL first would show signed-out visitors an empty app. Both go out the same day.
4. **No grace period for old sessions.** Every token issued since the hook went on (2026-12-03 15:56 UTC) carries `org_id`, and tokens last an hour, so any live session already carries a company. Step 8 checks this from the sessions table before applying.

## Steps

Every step follows RED-GREEN-MUTATE-KILL MUTANTS-REFACTOR. SQL steps go red in `scripts/test-sql.sh`, client steps in vitest. SQL mutants are made by hand, as in W1.

### Step 1: The anon key reads and writes nothing

**Acceptance criteria**: as `anon`, selects on the seven tables return 0 rows and an insert, update and delete on each of the five raise or touch 0 rows.
**RED**: `supabase/tests/members-only.test.sql`, with a Recovr row in each table, run as `set role anon`.
**GREEN**: `members-migration.sql`: drop every open policy, create the `to authenticated` set.
**Existing tests**: `claim-guard.test.sql` inserts a player without `org_id` and signs in with only `request.jwt.claim.sub`; under the new policies its row is invisible, so the test would falsely report "claiming as somebody else was allowed". Rewrite it first: fixtures carry `org_id`, and the claims carry `org_id` with `sub`. It must still go red on the W1 claim-guard mutant.
**MUTATE**: put back one table's `using (true)` read policy; it must go red.

### Step 2: A member sees only their own company

**Acceptance criteria**: as `authenticated` with claims for org A, a member reads A's rows and none of B's; inserting with `org_id = B` and updating a row's `org_id` to B are refused; a token without `org_id` reads nothing.
**RED**: same file, with a second org B and rows in both.
**MUTATE**: drop the `with check` on one table's update; drop the org clause on one select.

### Step 3: Deletes still need a linked player, in the same company

**Acceptance criteria**: a member linked to a player in A deletes A's players and tournaments; an account linked only to a player in B can't delete in A; an unlinked member can't delete. The claim guard test still passes.
**RED**: delete assertions, which also prove the subquery doesn't recurse under the new read policy.
**MUTATE**: drop `p.org_id = current_org_id()` from the subquery.

### Step 4: Writes without an org are refused

**Acceptance criteria**: `org_id`'s default is `current_org_id()` on all five tables, `recovr_org_id()` no longer exists, a signed-in insert without `org_id` lands in the token's org, and an insert as the table owner without `org_id` fails on NOT NULL (no Recovr fallback left behind RLS).
**Existing tests**: `org-ownership.test.sql` can't drop `org_id` once policies depend on it. Rewrite it to run before `members-migration.sql` (as W1's history) or to assert on the migrated state only; its signed-out-lands-in-Recovr case becomes signed-out-refused.
**MUTATE**: keep the `coalesce` fallback on one table. Anon and authenticated tests can't see it (the `with check` refuses a null org first), so the owner insert, or an assertion on `pg_get_expr` of the column default, is what must go red.

### Step 5: Avatars belong to their company

**Acceptance criteria**: a member of A uploads, replaces and removes `players/<A's player>.webp`; a member of B can't touch it; anon lists nothing. The storage stub gets a `name` column; the policy uses `split_part`, so no stubbed storage helper is needed.
**MUTATE**: drop the player-org check from the insert policy.

### Step 6: The rollback restores W1

**Acceptance criteria**: a new `members-rollback.test.sql` applies `\ir ../members-rollback.sql` inside its own transaction, after the harness has applied `members-migration.sql`, and asserts W1 behaviour: anon reads every table, a signed-out insert lands in Recovr, `recovr_org_id()` exists again, and anon can read and write the avatars bucket. The other W1 tests can't serve here, because steps 1–4 rewrite them.

### Step 7: Signed out, every route shows the sign-in screen

**Acceptance criteria**: with no session, every route renders the sign-in screen and nothing else; the refusal banner still shows on it; while the session loads, nothing renders; signed in, today's routes render. Signing in from `/live`, `/tv` or `/t/<id>` returns to that path (a pure function builds `redirectTo` from the current location).
**RED**: browser test of the screen, and a test of the routing gate with and without a session (props-driven; memory: `vi.mock` is broken in browser tests).
**MUTATE**: Stryker on the gate.
**Live render**: the screen at 390px and on a TV-sized viewport, both themes.

### Step 8: Production rollout (operator, with the human)

Order: merge the client PR (step 7) → Vercel deploys → sign the TV in → apply the SQL.

1. No live session lacks a company: every row of `auth.sessions` with a `refreshed_at` (or `created_at`) after 2026-12-03 15:56 UTC belongs to a user with a Recovr Slack identity, so its next token carries `org_id`. Older sessions refresh through the hook too, so the check is that no session belongs to an account the hook would refuse.
2. Auth → Sessions: no time-boxed session or inactivity timeout is set.
3. Add the app's paths to Auth → URL Configuration → Redirect URLs.
4. Sign the TV in on `/tv` and confirm it returns to `/tv`.
5. Backup (backups-repo dump).
6. Apply `members-migration.sql`.
7. Live checks:
   - anon `curl` on the seven tables returns `[]`, and an anon insert is refused;
   - signed in: ladder, a new 1v1 scored on phone and laptop at once (realtime), a prediction, an avatar upload;
   - the TV still shows "Ping-Pong · Recovr" and live scores, and again more than an hour later;
   - a shared `/live` link opened signed out returns to `/live` after sign-in;
   - a private window shows the sign-in screen.
8. If anything breaks: apply `members-rollback.sql`, then investigate.

**Done when**: every live check is recorded in the parent plan and W3 is marked done there.

## PRs

1. SQL (steps 1–6): migration, rollback, tests, and the rewritten `claim-guard` and `org-ownership` tests. Not applied to production until PR 2 is live.
2. Client (step 7): the sign-in screen and the return-to-path redirect.

## Pre-PR Quality Gate

1. Mutation testing (hand-made for SQL, Stryker for TS).
2. `tsc -b`, unit and browser tests, `scripts/test-sql.sh` pass; CI's `sql` job runs the new file.
3. Copy: "entreprise" in UI, `org` in code (GLOSSARY.md).

---
*Delete this file when W3 is complete.*
