import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeInningsScorecard,
  computeMatchScorecard,
  computeRunRate,
  formatOvers,
  isLegalDelivery,
} from '../src/cricket/scorecard.js';
import type { BallRecord } from '../src/types.js';

function makeBall(overrides: Partial<BallRecord>): BallRecord {
  const extrasType = overrides.extrasType ?? null;
  const runsBat = overrides.runsBat ?? 0;
  const extrasRuns = overrides.extrasRuns ?? 0;
  return {
    seq: 1,
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    legalBall: isLegalDelivery(extrasType),
    runsBat,
    extrasType,
    extrasRuns,
    totalRuns: runsBat + extrasRuns,
    isWicket: false,
    wicketType: null,
    batter: 'A. Sharma',
    bowler: 'R. Patel',
    battingTeam: 'Mumbai Mavericks',
    bowlingTeam: 'Bengaluru Blasters',
    commentary: null,
    createdAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('cricket scorecard helpers', () => {
  it('formats overs from legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(13), '2.1');
    assert.equal(formatOvers(30), '5.0');
  });

  it('computes run rate accurately', () => {
    assert.equal(computeRunRate(0, 0), 0);
    assert.equal(computeRunRate(12, 6), 12);
    assert.equal(computeRunRate(10, 4), 15);
    assert.equal(computeRunRate(7, 6), 7);
  });

  it('classifies legal deliveries properly', () => {
    assert.equal(isLegalDelivery(null), true);
    assert.equal(isLegalDelivery('bye'), true);
    assert.equal(isLegalDelivery('legbye'), true);
    assert.equal(isLegalDelivery('wide'), false);
    assert.equal(isLegalDelivery('noball'), false);
  });
});

describe('computeInningsScorecard', () => {
  it('excludes wides and no-balls from overs and charges bowler correctly', () => {
    const balls: BallRecord[] = [
      makeBall({ seq: 1, over: 1, ballInOver: 1, runsBat: 4 }),
      makeBall({ seq: 2, over: 1, ballInOver: 1, extrasType: 'wide', extrasRuns: 1 }),
      makeBall({ seq: 3, over: 1, ballInOver: 1, extrasType: 'noball', extrasRuns: 1, runsBat: 2 }),
      makeBall({ seq: 4, over: 1, ballInOver: 2, extrasType: 'legbye', extrasRuns: 2 }),
      makeBall({ seq: 5, over: 1, ballInOver: 3, runsBat: 0, isWicket: true, wicketType: 'bowled' }),
      makeBall({ seq: 6, over: 1, ballInOver: 4, runsBat: 0, isWicket: true, wicketType: 'run out', batter: 'V. Kohli' }),
      makeBall({ seq: 7, over: 1, ballInOver: 5, runsBat: 6, batter: 'V. Kohli' }),
      makeBall({ seq: 8, over: 1, ballInOver: 6, runsBat: 1, batter: 'V. Kohli' }),
    ];

    const sc = computeInningsScorecard(1, balls, 5);
    assert.equal(sc.runs, 17);
    assert.equal(sc.wickets, 2);
    assert.equal(sc.legalBalls, 6);
    assert.equal(sc.overs, '1.0');
    assert.equal(sc.completedOvers, 1);
    assert.equal(sc.runRate, 17);
    assert.equal(sc.extras.total, 4);
    assert.equal(sc.extras.wides, 1);
    assert.equal(sc.extras.noBalls, 1);
    assert.equal(sc.extras.legByes, 2);
    assert.equal(sc.overTotals[1], 17);
    assert.equal(sc.isComplete, false);

    // Batter A. Sharma: 4 (legal) + 2 (noball counts as ball faced) + 0 (legbye) + 0 (bowled) = 6 runs, 4 balls
    const sharma = sc.batters.find((b) => b.name === 'A. Sharma');
    assert.ok(sharma);
    assert.equal(sharma.runs, 6);
    assert.equal(sharma.balls, 4);
    assert.equal(sharma.fours, 1);
    assert.equal(sharma.out, true);
    assert.equal(sharma.strikeRate, 150);

    // Bowler R. Patel: charged 15 runs (2 leg-byes excluded), 1 wicket (run out excluded)
    const patel = sc.bowlers.find((b) => b.name === 'R. Patel');
    assert.ok(patel);
    assert.equal(patel.legalBalls, 6);
    assert.equal(patel.overs, '1.0');
    assert.equal(patel.runsConceded, 15);
    assert.equal(patel.wickets, 1);
    assert.equal(patel.wides, 1);
    assert.equal(patel.noBalls, 1);
    assert.equal(patel.economy, 15);
  });
});

describe('computeMatchScorecard', () => {
  it('isolates cycles even when seq keeps increasing monotonically', () => {
    const balls: BallRecord[] = [
      // Cycle 1 ball (seq 1..6)
      makeBall({ seq: 1, cycle: 1, innings: 1, over: 1, ballInOver: 1, runsBat: 6 }),
      makeBall({ seq: 2, cycle: 1, innings: 1, over: 1, ballInOver: 2, runsBat: 4 }),
      // Cycle 2 ball (seq continues monotonically at 7!)
      makeBall({ seq: 7, cycle: 2, innings: 1, over: 1, ballInOver: 1, runsBat: 1 }),
    ];

    const sc = computeMatchScorecard({
      matchId: 'demo',
      cycle: 2,
      oversPerInnings: 1,
      balls,
    });

    assert.equal(sc.innings.length, 1);
    assert.equal(sc.innings[0]?.runs, 1);
    assert.equal(sc.innings[0]?.overs, '0.1');
    assert.equal(sc.lastSeq, 7);
  });

  it('calculates target, chase completion, and result accurately', () => {
    const balls: BallRecord[] = [
      ...Array.from({ length: 6 }, (_, i) =>
        makeBall({
          seq: i + 1,
          innings: 1,
          over: 1,
          ballInOver: i + 1,
          runsBat: 2,
        }),
      ),
      makeBall({
        seq: 7,
        innings: 2,
        over: 1,
        ballInOver: 1,
        runsBat: 6,
        battingTeam: 'Bengaluru Blasters',
        bowlingTeam: 'Mumbai Mavericks',
      }),
      makeBall({
        seq: 8,
        innings: 2,
        over: 1,
        ballInOver: 2,
        runsBat: 6,
        battingTeam: 'Bengaluru Blasters',
        bowlingTeam: 'Mumbai Mavericks',
      }),
      makeBall({
        seq: 9,
        innings: 2,
        over: 1,
        ballInOver: 3,
        runsBat: 1,
        battingTeam: 'Bengaluru Blasters',
        bowlingTeam: 'Mumbai Mavericks',
      }),
    ];

    const sc = computeMatchScorecard({
      matchId: 'demo',
      cycle: 1,
      oversPerInnings: 1,
      balls,
    });

    assert.equal(sc.target, 13);
    assert.equal(sc.requiredRuns, 0);
    assert.equal(sc.requiredRunRate, 0);
    assert.equal(sc.currentInnings, 2);
    assert.equal(sc.resultText, 'Bengaluru Blasters won by 10 wickets');
  });
});
