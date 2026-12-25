import type { IngestBallInput } from '../db/repositories.js';
import type { BallRecord, ExtrasType } from '../types.js';

export const DEMO_SQUADS: Record<string, string[]> = {
  'Mumbai Mavericks': [
    'R. Sharma',
    'I. Kishan',
    'S. Yadav',
    'T. Varma',
    'H. Pandya',
    'T. David',
    'N. Wadhera',
    'J. Bumrah',
    'G. Coetzee',
    'P. Chawla',
    'A. Madhwal',
  ],
  'Bengaluru Blasters': [
    'V. Kohli',
    'F. du Plessis',
    'R. Patidar',
    'G. Maxwell',
    'C. Green',
    'D. Karthik',
    'M. Lomror',
    'M. Siraj',
    'L. Ferguson',
    'Y. Dayal',
    'K. Sharma',
  ],
  'Chennai Super Strikers': [
    'R. Gaikwad',
    'D. Conway',
    'A. Rahane',
    'S. Dube',
    'R. Jadeja',
    'M. Dhoni',
    'D. Mitchell',
    'D. Chahar',
    'M. Pathirana',
    'T. Deshpande',
    'M. Santner',
  ],
  'Kolkata Knights': [
    'P. Salt',
    'S. Narine',
    'V. Iyer',
    'S. Iyer',
    'R. Singh',
    'A. Russell',
    'R. Powell',
    'M. Starc',
    'H. Rana',
    'V. Chakravarthy',
    'V. Arora',
  ],
  'Delhi Capitals XI': [
    'D. Warner',
    'P. Shaw',
    'M. Marsh',
    'R. Pant',
    'T. Stubbs',
    'A. Patel',
    'L. Yadav',
    'K. Yadav',
    'A. Nortje',
    'K. Ahmed',
    'I. Sharma',
  ],
  'Rajasthan Royals XI': [
    'Y. Jaiswal',
    'J. Buttler',
    'S. Samson',
    'R. Parag',
    'S. Hetmyer',
    'D. Jurel',
    'R. Ashwin',
    'T. Boult',
    'Y. Chahal',
    'S. Sharma',
    'A. Khan',
  ],
};

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught behind', 'run out'] as const;

export function getRoster(teamName: string): string[] {
  return (
    DEMO_SQUADS[teamName] ?? [
      `${teamName} Batter 1`,
      `${teamName} Batter 2`,
      `${teamName} Batter 3`,
      `${teamName} Batter 4`,
      `${teamName} Batter 5`,
      `${teamName} Batter 6`,
      `${teamName} Batter 7`,
      `${teamName} Batter 8`,
      `${teamName} Batter 9`,
      `${teamName} Batter 10`,
      `${teamName} Batter 11`,
    ]
  );
}

/**
 * Picks the next batter and bowler purely from prior balls in the current innings.
 * This keeps the simulator stateless across restarts and multi-instance friendly.
 */
export function pickBatterAndBowler(
  battingTeam: string,
  bowlingTeam: string,
  inningsBalls: BallRecord[],
): { batter: string; bowler: string } {
  const batters = getRoster(battingTeam);
  const bowlers = getRoster(bowlingTeam).slice(6).reverse(); // tail/bowlers first

  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextBatterIdx = 2;

  const sorted = [...inningsBalls].sort((a, b) => a.seq - b.seq);
  for (const ball of sorted) {
    if (ball.isWicket) {
      strikerIdx = Math.min(batters.length - 1, nextBatterIdx);
      nextBatterIdx += 1;
    } else if (ball.totalRuns % 2 === 1) {
      [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    }

    if (ball.legalBall && ball.ballInOver === 6) {
      [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    }
  }

  const legalBalls = sorted.filter((b) => b.legalBall).length;
  const currentOverIndex = Math.floor(legalBalls / 6);
  const bowler = bowlers[currentOverIndex % bowlers.length] ?? `${bowlingTeam} Bowler`;
  const batter = batters[strikerIdx % batters.length] ?? `${battingTeam} Batter`;

  return { batter, bowler };
}

export function generateNextDelivery(params: {
  battingTeam: string;
  bowlingTeam: string;
  inningsBalls: BallRecord[];
  rng?: () => number;
}): IngestBallInput {
  const rng = params.rng ?? Math.random;
  const { batter, bowler } = pickBatterAndBowler(
    params.battingTeam,
    params.bowlingTeam,
    params.inningsBalls,
  );

  const roll = rng();
  let runsBat = 0;
  let extrasType: ExtrasType = null;
  let extrasRuns = 0;
  let isWicket = false;
  let wicketType: string | null = null;

  if (roll < 0.06) {
    extrasType = 'wide';
    extrasRuns = 1;
  } else if (roll < 0.09) {
    extrasType = 'noball';
    extrasRuns = 1;
    runsBat = rng() < 0.4 ? 1 : rng() < 0.7 ? 4 : 0;
  } else if (roll < 0.12) {
    extrasType = rng() < 0.5 ? 'bye' : 'legbye';
    extrasRuns = rng() < 0.7 ? 1 : 2;
  } else if (roll < 0.19) {
    isWicket = true;
    wicketType = WICKET_TYPES[Math.floor(rng() * WICKET_TYPES.length)] ?? 'caught';
  } else if (roll < 0.44) {
    runsBat = 0;
  } else if (roll < 0.69) {
    runsBat = 1;
  } else if (roll < 0.80) {
    runsBat = 2;
  } else if (roll < 0.92) {
    runsBat = 4;
  } else {
    runsBat = 6;
  }

  return {
    runsBat,
    extrasType,
    extrasRuns,
    isWicket,
    wicketType,
    batter,
    bowler,
  };
}
