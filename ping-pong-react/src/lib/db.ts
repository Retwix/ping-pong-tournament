import { supabase } from './supabase'
import { generateSchedule, shuffle } from './roundRobin'
import { buildDoubleElim } from './doubleElim'
import { RATING, ratedMatches, replayRatings } from './rating'
import { chaosColumns, DEFAULT_CHAOS_SETTINGS, type ChaosSettings } from './chaos'
import { avatarStoragePath, withCacheBuster } from './avatar'
import { closingCrowns, nextGame, type Rotation } from './king'
import type { Match, Player, PlayerStatus, Tournament, TournamentKind, TournamentFormat } from '../types'

// ---------- players registry ----------

export async function listPlayers(): Promise<Player[]> {
  const { data, error } = await supabase
    .from('players')
    .select('*')
    .order('name', { ascending: true })
  if (error) throw error
  return (data ?? []) as Player[]
}

export async function createPlayer(
  name: string,
  team: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _slackUserId?: string | null,
): Promise<Player> {
  // NOTE: the `slack_user_id` column isn't in the DB schema yet, so we don't
  // write it. Re-add it here (and below) once the column exists in Supabase.
  const { data, error } = await supabase.from('players').insert({ name, team }).select().single()
  if (error) throw error
  return data as Player
}

/** Update a player's name, team, avatar, bio and/or archive status. */
export async function updatePlayer(
  id: string,
  patch: {
    name?: string
    team?: string
    slack_user_id?: string | null
    avatar_url?: string | null
    bio?: string | null
    status?: PlayerStatus
    left_at?: string | null
  },
): Promise<void> {
  // Strip slack_user_id until the column exists in the DB schema.
  const { slack_user_id: _ignored, ...dbPatch } = patch
  const { error } = await supabase.from('players').update(dbPatch).eq('id', id)
  if (error) throw error
}

/**
 * Link a roster row to the Slack account signing in. Writes both identifiers:
 * `auth_user_id` answers "may you act", `slack_user_id` is the claimant's Slack
 * id, kept though nothing reads it since the Slack notifications were removed (W0).
 *
 * Deliberately a plain update rather than an RPC. What makes it safe is the
 * `guard_player_claim` trigger, which permits exactly one transition —
 * null to your own auth.uid() — and raises on reassigning, unclaiming, or
 * claiming as somebody else. RLS alone could not do this: it cannot restrict
 * which columns an update touches.
 */
export async function claimPlayer({
  playerId,
  authUserId,
  slackUserId,
}: {
  playerId: string
  authUserId: string
  slackUserId: string | null
}): Promise<void> {
  const { error } = await supabase
    .from('players')
    .update({ auth_user_id: authUserId, slack_user_id: slackUserId })
    .eq('id', playerId)
  if (error) throw error
}

/**
 * Upload a player's processed avatar to the public `avatars` bucket at a stable
 * path (overwrites any previous photo) and return the public URL to store on
 * the player row.
 */
export async function uploadPlayerAvatar(id: string, blob: Blob): Promise<string> {
  const path = avatarStoragePath(id)
  const { error } = await supabase.storage
    .from('avatars')
    .upload(path, blob, { upsert: true, contentType: 'image/webp' })
  if (error) throw error
  const { data } = supabase.storage.from('avatars').getPublicUrl(path)
  return withCacheBuster(data.publicUrl, Date.now())
}

/** Delete a player's photo (storage object + row pointer). */
export async function removePlayerAvatar(id: string): Promise<void> {
  const { error } = await supabase.storage.from('avatars').remove([avatarStoragePath(id)])
  if (error) throw error
  await updatePlayer(id, { avatar_url: null })
}

/**
 * Remove a player from the registry. Past tournaments/matches keep their recorded
 * names (they store text, not a reference), so history is unaffected.
 */
/** Zero rows also means "already gone", so the wording has to admit both. */
const notDeleted = (what: string) =>
  `${what} n’a pas été supprimé : soit il l’était déjà, soit ton compte n’en a pas le droit.`

/**
 * Deletes, and insists on having deleted something.
 *
 * A delete the RLS policies refuse is not an error: it matches zero rows and
 * comes back clean, so the plain form of this call reports success while the
 * row stays on the ladder. Asking for the deleted ids back is the only way to
 * tell the two apart.
 */
export async function deletePlayer(id: string): Promise<void> {
  const { data, error } = await supabase.from('players').delete().eq('id', id).select('id')
  if (error) throw error
  if (data.length === 0)
    throw new Error(notDeleted('Le joueur'))
}

/** A blank match row, before the matchup-specific fields are filled in. */
function blankMatch(
  tournamentId: string,
): Omit<Match, 'id' | 'round' | 'idx' | 'player_a' | 'player_b'> {
  return {
    tournament_id: tournamentId,
    player_a_id: null,
    player_b_id: null,
    score_a: 0,
    score_b: 0,
    done: false,
    serve_start: 'a',
    started_at: null,
    ended_at: null,
    mb_saved_a: 0,
    mb_saved_b: 0,
    bracket: null,
    match_key: null,
    win_to: null,
    win_slot: null,
    lose_to: null,
    lose_slot: null,
    bye: false,
  }
}

