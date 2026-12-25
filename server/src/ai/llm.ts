import { config } from '../config.js';
import type { BallRecord, InningsScorecard, MatchRecord, MatchScorecard } from '../types.js';

export interface LlmProviderConfig {
  name: 'gemini' | 'groq' | 'openrouter';
  apiKey: string;
  model: string;
}

export interface LlmClientOptions {
  providers?: LlmProviderConfig[];
  timeoutMs?: number;
  cooldownMs?: number;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

export interface CommentaryResult {
  text: string;
  provider: 'gemini' | 'groq' | 'openrouter' | 'fallback';
}

export interface SummaryResult {
  summary: string;
  highlights: string[];
  provider: 'gemini' | 'groq' | 'openrouter' | 'fallback';
}

export function buildGroundedBallCommentary(ball: BallRecord, scorecard: MatchScorecard): string {
  const inningsCard = scorecard.innings.find((i) => i.innings === ball.innings);
  const scoreTag = inningsCard ? `${inningsCard.runs}/${inningsCard.wickets} (${inningsCard.overs})` : '';

  if (ball.isWicket) {
    const how = ball.wicketType ? ball.wicketType : 'out';
    return `WICKET! ${ball.batter} is ${how} off ${ball.bowler}! Huge moment for ${ball.bowlingTeam}. ${scoreTag}`.trim();
  }
  if (ball.extrasType === 'wide') {
    return `Wide ball from ${ball.bowler}, drifts down leg for ${ball.extrasRuns} extra${ball.extrasRuns === 1 ? '' : 's'}. ${scoreTag}`.trim();
  }
  if (ball.extrasType === 'noball') {
    const batNote = ball.runsBat > 0 ? ` and ${ball.batter} adds ${ball.runsBat} off the bat` : '';
    return `No-ball! ${ball.bowler} oversteps${batNote}. Free hit pressure builds. ${scoreTag}`.trim();
  }
  if (ball.extrasType === 'bye' || ball.extrasType === 'legbye') {
    const label = ball.extrasType === 'bye' ? 'Bye' : 'Leg-bye';
    return `${label}: ${ball.extrasRuns} run${ball.extrasRuns === 1 ? '' : 's'} taken by ${ball.batter} off ${ball.bowler}. ${scoreTag}`.trim();
  }
  if (ball.runsBat === 6) {
    return `SIX! ${ball.batter} launches ${ball.bowler} deep into the stands! Clean strike. ${scoreTag}`.trim();
  }
  if (ball.runsBat === 4) {
    return `FOUR! Cracked away by ${ball.batter} off ${ball.bowler} — races to the boundary. ${scoreTag}`.trim();
  }
  if (ball.runsBat === 0) {
    return `Dot ball. Tight line from ${ball.bowler} to ${ball.batter}, no run offered. ${scoreTag}`.trim();
  }
  return `${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'} taken by ${ball.batter} off ${ball.bowler}, keeping the scoreboard ticking. ${scoreTag}`.trim();
}

export function buildGroundedInningsSummary(
  inningsCard: InningsScorecard,
  match: MatchRecord,
): { summary: string; highlights: string[] } {
  const topBatter = [...inningsCard.batters].sort((a, b) => b.runs - a.runs)[0];
  const topBowler = [...inningsCard.bowlers].sort(
    (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded,
  )[0];

  const highlights: string[] = [
    `${inningsCard.battingTeam} posted ${inningsCard.runs}/${inningsCard.wickets} in ${inningsCard.overs} overs (RR ${inningsCard.runRate.toFixed(2)}).`,
  ];
  if (topBatter) {
    highlights.push(
      `Top batter: ${topBatter.name} with ${topBatter.runs} off ${topBatter.balls} balls (SR ${topBatter.strikeRate.toFixed(1)}).`,
    );
  }
  if (topBowler) {
    highlights.push(
      `Best bowler: ${topBowler.name} with ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.overs} overs (Econ ${topBowler.economy.toFixed(2)}).`,
    );
  }

  const chaseClause =
    inningsCard.innings === 1
      ? ` ${inningsCard.bowlingTeam} need ${inningsCard.runs + 1} to win in ${match.oversPerInnings} overs.`
      : '';
  const summary =
    `${inningsCard.battingTeam} finished innings ${inningsCard.innings} on ${inningsCard.runs}/${inningsCard.wickets} ` +
    `(${inningsCard.overs} ov, extras: ${inningsCard.extras.total}).` +
    (topBatter ? ` ${topBatter.name} led the batting with ${topBatter.runs}.` : '') +
    (topBowler ? ` ${topBowler.name} topped the bowling with ${topBowler.wickets} wicket${topBowler.wickets === 1 ? '' : 's'}.` : '') +
    chaseClause;

  return { summary, highlights };
}

export class LlmService {
  private readonly providers: LlmProviderConfig[];
  private readonly timeoutMs: number;
  private readonly cooldownMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;
  private readonly cooldownUntil = new Map<string, number>();

  constructor(options: LlmClientOptions = {}) {
    this.providers =
      options.providers ??
      [
        { name: 'gemini', apiKey: config.GEMINI_API_KEY, model: config.GEMINI_MODEL },
        { name: 'groq', apiKey: config.GROQ_API_KEY, model: config.GROQ_MODEL },
        { name: 'openrouter', apiKey: config.OPENROUTER_API_KEY, model: config.OPENROUTER_MODEL },
      ];
    this.timeoutMs = options.timeoutMs ?? config.LLM_TIMEOUT_MS;
    this.cooldownMs = options.cooldownMs ?? config.LLM_COOLDOWN_MS;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowFn = options.nowFn ?? Date.now;
  }

  private async callProvider(provider: LlmProviderConfig, prompt: string): Promise<string | null> {
    if (!provider.apiKey.trim()) return null;

    const now = this.nowFn();
    const blockedUntil = this.cooldownUntil.get(provider.name) ?? 0;
    if (now < blockedUntil) return null;

    try {
      let response: Response;
      if (provider.name === 'gemini') {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(provider.model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`;
        response = await this.fetchFn(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: 160, temperature: 0.7 },
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } else {
        const endpoint =
          provider.name === 'groq'
            ? 'https://api.groq.com/openai/v1/chat/completions'
            : 'https://openrouter.ai/api/v1/chat/completions';
        response = await this.fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provider.apiKey}`,
          },
          body: JSON.stringify({
            model: provider.model,
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 160,
            temperature: 0.7,
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }

      if (!response.ok) {
        if (response.status === 429 || response.status >= 500) {
          this.cooldownUntil.set(provider.name, now + this.cooldownMs);
        }
        return null;
      }

      const data = (await response.json()) as Record<string, unknown>;
      if (provider.name === 'gemini') {
        const candidates = data.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
        const text = candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        return text || null;
      }

      const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
      const text = choices?.[0]?.message?.content?.trim();
      return text || null;
    } catch {
      this.cooldownUntil.set(provider.name, now + this.cooldownMs);
      return null;
    }
  }

  async generateText(prompt: string): Promise<{ text: string; provider: 'gemini' | 'groq' | 'openrouter' } | null> {
    for (const provider of this.providers) {
      if (!provider.apiKey.trim()) continue;
      const text = await this.callProvider(provider, prompt);
      if (text) {
        return { text, provider: provider.name };
      }
    }
    return null;
  }

  async generateBallCommentary(ball: BallRecord, scorecard: MatchScorecard): Promise<CommentaryResult> {
    const inningsCard = scorecard.innings.find((i) => i.innings === ball.innings);
    const hasConfiguredProvider = this.providers.some((p) => p.apiKey.trim().length > 0);
    if (hasConfiguredProvider) {
      const prompt = [
        'Write ONE crisp sentence (max 24 words) of live cricket ball-by-ball commentary.',
        'Stick strictly to the facts below and do not invent player history.',
        `Match score: ${inningsCard ? `${inningsCard.battingTeam} ${inningsCard.runs}/${inningsCard.wickets} (${inningsCard.overs} ov)` : 'N/A'}`,
        `Delivery: over ${ball.over}.${ball.ballInOver}, ${ball.bowler} to ${ball.batter}, bat runs=${ball.runsBat}, extras=${ball.extrasType ?? 'none'} (${ball.extrasRuns}), wicket=${ball.isWicket ? ball.wicketType ?? 'out' : 'no'}.`,
      ].join('\n');

      const result = await this.generateText(prompt);
      if (result) {
        return { text: result.text, provider: result.provider };
      }
    }

    return {
      text: buildGroundedBallCommentary(ball, scorecard),
      provider: 'fallback',
    };
  }

  async generateInningsSummary(
    inningsCard: InningsScorecard,
    match: MatchRecord,
  ): Promise<SummaryResult> {
    const grounded = buildGroundedInningsSummary(inningsCard, match);
    const hasConfiguredProvider = this.providers.some((p) => p.apiKey.trim().length > 0);

    if (hasConfiguredProvider) {
      const prompt = [
        'Summarize this cricket innings in 2 short sentences using ONLY the exact stats below.',
        `Team: ${inningsCard.battingTeam} vs ${inningsCard.bowlingTeam}`,
        `Score: ${inningsCard.runs}/${inningsCard.wickets} in ${inningsCard.overs} overs (RR ${inningsCard.runRate.toFixed(2)}, extras ${inningsCard.extras.total})`,
        `Highlights: ${grounded.highlights.join(' | ')}`,
      ].join('\n');

      const result = await this.generateText(prompt);
      if (result) {
        return {
          summary: result.text,
          highlights: grounded.highlights,
          provider: result.provider,
        };
      }
    }

    return {
      summary: grounded.summary,
      highlights: grounded.highlights,
      provider: 'fallback',
    };
  }
}

export const llmService = new LlmService();
