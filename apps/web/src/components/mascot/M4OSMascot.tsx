import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuthStore } from '../../store/auth.store';
import { http } from '../../lib/api/client';
import { createMascot } from '../../lib/mascot.js';
import type { MascotResult } from '../../lib/mascot.js';

type MascotState = 'idle' | 'thinking' | 'working' | 'done' | 'error';
type Expression = 'idle' | 'happy' | 'love' | 'wow' | 'sleepy' | 'think' | 'error' | 'dizzy' | 'angry' | 'wink' | 'star' | 'loading' | 'success' | 'cry' | 'meh' | 'focus';
type Outfit = 'none' | 'party' | 'grad' | 'phones' | 'crown' | 'beanie' | 'chef';
type Move = 'idle' | 'hop' | 'spin' | 'squish' | 'dance' | 'sleep';

type MascotEventDetail = { state?: MascotState; message?: string };

const stateCopy: Record<MascotState, string> = {
  idle: 'Ready when you are', thinking: 'Thinking through it…', working: 'On it. Getting things done.', done: 'All done. Nice work!', error: 'Something needs attention.',
};
const stateExpression: Record<MascotState, Expression> = {
  idle: 'idle', thinking: 'loading', working: 'focus', done: 'success', error: 'error',
};

function BoltArt({ expression, outfit, move }: { expression: Expression; outfit: Outfit; move: Move }) {
  const closed = expression === 'sleepy' || expression === 'cry';
  const eyeY = expression === 'wow' ? 39 : 42;
  return (
    <svg viewBox="0 0 120 132" role="img" aria-label={`Mujax robot, ${expression} expression`} className={`m4os-bolt-art m4os-move-${move}`}>
      <defs>
        <linearGradient id="boltBody" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f8fbff"/><stop offset="1" stopColor="#9eafc4"/></linearGradient>
        <radialGradient id="boltGlow"><stop stopColor="#fbbf24" stopOpacity=".95"/><stop offset="1" stopColor="#f59e0b" stopOpacity="0"/></radialGradient>
        <filter id="boltShadow"><feGaussianBlur stdDeviation="3"/></filter>
      </defs>
      <ellipse cx="60" cy="119" rx="32" ry="5" fill="#020617" opacity=".28" filter="url(#boltShadow)"/>
      {outfit !== 'phones' && <g><path d="M60 16V9" stroke="#b9c9da" strokeWidth="4" strokeLinecap="round"/><circle cx="60" cy="8" r="9" fill="url(#boltGlow)"/><circle cx="60" cy="8" r="4" fill="#fbbf24"/></g>}
      {outfit === 'phones' && <path d="M23 47V39a37 37 0 0 1 74 0v8" fill="none" stroke="#64748b" strokeWidth="7" strokeLinecap="round"/>}
      <path d="M22 52Q22 27 47 25H73Q98 27 98 52V91Q98 111 78 113H42Q22 111 22 91Z" fill="url(#boltBody)" stroke="#dce7f2" strokeWidth="2"/>
      <path d="M29 42Q34 29 49 29H57Q39 38 38 57V91Q38 103 46 111H42Q24 108 24 90V53Q24 46 29 42Z" fill="#fff" opacity=".42"/>
      <rect x="30" y="49" width="60" height="38" rx="15" fill="#101827" stroke="#31445c" strokeWidth="2"/>
      {outfit === 'phones' && <g><rect x="17" y="55" width="12" height="23" rx="5" fill="#64748b"/><rect x="91" y="55" width="12" height="23" rx="5" fill="#64748b"/></g>}
      {expression === 'loading' || expression === 'think' ? (
        <g fill="#67e8f9"><circle cx="48" cy="68" r="3.5"/><circle cx="60" cy="68" r="3.5" opacity=".65"/><circle cx="72" cy="68" r="3.5" opacity=".35"/></g>
      ) : expression === 'star' ? (
        <g fill="#fbbf24"><path d="M47 58l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/><path d="M75 58l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/></g>
      ) : expression === 'love' ? (
        <g fill="#fb7185"><path d="M48 75c-14-8-7-21 0-13 7-8 14 5 0 13z"/><path d="M73 75c-14-8-7-21 0-13 7-8 14 5 0 13z"/></g>
      ) : (
        <g fill={expression === 'error' || expression === 'angry' ? '#fb7185' : '#67e8f9'}>
          {closed ? <path d="M40 66q8 8 16 0M64 66q8 8 16 0" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/> : <>
            <ellipse cx="48" cy={eyeY} rx={expression === 'wow' ? 5 : 4} ry={expression === 'wow' ? 7 : 5}/>
            {expression !== 'wink' && <ellipse cx="72" cy={eyeY} rx="4" ry="5"/>}
          </>}
        </g>
      )}
      {expression === 'success' ? <path d="M49 78l7 6 15-16" fill="none" stroke="#4ade80" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/> :
        <path d={expression === 'error' || expression === 'cry' ? 'M49 81q11-10 22 0' : expression === 'meh' ? 'M50 79h20' : expression === 'wow' ? 'M60 77a4 5 0 1 0 0 10a4 5 0 1 0 0-10' : 'M50 77q10 9 20 0'} fill="none" stroke="#cbd5e1" strokeWidth="2.5" strokeLinecap="round"/>}
      {expression === 'cry' && <g fill="#38bdf8"><path d="M43 72q-5 8 0 11q5-3 0-11z"/><path d="M78 72q-5 8 0 11q5-3 0-11z"/></g>}
      <g role="img" aria-label="Official M4OS logo"><rect x="41" y="92" width="38" height="22" rx="4" fill="#080b12" stroke="#64748b" strokeWidth=".8"/><image x="43" y="93" width="34" height="20" href="data:image/jpeg;base64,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" preserveAspectRatio="xMidYMid meet"/></g>
      {outfit === 'party' && <path d="M43 27L57 2L71 27Z" fill="#fb923c" stroke="#fed7aa" strokeWidth="2"/>}
      {outfit === 'grad' && <g><path d="M34 25l26-12 26 12-26 12z" fill="#334155"/><path d="M78 26v12" stroke="#fbbf24" strokeWidth="2"/><circle cx="78" cy="40" r="2" fill="#fbbf24"/></g>}
      {outfit === 'crown' && <path d="M37 29l4-17 13 10 6-15 7 15 13-10 4 17Z" fill="#fbbf24" stroke="#fde68a" strokeWidth="2"/>}
      {outfit === 'beanie' && <g><path d="M31 34q2-20 29-20t29 20z" fill="#0f766e"/><path d="M30 33h60v7H30z" fill="#14b8a6"/><circle cx="60" cy="12" r="4" fill="#99f6e4"/></g>}
      {outfit === 'chef' && <g><path d="M38 26q-8-17 5-19q7-11 17-1q13-8 18 5q12 0 6 15z" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="2"/><path d="M38 27h44v6H38z" fill="#e2e8f0"/></g>}
      <path d="M42 115v5m36-5v5" stroke="#94a3b8" strokeWidth="5" strokeLinecap="round"/>
    </svg>
  );
}

