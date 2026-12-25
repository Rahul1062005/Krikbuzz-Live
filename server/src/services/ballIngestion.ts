import { buildGroundedBallCommentary, llmService } from '../ai/llm.js';
import {
  getLeaderboard,
  ingestBallTransactional,
  updateBallCommentary,
  upsertInningsSummary,
  type IngestBallInput,
  type IngestBallResult,
} from '../db/repositories.js';
import { realtimeBus } from '../realtime/bus.js';
import { webPushService } from './webPush.js';

/**
 * Shared delivery ingestion pipeline used by:
 * - DemoSimulator (always-live loop)
 * - POST /api/matches/:id/simulate (admin-only contract route)
 * - POST /api/admin/matches/:id/balls (admin scoring console)
 *
 * Guarantees the live ball event is persisted and broadcast immediately
 * before any async LLM commentary call runs.
 */
export async function ingestAndBroadcastBall(
  matchId: string,
  input: IngestBallInput,
): Promise<IngestBallResult & { enrichedBall: IngestBallResult['ball'] }> {
  const result = await ingestBallTransactional(matchId, input);

  const initialCommentary =
    input.commentary?.trim() ||
    buildGroundedBallCommentary(result.ball, result.scorecard);
  await updateBallCommentary(result.match.id, result.ball.seq, initialCommentary);

  const enrichedBall = { ...result.ball, commentary: initialCommentary };

  // Broadcast immediately so every connected fan receives the ball within < 1s.
  await realtimeBus.publish({
    type: 'ball',
    matchId: result.match.id,
    seq: result.ball.seq,
    ball: enrichedBall,
    scorecard: result.scorecard,
    match: result.match,
  });

  // Bonus: Web Push notification on wickets (async, non-blocking).
  if (result.ball.isWicket) {
    void webPushService.notifyWicket(result.match, enrichedBall, result.scorecard).catch(() => {});
  }

  // Trigger one line of AI commentary asynchronously for every delivery (never blocking feed).
  if (!input.commentary?.trim()) {
    void llmService
      .generateBallCommentary(enrichedBall, result.scorecard)
      .then(async (aiRes) => {
        if (aiRes.provider !== 'fallback' && aiRes.text) {
          await updateBallCommentary(result.match.id, result.ball.seq, aiRes.text);
          await realtimeBus.publish({
            type: 'commentary_updated',
            matchId: result.match.id,
            seq: result.ball.seq,
            commentary: aiRes.text,
          });
        }
      })
      .catch(() => {});
  }

  // Score event + live leaderboard push when an over finishes.
  if (result.overCompleted !== null) {
    const inningsCard = result.scorecard.innings.find((i) => i.innings === result.ball.innings);
    const leaderboard = await getLeaderboard(result.match.id, 20).catch(() => []);
    await realtimeBus.publish({
      type: 'over_scored',
      matchId: result.match.id,
      cycle: result.match.cycle,
      innings: result.ball.innings,
      over: result.overCompleted,
      actualRuns: inningsCard?.overTotals[result.overCompleted] ?? 0,
      predictions: result.scoredPredictions,
      leaderboard,
    });
  }

  // G2: AI innings summary with 3 highlights when an innings ends (async, non-blocking).
  if (result.inningsCompleted !== null) {
    const completedCard = result.scorecard.innings.find(
      (i) => i.innings === result.inningsCompleted,
    );
    if (completedCard) {
      void llmService
        .generateInningsSummary(completedCard, result.match)
        .then(async (generated) => {
          const summary = await upsertInningsSummary({
            matchId: result.match.id,
            cycle: result.match.cycle,
            innings: result.inningsCompleted!,
            summary: generated.summary,
            highlights: generated.highlights,
            stats: {
              runs: completedCard.runs,
              wickets: completedCard.wickets,
              overs: completedCard.overs,
              runRate: completedCard.runRate,
              provider: generated.provider,
            },
          });
          await realtimeBus.publish({
            type: 'innings_summary',
            matchId: result.match.id,
            summary,
          });
        })
        .catch((err) => {
          console.warn('[ingest] Failed to generate innings summary:', err);
        });
    }
  }

  return {
    ...result,
    enrichedBall,
  };
}
