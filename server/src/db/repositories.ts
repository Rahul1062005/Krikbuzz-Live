import type { PoolClient } from 'pg';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { scorePrediction } from '../cricket/predictions.js';
import { computeMatchScorecard, isLegalDelivery } from '../cricket/scorecard.js';
import type {
  BallRecord,
  ChatMessageRecord,
  ExtrasType,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  MatchScorecard,
  MatchStatus,
  PredictionBucket,
  PredictionRecord,
  UserRecord,
  UserRole,
} from '../types.js';
import { pool } from './pool.js';

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  role: UserRole;
  created_at: Date | string;
}

interface MatchRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  overs_per_innings: number;
  status: MatchStatus;
  cycle: number;
  current_innings: number;
  batting_team: string;
  bowling_team: string;
  last_seq: string | number;
  created_at: Date | string;
  updated_at: Date | string;
}

interface BallRow {
  match_id: string;
  seq: string | number;
  cycle: number;
  innings: number;
  over_number: number;
  ball_in_over: number;
  legal_ball: boolean;
  runs_bat: number;
  extras_type: ExtrasType;
  extras_runs: number;
  total_runs: number;
  is_wicket: boolean;
  wicket_type: string | null;
  batter: string;
  bowler: string;
  batting_team: string;
  bowling_team: string;
  commentary: string | null;
  created_at: Date | string;
}

interface PredictionRow {
  id: string;
  user_id: string;
  match_id: string;
  cycle: number;
  innings: number;
  over_number: number;
  bucket: PredictionBucket;
  points: 0 | 3 | 10 | null;
  actual_runs: number | null;
  scored: boolean;
  created_at: Date | string;
}

interface ChatRow {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: Date | string;
}

interface SummaryRow {
  match_id: string;
  cycle: number;
  innings: number;
  summary: string;
  highlights: string[] | unknown;
  stats: Record<string, unknown> | unknown;
  created_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: toIso(row.created_at),
  };
}

function mapMatch(row: MatchRow): MatchRecord {
  return {
    id: row.id,
    title: row.title,
    teamA: row.team_a,
    teamB: row.team_b,
    oversPerInnings: row.overs_per_innings,
    status: row.status,
    cycle: row.cycle,
    currentInnings: row.current_innings === 2 ? 2 : 1,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    lastSeq: Number(row.last_seq),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapBall(row: BallRow): BallRecord {
  return {
    seq: Number(row.seq),
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings === 2 ? 2 : 1,
    over: row.over_number,
    ballInOver: row.ball_in_over,
    legalBall: row.legal_ball,
    runsBat: row.runs_bat,
    extrasType: row.extras_type,
    extrasRuns: row.extras_runs,
    totalRuns: row.total_runs,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    batter: row.batter,
    bowler: row.bowler,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    commentary: row.commentary,
    createdAt: toIso(row.created_at),
  };
}

function mapPrediction(row: PredictionRow): PredictionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings === 2 ? 2 : 1,
    over: row.over_number,
    bucket: row.bucket,
    points: row.points,
    actualRuns: row.actual_runs,
    scored: row.scored,
    createdAt: toIso(row.created_at),
  };
}

function mapChat(row: ChatRow): ChatMessageRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    userName: row.user_name,
    text: row.text,
    createdAt: toIso(row.created_at),
  };
}

function mapSummary(row: SummaryRow): InningsSummaryRecord {
  return {
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings === 2 ? 2 : 1,
    summary: row.summary,
    highlights: Array.isArray(row.highlights)
      ? row.highlights.filter((x): x is string => typeof x === 'string')
      : [],
    createdAt: toIso(row.created_at),
  };
}

// ---------- Users ----------

export async function findUserByEmail(
  email: string,
): Promise<{ user: UserRecord; passwordHash: string } | null> {
  const res = await pool.query<UserRow>(
    `SELECT id, email, password_hash, name, role, created_at
     FROM users
     WHERE lower(email) = lower($1)
     LIMIT 1`,
    [email.trim()],
  );
  const row = res.rows[0];
  if (!row) return null;
  return { user: mapUser(row), passwordHash: row.password_hash };
}

