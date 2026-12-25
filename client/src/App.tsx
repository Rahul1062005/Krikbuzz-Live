import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BellOff,
  LogOut,
  MessageSquare,
  Radio,
  Shield,
  Sparkles,
  Target,
  Trophy,
  User,
} from 'lucide-react';
import { api, buildWsUrl, getStoredToken, setStoredToken } from './api';
import { AdminPanel } from './components/AdminPanel';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthModal } from './components/AuthModal';
import type {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  MatchScorecard,
  PredictionBucket,
  PredictionRecord,
  RealtimeEvent,
  UserRecord,
} from './types';

type TabKey = 'commentary' | 'scorecard' | 'summaries' | 'admin';
type ConnectionState = 'live' | 'reconnecting' | 'offline';

function formatBallBadge(ball: BallRecord): { label: string; className: string } {
  if (ball.isWicket) return { label: 'W', className: 'ball-pill wicket' };
  if (ball.extrasType === 'wide') return { label: `${ball.extrasRuns}Wd`, className: 'ball-pill extra' };
  if (ball.extrasType === 'noball') return { label: `${ball.totalRuns}Nb`, className: 'ball-pill extra' };
  if (ball.extrasType === 'bye') return { label: `${ball.extrasRuns}B`, className: 'ball-pill extra' };
  if (ball.extrasType === 'legbye') return { label: `${ball.extrasRuns}Lb`, className: 'ball-pill extra' };
  if (ball.runsBat === 6) return { label: '6', className: 'ball-pill six' };
  if (ball.runsBat === 4) return { label: '4', className: 'ball-pill four' };
  return { label: String(ball.runsBat), className: 'ball-pill' };
}

function mergeBalls(existing: BallRecord[], incoming: BallRecord[]): BallRecord[] {
  const bySeq = new Map<number, BallRecord>();
  for (const b of existing) bySeq.set(b.seq, b);
  for (const b of incoming) bySeq.set(b.seq, b);
  return Array.from(bySeq.values())
    .sort((a, b) => a.seq - b.seq)
    .slice(-60);
}

