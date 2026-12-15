import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuthStore } from '../../store/auth.store';
import { http } from '../../lib/api';
import { createMascot } from '../../lib/mascot.js';

type MascotState = 'idle' | 'thinking' | 'working' | 'done' | 'error';
type Expression = 'idle' | 'happy' | 'love' | 'wow' | 'sleepy' | 'think' | 'error' | 'dizzy' | 'angry' | 'wink' | 'star' | 'loading' | 'success' | 'cry' | 'meh' | 'focus';
type Outfit = 'none' | 'party' | 'grad' | 'phones' | 'crown' | 'beanie' | 'chef';
type Move = 'idle' | 'hop' | 'spin' | 'squish' | 'dance' | 'sleep';

type MascotEventDetail = { state?: MascotState; message?: string };

const expressions: Expression[] = ['idle', 'happy', 'love', 'wow', 'sleepy', 'think', 'error', 'dizzy', 'angry', 'wink', 'star', 'loading', 'success', 'cry', 'meh', 'focus'];
const outfits: { value: Outfit; label: string }[] = [
  { value: 'none', label: 'No outfit' }, { value: 'party', label: 'Party hat' },
  { value: 'grad', label: 'Graduation cap' }, { value: 'phones', label: 'Headphones' },
  { value: 'crown', label: 'Crown' }, { value: 'beanie', label: 'Beanie' }, { value: 'chef', label: 'Chef hat' },
];
const moves: Move[] = ['idle', 'hop', 'spin', 'squish', 'dance', 'sleep'];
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
      <g aria-label="Official M4OS logo"><rect x="41" y="92" width="38" height="22" rx="4" fill="#080b12" stroke="#64748b" strokeWidth=".8"/><image x="43" y="93" width="34" height="20" href="data:image/jpeg;base64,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" preserveAspectRatio="xMidYMid meet"/></g>
      {outfit === 'party' && <path d="M43 27L57 2L71 27Z" fill="#fb923c" stroke="#fed7aa" strokeWidth="2"/>}
      {outfit === 'grad' && <g><path d="M34 25l26-12 26 12-26 12z" fill="#334155"/><path d="M78 26v12" stroke="#fbbf24" strokeWidth="2"/><circle cx="78" cy="40" r="2" fill="#fbbf24"/></g>}
      {outfit === 'crown' && <path d="M37 29l4-17 13 10 6-15 7 15 13-10 4 17Z" fill="#fbbf24" stroke="#fde68a" strokeWidth="2"/>}
      {outfit === 'beanie' && <g><path d="M31 34q2-20 29-20t29 20z" fill="#0f766e"/><path d="M30 33h60v7H30z" fill="#14b8a6"/><circle cx="60" cy="12" r="4" fill="#99f6e4"/></g>}
      {outfit === 'chef' && <g><path d="M38 26q-8-17 5-19q7-11 17-1q13-8 18 5q12 0 6 15z" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="2"/><path d="M38 27h44v6H38z" fill="#e2e8f0"/></g>}
      <path d="M42 115v5m36-5v5" stroke="#94a3b8" strokeWidth="5" strokeLinecap="round"/>
    </svg>
  );
}