export async function findUserById(id: string): Promise<UserRecord | null> {
  const res = await pool.query<UserRow>(
    `SELECT id, email, password_hash, name, role, created_at
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [id],
  );
  const row = res.rows[0];
  return row ? mapUser(row) : null;
}

export async function createUser(params: {
  email: string;
  password: string;
  name: string;
  role?: UserRole;
}): Promise<UserRecord> {
  const passwordHash = await hashPassword(params.password);
  try {
    const res = await pool.query<UserRow>(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, password_hash, name, role, created_at`,
      [params.email.trim().toLowerCase(), passwordHash, params.name.trim(), params.role ?? 'fan'],
    );
    const row = res.rows[0];
    if (!row) throw new Error('Failed to insert user');
    return mapUser(row);
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') {
      throw new ConflictError('An account with that email already exists');
    }
    throw err;
  }
}

export async function ensureAdminUser(
  client: PoolClient,
  params: { email: string; password: string; name: string },
): Promise<void> {
  const existing = await client.query<{ id: string; password_hash: string }>(
    `SELECT id, password_hash FROM users WHERE lower(email) = lower($1) LIMIT 1`,
    [params.email.trim()],
  );
  if (existing.rows[0]) {
    const matches = await verifyPassword(params.password, existing.rows[0].password_hash);
    if (matches) {
      await client.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [existing.rows[0].id]);
    } else {
      const passwordHash = await hashPassword(params.password);
      await client.query(
        `UPDATE users SET role = 'admin', password_hash = $2, name = $3 WHERE id = $1`,
        [existing.rows[0].id, passwordHash, params.name.trim()],
      );
    }
    return;
  }
  const passwordHash = await hashPassword(params.password);
  await client.query(
    `INSERT INTO users (email, password_hash, name, role)
     VALUES ($1, $2, $3, 'admin')`,
    [params.email.trim().toLowerCase(), passwordHash, params.name.trim()],
  );
}

// ---------- Matches ----------

export async function listMatches(): Promise<MatchRecord[]> {
  const res = await pool.query<MatchRow>(
    `SELECT id, title, team_a, team_b, overs_per_innings, status, cycle,
            current_innings, batting_team, bowling_team, last_seq, created_at, updated_at
     FROM matches
     ORDER BY CASE status WHEN 'live' THEN 0 WHEN 'upcoming' THEN 1 ELSE 2 END, updated_at DESC`,
  );
  return res.rows.map(mapMatch);
}

export async function getMatchById(matchId: string): Promise<MatchRecord | null> {
  const res = await pool.query<MatchRow>(
    `SELECT id, title, team_a, team_b, overs_per_innings, status, cycle,
            current_innings, batting_team, bowling_team, last_seq, created_at, updated_at
     FROM matches
     WHERE id = $1
     LIMIT 1`,
    [matchId],
  );
  const row = res.rows[0];
  return row ? mapMatch(row) : null;
}

export async function createMatch(params: {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
  status?: MatchStatus;
}): Promise<MatchRecord> {
  try {
    const res = await pool.query<MatchRow>(
      `INSERT INTO matches (
         id, title, team_a, team_b, overs_per_innings,
         status, cycle, current_innings, batting_team, bowling_team, last_seq
       )
       VALUES ($1, $2, $3, $4, $5, $6, 1, 1, $3, $4, 0)
       RETURNING id, title, team_a, team_b, overs_per_innings, status, cycle,
                 current_innings, batting_team, bowling_team, last_seq, created_at, updated_at`,
      [
        params.id.trim().toLowerCase(),
        params.title.trim(),
        params.teamA.trim(),
        params.teamB.trim(),
        params.oversPerInnings,
        params.status ?? 'live',
      ],
    );
    const row = res.rows[0];
    if (!row) throw new Error('Failed to create match');
    return mapMatch(row);
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') {
      throw new ConflictError(`Match "${params.id}" already exists`);
    }
    throw err;
  }
}

