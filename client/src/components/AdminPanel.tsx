import { useState, type FormEvent } from 'react';
import { RefreshCw, Send, PlusCircle } from 'lucide-react';
import { api } from '../api';
import type { ExtrasType, MatchRecord } from '../types';

interface AdminPanelProps {
  match: MatchRecord;
  onMatchUpdated: () => void;
}

export function AdminPanel({ match, onMatchUpdated }: AdminPanelProps) {
  const [runsBat, setRunsBat] = useState(1);
  const [extrasType, setExtrasType] = useState<string>('none');
  const [extrasRuns, setExtrasRuns] = useState(0);
  const [isWicket, setIsWicket] = useState(false);
  const [wicketType, setWicketType] = useState('caught');
  const [batter, setBatter] = useState('R. Sharma');
  const [bowler, setBowler] = useState('M. Siraj');
  const [commentary, setCommentary] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [newId, setNewId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [teamA, setTeamA] = useState('');
  const [teamB, setTeamB] = useState('');
  const [overs, setOvers] = useState(5);

  async function handleRecordBall(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const normalizedExtra: ExtrasType =
        extrasType === 'none' ? null : (extrasType as ExtrasType);
      await api.recordBall(match.id, {
        runsBat,
        extrasType: normalizedExtra,
        extrasRuns: normalizedExtra ? Math.max(1, extrasRuns) : 0,
        isWicket,
        wicketType: isWicket ? wicketType : null,
        batter,
        bowler,
        commentary: commentary.trim() || null,
      });
      setCommentary('');
      setMessage('Delivery recorded and broadcast.');
      onMatchUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record ball');
    } finally {
      setBusy(false);
    }
  }

  async function handleNextCycle() {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api.nextCycle(match.id);
      setMessage('Match rolled over to next cycle.');
      onMatchUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cycle match');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateMatch(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api.createMatch({
        id: newId,
        title: newTitle,
        teamA,
        teamB,
        oversPerInnings: overs,
        status: 'live',
      });
      setNewId('');
      setNewTitle('');
      setTeamA('');
      setTeamB('');
      setMessage('Match created.');
      onMatchUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create match');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h4 style={{ margin: 0 }}>Record Delivery — {match.id}</h4>
          <button className="btn btn-sm" onClick={handleNextCycle} disabled={busy}>
            <RefreshCw size={13} /> Next Cycle
          </button>
        </div>

        <form onSubmit={handleRecordBall}>
          <div className="form-grid">
            <div className="field">
              <label>Batter</label>
              <input className="input" value={batter} onChange={(e) => setBatter(e.target.value)} required />
            </div>
            <div className="field">
              <label>Bowler</label>
              <input className="input" value={bowler} onChange={(e) => setBowler(e.target.value)} required />
            </div>
            <div className="field">
              <label>Bat Runs</label>
              <select className="select" value={runsBat} onChange={(e) => setRunsBat(Number(e.target.value))}>
                {[0, 1, 2, 3, 4, 5, 6].map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Extras</label>
              <select className="select" value={extrasType} onChange={(e) => setExtrasType(e.target.value)}>
                <option value="none">None</option>
                <option value="wide">Wide</option>
                <option value="noball">No-ball</option>
                <option value="bye">Bye</option>
                <option value="legbye">Leg-bye</option>
              </select>
            </div>
            {extrasType !== 'none' && (
              <div className="field">
                <label>Extra Runs</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={5}
                  value={extrasRuns || 1}
                  onChange={(e) => setExtrasRuns(Number(e.target.value))}
                />
              </div>
            )}
            <div className="field">
              <label>Wicket</label>
              <select
                className="select"
                value={isWicket ? 'yes' : 'no'}
                onChange={(e) => setIsWicket(e.target.value === 'yes')}
              >
                <option value="no">No</option>
                <option value="yes">Wicket</option>
              </select>
            </div>
            {isWicket && (
              <div className="field">
                <label>Dismissal</label>
                <input className="input" value={wicketType} onChange={(e) => setWicketType(e.target.value)} />
              </div>
            )}
          </div>

          <div className="field" style={{ marginBottom: 12 }}>
            <label>Commentary (optional — auto-generated if empty)</label>
            <input
              className="input"
              placeholder="e.g. Driven straight down the ground for four!"
              value={commentary}
              onChange={(e) => setCommentary(e.target.value)}
            />
          </div>

          <button className="btn btn-primary" type="submit" disabled={busy}>
            <Send size={14} /> Record Ball
          </button>
        </form>
      </div>

      <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16 }}>
        <h4 style={{ margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: 6 }}>
          <PlusCircle size={15} /> Create Match
        </h4>
        <form onSubmit={handleCreateMatch}>
          <div className="form-grid">
            <div className="field">
              <label>Match ID</label>
              <input className="input" placeholder="ipl-final" value={newId} onChange={(e) => setNewId(e.target.value)} required />
            </div>
            <div className="field">
              <label>Title</label>
              <input className="input" placeholder="Chennai vs Mumbai" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} required />
            </div>
            <div className="field">
              <label>Team A</label>
              <input className="input" value={teamA} onChange={(e) => setTeamA(e.target.value)} required />
            </div>
            <div className="field">
              <label>Team B</label>
              <input className="input" value={teamB} onChange={(e) => setTeamB(e.target.value)} required />
            </div>
            <div className="field">
              <label>Overs</label>
              <input className="input" type="number" min={1} max={50} value={overs} onChange={(e) => setOvers(Number(e.target.value))} required />
            </div>
          </div>
          <button className="btn" type="submit" disabled={busy}>
            Create Live Match
          </button>
        </form>
      </div>

      {error && <div className="error-text">{error}</div>}
      {message && <div className="success-text">{message}</div>}
    </div>
  );
}