export function M4OSMascot() {
  const user = useAuthStore((state) => state.user);
  const { projectId } = useParams<{ projectId?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [mascot, setMascot] = useState<ReturnType<typeof createMascot> | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<any>(null);
  const [asking, setAsking] = useState(false);
  const [state, setState] = useState<MascotState>('idle');
  const [message, setMessage] = useState(stateCopy.idle);
  const [expression, setExpression] = useState<Expression>('idle');
  const [outfit, setOutfit] = useState<Outfit>('none');
  const [move, setMove] = useState<Move>('idle');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/mascot/knowledge.json')
      .then((response) => { if (!response.ok) throw new Error('Knowledge unavailable'); return response.json(); })
      .then((knowledge) => {
        if (!active) return;
        setMascot(createMascot(knowledge, {
          userName: user?.firstName,
          fetchJson: (path: string) => http.get(path).then((response) => response.data),
          onUnanswered: (text: string) => console.info('[Mujax] unanswered:', text),
        }));
      })
      .catch((error) => console.warn('[Mujax] Could not load knowledge base', error));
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
    if (state === 'idle') setExpression('idle');
  }, [state]);
  async function askMujax(value = question) {
    const text = value.trim();
    if (!text || !mascot) return;
    setQuestion(text); setAsking(true); setAnswer(null); setState('thinking'); setExpression('think');
    try {
      const result = await mascot.ask(text, { projectId, isAdmin: user?.companyRole === 'super_admin', page: location.pathname });
      setAnswer(result); setState('done'); setExpression('happy');
    } catch {
      setAnswer({ kind: 'fallback', text: 'I could not answer just now. Please try again.' });
      setState('error'); setExpression('error');
    } finally { setAsking(false); }
  }
  function openMascotItem(id: string) {
    const target = mascot?.open(id, { projectId });
    if (target?.url) navigate(target.url);
  }

  return (
    <div className="m4os-mascot-root" data-testid="m4os-mascot">
      {open && (
        <section className="m4os-mascot-panel" aria-label="Mujax assistant">
          <div className="m4os-mascot-panel-head">
            <div><strong>Mujax</strong><span>M4OS guide · English / العربية</span></div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close Mujax panel">×</button>
          </div>
          <p className="m4os-mascot-message" aria-live="polite">{message}</p>
          <form className="m4os-mujax-ask" onSubmit={(event) => { event.preventDefault(); void askMujax(); }}>
            <input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={mascot ? 'Ask Mujax about M4OS…' : 'Loading Mujax knowledge…'} disabled={!mascot || asking} aria-label="Ask Mujax" />
            <button type="submit" disabled={!mascot || asking || !question.trim()}>{asking ? '…' : 'Ask'}</button>
          </form>
          {answer && <div className="m4os-mujax-answer" dir={/[\u0600-\u06ff]/.test(answer.text || '') ? 'rtl' : 'auto'}>
            <strong>{answer.title || answer.kind}</strong><p>{answer.text}</p>
            {answer.steps?.length > 0 && <ol>{answer.steps.map((step: string, index: number) => <li key={index}>{step}</li>)}</ol>}
            {answer.watchOut?.map((item: string, index: number) => <p key={index}>Note: {item}</p>)}
            {answer.link && <button type="button" onClick={() => navigate(answer.link)}>Open in M4OS</button>}
            {answer.helpLink && <button type="button" onClick={() => navigate(answer.helpLink)}>Help Centre</button>}
            {answer.suggestions?.map((item: any) => <button type="button" key={item.id} onClick={() => openMascotItem(item.id)}>{item.label}</button>)}
          </div>}
          <label>Expression<select value={expression} onChange={(e) => setExpression(e.target.value as Expression)}>{expressions.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <label>Outfit<select value={outfit} onChange={(e) => setOutfit(e.target.value as Outfit)}>{outfits.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
          <label>Animation<select value={move} onChange={(e) => setMove(e.target.value as Move)}>{moves.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <div className="m4os-mascot-actions">
            <button type="button" onClick={() => { setState('thinking'); setExpression('think'); setMessage(stateCopy.thinking); }}>Thinking</button>
            <button type="button" onClick={() => { setState('done'); setExpression('success'); setMessage(stateCopy.done); setMove('hop'); }}>Celebrate</button>
            <button type="button" onClick={() => { setState('idle'); setExpression('idle'); setMessage(stateCopy.idle); setMove('idle'); }}>Reset</button>
          </div>
          <small>App integrations can control Mujax with the <code>m4os:mascot-state</code> browser event.</small>
        </section>
      )}
      <button type="button" className="m4os-mascot-trigger" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label={open ? 'Close Mujax assistant' : 'Open Mujax assistant'}>
        <span className="m4os-mascot-avatar"><BoltArt expression={expression} outfit={outfit} move={move}/></span>
        <span className="m4os-mascot-status"><strong>Mujax</strong><small>{state}</small></span>
        <span className={`m4os-mascot-indicator is-${state}`} />
      </button>
      <style>{`
        .m4os-mascot-root{position:fixed;right:20px;bottom:82px;z-index:70;font-family:inherit;color:#e2e8f0}
        .m4os-mascot-trigger{display:flex;align-items:center;gap:10px;padding:7px 13px 7px 7px;border:1px solid rgba(148,163,184,.24);border-radius:999px;background:rgba(15,23,42,.94);box-shadow:0 12px 36px rgba(2,6,23,.38);backdrop-filter:blur(16px);color:inherit;cursor:pointer;transition:transform .2s,border-color .2s}
        .m4os-mascot-trigger:hover{transform:translateY(-2px);border-color:rgba(45,212,191,.55)}
        .m4os-mascot-avatar{width:48px;height:48px;display:grid;place-items:center;border-radius:50%;background:radial-gradient(circle at 50% 30%,#24435a,#101c2d 72%);overflow:hidden}
        .m4os-bolt-art{width:49px;height:54px;overflow:visible;transform-origin:50% 90%}
        .m4os-mascot-status{display:grid;text-align:left;gap:1px}.m4os-mascot-status strong{font-size:12px;letter-spacing:.02em}.m4os-mascot-status small{font-size:10px;color:#94a3b8;text-transform:capitalize}
        .m4os-mascot-indicator{width:7px;height:7px;border-radius:50%;background:#2dd4bf;box-shadow:0 0 10px currentColor}
        .m4os-mascot-indicator.is-thinking,.m4os-mascot-indicator.is-working{background:#fbbf24}.m4os-mascot-indicator.is-done{background:#4ade80}.m4os-mascot-indicator.is-error{background:#fb7185}
        .m4os-mascot-panel{position:absolute;right:0;bottom:66px;width:min(300px,calc(100vw - 32px));padding:16px;border:1px solid rgba(148,163,184,.22);border-radius:18px;background:rgba(12,20,34,.98);box-shadow:0 18px 50px rgba(2,6,23,.5);display:grid;gap:12px}
        .m4os-mascot-panel-head{display:flex;justify-content:space-between;align-items:center}.m4os-mascot-panel-head div{display:grid;gap:2px}.m4os-mascot-panel-head strong{font-size:15px}.m4os-mascot-panel-head span,.m4os-mascot-panel small{font-size:10px;color:#94a3b8}.m4os-mascot-panel-head button{font-size:22px;color:#94a3b8;padding:0 5px}
        .m4os-mascot-message{margin:0;padding:10px 12px;border-radius:10px;background:rgba(45,212,191,.08);color:#cbd5e1;font-size:12px}
        .m4os-mascot-panel label{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:11px;color:#cbd5e1;text-transform:capitalize}
        .m4os-mascot-panel select{width:145px;padding:7px 9px;border:1px solid #334155;border-radius:8px;background:#172338;color:#e2e8f0;font:inherit;text-transform:capitalize}
        .m4os-mascot-actions{display:flex;gap:6px}.m4os-mascot-actions button{flex:1;padding:7px 4px;border:1px solid #334155;border-radius:8px;font-size:10px;color:#cbd5e1}.m4os-mascot-actions button:hover{background:#1e3a4b;border-color:#2dd4bf}
        .m4os-mascot-panel code{color:#5eead4}
        .m4os-mujax-ask{display:flex;gap:6px}.m4os-mujax-ask input{min-width:0;flex:1;padding:9px 10px;border:1px solid #334155;border-radius:9px;background:#172338;color:#e2e8f0;font:inherit;font-size:12px}.m4os-mujax-ask button,.m4os-mujax-answer button{padding:8px 10px;border:1px solid #2dd4bf66;border-radius:8px;color:#99f6e4;font-size:11px}.m4os-mujax-answer{max-height:260px;overflow:auto;padding:10px;border:1px solid #334155;border-radius:10px;background:#101c2d;font-size:12px;line-height:1.55}.m4os-mujax-answer p{margin:5px 0}.m4os-mujax-answer ol{padding-left:20px;margin:8px 0}.m4os-mujax-answer li{margin:4px 0}.m4os-mujax-answer button{margin:6px 5px 0 0}
        .m4os-move-idle{animation:m4os-bolt-sway 3.4s ease-in-out infinite}.m4os-move-hop{animation:m4os-bolt-hop .8s cubic-bezier(.2,.8,.3,1) infinite}.m4os-move-spin{animation:m4os-bolt-spin 1.4s ease-in-out infinite}.m4os-move-squish{animation:m4os-bolt-squish 1s ease-in-out infinite}.m4os-move-dance{animation:m4os-bolt-dance .7s ease-in-out infinite alternate}.m4os-move-sleep{animation:m4os-bolt-sleep 3s ease-in-out infinite}
        @keyframes m4os-bolt-sway{50%{transform:rotate(3deg) translateY(-2px)}}@keyframes m4os-bolt-hop{0%,100%{transform:translateY(0) scale(1)}35%{transform:translateY(-9px) scale(.96,1.05)}65%{transform:translateY(0) scale(1.06,.92)}}@keyframes m4os-bolt-spin{50%{transform:rotate(180deg)}}@keyframes m4os-bolt-squish{50%{transform:scale(1.12,.84)}}@keyframes m4os-bolt-dance{to{transform:rotate(-9deg) translateY(-3px)}}@keyframes m4os-bolt-sleep{50%{transform:rotate(-5deg) translateY(2px)}}
        @media(max-width:640px){.m4os-mascot-root{right:12px;bottom:78px}.m4os-mascot-trigger{gap:7px;padding-right:10px}.m4os-mascot-avatar{width:42px;height:42px}.m4os-bolt-art{width:44px;height:49px}}
        @media(prefers-reduced-motion:reduce){.m4os-mascot-root *,.m4os-mascot-root *:before,.m4os-mascot-root *:after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
      `}</style>
    </div>
  );
}

export function setM4OSMascotState(state: MascotState, message?: string) {
  window.dispatchEvent(new CustomEvent<MascotEventDetail>('m4os:mascot-state', { detail: { state, message } }));
}
