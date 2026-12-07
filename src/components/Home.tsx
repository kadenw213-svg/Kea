// Home (2026-12-03 redesign, research/2026-12-03-home-audit.md): "Up next, Continue, New" on one screen.
//  - One box: find a file, run a command, or ask Kea (home/HomeBox.tsx). Ctrl+K or / puts the cursor there.
//  - Up next (left): one big action, then what's due, the next class and the missing count (home/UpNext.tsx). Someone
//    at work sees their next shift and to-do, and their AI folders.
//  - Continue (right): the last few files, as a list with why each is there (home/Continue.tsx).
//  - New: one small row (home/Create.tsx).
// The full file browser is Files (home/FilesPage.tsx), a place in the rail shown in this same tab.
// Fixed-height rows and placeholders, so nothing jumps while data loads; no previews and no folding here.
import { useEffect, useState } from 'react';
import { LayoutGrid, LogIn, Plug, X } from 'lucide-react';
import { SupportLink } from './scholar/HubAccount';
import { NewProjectDialog } from './home/NewProject';
import { TemplateGallery } from './home/Templates';
import { navKeys } from './home/UpNext';
import { Board } from './home/Board';
import { FilesPage } from './home/FilesPage';
import { focusHomeBox, useHomeView } from './home/homeNav';
import { openSettings, useSetting, useSettings } from '../lib/settings';
import { useAreas } from '../lib/areas';
import { signInWithGoogle, useHubStatus } from './account/hubStore';

const KEYS: [string, string][] = [
  ['Ctrl+K or /', 'Search files, run a command, or ask Kea'],
  ['Ctrl+Enter', 'Ask Kea what you typed'],
  ['↓ ↑', 'Move through Up next and Continue'],
  ['Menu key or Shift+F10', 'A file’s menu (pin, show in folder…)'],
  ['Ctrl+N', 'New document'],
  ['Ctrl+O', 'Open a file'],
  ['Ctrl+1 … Ctrl+6', 'Home, Calendar, School, Work, Files, Pipelines'],
  ['?', 'This list']
];
function KeysDialog() {
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && useHomeView.setState({ keys: false })} onKeyDown={(e) => e.key === 'Escape' && useHomeView.setState({ keys: false })}>
      <div className="dialog kh-keys" role="dialog" aria-label="Keyboard shortcuts">
        <h2>Keyboard shortcuts</h2>
        <dl>
          {KEYS.map(([k, what]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <div className="dialog-actions">
          <button className="btn primary sm" autoFocus onClick={() => useHomeView.setState({ keys: false })}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/** Signed out: one quiet line at the bottom (so nothing above it moves when the account status arrives). */
function SignInLine() {
  const status = useHubStatus();
  const hidden = useSetting<boolean>('home.signInHidden') === true;
  if (!status || status.state !== 'none' || hidden) return null;
  return (
    <p className="kh-signin">
      <LogIn size={14} /> Sign in to use Kea’s AI and keep your files on all your devices.
      <button className="btn link sm" onClick={() => signInWithGoogle()}>
        Sign in
      </button>
      <button className="icon-btn sm" aria-label="Hide this" title="Hide this" onClick={() => useSettings.getState().set({ 'home.signInHidden': true })}>
        <X size={13} />
      </button>
    </p>
  );
}

export function HomeScreen({ visible }: { visible: boolean }) {
  const view = useHomeView((s) => s.view);
  const keys = useHomeView((s) => s.keys);
  const editing = useHomeView((s) => s.customize);
  const areas = useAreas();
  const docs = areas.includes('documents');
  const [templates, setTemplates] = useState(false);

  // The first time Home shows, the cursor waits in the box (type to find, run or ask).
  useEffect(() => {
    if (visible && view === 'home' && !document.activeElement?.closest('input, textarea, [contenteditable="true"], .scrim')) focusHomeBox();
  }, []);

  return (
    <>
      <NewProjectDialog />
      {templates && <TemplateGallery onClose={() => setTemplates(false)} />}
      {keys && <KeysDialog />}
      {view === 'files' && docs ? (
        <FilesPage visible={visible} />
      ) : (
        <div className="home kh-scroll">
          <div className={`kh ${editing ? 'kh-editing' : ''}`} onKeyDown={editing ? undefined : navKeys}>
            {areas.length === 0 && <p className="kh-note">Every area of Kea is turned off. Turn one on in Settings → Home.</p>}
            <Board visible={visible} onTemplates={() => setTemplates(true)} editing={editing} setEditing={(on) => useHomeView.setState({ customize: on })} />
            <div className="kh-foot">
              <SignInLine />
              {!editing && (
                <button className="kh-link kh-customize" onClick={() => useHomeView.setState({ customize: true })} title="Move, resize, add and remove what’s on Home">
                  <LayoutGrid size={13} /> Customize Home
                </button>
              )}
              {!editing && (
                <button className="kh-link kh-customize" onClick={() => openSettings('connections')} title="Your Kea account, Google, AI, drives, class sites, phone and apps: see what’s connected and add more">
                  <Plug size={13} /> Connections
                </button>
              )}
              <SupportLink />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
