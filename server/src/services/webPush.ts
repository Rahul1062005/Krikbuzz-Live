import { sendNotification, setVapidDetails } from 'web-push';
import { config } from '../config.js';
import {
  deletePushSubscription,
  getAllPushSubscriptions,
} from '../db/repositories.js';
import type { BallRecord, MatchRecord, MatchScorecard } from '../types.js';

export class WebPushService {
  private readonly enabled: boolean;

  constructor() {
    this.enabled = Boolean(config.VAPID_PUBLIC_KEY.trim() && config.VAPID_PRIVATE_KEY.trim());
    if (this.enabled) {
      setVapidDetails(
        config.VAPID_SUBJECT,
        config.VAPID_PUBLIC_KEY,
        config.VAPID_PRIVATE_KEY,
      );
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getPublicKey(): string | null {
    return this.enabled ? config.VAPID_PUBLIC_KEY : null;
  }

  async notifyWicket(
    match: MatchRecord,
    ball: BallRecord,
    scorecard: MatchScorecard,
  ): Promise<void> {
    if (!this.enabled || !ball.isWicket) return;

    const inningsCard = scorecard.innings.find((i) => i.innings === ball.innings);
    const scoreLine = inningsCard
      ? `${inningsCard.battingTeam} ${inningsCard.runs}/${inningsCard.wickets} (${inningsCard.overs} ov)`
      : match.title;

    const payload = JSON.stringify({
      title: `WICKET! ${ball.batter} is out`,
      body: `${ball.wicketType ?? 'Out'} off ${ball.bowler} — ${scoreLine}`,
      matchId: match.id,
      seq: ball.seq,
      url: `/?matchId=${encodeURIComponent(match.id)}`,
    });

    const subs = await getAllPushSubscriptions().catch(() => []);
    if (subs.length === 0) return;

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            payload,
            { TTL: 60 },
          );
        } catch (err: unknown) {
          const statusCode =
            typeof err === 'object' && err !== null && 'statusCode' in err
              ? Number((err as { statusCode: unknown }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            await deletePushSubscription(sub.endpoint).catch(() => {});
          }
        }
      }),
    );
  }
}

export const webPushService = new WebPushService();
