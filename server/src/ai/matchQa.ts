import type { BallRecord, BatterStats, BowlerStats, MatchRecord, MatchScorecard } from '../types.js';
import { llmService } from './llm.js';

export interface MatchFacts {
  matchId: string;
  title: string;
  teams: [string, string];
  status: string;
  oversPerInnings: number;
  currentInnings: 1 | 2;
  target: number | null;
  requiredRuns: number | null;
  requiredRunRate: number | null;
  resultText: string | null;
  totalBallsRecorded: number;
  innings: Array<{
    innings: 1 | 2;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    extras: { total: number; wides: number; noBalls: number; byes: number; legByes: number };
    overTotals: Record<number, number>;
    batters: BatterStats[];
    bowlers: BowlerStats[];
  }>;
  topScorer: (BatterStats & { team: string; innings: 1 | 2 }) | null;
  topWicketTaker: (BowlerStats & { team: string; innings: 1 | 2 }) | null;
  bestEconomy: (BowlerStats & { team: string; innings: 1 | 2 }) | null;
  mostSixes: (BatterStats & { team: string; innings: 1 | 2 }) | null;
  mostFours: (BatterStats & { team: string; innings: 1 | 2 }) | null;
  highestOver: { innings: 1 | 2; over: number; runs: number } | null;
  lastBall: {
    seq: number;
    innings: 1 | 2;
    over: number;
    ballInOver: number;
    batter: string;
    bowler: string;
    runsBat: number;
    extrasType: string | null;
    extrasRuns: number;
    totalRuns: number;
    isWicket: boolean;
    wicketType: string | null;
  } | null;
}

const REFUSAL_MESSAGE =
  "I can only answer questions using this match's stored ball-by-ball data, and that information is not available in the match data.";

const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(weather|rain|temperature|humidity|forecast|climate|wind)\b/i,
  /\b(stadium|venue|city|country|ground|pitch report|crowd|attendance|capacity)\b/i,
  /\b(age|birthday|born|height|weight|wife|married|family|salary|net worth|biography|career|odi|test match|world cup|ipl trophy|records|history)\b/i,
  /\b(who will win|predict|prediction|odds|bet|betting|next ball|next over|future|tomorrow|yesterday)\b/i,
  /\b(umpire|referee|coach|owner|captain|toss|commentator|tv channel|stream|ticket)\b/i,
];

export function isOutOfScopeQuestion(question: string): boolean {
  return OUT_OF_SCOPE_PATTERNS.some((re) => re.test(question));
}