/**
 * Create a tournament (or a single game) + its matches. A `game` is a single
 * round-robin match. Tournaments are either round-robin (everyone plays everyone)
 * or a double-elimination bracket, per `format`. A King of the Ping session stores
 * its shuffled rotation as `players` and starts with its first game only.
 * Returns the new id.
 */
export async function createTournament(
  name: string,
  players: string[],
  target: number,
  kind: TournamentKind = 'tournament',
  format: TournamentFormat = 'round_robin',
  chaos: ChaosSettings = DEFAULT_CHAOS_SETTINGS,
  unranked = false,
  /** 2v2: the two id-pairs [[idA1, idA2], [idB1, idB2]]. `players` then holds the pair display names. */
  teams: [string[], string[]] | null = null,
  /** Sets in a quick game's match: 1 (a single game), or 3 / 5 for a best-of. */
  bestOf = 1,
): Promise<string> {
  // Games are always a single round-robin match regardless of the chosen format.
  const effectiveFormat: TournamentFormat = kind === 'game' ? 'round_robin' : format

  // Resolve names -> player ids so matches carry a stable identity (rename-proof
  // stats). Unknown names (e.g. since-removed players) keep a null id.
  const { data: reg } = await supabase.from('players').select('id, name')
  const idByName = new Map<string, string>((reg ?? []).map((p) => [p.name, p.id]))

  await closeOpenKingSessions().catch((e) => console.error('closeOpenKingSessions failed', e))

  // Hand the "current" pointer to the new tournament: clear it everywhere first so
  // the partial unique index (at most one active) is never violated on insert.
  const { error: clearErr } = await supabase
    .from('tournaments')
    .update({ is_active: false })
    .eq('is_active', true)
  if (clearErr) throw clearErr

  // Players are persisted in the order they'll be displayed/seeded; the bracket
  // builder shuffles internally, so keep the given order for round-robin.
  const ordered = effectiveFormat === 'double_elim' ? players.slice() : shuffle(players)

  const { data: t, error } = await supabase
    .from('tournaments')
    .insert({
      name,
      players: ordered,
      target,
      status: 'active',
      kind,
      format: effectiveFormat,
      is_active: true,
      unranked,
      doubles: teams !== null,
      teams,
      // Only written for a best-of, so single games keep inserting on a
      // database that hasn't run the sets migration yet.
      ...(bestOf > 1 ? { best_of: bestOf } : {}),
      ...chaosColumns(chaos),
    })
    .select()
    .single()
  if (error) throw error

  if (kind === 'king') {
    await addKingGame(t.id, ordered, [])
    return t.id as string
  }

  const base = blankMatch(t.id)
  const rows: Omit<Match, 'id'>[] = []

  if (effectiveFormat === 'double_elim') {
    for (const r of buildDoubleElim(ordered)) {
      rows.push({
        ...base,
        round: r.round,
        idx: r.idx,
        player_a: r.player_a,
        player_b: r.player_b,
        player_a_id: idByName.get(r.player_a) ?? null,
        player_b_id: idByName.get(r.player_b) ?? null,
        bracket: r.bracket,
        match_key: r.match_key,
        win_to: r.win_to,
        win_slot: r.win_slot,
        lose_to: r.lose_to,
        lose_slot: r.lose_slot,
      })
    }
  } else {
    let idx = 0
    generateSchedule(ordered).forEach((rd, ri) => {
      rd.pairs.forEach(([a, b]) => {
        rows.push({
          ...base,
          round: ri + 1,
          idx: idx++,
          player_a: a,
          player_b: b,
          player_a_id: idByName.get(a) ?? null,
          player_b_id: idByName.get(b) ?? null,
        })
      })
    })
  }

  if (rows.length) {
    const { error: mErr } = await supabase.from('matches').insert(rows)
    if (mErr) throw mErr
  }
  return t.id as string
}

/**
 * A new partie ends any King of the Ping session still open, crowning it from its games.
 * One without a validated game is deleted when the delete policy lets the closer, else ends uncrowned.
 */
async function closeOpenKingSessions(): Promise<void> {
  const { data: open, error } = await supabase
    .from('tournaments')
    .select('id')
    .eq('kind', 'king')
    .eq('status', 'active')
  if (error) throw error
  const ids = (open ?? []).map((t) => t.id as string)
  if (ids.length === 0) return
  const { data: games, error: gamesErr } = await supabase
    .from('matches')
    .select('*')
    .in('tournament_id', ids)
  if (gamesErr) throw gamesErr
  await Promise.all(
    closingCrowns(ids, (games ?? []) as Match[]).map(({ id, champion }) => endKingSession(id, champion)),
  )
}

/** Ends a King of the Ping session crowning `champion`; one that never had a game is deleted when the policy allows, else closed with no champion. */
export async function endKingSession(id: string, champion: string | null): Promise<void> {
  const close = () => updateTournament(id, { status: 'done', champion })
  return champion === null ? deleteTournament(id).catch(close) : close()
}

