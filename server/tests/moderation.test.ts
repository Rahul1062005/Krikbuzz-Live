import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkLocalModeration, moderateChatMessage } from '../src/ai/moderation.js';

describe('chat moderation', () => {
  it('blocks profanity, threats, and leetspeak locally', () => {
    assert.equal(checkLocalModeration('what a fucking joke').abusive, true);
    assert.equal(checkLocalModeration('f*ck this umpire').abusive, true);
    assert.equal(checkLocalModeration('go die loser').abusive, true);
  });

  it('allows normal cricket banter', () => {
    assert.equal(checkLocalModeration('What a massive six by Rohit!').abusive, false);
    assert.equal(checkLocalModeration('Come on Mumbai, defend 12 runs!').abusive, false);
    assert.equal(checkLocalModeration('Tough over for the bowler').abusive, false);
  });

  it('uses LLM moderation for nuanced abuse and parses JSON safely', async () => {
    const blocked = await moderateChatMessage('you belong in the gutter', {
      generateText: async () => ({
        text: '{"abusive": true, "reason": "Harassment targeting another user"}',
      }),
    });
    assert.equal(blocked.abusive, true);
    assert.equal(blocked.source, 'llm');

    const allowed = await moderateChatMessage('Close game, loving this match!', {
      generateText: async () => ({
        text: '{"abusive": false, "reason": ""}',
      }),
    });
    assert.equal(allowed.abusive, false);
    assert.equal(allowed.source, 'llm');

    // Fails open safely on malformed LLM output for clean local messages
    const fallback = await moderateChatMessage('Great bowling!', {
      generateText: async () => ({ text: 'not valid json' }),
    });
    assert.equal(fallback.abusive, false);
  });
});
