import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageHeader } from '../components/layout/PageHeader';
import { useAuthStore } from '../store/auth.store';
import { PrompterView } from '../components/prompter/PrompterView';
import {
  DEFAULT_SETTINGS, MAX_SCRIPT_CHARS, countWords, formatClock, loadScripts, parseScript, readingSeconds, saveScripts, type PrompterSettings, type SavedScript,
} from '../lib/prompter/script';

// Script reader: a teleprompter for recording walkthrough, training and update
// videos. Scripts are kept in this browser; nothing is uploaded.

interface PipWindow extends Window { document: Document }
interface PipApi { requestWindow(options?: { width?: number; height?: number }): Promise<PipWindow> }
const pipApi = (): PipApi | null => {
  const api = (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
  return api ?? null;
};

const SAMPLE = `# Site walkthrough
Good morning. Today I will walk you through the slab reinforcement before the pour.

Start at gridline C and show the cover spacers.
[Pause: show the drawing on screen]

Next, the clash at the riser. Point to the sleeve and the main bar.`;

const newId = () => `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export default function ScriptReaderPage() {
  const userId = useAuthStore((s) => s.user?.id);
  const [scripts, setScripts] = useState<SavedScript[]>(() => loadScripts(userId));
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [title, setTitle] = useState('New script');
  const [text, setText] = useState(SAMPLE);
  const [notice, setNotice] = useState('');
  const [prompting, setPrompting] = useState(false);
  const prompterShown = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [settings, setSettings] = useState<PrompterSettings>(DEFAULT_SETTINGS);
  const [pip, setPip] = useState<PipWindow | null>(null);
  const [runKey, setRunKey] = useState(0);
  const position = useRef(0);
  const opening = useRef(false);
  const supportsFloat = typeof window !== 'undefined' && pipApi() !== null;

  const lines = useMemo(() => parseScript(text), [text]);
  const words = countWords(text);

  useEffect(() => () => { pip?.close(); }, [pip]);

  const restart = useCallback(() => { position.current = 0; setRunKey((k) => k + 1); setPlaying(false); }, []);

  const openFloating = async () => {
    const api = pipApi();
    if (!api || opening.current) return;
    opening.current = true;
    try {
      const w = await api.requestWindow({ width: 460, height: 260 });
      w.document.body.style.margin = '0';
      w.document.body.style.background = '#161616';
      w.addEventListener('pagehide', () => { setPip((cur) => (cur === w ? null : cur)); setPlaying(false); });
      setPip(w);
      setPrompting(true);
      setNotice('The prompter is floating. Drag it under your camera, then press Play.');
    } catch {
      setNotice('The floating window could not open. Use the prompter on this page instead.');
    } finally {
      opening.current = false;
    }
  };

  const startHere = () => {
    if (lines.length === 0) { setNotice('Add some script text first.'); return; }
    position.current = 0;
    setRunKey((k) => k + 1);
    setPrompting(true);
    setPlaying(false);
    setNotice('');
  };

  const stopPrompter = () => { pip?.close(); setPip(null); setPrompting(false); setPlaying(false); prompterShown.current = false; };

  const persist = (list: SavedScript[]): boolean => {
    setScripts(list);
    const ok = saveScripts(userId, list);
    if (!ok) setNotice('Could not save in this browser. Copy your script somewhere safe.');
    return ok;
  };

  const save = () => {
    const name = title.trim() || 'Untitled script';
    const now = Date.now();
    if (currentId && scripts.some((s) => s.id === currentId)) {
      if (persist(scripts.map((s) => (s.id === currentId ? { ...s, title: name, text, updatedAt: now } : s)))) setNotice('Saved in this browser.');
    } else {
      const id = newId();
      setCurrentId(id);
      if (persist([{ id, title: name, text, updatedAt: now }, ...scripts])) setNotice('Saved in this browser.');
    }
  };

  const open = (s: SavedScript) => { setCurrentId(s.id); setTitle(s.title); setText(s.text); setNotice(''); };
  const remove = () => {
    if (!currentId) return;
    const ok = persist(scripts.filter((s) => s.id !== currentId));
    setCurrentId(null); setTitle('New script'); setText('');
    if (ok) setNotice('Script deleted from this browser.');
  };
  const newScript = () => { setCurrentId(null); setTitle('New script'); setText(''); setNotice(''); };

  const view = (height: number | string) => (
    <PrompterView
      key={runKey}
      lines={lines}
      playing={playing}
      settings={settings}
      positionRef={position}
      height={height}
      onPlayingChange={setPlaying}
      onSettingsChange={setSettings}
      onRestart={restart}
      onClose={stopPrompter}
    />
  );

  return (
    <div>
      <PageHeader title="Script reader" subtitle="A teleprompter for recording videos. Scripts stay on this device" />
      <div className="p-4 sm:p-6 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="panel p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-ink-100">Saved scripts</p>
              <button type="button" className="btn-secondary !px-4 !py-2" onClick={newScript}>New</button>
            </div>
            {scripts.length === 0 ? (
              <p className="text-xs text-ink-500">No saved scripts yet. Write one and press Save.</p>
            ) : (
              <ul className="space-y-2">
                {scripts.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      className={`w-full text-left text-sm px-4 py-2 rounded-lg border ${s.id === currentId ? 'border-base-500 bg-base-800' : 'border-base-600/60'}`}
                      onClick={() => open(s)}
                    >
                      {s.title}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-ink-500">Saved scripts live in this browser only. Clearing site data or using another device will not bring them back.</p>
          </div>

          <div className="lg:col-span-2 panel p-4 space-y-4">
            <div className="space-y-2">
              <label className="field-label" htmlFor="script-title">Title</label>
              <input id="script-title" className="field-input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="field-label" htmlFor="script-text">Script</label>
              <textarea
                id="script-text"
                className="field-input font-mono text-sm"
                rows={12}
                value={text}
                maxLength={MAX_SCRIPT_CHARS}
                onChange={(e) => setText(e.target.value)}
                placeholder="Paste or type your script"
              />
              <p className="text-xs text-ink-500">
                {words} words, about {formatClock(readingSeconds(text))} at a normal speaking pace. Put a note to yourself in square brackets on its own line, for example [Pause: show RFI-0142]. Start a line with # for a heading.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn-primary !px-4 !py-2" onClick={startHere}>Start prompter</button>
              {supportsFloat && (
                <button type="button" className="btn-secondary !px-4 !py-2" disabled={!!pip || lines.length === 0} onClick={() => void openFloating()}>
                  Float near camera
                </button>
              )}
              <button type="button" className="btn-secondary !px-4 !py-2" onClick={save}>Save</button>
              <button type="button" className="btn-secondary !px-4 !py-2" disabled={!currentId} onClick={remove}>Delete</button>
            </div>
            {!supportsFloat && (
              <p className="text-xs text-ink-500">Floating over other windows needs desktop Chrome or Edge. Here, the prompter shows on this page.</p>
            )}
            {notice && <p className="text-xs text-ink-300" role="status">{notice}</p>}
          </div>
        </div>

        {prompting && !pip && (
          // Scrolled into view when it opens: it sits below the editor and
          // used to open out of sight (user test 19 Dec 2026).
          <div className="panel p-4 space-y-2" ref={(el) => { if (el && !prompterShown.current) { prompterShown.current = true; el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }}>
            {view(360)}
            <p className="text-xs text-ink-500">Space plays and pauses. Up and down arrows change the speed. Scroll by hand at any time.</p>
          </div>
        )}
        {prompting && pip && createPortal(view('100vh'), pip.document.body)}
        {prompting && pip && (
          <div className="panel p-4 text-sm text-ink-300">The prompter is in its own window. Close that window to bring it back here.</div>
        )}
      </div>
    </div>
  );
}