export async function updateMatchStatus(
  matchId: string,
  status: MatchStatus,
): Promise<MatchRecord> {
  const res = await pool.query<MatchRow>(
    `UPDATE matches
     SET status = $2, updated_at = now()
     WHERE id = $1
     RETURNING id, title, team_a, team_b, overs_per_innings, status, cycle,
               current_innings, batting_team, bowling_team, last_seq, created_at, updated_at`,
    [matchId, status],
  );
  const row = res.rows[0];
  if (!row) throw new NotFoundError(`Match "${matchId}" not found`);
  return mapMatch(row);
}

/**
 * Starts a fresh cycle for a match while preserving monotonically increasing last_seq.
 */
export async function startNextMatchCycle(matchId: string): Promise<MatchRecord> {
  const res = await pool.query<MatchRow>(
    `UPDATE matches
     SET cycle = cycle + 1,
         current_innings = 1,
         batting_team = team_a,
         bowling_team = team_b,
         status = 'live',
         updated_at = now()
     WHERE id = $1
     RETURNING id, title, team_a, team_b, overs_per_innings, status, cycle,
               current_innings, batting_team, bowling_team, last_seq, created_at, updated_at`,
    [matchId],
  );
  const row = res.rows[0];
  if (!row) throw new NotFoundError(`Match "${matchId}" not found`);
  return mapMatch(row);
}

// ---------- Balls & Scorecard ----------

export async function getBallsForMatch(
  matchId: string,
  options: { since?: number; cycle?: number; innings?: 1 | 2; limit?: number } = {},
): Promise<BallRecord[]> {
  const conditions: string[] = ['match_id = $1'];
  const values: unknown[] = [matchId];

  if (options.since !== undefined && options.since >= 0) {
    values.push(options.since);
    conditions.push(`seq > $${values.length}`);
  }
  if (options.cycle !== undefined) {
    values.push(options.cycle);
    conditions.push(`cycle = $${values.length}`);
  }
  if (options.innings !== undefined) {
    values.push(options.innings);
    conditions.push(`innings = $${values.length}`);
  }

  let limitClause = '';
  if (options.limit !== undefined && options.limit > 0) {
    values.push(Math.min(500, Math.floor(options.limit)));
    limitClause = `LIMIT $${values.length}`;
  }

  const res = await pool.query<BallRow>(
    `SELECT match_id, seq, cycle, innings, over_number, ball_in_over, legal_ball,
            runs_bat, extras_type, extras_runs, total_runs, is_wicket, wicket_type,
            batter, bowler, batting_team, bowling_team, commentary, created_at
     FROM balls
     WHERE ${conditions.join(' AND ')}
     ORDER BY seq ASC
     ${limitClause}`,
    values,
  );
  return res.rows.map(mapBall);
}

export async function getMatchScorecard(matchId: string): Promise<{
  match: MatchRecord;
  scorecard: MatchScorecard;
  recentBalls: BallRecord[];
}> {
  const match = await getMatchById(matchId);
  if (!match) throw new NotFoundError(`Match "${matchId}" not found`);

  const cycleBalls = await getBallsForMatch(matchId, { cycle: match.cycle });
  const scorecard = computeMatchScorecard({
    matchId: match.id,
    cycle: match.cycle,
    oversPerInnings: match.oversPerInnings,
    balls: cycleBalls,
  });
  return {
    match,
    scorecard,
    recentBalls: cycleBalls.slice(-30),
  };
}

export interface IngestBallInput {
  runsBat: number;
  extrasType?: ExtrasType;
  extrasRuns?: number;
  isWicket?: boolean;
  wicketType?: string | null;
  batter: string;
  bowler: string;
  commentary?: string | null;
}