/** Calls the next King of the Ping game to the table, numbered after the games already played. */
export async function addKingGame(
  tournamentId: string,
  rotation: Rotation,
  played: ReadonlyArray<Match>,
): Promise<void> {
  const { data: reg } = await supabase.from('players').select('id, name')
  const idByName = new Map<string, string>((reg ?? []).map((p) => [p.name, p.id]))
  const game = nextGame(rotation)
  const idx = played.length
  const { error } = await supabase.from('matches').insert({
    ...blankMatch(tournamentId),
    ...game,
    round: idx + 1,
    idx,
    player_a_id: idByName.get(game.player_a) ?? null,
    player_b_id: idByName.get(game.player_b) ?? null,
  })
  if (error) throw error
}

export async function listTournaments(): Promise<Tournament[]> {
  const { data, error } = await supabase
    .from('tournaments')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as Tournament[]
}

export async function getTournament(id: string): Promise<Tournament | null> {
  const { data, error } = await supabase.from('tournaments').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return (data as Tournament) ?? null
}

/**
 * The tournament/game currently on the table (is_active = true), or null if none.
 * Backs the stable /live and /ref views. `limit(1)` keeps it safe even if the
 * one-active invariant is ever broken.
 */
export async function getActiveTournament(): Promise<Tournament | null> {
  const { data, error } = await supabase
    .from('tournaments')
    .select('*')
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return (data as Tournament) ?? null
}

/** Every finished match across all tournaments and games (for stats). */
export async function listAllDoneMatches(): Promise<Match[]> {
  const { data, error } = await supabase.from('matches').select('*').eq('done', true)
  if (error) throw error
  // Exclude double-elimination walkovers (auto-completed BYE matches): they are
  // not real games and would skew per-player stats.
  return ((data ?? []) as Match[]).filter((m) => !m.bye)
}

export async function getMatches(tournamentId: string): Promise<Match[]> {
  const { data, error } = await supabase
    .from('matches')
    .select('*')
    .eq('tournament_id', tournamentId)
    .order('idx', { ascending: true })
  if (error) throw error
  return (data ?? []) as Match[]
}

export async function updateMatch(id: string, patch: Partial<Match>): Promise<void> {
  const { error } = await supabase.from('matches').update(patch).eq('id', id)
  if (error) throw error
}

/** No row deleted is no error: another phone may have abandoned the same game first. */
export async function deleteMatch(id: string): Promise<void> {
  const { error } = await supabase.from('matches').delete().eq('id', id)
  if (error) throw error
}

export async function updateTournament(id: string, patch: Partial<Tournament>): Promise<void> {
  const { error } = await supabase.from('tournaments').update(patch).eq('id', id)
  if (error) throw error
}

/** Deletes, and insists on having deleted something — see deletePlayer for why. */
export async function deleteTournament(id: string): Promise<void> {
  const { data, error } = await supabase.from('tournaments').delete().eq('id', id).select('id')
  if (error) throw error
  if (data.length === 0)
    throw new Error(notDeleted('Le tournoi'))
}

// ---------- ratings ----------

/**
 * Recompute every player's Glicko-2 rating by replaying all finished matches in
 * order, then persist the result: current state onto `players`, and per-match
 * history into `rating_events`. The view derives ratings in-memory the same way,
 * so this exists to keep stored values fresh for Slack / external use.
 *
 * Deterministic and idempotent: registered players with no rated games are reset
 * to defaults, so deleting history can never leave a stale rating behind.
 * Requires supabase/ratings-migration.sql to have been run.
 */
export async function recomputeRatings(): Promise<void> {
  const [matches, players, tournaments] = await Promise.all([
    listAllDoneMatches(),
    listPlayers(),
    listTournaments(),
  ])
  const targetByTournament = new Map(tournaments.map((t) => [t.id, t.target]))
  const { states, events } = replayRatings(ratedMatches(matches, tournaments), players, {
    targetByTournament,
  })

  // Persist current state for every registered player (reset to defaults when
  // they have no rated games left).
  await Promise.all(
    players.map((p) => {
      const s = states.get(p.id)
      const patch = s
        ? {
            rating: s.rating,
            rd: s.rd,
            vol: s.vol,
            rated_games: s.games,
            peak_rating: s.peak,
            last_rated_at: s.lastPlayedAt,
          }
        : {
            rating: RATING.R0,
            rd: RATING.RD0,
            vol: RATING.VOL0,
            rated_games: 0,
            peak_rating: RATING.R0,
            last_rated_at: null,
          }
      return supabase.from('players').update(patch).eq('id', p.id)
    }),
  )

  // Persist per-match history for players that have a registry id (FK target).
  const rows = events
    .filter((e) => e.playerId)
    .map((e) => ({
      match_id: e.matchId,
      player_id: e.playerId,
      rating_before: e.ratingBefore,
      rating_after: e.ratingAfter,
      rd_before: e.rdBefore,
      rd_after: e.rdAfter,
      delta: e.delta,
      weight: e.weight,
      stakes: e.stakes,
      won: e.won,
      played_at: e.at,
    }))
  if (rows.length) {
    const { error } = await supabase
      .from('rating_events')
      .upsert(rows, { onConflict: 'match_id,player_id' })
    if (error) throw error
  }
}
