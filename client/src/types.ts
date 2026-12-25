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
  over: number;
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

export type RealtimeEvent =
  | { type: 'connected'; instanceId: string; matchId: string }
  | { type: 'subscribed'; instanceId: string; matchId: string }
  | { type: 'replay'; matchId: string; balls: BallRecord[] }
  | {
      type: 'ball';
      matchId: string;
      seq: number;
      ball: BallRecord;
      scorecard?: MatchScorecard;
      match?: MatchRecord;
      replayed?: boolean;
      instanceId: string;
    }
  | {
      type: 'commentary_updated';
      matchId: string;
      seq: number;
      commentary: string;
      instanceId: string;
    }
  | {
      type: 'over_scored';
      matchId: string;
      cycle: number;
      innings: 1 | 2;
      over: number;
      actualRuns: number;
      predictions: PredictionRecord[];
      leaderboard?: LeaderboardEntry[];
      instanceId: string;
    }
  | {
      type: 'innings_summary';
      matchId: string;
      summary: InningsSummaryRecord;
      instanceId: string;
    }
  | {
      type: 'chat';
      matchId: string;
      message: ChatMessageRecord;
      instanceId: string;
    }
  | {
      type: 'match_state';
      matchId: string;
      match: MatchRecord;
      scorecard?: MatchScorecard;
      instanceId: string;
    };
