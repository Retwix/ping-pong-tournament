# Plan: W3 — Only members see and use their company's ladder

**Branch**: (one per PR, below)
**Status**: Draft 2026-12-08, waiting for approval of the four decisions below.
**Parent**: `plans/2026-11-09-make-it-worldwide.md` (decisions 2, 5, 11, 17; story W3)

## Goal

Recovr's data stops being public. A signed-out visitor sees only a sign-in screen, and the public (anon) key reads and writes nothing. A signed-in member uses everything as today, including the TV after one sign-in. Each member reads and writes only the rows of the company in their token, so a second company (W5) is isolated from the start.

## Acceptance Criteria

- [ ] With the anon key, every one of `players`, `tournaments`, `matches`, `rating_events`, `predictions`, `orgs` and `memberships` returns 0 rows, and every insert, update and delete is refused.
- [ ] A signed-in member whose token carries org X reads, inserts and updates only X's rows. Inserting or moving a row into another org is refused, and a token without `org_id` reads nothing.
- [ ] Deleting a player or tournament still needs an account linked to a player, now a player of the same org. The claim and bio guards behave as today.
- [ ] Rows inserted without an org in the token are refused: `recovr_org_id()` and the Recovr default are gone, and the default is `current_org_id()`.
- [ ] Avatars: only a member of the player's org uploads, replaces or removes that player's avatar, and the anon key lists no objects. Existing avatar URLs keep loading (decision 2).
- [ ] Every route (`/`, `/t/…`, `/live`, `/ref`, `/tv`) shows a sign-in screen when signed out, and the screen still shows the "workspace not on Ping-Pong" banner.
- [ ] Signed in: the ladder, a new 1v1, live scoring on two devices (realtime), predictions, avatar upload and the TV all work.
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
- **Avatars** (decision 2): the bucket stays public, so `getPublicUrl` links keep working. The `storage.objects` policies become `to authenticated`, and insert, update, delete and select require that the object's player (`players/<id>.webp`) belongs to `current_org_id()`.
- **Realtime** needs no change: `postgres_changes` applies the subscriber's RLS, and supabase-js passes the session token to the socket. Known Supabase limit, accepted: delete events reach subscribers with only the row's primary key, unfiltered.
- **Client:** a sign-in screen (product name, "Se connecter avec Slack", the refusal banner) that `App.tsx` renders on every route while there's no session. Nothing mounts, and so nothing queries or subscribes, until a session exists.
- **`supabase/members-rollback.sql`** restores the open W1 policies and the Recovr default. It is the undo if production breaks, and it is tested, never applied in CI.
- `schema.sql`'s RLS comment points to `members-migration.sql`.

## Decisions (to approve)

1. **Policies read the org from the token, not from `memberships`.** The hook writes the membership before it issues an `org_id`, so the claim is proof of membership, and policies need no join. Cost: someone removed from the company keeps access until their token expires (≤ 1 hour), like decision 5's accepted risk. Alternative: `exists (select 1 from memberships …)` in every policy, with RLS read access on memberships.
2. **Avatars stay public by URL; listing and writes become members-only.** URLs contain the player's random id, so they can't be guessed or listed. Alternative: a private bucket with signed URLs, which changes every place an avatar renders, including the TV, and expires cached images.
3. **Ship the client first, then the SQL.** Merging the sign-in screen while data is still open harms nothing; applying the SQL first would show signed-out visitors an empty app. Both go out the same day.
4. **No grace period for old sessions.** Every token issued since the hook went on (2026-12-03 15:56 UTC) carries `org_id`, and tokens last an hour. Before applying, step 6 checks that every account that signed in since then has a membership.

## Steps

Every step follows RED-GREEN-MUTATE-KILL MUTANTS-REFACTOR. SQL steps go red in `scripts/test-sql.sh`, client steps in vitest. SQL mutants are made by hand, as in W1.

### Step 1: The anon key reads and writes nothing

**Acceptance criteria**: as `anon`, selects on the seven tables return 0 rows and an insert, update and delete on each of the five raise or touch 0 rows.
**RED**: `supabase/tests/members-only.test.sql`, with a Recovr row in each table, run as `set role anon`.
**GREEN**: `members-migration.sql`: drop every open policy, create the `to authenticated` set.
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

**Acceptance criteria**: `org_id`'s default is `current_org_id()` on all five tables, `recovr_org_id()` no longer exists, and a signed-in insert without `org_id` lands in the token's org. `org-ownership.test.sql` changes: its signed-out-lands-in-Recovr case becomes signed-out-refused.
**MUTATE**: keep the `coalesce` fallback on one table.

### Step 5: Avatars belong to their company

**Acceptance criteria**: a member of A uploads, replaces and removes `players/<A's player>.webp`; a member of B can't touch it; anon lists nothing. The stub gets `storage.objects.name`.
**MUTATE**: drop the player-org check from the insert policy.

### Step 6: The rollback restores W1

**Acceptance criteria**: after `members-migration.sql` then `members-rollback.sql`, the W1 tests pass again (anon reads, signed-out insert lands in Recovr).

### Step 7: Signed out, every route shows the sign-in screen

**Acceptance criteria**: with no session, `/`, `/live`, `/ref`, `/tv` and `/t/<id>` render the sign-in screen and nothing else; the refusal banner still shows on it; while the session loads, nothing renders; signed in, today's routes render.
**RED**: browser test of the screen, and a test of the routing gate with and without a session (props-driven; memory: `vi.mock` is broken in browser tests).
**MUTATE**: Stryker on the gate.
**Live render**: the screen at 390px and on a TV-sized viewport, both themes.

### Step 8: Production rollout (operator, with the human)

Order: merge the client PR (steps 7) → Vercel deploys → apply the SQL.

1. Every account that signed in since 2026-12-03 15:56 UTC has a membership: `select u.email from auth.users u left join memberships m on m.user_id = u.id where u.last_sign_in_at > '2026-12-03 15:56+00' and m.user_id is null;` returns nothing.
2. Backup (backups-repo dump).
3. Apply `members-migration.sql`.
4. Live checks:
   - anon `curl` on the seven tables returns `[]`, and an anon insert is refused;
   - signed in: ladder, a new 1v1 scored on phone and laptop at once (realtime), a prediction, an avatar upload;
   - the TV still shows "Ping-Pong · Recovr" and live scores;
   - a private window shows the sign-in screen.
5. If anything breaks: apply `members-rollback.sql`, then investigate.

**Done when**: every live check is recorded in the parent plan and W3 is marked done there.

## PRs

1. SQL (steps 1–6): migration, rollback, tests. Not applied to production until PR 2 is live.
2. Client (step 7): the sign-in screen.

## Pre-PR Quality Gate

1. Mutation testing (hand-made for SQL, Stryker for TS).
2. `tsc -b`, unit and browser tests, `scripts/test-sql.sh` pass; CI's `sql` job runs the new file.
3. Copy: "entreprise" in UI, `org` in code (GLOSSARY.md).

---
*Delete this file when W3 is complete.*