export function buildMatchFacts(
  match: MatchRecord,
  scorecard: MatchScorecard,
  balls: BallRecord[],
): MatchFacts {
  const allBatters: Array<BatterStats & { team: string; innings: 1 | 2 }> = [];
  const allBowlers: Array<BowlerStats & { team: string; innings: 1 | 2 }> = [];
  let highestOver: { innings: 1 | 2; over: number; runs: number } | null = null;

  for (const inn of scorecard.innings) {
    for (const b of inn.batters) {
      allBatters.push({ ...b, team: inn.battingTeam, innings: inn.innings });
    }
    for (const bw of inn.bowlers) {
      allBowlers.push({ ...bw, team: inn.bowlingTeam, innings: inn.innings });
    }
    for (const [overStr, runs] of Object.entries(inn.overTotals)) {
      const over = Number(overStr);
      if (!highestOver || runs > highestOver.runs) {
        highestOver = { innings: inn.innings, over, runs };
      }
    }
  }

  const topScorer =
    [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
  const topWicketTaker =
    [...allBowlers].sort(
      (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded,
    )[0] ?? null;
  const bestEconomy =
    [...allBowlers]
      .filter((b) => b.legalBalls >= 1)
      .sort((a, b) => a.economy - b.economy || b.wickets - a.wickets)[0] ?? null;
  const mostSixes =
    [...allBatters].sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)[0] ?? null;
  const mostFours =
    [...allBatters].sort((a, b) => b.fours - a.fours || b.runs - a.runs)[0] ?? null;

  const last = scorecard.lastBall ?? balls[balls.length - 1] ?? null;

  return {
    matchId: match.id,
    title: match.title,
    teams: [match.teamA, match.teamB],
    status: match.status,
    oversPerInnings: match.oversPerInnings,
    currentInnings: scorecard.currentInnings,
    target: scorecard.target,
    requiredRuns: scorecard.requiredRuns,
    requiredRunRate: scorecard.requiredRunRate,
    resultText: scorecard.resultText,
    totalBallsRecorded: balls.length,
    innings: scorecard.innings.map((i) => ({
      innings: i.innings,
      battingTeam: i.battingTeam,
      bowlingTeam: i.bowlingTeam,
      runs: i.runs,
      wickets: i.wickets,
      overs: i.overs,
      runRate: i.runRate,
      extras: i.extras,
      overTotals: i.overTotals,
      batters: i.batters,
      bowlers: i.bowlers,
    })),
    topScorer,
    topWicketTaker,
    bestEconomy,
    mostSixes: mostSixes && mostSixes.sixes > 0 ? mostSixes : null,
    mostFours: mostFours && mostFours.fours > 0 ? mostFours : null,
    highestOver,
    lastBall: last
      ? {
          seq: last.seq,
          innings: last.innings,
          over: last.over,
          ballInOver: last.ballInOver,
          batter: last.batter,
          bowler: last.bowler,
          runsBat: last.runsBat,
          extrasType: last.extrasType,
          extrasRuns: last.extrasRuns,
          totalRuns: last.totalRuns,
          isWicket: last.isWicket,
          wicketType: last.wicketType,
        }
      : null,
  };
}

export function buildDeterministicAnswer(question: string, facts: MatchFacts): string {
  if (isOutOfScopeQuestion(question)) {
    return REFUSAL_MESSAGE;
  }

  if (facts.innings.length === 0) {
    return 'No balls have been bowled in the current cycle yet, so there are no match statistics to report.';
  }

  const q = question.toLowerCase();
  const currentInn =
    facts.innings.find((i) => i.innings === facts.currentInnings) ??
    facts.innings[facts.innings.length - 1]!;

  if (/(top scorer|highest scorer|most runs|leading scorer|best batter|orange cap)/.test(q)) {
    if (!facts.topScorer) return REFUSAL_MESSAGE;
    const t = facts.topScorer;
    return `${t.name} (${t.team}) is the top scorer with ${t.runs} run${t.runs === 1 ? '' : 's'} off ${t.balls} ball${t.balls === 1 ? '' : 's'} (${t.fours} four${t.fours === 1 ? '' : 's'}, ${t.sixes} six${t.sixes === 1 ? '' : 'es'}, SR ${t.strikeRate.toFixed(1)}).`;
  }

  if (/(top wicket|most wickets|leading wicket|best bowler|purple cap)/.test(q)) {
    if (!facts.topWicketTaker) return REFUSAL_MESSAGE;
    const bw = facts.topWicketTaker;
    return `${bw.name} (${bw.team}) leads the bowling with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runsConceded} runs in ${bw.overs} overs (economy ${bw.economy.toFixed(2)}).`;
  }

  if (/(best economy|most economical|lowest economy)/.test(q)) {
    if (!facts.bestEconomy) return REFUSAL_MESSAGE;
    const bw = facts.bestEconomy;
    return `${bw.name} (${bw.team}) has the best economy at ${bw.economy.toFixed(2)} (${bw.wickets}/${bw.runsConceded} in ${bw.overs} overs).`;
  }

  if (/(most sixes|sixes|maximums)/.test(q)) {
    if (!facts.mostSixes) return 'No sixes have been hit in the current match cycle yet.';
    return `${facts.mostSixes.name} (${facts.mostSixes.team}) has hit the most sixes with ${facts.mostSixes.sixes}.`;
  }

  if (/(most fours|boundaries|fours)/.test(q)) {
    if (!facts.mostFours) return 'No fours have been hit in the current match cycle yet.';
    return `${facts.mostFours.name} (${facts.mostFours.team}) has hit the most fours with ${facts.mostFours.fours}.`;
  }

  if (/(highest over|biggest over|most runs in an over|best over)/.test(q)) {
    if (!facts.highestOver) return REFUSAL_MESSAGE;
    return `The highest-scoring over so far is innings ${facts.highestOver.innings}, over ${facts.highestOver.over}, with ${facts.highestOver.runs} runs.`;
  }

  if (/(extra|wide|no-ball|noball|bye|legbye)/.test(q)) {
    const e = currentInn.extras;
    return `${currentInn.battingTeam} have ${e.total} extras in innings ${currentInn.innings} (wides: ${e.wides}, no-balls: ${e.noBalls}, byes: ${e.byes}, leg-byes: ${e.legByes}).`;
  }

  if (/(last ball|latest ball|previous ball|most recent)/.test(q)) {
    if (!facts.lastBall) return REFUSAL_MESSAGE;
    const b = facts.lastBall;
    const event = b.isWicket
      ? `WICKET (${b.wicketType ?? 'out'})`
      : b.extrasType
        ? `${b.extrasRuns} ${b.extrasType}${b.runsBat > 0 ? ` + ${b.runsBat} off bat` : ''}`
        : `${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`;
    return `Last ball (seq ${b.seq}, over ${b.over}.${b.ballInOver}): ${b.bowler} to ${b.batter} — ${event}.`;
  }

  if (/(target|need to win|required|chase|rrr)/.test(q)) {
    if (facts.resultText) return facts.resultText;
    if (facts.target === null) {
      return `No target has been set yet — innings 1 is still in progress (${currentInn.battingTeam} ${currentInn.runs}/${currentInn.wickets} in ${currentInn.overs} overs).`;
    }
    return `${currentInn.battingTeam} need ${facts.requiredRuns ?? 0} more run${facts.requiredRuns === 1 ? '' : 's'} to reach the target of ${facts.target}` +
      (facts.requiredRunRate !== null ? ` (required run rate ${facts.requiredRunRate.toFixed(2)}).` : '.');
  }

  if (/(run rate|rr\b)/.test(q)) {
    return `${currentInn.battingTeam} have a current run rate of ${currentInn.runRate.toFixed(2)} (${currentInn.runs}/${currentInn.wickets} in ${currentInn.overs} overs).`;
  }

  if (/(score|standing|summary|status|who is winning|result|overs)/.test(q)) {
    const parts = facts.innings.map(
      (i) => `${i.battingTeam} ${i.runs}/${i.wickets} (${i.overs} ov, RR ${i.runRate.toFixed(2)})`,
    );
    return facts.resultText ? `${parts.join(' vs ')}. ${facts.resultText}.` : `${parts.join(' | ')}.`;
  }

  // Check if the question names a specific batter or bowler in the stored data.
  for (const inn of facts.innings) {
    for (const b of inn.batters) {
      const surname = b.name.split(/\s+/).pop()?.toLowerCase() ?? '';
      if (q.includes(b.name.toLowerCase()) || (surname.length >= 3 && q.includes(surname))) {
        return `${b.name} (${inn.battingTeam}) has scored ${b.runs} run${b.runs === 1 ? '' : 's'} off ${b.balls} balls (${b.fours}x4, ${b.sixes}x6, SR ${b.strikeRate.toFixed(1)})${b.out ? `, out (${b.dismissal ?? 'out'})` : ', not out'}.`;
      }
    }
    for (const bw of inn.bowlers) {
      const surname = bw.name.split(/\s+/).pop()?.toLowerCase() ?? '';
      if (q.includes(bw.name.toLowerCase()) || (surname.length >= 3 && q.includes(surname))) {
        return `${bw.name} (${inn.bowlingTeam}) has bowled ${bw.overs} overs, conceding ${bw.runsConceded} runs for ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} (economy ${bw.economy.toFixed(2)}).`;
      }
    }
  }

  return REFUSAL_MESSAGE;
}

export async function answerMatchQuestion(params: {
  question: string;
  match: MatchRecord;
  scorecard: MatchScorecard;
  balls: BallRecord[];
  generateText?: (prompt: string) => Promise<{ text: string; provider: 'gemini' | 'groq' | 'openrouter' } | null>;
}): Promise<{ answer: string; provider: 'gemini' | 'groq' | 'openrouter' | 'fallback' | 'refusal' }> {
  const question = params.question.trim();
  if (!question || isOutOfScopeQuestion(question)) {
    return { answer: REFUSAL_MESSAGE, provider: 'refusal' };
  }

  const facts = buildMatchFacts(params.match, params.scorecard, params.balls);
  const deterministic = buildDeterministicAnswer(question, facts);

  // If the question has no data in the match yet or is clearly unanswerable by our facts,
  // avoid asking the LLM to guess.
  if (facts.innings.length === 0) {
    return { answer: deterministic, provider: 'fallback' };
  }

  const generateFn = params.generateText ?? ((prompt: string) => llmService.generateText(prompt));
  const prompt = [
    'You are the grounded Q&A assistant for Krikbuzz Live.',
    'Answer the fan question in 1-2 short, clear sentences using ONLY the exact JSON match facts below.',
    'STRICT RULES:',
    '- Never invent, estimate, or alter any number or player stat.',
    `- If the facts JSON does not contain the answer, reply EXACTLY with: "${REFUSAL_MESSAGE}"`,
    `Question: ${JSON.stringify(question)}`,
    `Match Facts JSON: ${JSON.stringify(facts)}`,
  ].join('\n');

  try {
    const llmRes = await generateFn(prompt);
    if (llmRes?.text) {
      return { answer: llmRes.text.trim(), provider: llmRes.provider };
    }
  } catch {
    // Fall through to deterministic grounded answer.
  }

  return { answer: deterministic, provider: 'fallback' };
}