export interface IngestBallResult {
  match: MatchRecord;
  ball: BallRecord;
  scorecard: MatchScorecard;
  overCompleted: number | null;
  inningsCompleted: 1 | 2 | null;
  matchCompleted: boolean;
  scoredPredictions: PredictionRecord[];
}

export async function scoreOverPredictionsTx(
  client: PoolClient,
  params: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    overNumber: number;
    actualRuns: number;
  },
): Promise<PredictionRecord[]> {
  const pending = await client.query<PredictionRow>(
    `SELECT id, user_id, match_id, cycle, innings, over_number, bucket,
            points, actual_runs, scored, created_at
     FROM predictions
     WHERE match_id = $1
       AND cycle = $2
       AND innings = $3
       AND over_number = $4
       AND NOT scored
     FOR UPDATE`,
    [params.matchId, params.cycle, params.innings, params.overNumber],
  );

  const scored: PredictionRecord[] = [];
  for (const row of pending.rows) {
    const { points } = scorePrediction(row.bucket, params.actualRuns);
    const updated = await client.query<PredictionRow>(
      `UPDATE predictions
       SET points = $2, actual_runs = $3, scored = true
       WHERE id = $1
       RETURNING id, user_id, match_id, cycle, innings, over_number, bucket,
                 points, actual_runs, scored, created_at`,
      [row.id, points, params.actualRuns],
    );
    if (updated.rows[0]) {
      scored.push(mapPrediction(updated.rows[0]));
    }
  }
  return scored;
}

/**
 * Atomically ingests a single ball delivery inside a DB transaction:
 * - locks the match row
 * - computes monotonic seq, over, ballInOver, legalBall, totalRuns
 * - inserts ball row
 * - detects over/innings/match completion
 * - scores pending predictions for the completed over
 * - updates match state
 */
