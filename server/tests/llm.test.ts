import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildGroundedBallCommentary,
  buildGroundedInningsSummary,
  LlmService,
} from '../src/ai/llm.js';
import { computeMatchScorecard } from '../src/cricket/scorecard.js';
import type { BallRecord, MatchRecord } from '../src/types.js';

const sampleBall: BallRecord = {
  seq: 1,
  matchId: 'demo',
  cycle: 1,
  innings: 1,
  over: 1,
  ballInOver: 1,
  legalBall: true,
  runsBat: 6,
  extrasType: null,
  extrasRuns: 0,
  totalRuns: 6,
  isWicket: false,
  wicketType: null,
  batter: 'R. Sharma',
  bowler: 'M. Siraj',
  battingTeam: 'Mumbai Mavericks',
  bowlingTeam: 'Bengaluru Blasters',
  commentary: null,
  createdAt: '2026-12-25T00:00:00.000Z',
};

const sampleScorecard = computeMatchScorecard({
  matchId: 'demo',
  cycle: 1,
  oversPerInnings: 5,
  balls: [sampleBall],
});

const sampleMatch: MatchRecord = {
  id: 'demo',
  title: 'Mumbai Mavericks vs Bengaluru Blasters',
  teamA: 'Mumbai Mavericks',
  teamB: 'Bengaluru Blasters',
  oversPerInnings: 5,
  status: 'live',
  cycle: 1,
  currentInnings: 1,
  battingTeam: 'Mumbai Mavericks',
  bowlingTeam: 'Bengaluru Blasters',
  lastSeq: 1,
  createdAt: '2026-12-25T00:00:00.000Z',
  updatedAt: '2026-12-25T00:00:00.000Z',
};

describe('LlmService fallback chain', () => {
  it('returns grounded commentary when no keys are configured', async () => {
    const llm = new LlmService({ providers: [] });
    const res = await llm.generateBallCommentary(sampleBall, sampleScorecard);
    assert.equal(res.provider, 'fallback');
    assert.match(res.text, /SIX!/);
    assert.match(res.text, /R\. Sharma/);
  });

  it('cools down rate-limited Gemini and falls back to Groq', async () => {
    const calls: string[] = [];
    let now = 1_000;

    const llm = new LlmService({
      providers: [
        { name: 'gemini', apiKey: 'gem-key', model: 'gemini-test' },
        { name: 'groq', apiKey: 'groq-key', model: 'groq-test' },
      ],
      cooldownMs: 60_000,
      nowFn: () => now,
      fetchFn: async (input) => {
        const url = String(input);
        calls.push(url);
        if (url.includes('generativelanguage')) {
          return new Response('rate limited', { status: 429 });
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'Massive six over deep midwicket!' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const first = await llm.generateBallCommentary(sampleBall, sampleScorecard);
    assert.equal(first.provider, 'groq');
    assert.equal(first.text, 'Massive six over deep midwicket!');
    assert.equal(calls.length, 2);

    // Next call within cooldown should skip Gemini completely.
    now += 5_000;
    const second = await llm.generateBallCommentary(sampleBall, sampleScorecard);
    assert.equal(second.provider, 'groq');
    assert.equal(calls.length, 3);
    assert.ok(calls[2]!.includes('groq.com'));
  });

  it('builds grounded innings summary highlights', () => {
    const grounded = buildGroundedInningsSummary(sampleScorecard.innings[0]!, sampleMatch);
    assert.match(grounded.summary, /6\/0/);
    assert.equal(grounded.highlights.length, 3);
    assert.match(grounded.highlights[1]!, /R\. Sharma/);
    assert.match(buildGroundedBallCommentary(sampleBall, sampleScorecard), /6\/0/);
  });
});
