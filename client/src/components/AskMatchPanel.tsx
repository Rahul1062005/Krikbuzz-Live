import { useRef, useState, type FormEvent } from 'react';
import { Mic, MicOff, Send, Sparkles } from 'lucide-react';
import { api } from '../api';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

interface AskMatchPanelProps {
  matchId: string;
}

const QUICK_QUESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current run rate?',
  'How many extras?',
];

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceSupported = typeof window !== 'undefined' && getSpeechRecognitionCtor() !== null;

  async function submitQuestion(rawQuestion: string) {
    const trimmed = rawQuestion.trim();
    if (!trimmed) return;
    setQuestion(trimmed);
    setLoading(true);
    setError(null);
    try {
      const res = await api.askMatch(matchId, trimmed);
      setAnswer(res.answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not answer right now');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  function toggleVoice() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input is not supported in this browser.');
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.lang = 'en-IN';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript?.trim() ?? '';
        if (transcript) {
          void submitQuestion(transcript);
        }
      };
      recognition.onerror = () => {
        setListening(false);
        setError('Could not capture voice input. Try typing your question.');
      };
      recognition.onend = () => {
        setListening(false);
      };
      recognitionRef.current = recognition;
      setError(null);
      setListening(true);
      recognition.start();
    } catch {
      setListening(false);
      setError('Microphone permission denied or unavailable.');
    }
  }

  return (
    <div className="panel" aria-label="Ask the match">
      <div className="panel-header">
        <h3 className="panel-title">
          <Sparkles size={15} color="#a78bfa" /> Ask the Match
        </h3>
      </div>
      <div className="panel-body">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {QUICK_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              className="btn btn-sm"
              style={{ fontSize: '0.72rem', padding: '4px 8px' }}
              onClick={() => void submitQuestion(q)}
              disabled={loading}
            >
              {q}
            </button>
          ))}
        </div>

        <form className="chat-form" onSubmit={handleSubmit}>
          <input
            className="input"
            aria-label="Ask a question about this match"
            placeholder="Ask e.g. Who is the top scorer?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={300}
          />
          {voiceSupported && (
            <button
              type="button"
              className={`btn btn-sm ${listening ? 'btn-primary' : ''}`}
              onClick={toggleVoice}
              aria-label={listening ? 'Stop voice input' : 'Ask with voice'}
              title={listening ? 'Stop listening' : 'Ask with voice'}
            >
              {listening ? <MicOff size={14} /> : <Mic size={14} />}
            </button>
          )}
          <button
            className="btn btn-primary btn-sm"
            type="submit"
            disabled={loading}
            aria-label="Submit question"
          >
            <Send size={13} />
          </button>
        </form>

        {loading && (
          <div style={{ marginTop: 8, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Checking match data...
          </div>
        )}
        {error && <div className="error-text" role="alert">{error}</div>}
        {answer && !loading && (
          <div
            role="status"
            aria-live="polite"
            style={{
              marginTop: 10,
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--violet-soft)',
              border: '1px solid rgba(167, 139, 250, 0.3)',
              fontSize: '0.85rem',
              lineHeight: 1.45,
            }}
          >
            {answer}
          </div>
        )}
      </div>
    </div>
  );
}