export async function ingestBallTransactional(
  matchId: string,
  input: IngestBallInput,
): Promise<IngestBallResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const matchRes = await client.query<MatchRow>(
      `SELECT id, title, team_a, team_b, overs_per_innings, status, cycle,
              current_innings, batting_team, bowling_team, last_seq, created_at, updated_at
       FROM matches
       WHERE id = $1
       FOR UPDATE`,
      [matchId],
    );
    const matchRow = matchRes.rows[0];
    if (!matchRow) {
      throw new NotFoundError(`Match "${matchId}" not found`);
    }
    if (matchRow.status === 'completed') {
      throw new ConflictError('Match is already completed; start a new cycle first');
    }

    const match = mapMatch(matchRow);
    const extrasType: ExtrasType = input.extrasType ?? null;
    const extrasRuns =
      extrasType === null ? 0 : Math.max(extrasType === 'wide' || extrasType === 'noball' ? 1 : 0, input.extrasRuns ?? 0);
    const runsBat = Math.max(0, Math.min(6, input.runsBat));
    const totalRuns = runsBat + extrasRuns;
    const legalBall = isLegalDelivery(extrasType);
    const isWicket = Boolean(input.isWicket);
    const wicketType = isWicket ? (input.wicketType?.trim() || 'out') : null;

    const existingBallsRes = await client.query<BallRow>(
      `SELECT match_id, seq, cycle, innings, over_number, ball_in_over, legal_ball,
              runs_bat, extras_type, extras_runs, total_runs, is_wicket, wicket_type,
              batter, bowler, batting_team, bowling_team, commentary, created_at
       FROM balls
       WHERE match_id = $1 AND cycle = $2
       ORDER BY seq ASC`,
      [match.id, match.cycle],
    );
    const cycleBalls = existingBallsRes.rows.map(mapBall);
    const currentInningsBalls = cycleBalls.filter((b) => b.innings === match.currentInnings);

    const legalBallsBefore = currentInningsBalls.filter((b) => b.legalBall).length;
    const overNumber = Math.floor(legalBallsBefore / 6) + 1;
    const legalInCurrentOverBefore = legalBallsBefore % 6;
    const ballInOver = legalBall ? legalInCurrentOverBefore + 1 : legalInCurrentOverBefore;
    const seq = match.lastSeq + 1;

    const insertedBallRes = await client.query<BallRow>(
      `INSERT INTO balls (
         match_id, seq, cycle, innings, over_number, ball_in_over, legal_ball,
         runs_bat, extras_type, extras_runs, total_runs, is_wicket, wicket_type,
         batter, bowler, batting_team, bowling_team, commentary
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING match_id, seq, cycle, innings, over_number, ball_in_over, legal_ball,
                 runs_bat, extras_type, extras_runs, total_runs, is_wicket, wicket_type,
                 batter, bowler, batting_team, bowling_team, commentary, created_at`,
      [
        match.id,
        seq,
        match.cycle,
        match.currentInnings,
        overNumber,
        ballInOver,
        legalBall,
        runsBat,
        extrasType,
        extrasRuns,
        totalRuns,
        isWicket,
        wicketType,
        input.batter.trim(),
        input.bowler.trim(),
        match.battingTeam,
        match.bowlingTeam,
        input.commentary ?? null,
      ],
    );
    const ball = mapBall(insertedBallRes.rows[0]!);
    const allCycleBalls = [...cycleBalls, ball];

    const scorecard = computeMatchScorecard({
      matchId: match.id,
      cycle: match.cycle,
      oversPerInnings: match.oversPerInnings,
      balls: allCycleBalls,
    });

    const inningsCard = scorecard.innings.find((i) => i.innings === match.currentInnings);
    const inningsDone = Boolean(inningsCard?.isComplete);
    const overCompleted =
      (legalBall && ballInOver === 6) || inningsDone ? overNumber : null;

    let scoredPredictions: PredictionRecord[] = [];
    if (overCompleted !== null && inningsCard) {
      const actualOverRuns = inningsCard.overTotals[overCompleted] ?? 0;
      scoredPredictions = await scoreOverPredictionsTx(client, {
        matchId: match.id,
        cycle: match.cycle,
        innings: match.currentInnings,
        overNumber: overCompleted,
        actualRuns: actualOverRuns,
      });
    }

    let nextStatus: MatchStatus = 'live';
    let nextInnings: 1 | 2 = match.currentInnings;
    let nextBatting = match.battingTeam;
    let nextBowling = match.bowlingTeam;
    let inningsCompleted: 1 | 2 | null = null;
    let matchCompleted = false;

    if (inningsDone) {
      inningsCompleted = match.currentInnings;
      if (match.currentInnings === 1) {
        nextInnings = 2;
        nextBatting = match.bowlingTeam;
        nextBowling = match.battingTeam;
      } else {
        nextStatus = 'completed';
        matchCompleted = true;
      }
    }

    const updatedMatchRes = await client.query<MatchRow>(
      `UPDATE matches
       SET status = $2,
           current_innings = $3,
           batting_team = $4,
           bowling_team = $5,
           last_seq = $6,
           updated_at = now()
       WHERE id = $1
       RETURNING id, title, team_a, team_b, overs_per_innings, status, cycle,
                 current_innings, batting_team, bowling_team, last_seq, created_at, updated_at`,
      [match.id, nextStatus, nextInnings, nextBatting, nextBowling, seq],
    );
    const updatedMatch = mapMatch(updatedMatchRes.rows[0]!);

    await client.query('COMMIT');

    return {
      match: updatedMatch,
      ball,
      scorecard: {
        ...scorecard,
        currentInnings: nextInnings,
        lastSeq: seq,
      },
      overCompleted,
      inningsCompleted,
      matchCompleted,
      scoredPredictions,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function updateBallCommentary(
  matchId: string,
  seq: number,
  commentary: string,
): Promise<BallRecord | null> {
  const res = await pool.query<BallRow>(
    `UPDATE balls
     SET commentary = $3
     WHERE match_id = $1 AND seq = $2
     RETURNING match_id, seq, cycle, innings, over_number, ball_in_over, legal_ball,
               runs_bat, extras_type, extras_runs, total_runs, is_wicket, wicket_type,
               batter, bowler, batting_team, bowling_team, commentary, created_at`,
    [matchId, seq, commentary],
  );
  return res.rows[0] ? mapBall(res.rows[0]) : null;
}

// ---------- Predictions & Leaderboard ----------

export async function upsertPrediction(params: {
  userId: string;
  matchId: string;
  innings?: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}): Promise<PredictionRecord> {
  const match = await getMatchById(params.matchId);
  if (!match) throw new NotFoundError(`Match "${params.matchId}" not found`);
  if (match.status === 'completed') {
    throw new ConflictError('Cannot submit predictions for a completed match');
  }

  const targetInnings: 1 | 2 = params.innings ?? match.currentInnings;
  if (targetInnings < match.currentInnings) {
    throw new ConflictError(`Innings ${targetInnings} has already ended`);
  }
  if (params.over < 1 || params.over > match.oversPerInnings) {
    throw new ConflictError(`Over must be between 1 and ${match.oversPerInnings}`);
  }

  // Lock predictions once ANY delivery (including wide/no-ball) has been bowled in that over.
  if (targetInnings === match.currentInnings) {
    const ballCheck = await pool.query<{ max_over: string | null }>(
      `SELECT MAX(over_number) AS max_over
       FROM balls
       WHERE match_id = $1 AND cycle = $2 AND innings = $3`,
      [match.id, match.cycle, targetInnings],
    );
    const maxStartedOver = ballCheck.rows[0]?.max_over
      ? Number(ballCheck.rows[0].max_over)
      : 0;
    if (params.over <= maxStartedOver) {
      throw new ConflictError(
        `Over ${params.over} has already started; predict over ${maxStartedOver + 1} or later`,
      );
    }
  }

  try {
    const res = await pool.query<PredictionRow>(
      `INSERT INTO predictions (user_id, match_id, cycle, innings, over_number, bucket)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, user_id, match_id, cycle, innings, over_number, bucket,
                 points, actual_runs, scored, created_at`,
      [params.userId, match.id, match.cycle, targetInnings, params.over, params.bucket],
    );
    if (!res.rows[0]) {
      throw new ConflictError('Could not save prediction');
    }
    return mapPrediction(res.rows[0]);
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') {
      throw new ConflictError(
        `You have already submitted a prediction for innings ${targetInnings}, over ${params.over}`,
      );
    }
    throw err;
  }
}

