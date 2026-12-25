export type UserRole = 'fan' | 'admin';

export type MatchStatus = 'upcoming' | 'live' | 'completed';

export type ExtrasType = 'wide' | 'noball' | 'bye' | 'legbye' | null;

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface MatchRecord {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
  status: MatchStatus;
  cycle: number;
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
}

export interface BallRecord {
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  /** 1-indexed cricket over number (over 1 = balls 0.1..0.6). */
  over: number;
  /** 1..6 for legal balls; legal ball count in this over so far (0..5) for illegal extras. */
  ballInOver: number;
  legalBall: boolean;
  runsBat: number;
  extrasType: ExtrasType;
  extrasRuns: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  batter: string;
  bowler: string;
  battingTeam: string;
  bowlingTeam: string;
  commentary: string | null;
  createdAt: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string | null;
  strikeRate: number;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  completedOvers: number;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  batters: BatterStats[];
  bowlers: BowlerStats[];
  overTotals: Record<number, number>;
  isComplete: boolean;
}

export interface MatchScorecard {
  matchId: string;
  cycle: number;
  oversPerInnings: number;
  currentInnings: 1 | 2;
  innings: InningsScorecard[];
  target: number | null;
  requiredRuns: number | null;
  requiredRunRate: number | null;
  lastSeq: number;
  lastBall: BallRecord | null;
  resultText: string | null;
}

export interface PredictionRecord {
  id: string;
  userId: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  points: 0 | 3 | 10 | null;
  actualRuns: number | null;
  scored: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correctExact: number;
  correctAdjacent: number;
  predictionsScored: number;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface InningsSummaryRecord {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summary: string;
  highlights: string[];
  createdAt: string;
}
