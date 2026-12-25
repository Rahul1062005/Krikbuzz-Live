import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  answerMatchQuestion,
  buildDeterministicAnswer,
  buildMatchFacts,
  isOutOfScopeQuestion,
} from '../src/ai/matchQa.js';
import { computeMatchScorecard, isLegalDelivery } from '../src/cricket/scorecard.js';
import type { BallRecord, MatchRecord } from '../src/types.js';

const match: MatchRecord = {
  id: 'demo',
  title: 'Mumbai Mavericks vs Bengaluru Blasters',
  teamA: 'Mumbai Mavericks',
  teamB: 'Bengaluru Blasters',
  oversPerInnings: 2,
  status: 'live',
  cycle: 1,
  currentInnings: 1,
  battingTeam: 'Mumbai Mavericks',
  bowlingTeam: 'Bengaluru Blasters',
  lastSeq: 6,
  createdAt: '2026-12-25T00:00:00.000Z',
  updatedAt: '2026-12-25T00:00:00.000Z',
};

function ball(overrides: Partial<BallRecord>): BallRecord {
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
    createdAt: '2026-12-25T00:00:00.000Z',
    ...overrides,
  };
}

const balls: BallRecord[] = [
  ball({ seq: 1, ballInOver: 1, runsBat: 6, batter: 'R. Sharma' }),
  ball({ seq: 2, ballInOver: 2, runsBat: 4, batter: 'R. Sharma' }),
  ball({ seq: 3, ballInOver: 2, extrasType: 'wide', extrasRuns: 1, batter: 'R. Sharma' }),
  ball({ seq: 4, ballInOver: 3, runsBat: 0, isWicket: true, wicketType: 'bowled', batter: 'R. Sharma' }),
  ball({ seq: 5, ballInOver: 4, runsBat: 2, batter: 'S. Yadav' }),
  ball({ seq: 6, ballInOver: 5, runsBat: 1, batter: 'S. Yadav' }),
];

const scorecard = computeMatchScorecard({
  matchId: 'demo',
  cycle: 1,
  oversPerInnings: 2,
  balls,
});

describe('Ask the Match grounded Q&A', () => {
  it('detects out-of-scope questions reliably', () => {
    assert.equal(isOutOfScopeQuestion('What is the weather at the stadium?'), true);
    assert.equal(isOutOfScopeQuestion('Who will win this match?'), true);
    assert.equal(isOutOfScopeQuestion('What is R. Sharma salary?'), true);
    assert.equal(isOutOfScopeQuestion('Who is the top scorer?'), false);
  });

  it('answers core match questions strictly from stored stats', () => {
    const facts = buildMatchFacts(match, scorecard, balls);

    assert.match(buildDeterministicAnswer('Who is the top scorer?', facts), /R\. Sharma.*10 runs/i);
    assert.match(buildDeterministicAnswer('Who has the most wickets?', facts), /R\. Patel.*1 wicket/i);
    assert.match(buildDeterministicAnswer('How many extras?', facts), /1 extra|wides: 1/i);
    assert.match(buildDeterministicAnswer('What was the last ball?', facts), /seq 6.*S\. Yadav.*1 run/i);
    assert.match(buildDeterministicAnswer('How is Yadav batting?', facts), /S\. Yadav.*3 runs/i);
    assert.match(buildDeterministicAnswer('What is the run rate?', facts), /run rate/i);
  });

  it('refuses unanswerable questions without calling the LLM', async () => {
    let llmCalled = false;
    const res = await answerMatchQuestion({
      question: 'What is the weather forecast tomorrow?',
      match,
      scorecard,
      balls,
      generateText: async () => {
        llmCalled = true;
        return { text: 'Sunny', provider: 'gemini' };
      },
    });
    assert.equal(llmCalled, false);
    assert.equal(res.provider, 'refusal');
    assert.match(res.answer, /not available in the match data/i);
  });
});