export async function getUserPredictions(params: {
  userId: string;
  matchId: string;
  cycle?: number;
}): Promise<PredictionRecord[]> {
  const values: unknown[] = [params.userId, params.matchId];
  let cycleClause = '';
  if (params.cycle !== undefined) {
    values.push(params.cycle);
    cycleClause = `AND cycle = $${values.length}`;
  }
  const res = await pool.query<PredictionRow>(
    `SELECT id, user_id, match_id, cycle, innings, over_number, bucket,
            points, actual_runs, scored, created_at
     FROM predictions
     WHERE user_id = $1 AND match_id = $2 ${cycleClause}
     ORDER BY cycle DESC, innings DESC, over_number DESC
     LIMIT 50`,
    values,
  );
  return res.rows.map(mapPrediction);
}

export async function getLeaderboard(
  matchId: string,
  limit = 20,
): Promise<LeaderboardEntry[]> {
  const res = await pool.query<{
    user_id: string;
    name: string;
    points: string;
    correct_exact: string;
    correct_adjacent: string;
    predictions_scored: string;
  }>(
    `SELECT p.user_id,
            u.name,
            COALESCE(SUM(p.points), 0) AS points,
            COUNT(*) FILTER (WHERE p.points = 10) AS correct_exact,
            COUNT(*) FILTER (WHERE p.points = 3) AS correct_adjacent,
            COUNT(*) AS predictions_scored
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.scored = true
     GROUP BY p.user_id, u.name
     ORDER BY points DESC, correct_exact DESC, predictions_scored ASC, u.name ASC
     LIMIT $2`,
    [matchId, Math.max(1, Math.min(100, limit))],
  );

  return res.rows.map((row, index) => ({
    rank: index + 1,
    userId: row.user_id,
    name: row.name,
    points: Number(row.points),
    correctExact: Number(row.correct_exact),
    correctAdjacent: Number(row.correct_adjacent),
    predictionsScored: Number(row.predictions_scored),
  }));
}