export function App() {
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>('demo');
  const [match, setMatch] = useState<MatchRecord | null>(null);
  const [scorecard, setScorecard] = useState<MatchScorecard | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [chat, setChat] = useState<ChatMessageRecord[]>([]);

  const [user, setUser] = useState<UserRecord | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('commentary');
  const [connection, setConnection] = useState<ConnectionState>('reconnecting');
  const [instanceId, setInstanceId] = useState<string>('');
  const [loadError, setLoadError] = useState<string | null>(null);

  // Prediction form state
  const [predOver, setPredOver] = useState<number>(2);
  const [predBucket, setPredBucket] = useState<PredictionBucket>('6-10');
  const [predMsg, setPredMsg] = useState<string | null>(null);
  const [predErr, setPredErr] = useState<string | null>(null);

  // Chat form state
  const [chatInput, setChatInput] = useState('');
  const [chatErr, setChatErr] = useState<string | null>(null);

  // Bonus: Offline cached scorecard indicator & Web Push alerts state
  const [offlineCached, setOfflineCached] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushNote, setPushNote] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(0);

  const cacheKey = `krikbuzz_scorecard_${selectedMatchId}`;

  const refreshMatchData = useCallback(async (matchId: string, currentUser: UserRecord | null) => {
    try {
      const [detail, lb, chatRes, listRes] = await Promise.all([
        api.getMatchDetail(matchId),
        api.getLeaderboard(matchId),
        api.getChat(matchId),
        api.listMatches(),
      ]);
      setMatches(listRes.matches);
      setMatch(detail.match);
      setScorecard(detail.scorecard);
      setBalls(detail.balls);
      setSummaries(detail.summaries);
      setLeaderboard(lb.leaderboard);
      setChat(chatRes.messages);
      lastSeqRef.current = detail.match.lastSeq;
      setLoadError(null);
      setOfflineCached(false);

      try {
        localStorage.setItem(
          `krikbuzz_scorecard_${matchId}`,
          JSON.stringify({
            match: detail.match,
            scorecard: detail.scorecard,
            balls: detail.balls.slice(-20),
            savedAt: Date.now(),
          }),
        );
      } catch {
        // Ignore storage quota errors.
      }

      if (currentUser) {
        const predRes = await api.getMyPredictions(matchId);
        setMyPredictions(predRes.predictions);
      } else {
        setMyPredictions([]);
      }
    } catch (err) {
      // Bonus: Fall back to last cached scorecard when offline.
      try {
        const cachedRaw = localStorage.getItem(`krikbuzz_scorecard_${matchId}`);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw) as {
            match: MatchRecord;
            scorecard: MatchScorecard;
            balls: BallRecord[];
          };
          setMatch(cached.match);
          setScorecard(cached.scorecard);
          setBalls(cached.balls);
          setOfflineCached(true);
        }
      } catch {
        // ignore cache read error
      }
      setLoadError(
        err instanceof Error
          ? `${err.message}. Make sure PostgreSQL and the backend server are running.`
          : 'Could not reach backend server.',
      );
    }
  }, []);

  // Restore session on load
  useEffect(() => {
    if (!getStoredToken()) return;
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => {
        setStoredToken(null);
        setUser(null);
      });
  }, []);

  // Load match whenever selection or user changes
  useEffect(() => {
    void refreshMatchData(selectedMatchId, user);
  }, [selectedMatchId, user, refreshMatchData, cacheKey]);

  // Keep default prediction over pointing at the next unstarted over
  const activeInnings = useMemo(() => {
    if (!scorecard || !match) return null;
    return scorecard.innings.find((i) => i.innings === match.currentInnings) ?? scorecard.innings[0] ?? null;
  }, [scorecard, match]);

  const nextPredictableOver = useMemo(() => {
    if (!match) return 1;
    const legal = activeInnings?.legalBalls ?? 0;
    const candidate = legal % 6 === 0 ? Math.floor(legal / 6) + 1 : Math.floor(legal / 6) + 2;
    return Math.min(match.oversPerInnings, Math.max(1, candidate));
  }, [match, activeInnings]);

  useEffect(() => {
    if (predOver < nextPredictableOver) {
      setPredOver(nextPredictableOver);
    }
  }, [nextPredictableOver, predOver]);

  // Resilient WebSocket connection with exponential backoff + seq replay
  useEffect(() => {
    let closedByUser = false;
    let attempt = 0;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;

    function connect() {
      if (closedByUser) return;
      setConnection(attempt === 0 ? 'reconnecting' : 'offline');

      const url = buildWsUrl(selectedMatchId, lastSeqRef.current);
      socket = new WebSocket(url);

      socket.onopen = () => {
        attempt = 0;
        setConnection('live');
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data)) as RealtimeEvent;
          if (data.type === 'connected' || data.type === 'subscribed') {
            setInstanceId(data.instanceId);
            return;
          }
          if (data.type === 'replay') {
            setBalls((prev) => {
              const merged = mergeBalls(prev, data.balls);
              const newest = merged[merged.length - 1];
              if (newest && newest.seq > lastSeqRef.current) {
                lastSeqRef.current = newest.seq;
              }
              return merged;
            });
            return;
          }
          if (data.type === 'ball') {
            if (data.match) setMatch(data.match);
            if (data.scorecard) setScorecard(data.scorecard);
            setBalls((prev) => mergeBalls(prev, [data.ball]));
            lastSeqRef.current = Math.max(lastSeqRef.current, data.seq);
            setInstanceId(data.instanceId);
            if (data.match && data.scorecard) {
              try {
                localStorage.setItem(
                  cacheKey,
                  JSON.stringify({
                    match: data.match,
                    scorecard: data.scorecard,
                    balls: [data.ball],
                    savedAt: Date.now(),
                  }),
                );
              } catch {
                // ignore quota errors
              }
            }
            return;
          }
          if (data.type === 'commentary_updated') {
            setBalls((prev) =>
              prev.map((b) => (b.seq === data.seq ? { ...b, commentary: data.commentary } : b)),
            );
            return;
          }
          if (data.type === 'chat') {
            setChat((prev) =>
              prev.some((m) => m.id === data.message.id) ? prev : [...prev.slice(-49), data.message],
            );
            return;
          }
          if (data.type === 'innings_summary') {
            setSummaries((prev) => {
              const filtered = prev.filter(
                (s) => !(s.cycle === data.summary.cycle && s.innings === data.summary.innings),
              );
              return [data.summary, ...filtered].slice(0, 10);
            });
            return;
          }
          if (data.type === 'over_scored') {
            if (data.leaderboard) {
              setLeaderboard(data.leaderboard);
            } else {
              void api.getLeaderboard(selectedMatchId).then((r) => setLeaderboard(r.leaderboard));
            }
            if (user) {
              void api.getMyPredictions(selectedMatchId).then((r) => setMyPredictions(r.predictions));
            }
            return;
          }
          if (data.type === 'match_state') {
            setMatch(data.match);
            if (data.scorecard) setScorecard(data.scorecard);
            void refreshMatchData(selectedMatchId, user);
          }
        } catch {
          // ignore malformed event
        }
      };

      socket.onclose = () => {
        if (closedByUser) return;
        setConnection('reconnecting');
        attempt += 1;
        const delay = Math.min(10_000, 1000 * 2 ** Math.min(attempt, 4));
        retryTimer = window.setTimeout(connect, delay);
      };

      socket.onerror = () => {
        socket?.close();
      };
    }

    connect();
    return () => {
      closedByUser = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      socket?.close();
    };
  }, [selectedMatchId, user, refreshMatchData, cacheKey]);

  // Current cycle balls ordered newest first for commentary feed
  const cycleBallsDesc = useMemo(() => {
    if (!match) return [];
    return balls
      .filter((b) => b.cycle === match.cycle)
      .sort((a, b) => b.seq - a.seq);
  }, [balls, match]);

  const currentOverBalls = useMemo(() => {
    if (!match) return [];
    const sameInnings = balls
      .filter((b) => b.cycle === match.cycle && b.innings === match.currentInnings)
      .sort((a, b) => a.seq - b.seq);
    const last = sameInnings[sameInnings.length - 1];
    if (!last) return [];
    return sameInnings.filter((b) => b.over === last.over);
  }, [balls, match]);

  async function handlePredict(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      setShowAuth(true);
      return;
    }
    setPredErr(null);
    setPredMsg(null);
    try {
      const res = await api.submitPrediction(selectedMatchId, {
        innings: match?.currentInnings ?? 1,
        over: predOver,
        bucket: predBucket,
      });
      setMyPredictions((prev) => {
        const rest = prev.filter((p) => p.id !== res.prediction.id);
        return [res.prediction, ...rest].slice(0, 10);
      });
      setPredMsg(`Saved: Over ${res.prediction.over} → ${res.prediction.bucket} runs`);
    } catch (err) {
      setPredErr(err instanceof Error ? err.message : 'Could not save prediction');
    }
  }

  async function handleChatSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      setShowAuth(true);
      return;
    }
    const text = chatInput.trim();
    if (!text) return;
    setChatErr(null);
    try {
      await api.sendChat(selectedMatchId, text);
      setChatInput('');
    } catch (err) {
      setChatErr(err instanceof Error ? err.message : 'Could not send message');
    }
  }

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
    if (activeTab === 'admin') setActiveTab('commentary');
  }

  async function toggleWicketAlerts() {
    setPushNote(null);
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setPushNote('Push notifications are not supported in this browser.');
      return;
    }

    try {
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (existing && pushSubscribed) {
        await api.unsubscribePush(selectedMatchId, existing.endpoint).catch(() => {});
        await existing.unsubscribe().catch(() => {});
        setPushSubscribed(false);
        setPushNote('Wicket alerts turned off.');
        return;
      }

      const keyRes = await api.getPushKey(selectedMatchId);
      if (!keyRes.enabled || !keyRes.publicKey) {
        setPushNote('Set VAPID keys in .env to enable browser wicket push alerts.');
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushNote('Notification permission denied.');
        return;
      }

      const padding = '='.repeat((4 - (keyRes.publicKey.length % 4)) % 4);
      const base64 = (keyRes.publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
      const rawData = atob(base64);
      const applicationServerKey = new Uint8Array(rawData.length);
      for (let i = 0; i < rawData.length; i += 1) {
        applicationServerKey[i] = rawData.charCodeAt(i);
      }

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('Browser did not return valid push keys');
      }

      await api.subscribePush(selectedMatchId, {
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      });
      setPushSubscribed(true);
      setPushNote('Wicket push alerts enabled!');
    } catch (err) {
      setPushNote(err instanceof Error ? err.message : 'Could not update push alerts.');
    }
  }

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">K</div>
          <div>
            Krikbuzz <span className="accent">Live</span>
          </div>
        </div>

        <div className="topbar-controls">
          <select
            className="select"
            value={selectedMatchId}
            onChange={(e) => setSelectedMatchId(e.target.value)}
            aria-label="Select match"
          >
            {matches.length === 0 && <option value="demo">Demo Match (demo)</option>}
            {matches.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title} ({m.status})
              </option>
            ))}
          </select>

          <div className={`status-pill ${connection}`}>
            <span className="pulse-dot" />
            {connection === 'live' ? 'Live' : connection === 'reconnecting' ? 'Connecting' : 'Offline'}
            {instanceId && <span style={{ opacity: 0.75 }}>· {instanceId}</span>}
          </div>

          <button
            className="btn btn-sm"
            type="button"
            onClick={() => void toggleWicketAlerts()}
            aria-label={pushSubscribed ? 'Disable wicket push alerts' : 'Enable wicket push alerts'}
            title="Wicket push alerts"
          >
            {pushSubscribed ? <Bell size={13} color="#10b981" /> : <BellOff size={13} />}
            Alerts
          </button>

          {user ? (
            <>
              <span className="btn btn-sm" style={{ cursor: 'default' }}>
                {user.role === 'admin' ? <Shield size={13} /> : <User size={13} />}
                {user.name}
              </span>
              <button className="btn btn-sm" onClick={handleLogout}>
                <LogOut size={13} /> Sign out
              </button>
            </>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={() => setShowAuth(true)}>
              <User size={13} /> Sign in
            </button>
          )}
        </div>
      </header>

      {pushNote && (
        <div
          role="status"
          style={{
            marginBottom: 12,
            padding: '8px 14px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--surface-elevated)',
            border: '1px solid var(--border)',
            fontSize: '0.82rem',
            color: 'var(--text-muted)',
          }}
        >
          {pushNote}
        </div>
      )}

      {loadError && (
        <div className="hero-card" style={{ borderColor: 'rgba(244,63,94,0.4)' }} role="alert">
          <div style={{ color: '#fda4af', fontWeight: 700, marginBottom: 6 }}>
            {offlineCached ? 'Offline — showing last saved scorecard' : 'Backend connection unavailable'}
          </div>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.88rem' }}>{loadError}</div>
        </div>
      )}

      {/* Hero Live Scoreboard */}
      {match && (
        <section className="hero-card" aria-live="polite" aria-label="Live scoreboard">
          <div className="hero-top">
            <div>
              <div className="match-meta">
                <span className="meta-chip" style={{ color: match.status === 'live' ? '#34d399' : undefined }}>
                  {match.status.toUpperCase()}
                </span>
                <span className="meta-chip">Cycle #{match.cycle}</span>
                <span className="meta-chip">Innings {match.currentInnings}/2</span>
                <span className="meta-chip">{match.oversPerInnings} overs</span>
                <span className="meta-chip mono">seq #{match.lastSeq}</span>
              </div>
              <h1 className="match-title">{match.title}</h1>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', textTransform: 'uppercase', fontWeight: 700 }}>
                Batting
              </div>
              <div style={{ fontWeight: 700, fontSize: '1rem', color: '#e2e8f0' }}>
                {match.battingTeam}
              </div>
            </div>
          </div>

          <div className="score-row">
            <div className="score-big mono">
              {activeInnings ? `${activeInnings.runs}/${activeInnings.wickets}` : '0/0'}
            </div>
            <div className="score-overs mono">
              ({activeInnings ? activeInnings.overs : '0.0'} ov)
            </div>
          </div>

          <div className="score-stats">
            <div className="stat-box">
              <div className="stat-label">CRR</div>
              <div className="stat-value mono">{activeInnings ? activeInnings.runRate.toFixed(2) : '0.00'}</div>
            </div>
            {scorecard?.target !== null && scorecard?.target !== undefined && (
              <div className="stat-box">
                <div className="stat-label">Target</div>
                <div className="stat-value mono">{scorecard.target}</div>
              </div>
            )}
            {scorecard?.requiredRuns !== null && scorecard?.requiredRuns !== undefined && (
              <div className="stat-box">
                <div className="stat-label">Need</div>
                <div className="stat-value mono">{scorecard.requiredRuns} runs</div>
              </div>
            )}
            {scorecard?.requiredRunRate !== null && scorecard?.requiredRunRate !== undefined && (
              <div className="stat-box">
                <div className="stat-label">RRR</div>
                <div className="stat-value mono">{scorecard.requiredRunRate.toFixed(2)}</div>
              </div>
            )}
            <div className="stat-box">
              <div className="stat-label">Extras</div>
              <div className="stat-value mono">{activeInnings?.extras.total ?? 0}</div>
            </div>
          </div>

          {scorecard?.resultText && (
            <div className="result-banner">{scorecard.resultText}</div>
          )}

          <div className="over-strip">
            <span className="over-strip-label">
              {currentOverBalls[0] ? `Over ${currentOverBalls[0].over}` : 'This over'}
            </span>
            {currentOverBalls.length === 0 ? (
              <span style={{ fontSize: '0.82rem', color: 'var(--text-dim)' }}>Waiting for first delivery...</span>
            ) : (
              currentOverBalls.map((ball) => {
                const badge = formatBallBadge(ball);
                return (
                  <span key={ball.seq} className={badge.className} title={ball.commentary ?? undefined}>
                    {badge.label}
                  </span>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* Main Content Grid */}
      <div className="content-grid">
        {/* Left: Commentary / Scorecard / Summaries / Admin */}
        <section className="panel">
          <nav className="tabs">
            <button
              className={`tab-btn ${activeTab === 'commentary' ? 'active' : ''}`}
              onClick={() => setActiveTab('commentary')}
            >
              <Radio size={15} /> Commentary
            </button>
            <button
              className={`tab-btn ${activeTab === 'scorecard' ? 'active' : ''}`}
              onClick={() => setActiveTab('scorecard')}
            >
              <BarChart3 size={15} /> Scorecard
            </button>
            <button
              className={`tab-btn ${activeTab === 'summaries' ? 'active' : ''}`}
              onClick={() => setActiveTab('summaries')}
            >
              <Sparkles size={15} /> AI Summaries
            </button>
            {user?.role === 'admin' && (
              <button
                className={`tab-btn ${activeTab === 'admin' ? 'active' : ''}`}
                onClick={() => setActiveTab('admin')}
              >
                <Shield size={15} /> Admin
              </button>
            )}
          </nav>

          <div className="panel-body">
            {activeTab === 'commentary' && (
              <div className="feed">
                {cycleBallsDesc.length === 0 ? (
                  <div className="empty-state">
                    <Activity size={24} style={{ opacity: 0.5, marginBottom: 6 }} />
                    <div>No balls bowled in this cycle yet.</div>
                  </div>
                ) : (
                  cycleBallsDesc.map((ball) => {
                    const badge = formatBallBadge(ball);
                    return (
                      <article key={ball.seq} className="feed-item">
                        <div className="feed-over mono">
                          {ball.over - 1}.{ball.ballInOver}
                        </div>
                        <span className={badge.className}>{badge.label}</span>
                        <div>
                          <div className="feed-head">
                            <strong>{ball.bowler}</strong> to <strong>{ball.batter}</strong>
                            <span style={{ marginLeft: 8, opacity: 0.65 }} className="mono">
                              #{ball.seq}
                            </span>
                          </div>
                          <div className="feed-text">
                            {ball.commentary ?? `${ball.totalRuns} run(s)`}
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'scorecard' && (
              <div>
                {!scorecard || scorecard.innings.length === 0 ? (
                  <div className="empty-state">Scorecard populates once the first ball is bowled.</div>
                ) : (
                  scorecard.innings.map((inn) => {
                    const maxOverRuns = Math.max(12, ...Object.values(inn.overTotals));
                    const overKeys = Object.keys(inn.overTotals)
                      .map(Number)
                      .sort((a, b) => a - b);

                    return (
                      <div key={inn.innings} style={{ marginBottom: 24 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
                          <h3 style={{ margin: 0, fontSize: '1rem' }}>
                            Innings {inn.innings} — {inn.battingTeam}
                          </h3>
                          <span className="mono" style={{ fontWeight: 700, color: '#34d399' }}>
                            {inn.runs}/{inn.wickets} ({inn.overs} ov)
                          </span>
                        </div>

                        <div className="table-wrap" style={{ marginBottom: 14 }}>
                          <table>
                            <thead>
                              <tr>
                                <th>Batter</th>
                                <th className="num">R</th>
                                <th className="num">B</th>
                                <th className="num">4s</th>
                                <th className="num">6s</th>
                                <th className="num">SR</th>
                              </tr>
                            </thead>
                            <tbody>
                              {inn.batters.map((b) => (
                                <tr key={b.name}>
                                  <td>
                                    <div style={{ fontWeight: 600 }}>{b.name}</div>
                                    <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                                      {b.out ? b.dismissal : 'not out'}
                                    </div>
                                  </td>
                                  <td className="num" style={{ fontWeight: 700 }}>{b.runs}</td>
                                  <td className="num">{b.balls}</td>
                                  <td className="num">{b.fours}</td>
                                  <td className="num">{b.sixes}</td>
                                  <td className="num">{b.strikeRate.toFixed(1)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <div className="table-wrap" style={{ marginBottom: 12 }}>
                          <table>
                            <thead>
                              <tr>
                                <th>Bowler</th>
                                <th className="num">O</th>
                                <th className="num">R</th>
                                <th className="num">W</th>
                                <th className="num">Wd</th>
                                <th className="num">Nb</th>
                                <th className="num">Econ</th>
                              </tr>
                            </thead>
                            <tbody>
                              {inn.bowlers.map((bw) => (
                                <tr key={bw.name}>
                                  <td style={{ fontWeight: 600 }}>{bw.name}</td>
                                  <td className="num">{bw.overs}</td>
                                  <td className="num">{bw.runsConceded}</td>
                                  <td className="num" style={{ fontWeight: 700 }}>{bw.wickets}</td>
                                  <td className="num">{bw.wides}</td>
                                  <td className="num">{bw.noBalls}</td>
                                  <td className="num">{bw.economy.toFixed(2)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {overKeys.length > 0 && (
                          <div>
                            <div className="stat-label" style={{ marginBottom: 4 }}>Runs per over</div>
                            <div className="over-bars">
                              {overKeys.map((ov) => {
                                const runs = inn.overTotals[ov] ?? 0;
                                const pct = Math.max(8, Math.round((runs / maxOverRuns) * 100));
                                return (
                                  <div key={ov} className="over-bar-col">
                                    <span className="over-bar-val mono">{runs}</span>
                                    <div className="over-bar" style={{ height: `${pct}%` }} />
                                    <span className="over-bar-lbl mono">O{ov}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'summaries' && (
              <div>
                {summaries.length === 0 ? (
                  <div className="empty-state">
                    AI &amp; grounded innings summaries appear automatically when an innings completes.
                  </div>
                ) : (
                  summaries.map((s) => (
                    <div key={`${s.cycle}-${s.innings}`} className="summary-card">
                      <h4>
                        <span>Innings {s.innings} Summary</span>
                        <span className="meta-chip mono">Cycle #{s.cycle}</span>
                      </h4>
                      <p>{s.summary}</p>
                      {s.highlights.length > 0 && (
                        <ul>
                          {s.highlights.map((h, i) => (
                            <li key={i}>{h}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'admin' && user?.role === 'admin' && match && (
              <AdminPanel
                match={match}
                onMatchUpdated={() => void refreshMatchData(selectedMatchId, user)}
              />
            )}
          </div>
        </section>

        {/* Right Sidebar */}
        <aside className="sidebar">
          {/* Over Prediction Widget */}
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <Target size={15} color="#10b981" /> Predict Over Runs
              </h3>
              <span className="meta-chip mono">10 / 3 / 0 pts</span>
            </div>
            <div className="panel-body">
              <form onSubmit={handlePredict}>
                <div className="field">
                  <label htmlFor="pred-over">Target Over (Innings {match?.currentInnings ?? 1})</label>
                  <select
                    id="pred-over"
                    className="select"
                    value={predOver}
                    onChange={(e) => setPredOver(Number(e.target.value))}
                  >
                    {Array.from(
                      { length: Math.max(0, (match?.oversPerInnings ?? 5) - nextPredictableOver + 1) },
                      (_, i) => nextPredictableOver + i,
                    ).map((ov) => (
                      <option key={ov} value={ov}>
                        Over {ov}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="bucket-grid">
                  {(['0-5', '6-10', '11+'] as PredictionBucket[]).map((bucket) => (
                    <button
                      key={bucket}
                      type="button"
                      className={`bucket-btn ${predBucket === bucket ? 'selected' : ''}`}
                      onClick={() => setPredBucket(bucket)}
                    >
                      <strong className="mono">{bucket}</strong>
                      <span>runs</span>
                    </button>
                  ))}
                </div>

                <button className="btn btn-primary" style={{ width: '100%' }} type="submit">
                  {user ? 'Lock Prediction' : 'Sign in to Predict'}
                </button>
              </form>

              {predErr && <div className="error-text">{predErr}</div>}
              {predMsg && <div className="success-text">{predMsg}</div>}

              {myPredictions.length > 0 && (
                <div className="pred-list">
                  {myPredictions.slice(0, 5).map((p) => {
                    const cls = !p.scored
                      ? 'badge-pending'
                      : p.points === 10
                        ? 'badge-exact'
                        : p.points === 3
                          ? 'badge-close'
                          : 'badge-miss';
                    const text = !p.scored
                      ? 'Pending'
                      : p.points === 10
                        ? `+10 (${p.actualRuns})`
                        : p.points === 3
                          ? `+3 (${p.actualRuns})`
                          : `0 (${p.actualRuns})`;
                    return (
                      <div key={p.id} className="pred-row">
                        <span className="mono">
                          C{p.cycle} · I{p.innings} O{p.over}: <strong>{p.bucket}</strong>
                        </span>
                        <span className={`badge ${cls}`}>{text}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Leaderboard */}
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <Trophy size={15} color="#f59e0b" /> Leaderboard
              </h3>
            </div>
            <div className="panel-body" style={{ padding: '8px 12px' }}>
              {leaderboard.length === 0 ? (
                <div className="empty-state" style={{ padding: '14px 8px' }}>
                  No scored predictions yet.
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Fan</th>
                      <th className="num">Exact</th>
                      <th className="num">Pts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.slice(0, 10).map((entry) => (
                      <tr key={entry.userId}>
                        <td className="mono">{entry.rank}</td>
                        <td style={{ fontWeight: 600 }}>{entry.name}</td>
                        <td className="num">{entry.correctExact}</td>
                        <td className="num" style={{ fontWeight: 700, color: '#34d399' }}>
                          {entry.points}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Live Fan Chat */}
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <MessageSquare size={15} color="#38bdf8" /> Live Fan Chat
              </h3>
            </div>
            <div className="panel-body">
              <div className="chat-log">
                {chat.length === 0 ? (
                  <div className="empty-state" style={{ padding: '14px 8px' }}>
                    Say hi and call the next big over!
                  </div>
                ) : (
                  chat.map((msg) => (
                    <div key={msg.id} className="chat-msg">
                      <div className="chat-msg-head">
                        <strong>{msg.userName}</strong>
                        <span>
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <div>{msg.text}</div>
                    </div>
                  ))
                )}
              </div>

              <form className="chat-form" onSubmit={handleChatSubmit}>
                <input
                  className="input"
                  placeholder={user ? 'Send a message...' : 'Sign in to chat'}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  maxLength={500}
                />
                <button className="btn btn-primary btn-sm" type="submit">
                  Send
                </button>
              </form>
              {chatErr && <div className="error-text">{chatErr}</div>}
            </div>
          </div>

          {/* Ask the Match (with Voice Input) */}
          <AskMatchPanel matchId={selectedMatchId} />
        </aside>
      </div>

      {showAuth && (
        <AuthModal
          onClose={() => setShowAuth(false)}
          onAuthenticated={(authedUser) => {
            setUser(authedUser);
          }}
        />
      )}
    </div>
  );
}
