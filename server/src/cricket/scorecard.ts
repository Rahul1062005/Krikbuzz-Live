import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  ExtrasType,
  InningsScorecard,
  MatchScorecard,
} from '../types.js';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isLegalDelivery(extrasType: ExtrasType): boolean {
  return extrasType !== 'wide' && extrasType !== 'noball';
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return round2((runs * 6) / legalBalls);
}

export function computeStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) return 0;
  return round2((runs * 100) / ballsFaced);
}

export function computeInningsScorecard(
  innings: 1 | 2,
  balls: BallRecord[],
  oversPerInnings: number,
  target: number | null = null,
): InningsScorecard {
  const sorted = [...balls].sort((a, b) => a.seq - b.seq);
  const firstBall = sorted[0];

  const battingTeam = firstBall?.battingTeam ?? '';
  const bowlingTeam = firstBall?.bowlingTeam ?? '';

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  const extras = {
    total: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
  };

  const batterMap = new Map<string, Omit<BatterStats, 'strikeRate'>>();
  const bowlerMap = new Map<string, Omit<BowlerStats, 'overs' | 'economy'>>();
  const overTotals: Record<number, number> = {};

  for (const ball of sorted) {
    runs += ball.totalRuns;
    extras.total += ball.extrasRuns;

    if (ball.extrasType === 'wide') extras.wides += ball.extrasRuns;
    if (ball.extrasType === 'noball') extras.noBalls += ball.extrasRuns;
    if (ball.extrasType === 'bye') extras.byes += ball.extrasRuns;
    if (ball.extrasType === 'legbye') extras.legByes += ball.extrasRuns;

    if (ball.legalBall) {
      legalBalls += 1;
    }

    if (ball.isWicket) {
      wickets += 1;
    }

    overTotals[ball.over] = (overTotals[ball.over] ?? 0) + ball.totalRuns;

    // Batter stats
    let batter = batterMap.get(ball.batter);
    if (!batter) {
      batter = {
        name: ball.batter,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
        dismissal: null,
      };
      batterMap.set(ball.batter, batter);
    }

    batter.runs += ball.runsBat;
    // Standard cricket rule: wides do not count as balls faced; no-balls, byes, leg-byes do.
    if (ball.extrasType !== 'wide') {
      batter.balls += 1;
    }
    if (ball.runsBat === 4) batter.fours += 1;
    if (ball.runsBat === 6) batter.sixes += 1;
    if (ball.isWicket) {
      batter.out = true;
      batter.dismissal = ball.wicketType ?? 'out';
    }

    // Bowler stats
    let bowler = bowlerMap.get(ball.bowler);
    if (!bowler) {
      bowler = {
        name: ball.bowler,
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
      };
      bowlerMap.set(ball.bowler, bowler);
    }

    if (ball.legalBall) {
      bowler.legalBalls += 1;
    }
    // Byes and leg-byes are not charged against the bowler.
    const bowlerExtras =
      ball.extrasType === 'wide' || ball.extrasType === 'noball' ? ball.extrasRuns : 0;
    bowler.runsConceded += ball.runsBat + bowlerExtras;

    if (ball.extrasType === 'wide') bowler.wides += 1;
    if (ball.extrasType === 'noball') bowler.noBalls += 1;

    const isRunOut = (ball.wicketType ?? '').toLowerCase().includes('run out');
    if (ball.isWicket && !isRunOut) {
      bowler.wickets += 1;
    }
  }

  const batters: BatterStats[] = Array.from(batterMap.values()).map((b) => ({
    ...b,
    strikeRate: computeStrikeRate(b.runs, b.balls),
  }));

  const bowlers: BowlerStats[] = Array.from(bowlerMap.values()).map((b) => ({
    ...b,
    overs: formatOvers(b.legalBalls),
    economy: computeRunRate(b.runsConceded, b.legalBalls),
  }));

  const chasedDown = target !== null && runs >= target;
  const isComplete =
    wickets >= 10 || legalBalls >= oversPerInnings * 6 || chasedDown;

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    completedOvers: Math.floor(legalBalls / 6),
    runRate: computeRunRate(runs, legalBalls),
    extras,
    batters,
    bowlers,
    overTotals,
    isComplete,
  };
}

export function computeMatchScorecard(params: {
  matchId: string;
  cycle: number;
  oversPerInnings: number;
  balls: BallRecord[];
}): MatchScorecard {
  const { matchId, cycle, oversPerInnings, balls } = params;
  const cycleBalls = balls
    .filter((b) => b.matchId === matchId && b.cycle === cycle)
    .sort((a, b) => a.seq - b.seq);

  const innings1Balls = cycleBalls.filter((b) => b.innings === 1);
  const innings2Balls = cycleBalls.filter((b) => b.innings === 2);

  const innings: InningsScorecard[] = [];
  let target: number | null = null;
  let requiredRuns: number | null = null;
  let requiredRunRate: number | null = null;
  let resultText: string | null = null;

  if (innings1Balls.length > 0) {
    const first = computeInningsScorecard(1, innings1Balls, oversPerInnings, null);
    innings.push(first);
    if (first.isComplete) {
      target = first.runs + 1;
    }

    if (innings2Balls.length > 0) {
      const chaseTarget = first.runs + 1;
      target = chaseTarget;
      const second = computeInningsScorecard(2, innings2Balls, oversPerInnings, chaseTarget);
      innings.push(second);

      requiredRuns = Math.max(0, chaseTarget - second.runs);
      const remainingBalls = Math.max(0, oversPerInnings * 6 - second.legalBalls);
      requiredRunRate =
        requiredRuns === 0
          ? 0
          : remainingBalls === 0
            ? null
            : round2((requiredRuns * 6) / remainingBalls);

      if (second.isComplete) {
        if (second.runs >= chaseTarget) {
          const wicketsLeft = Math.max(0, 10 - second.wickets);
          resultText = `${second.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
        } else if (second.runs === first.runs) {
          resultText = 'Match tied';
        } else {
          const margin = first.runs - second.runs;
          resultText = `${first.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
        }
      }
    }
  }

  const lastBall = cycleBalls.length > 0 ? cycleBalls[cycleBalls.length - 1] ?? null : null;
  const currentInnings: 1 | 2 = innings2Balls.length > 0 ? 2 : 1;

  return {
    matchId,
    cycle,
    oversPerInnings,
    currentInnings,
    innings,
    target,
    requiredRuns,
    requiredRunRate,
    lastSeq: lastBall?.seq ?? 0,
    lastBall,
    resultText,
  };
}