// ---------- Chat ----------

export async function createChatMessage(params: {
  matchId: string;
  userId: string;
  userName: string;
  text: string;
}): Promise<ChatMessageRecord> {
  const res = await pool.query<ChatRow>(
    `INSERT INTO chat_messages (match_id, user_id, user_name, text)
     VALUES ($1, $2, $3, $4)
     RETURNING id, match_id, user_id, user_name, text, created_at`,
    [params.matchId, params.userId, params.userName, params.text.trim()],
  );
  return mapChat(res.rows[0]!);
}

export async function getRecentChatMessages(
  matchId: string,
  limit = 50,
): Promise<ChatMessageRecord[]> {
  const res = await pool.query<ChatRow>(
    `SELECT id, match_id, user_id, user_name, text, created_at
     FROM chat_messages
     WHERE match_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [matchId, Math.max(1, Math.min(100, limit))],
  );
  return res.rows.reverse().map(mapChat);
}

// ---------- Innings Summaries ----------

export async function upsertInningsSummary(params: {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summary: string;
  highlights: string[];
  stats?: Record<string, unknown>;
}): Promise<InningsSummaryRecord> {
  const res = await pool.query<SummaryRow>(
    `INSERT INTO innings_summaries (match_id, cycle, innings, summary, highlights, stats)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
     ON CONFLICT (match_id, cycle, innings)
     DO UPDATE SET summary = EXCLUDED.summary,
                   highlights = EXCLUDED.highlights,
                   stats = EXCLUDED.stats
     RETURNING match_id, cycle, innings, summary, highlights, stats, created_at`,
    [
      params.matchId,
      params.cycle,
      params.innings,
      params.summary,
      JSON.stringify(params.highlights),
      JSON.stringify(params.stats ?? {}),
    ],
  );
  return mapSummary(res.rows[0]!);
}

export async function getInningsSummaries(
  matchId: string,
  cycle?: number,
): Promise<InningsSummaryRecord[]> {
  const values: unknown[] = [matchId];
  let cycleClause = '';
  if (cycle !== undefined) {
    values.push(cycle);
    cycleClause = `AND cycle = $${values.length}`;
  }
  const res = await pool.query<SummaryRow>(
    `SELECT match_id, cycle, innings, summary, highlights, stats, created_at
     FROM innings_summaries
     WHERE match_id = $1 ${cycleClause}
     ORDER BY cycle DESC, innings DESC
     LIMIT 10`,
    values,
  );
  return res.rows.map(mapSummary);
}

// ---------- Push Subscriptions ----------

export async function upsertPushSubscription(params: {
  userId?: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<void> {
  await pool.query(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint)
     DO UPDATE SET user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id),
                   p256dh = EXCLUDED.p256dh,
                   auth = EXCLUDED.auth`,
    [params.userId ?? null, params.endpoint, params.p256dh, params.auth],
  );
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  await pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
}

export async function getAllPushSubscriptions(): Promise<
  Array<{ endpoint: string; p256dh: string; auth: string }>
> {
  const res = await pool.query<{ endpoint: string; p256dh: string; auth: string }>(
    `SELECT endpoint, p256dh, auth FROM push_subscriptions`,
  );
  return res.rows;
}
