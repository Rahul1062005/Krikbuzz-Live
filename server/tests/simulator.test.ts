import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateNextDelivery, pickBatterAndBowler } from '../src/simulator/engine.js';
import type { BallRecord } from '../src/types.js';

function ball(overrides: Partial<BallRecord>): BallRecord {
  return {
    seq: 1,
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    legalBall: true,
    runsBat: 0,
    extrasType: null,
    extrasRuns: 0,
    totalRuns: 0,
    isWicket: false,
    wicketType: null,
    batter: 'R. Sharma',
    bowler: 'K. Sharma',
    battingTeam: 'Mumbai Mavericks',
    bowlingTeam: 'Bengaluru Blasters',
    commentary: null,
    createdAt: '2026-12-25T00:00:00.000Z',
    ...overrides,
  };
}

describe('demo simulator engine', () => {
  it('rotates strike on odd runs and brings next batter on wicket', () => {
    const initial = pickBatterAndBowler('Mumbai Mavericks', 'Bengaluru Blasters', []);
    assert.equal(initial.batter, 'R. Sharma');

    const afterOne = pickBatterAndBowler('Mumbai Mavericks', 'Bengaluru Blasters', [
      ball({ seq: 1, runsBat: 1, totalRuns: 1 }),
    ]);
    assert.equal(afterOne.batter, 'I. Kishan');

    const afterWicket = pickBatterAndBowler('Mumbai Mavericks', 'Bengaluru Blasters', [
      ball({ seq: 1, runsBat: 1, totalRuns: 1 }),
      ball({ seq: 2, isWicket: true, wicketType: 'caught' }),
    ]);
    assert.equal(afterWicket.batter, 'S. Yadav');
  });

  it('changes bowler after 6 legal balls', () => {
    const over1 = pickBatterAndBowler('Mumbai Mavericks', 'Bengaluru Blasters', []);
    const sixBalls = Array.from({ length: 6 }, (_, i) =>
      ball({ seq: i + 1, over: 1, ballInOver: i + 1, legalBall: true }),
    );
    const over2 = pickBatterAndBowler('Mumbai Mavericks', 'Bengaluru Blasters', sixBalls);
    assert.notEqual(over1.bowler, over2.bowler);
  });

  it('generates valid deliveries across rng range', () => {
    for (const value of [0.01, 0.07, 0.1, 0.15, 0.3, 0.55, 0.75, 0.85, 0.95]) {
      const delivery = generateNextDelivery({
        battingTeam: 'Mumbai Mavericks',
        bowlingTeam: 'Bengaluru Blasters',
        inningsBalls: [],
        rng: () => value,
      });
      assert.ok(delivery.batter.length > 0);
      assert.ok(delivery.bowler.length > 0);
      assert.ok(delivery.runsBat >= 0 && delivery.runsBat <= 6);
    }
  });
});
