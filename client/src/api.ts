import type {
  BallRecord,
  ChatMessageRecord,
  ExtrasType,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  MatchScorecard,
  MatchStatus,
  PredictionBucket,
  PredictionRecord,
  UserRecord,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? '';
const TOKEN_KEY = 'krikbuzz_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function buildWsUrl(matchId: string, since: number): string {
  if (API_BASE) {
    const wsBase = API_BASE.replace(/^http/i, 'ws');
    return `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message =
      typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return body as T;
}

export const api = {
  // Auth
  register: (payload: { name: string; email: string; password: string }) =>
    request<{ token: string; user: UserRecord }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    request<{ token: string; user: UserRecord }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => request<{ user: UserRecord }>('/api/auth/me'),

  // Matches
  listMatches: () => request<{ matches: MatchRecord[] }>('/api/matches'),
  getMatchDetail: (matchId: string) =>
    request<{
      match: MatchRecord;
      scorecard: MatchScorecard;
      balls: BallRecord[];
      summaries: InningsSummaryRecord[];
    }>(`/api/matches/${encodeURIComponent(matchId)}`),
  getBallsSince: (matchId: string, since: number) =>
    request<{ matchId: string; cycle: number; lastSeq: number; balls: BallRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
    ),
  getLeaderboard: (matchId: string) =>
    request<{ matchId: string; leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    ),
  getMyPredictions: (matchId: string) =>
    request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    ),
  submitPrediction: (
    matchId: string,
    payload: { innings: 1 | 2; over: number; bucket: PredictionBucket },
  ) =>
    request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  askMatch: (matchId: string, question: string) =>
    request<{ answer: string; provider?: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) },
    ),
  simulateBall: (matchId: string) =>
    request<{ match: MatchRecord; ball: BallRecord; scorecard: MatchScorecard }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: '{}' },
    ),
  getPushKey: (matchId: string) =>
    request<{ enabled: boolean; publicKey: string | null }>(
      `/api/matches/${encodeURIComponent(matchId)}/push-key`,
    ),
  subscribePush: (
    matchId: string,
    sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  ) =>
    request<{ ok: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/push-subscribe`,
      { method: 'POST', body: JSON.stringify(sub) },
    ),
  unsubscribePush: (matchId: string, endpoint: string) =>
    request<{ ok: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/push-unsubscribe`,
      { method: 'POST', body: JSON.stringify({ endpoint }) },
    ),
  getChat: (matchId: string) =>
    request<{ messages: ChatMessageRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
    ),
  sendChat: (matchId: string, text: string) =>
    request<{ message: ChatMessageRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
    ),

  // Admin
  createMatch: (payload: {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    oversPerInnings: number;
    status?: MatchStatus;
  }) =>
    request<{ match: MatchRecord }>('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setMatchStatus: (matchId: string, status: MatchStatus) =>
    request<{ match: MatchRecord }>(
      `/api/admin/matches/${encodeURIComponent(matchId)}/status`,
      { method: 'POST', body: JSON.stringify({ status }) },
    ),
  nextCycle: (matchId: string) =>
    request<{ match: MatchRecord }>(
      `/api/admin/matches/${encodeURIComponent(matchId)}/next-cycle`,
      { method: 'POST' },
    ),
  recordBall: (
    matchId: string,
    payload: {
      runsBat: number;
      extrasType: ExtrasType;
      extrasRuns: number;
      isWicket: boolean;
      wicketType: string | null;
      batter: string;
      bowler: string;
      commentary?: string | null;
    },
  ) =>
    request<{ match: MatchRecord; ball: BallRecord; scorecard: MatchScorecard }>(
      `/api/admin/matches/${encodeURIComponent(matchId)}/balls`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
};