type Turn = { role: 'user' | 'assistant'; content: string };

/** The server's AI answer (Cloudflare first, then the platform's own provider), or null when there is none.
 *  Never throws: Mujax then shows its built-in answer, as it always has. */
async function askAi(question: string, entryIds: string[], history: Turn[]): Promise<string | null> {
  if (question.length > 500) return null;
  try {
    const response = await http.post<{ data: { answer: string | null } }>('/mujax/ask', { question, entryIds, history }, { timeout: 35_000 });
    return response.data.data.answer;
  } catch {
    return null;
  }
}

/** Docked in the left menu: it is shown with the menu and goes away with it.
 *  On phones the menu is a drawer, so `navOpen` closes the panel when the drawer closes. */
export function M4OSMascot({ navOpen = true }: { navOpen?: boolean }) {
  const user = useAuthStore((state) => state.user);
  const { projectId } = useParams<{ projectId?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [mascot, setMascot] = useState<ReturnType<typeof createMascot> | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<MascotResult | null>(null);
  const [asking, setAsking] = useState(false);
  const [state, setState] = useState<MascotState>('idle');
  const [message, setMessage] = useState(stateCopy.idle);
  const [expression, setExpression] = useState<Expression>('idle');
  const [open, setOpen] = useState(false);
  // The last three questions and answers, so a follow-up is understood. Kept only while the app is open.
  const history = useRef<Turn[]>([]);

  useEffect(() => {
    let active = true;
    fetch('/mascot/knowledge.json')
      .then((response) => { if (!response.ok) throw new Error('Knowledge unavailable'); return response.json(); })
      .then((knowledge) => {
        if (!active) return;
        setMascot(createMascot(knowledge, {
          userName: user?.firstName,
          fetchJson: (path: string) => http.get(path).then((response) => response.data),
        }));
      })
      .catch(() => { /* The assistant stays disabled ("Loading…") if the answers file cannot be loaded. */ });
    return () => { active = false; };
  }, [user?.firstName]);

  useEffect(() => {
    const onMascotState = (event: Event) => {
      const detail = (event as CustomEvent<MascotEventDetail>).detail ?? {};
      if (detail.state && detail.state in stateCopy) {
        const next = detail.state;
        setState(next);
        setExpression(stateExpression[next]);
        setMessage(detail.message?.trim() || stateCopy[next]);
      }
    };
    window.addEventListener('m4os:mascot-state', onMascotState);
    return () => window.removeEventListener('m4os:mascot-state', onMascotState);
  }, []);

  useEffect(() => {
    if (navOpen) return;
    const desktop = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 768px)').matches;
    if (!desktop) setOpen(false);
  }, [navOpen]);

  async function askMujax() {
    const text = question.trim();
    if (!text || !mascot) return;
    setAsking(true); setAnswer(null); setState('thinking'); setExpression('think');
    try {
      const context = { projectId, isAdmin: user?.companyRole === 'super_admin', page: location.pathname };
      let result = await mascot.ask(text, context);
      if (result.needsAi) {
        const lastQuestion = history.current[history.current.length - 2]?.content ?? '';
        const entryIds = [...new Set([...mascot.retrieve(text, 4), ...mascot.retrieve(`${lastQuestion} ${text}`, 4)])].slice(0, 6);
        const reply = await askAi(text, entryIds, history.current);
        if (reply) result = mascot.aiResult(reply, context);
      }
      history.current = [...history.current, { role: 'user' as const, content: text.slice(0, 600) }, { role: 'assistant' as const, content: result.text.slice(0, 600) }].slice(-6);
      setAnswer(result); setState('done'); setExpression('happy');
    } catch {
      setAnswer({ kind: 'fallback', text: 'I could not answer just now. Please try again.' });
      setState('error'); setExpression('error');
    } finally { setAsking(false); }
  }

  function openMascotItem(id: string) {
    const target = mascot?.open(id, { projectId });
    if (target?.url) { navigate(target.url); setOpen(false); }
  }

  function go(path: string) { navigate(path); setOpen(false); }


  return (
    <div className="m4os-mascot-root mb-2 shrink-0" data-testid="m4os-mascot">
      {open && createPortal(
        <section className="panel tick-frame bg-base-800 fixed z-[60] bottom-4 left-4 right-4 md:right-auto md:left-[20.5rem] md:w-80 p-4 flex flex-col gap-2 shadow-xl" aria-label="Mujax assistant">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink-100">Mujax</div>
              <div className="text-xs text-ink-500">M4OS guide</div>
            </div>
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)} aria-label="Close Mujax panel">×</button>
          </div>
          <p className="text-xs text-ink-500" aria-live="polite">{message}</p>
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void askMujax(); }}>
            <input
              className="field-input min-w-0 flex-1"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder={mascot ? 'Ask about M4OS…' : 'Loading…'}
              disabled={!mascot || asking}
              aria-label="Ask Mujax"
            />
            <button type="submit" className="btn-primary" disabled={!mascot || asking || !question.trim()}>{asking ? '…' : 'Ask'}</button>
          </form>
          {answer && (
            <div className="max-h-64 overflow-y-auto border border-base-600 p-2 text-xs text-ink-100 flex flex-col gap-2" data-testid="mujax-answer">
              {answer.title && <strong>{answer.title}</strong>}
              <p>{answer.text}</p>
              {answer.steps && answer.steps.length > 0 && <ol className="list-decimal ps-4 flex flex-col gap-2">{answer.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>}
              {answer.watchOut?.map((item, index) => <p key={index} className="text-ink-500">Note: {item}</p>)}
              <div className="flex flex-wrap gap-2">
                {answer.link && <button type="button" className="btn-secondary" onClick={() => go(answer.link as string)}>Open in M4OS</button>}
                {answer.helpLink && <button type="button" className="btn-secondary" onClick={() => go(answer.helpLink as string)}>Help Centre</button>}
                {answer.suggestions?.map((item) => <button type="button" className="btn-secondary" key={item.id} onClick={() => openMascotItem(item.id)}>{item.label}</button>)}
              </div>
            </div>
          )}
        </section>,
        document.body,
      )}
      <button type="button" className="m4os-mascot-trigger panel bg-base-800 w-full flex items-center gap-2 p-2 pe-4 rounded-full" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label={open ? 'Close Mujax assistant' : 'Open Mujax assistant'}>
        <span className="m4os-mascot-avatar"><BoltArt expression={expression} outfit="none" move="idle" /></span>
        <span className="flex flex-col text-start"><strong className="text-xs text-ink-100">Mujax</strong><small className="text-xs text-ink-500 capitalize">{state}</small></span>
      </button>
      <style>{`
        .m4os-mascot-avatar{width:48px;height:48px;display:grid;place-items:center;border-radius:50%;background:radial-gradient(circle at 50% 30%,#24435a,#101c2d 72%);overflow:hidden}
        .m4os-bolt-art{width:49px;height:54px;overflow:visible;transform-origin:50% 90%}
        .m4os-move-idle{animation:m4os-bolt-sway 3.4s ease-in-out infinite}
        @keyframes m4os-bolt-sway{50%{transform:rotate(3deg) translateY(-2px)}}
        @media(prefers-reduced-motion:reduce){.m4os-mascot-root *{animation:none!important;transition:none!important}}
      `}</style>
    </div>
  );
}

export function setM4OSMascotState(state: MascotState, message?: string) {
  window.dispatchEvent(new CustomEvent<MascotEventDetail>('m4os:mascot-state', { detail: { state, message } }));
}
