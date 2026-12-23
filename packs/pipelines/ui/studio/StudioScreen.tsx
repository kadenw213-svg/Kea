// Studio (Kea P9): the pipelines place on the rail, so Home stays clean. From the top:
// - "Describe what you want": opens a new pipeline with the AI panel and the text already typed in;
// - what's waiting for you (checkpoints, picks, recordings), each with a button that jumps to the run (a run with no
//   tab open is answered right here);
// - the post queue (2026-12-11, SocialQueue.tsx): social posts waiting for Approve, and phones that approve;
// - active triggers at a glance (which pipelines start on their own, and when next);
// - My pipelines (Kea 0.143): the pipelines folder with its folders (PipelineLibrary.tsx); new pipelines and templates
//   are saved into the folder shown;
// - recent pipelines;
// - Usage (Kea 0.143): what pipelines spent, by pipeline, day, month and service (packs/pipelines/ui/flow/UsageView.tsx);
// - "Start empty" and "Import a pipeline file" (Kea 0.167: no templates; the sidebar plans each pipeline with the person).
import { useEffect, useState } from 'react';
import { ArrowRight, Bell, Clock, FileDown, FilePlus2, Sparkles, Workflow, X, Zap } from 'lucide-react';
import { api, type RecentEntry } from '../../../../src/core/packs/api/api';
import { useTabs } from '../../../../src/core/packs/api/store';
import { openPaths } from '../../../../src/core/packs/api/open';
import { untitledName } from '../../../../src/core/packs/api/fileNames';
import { serializeFlow, type Template } from '../../lib/format';
import { triggers, ago, type ActivePipeline } from '../../lib/triggerApi';
import { useWaitingRuns, useStudio, dismissTold } from '../../lib/waiting';
import { setAssistantOpen, setDraft } from '../../../../src/core/packs/api/assistantStore';
import { AskPanel } from '../flow/RunLog';
import { WaitingList } from '../../../../src/core/packs/api/WaitingList';
import { SocialQueue } from '../../../../src/core/packs/api/SocialQueue';
import { PipelineLibrary } from './PipelineLibrary';
import { UsageOverview } from '../flow/UsageView';
import { createInLibrary, importPipeline } from '../../lib/library';
import { toast } from '../../../../src/core/packs/api/store';
import type { Flow } from '../../lib/types';
import '../flow/flow.css';
import './studio.css';

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** A new pipeline tab (empty, or from a template); returns its tab id. */
function newTab(from?: Template): string {
  const tabs = useTabs.getState();
  const taken = tabs.tabs.filter((t) => !t.path).map((t) => t.name);
  if (!from) return tabs.addTab({ kind: 'flow', name: untitledName('flow', taken), path: null, data: null });
  const name = `${from.name.replace(/[<>:"/\\|?*]/g, ' ').trim()}.keaflow`;
  return tabs.addTab({ kind: 'flow', name, path: null, data: new TextEncoder().encode(serializeFlow(from.make())) });
}

/**
 * A new pipeline from a template, saved straight into the folder shown in My pipelines (Kea 0.143) and opened; an
 * unsaved tab when the pipelines folder can't be written.
 */
async function importFile(folder: string) {
  try {
    const got = await importPipeline(folder);
    if (!got) return;
    await openPaths([got.path]);
    toast(got.connect.length ? `Imported. Connect your own: ${got.connect.slice(0, 4).join('; ')}${got.connect.length > 4 ? '…' : ''}` : 'Imported into My pipelines.', 'success');
  } catch (e: any) {
    toast(String(e?.message || e).replace(/^Error: /, ''), 'error');
  }
}

async function newPipeline(folder: string, from?: Template) {
  try {
    const p = await createInLibrary(folder, from ? from.name : 'New pipeline', from ? from.make() : blankFlow());
    await openPaths([p]);
  } catch {
    newTab(from);
  }
}
const blankFlow = (): Flow => ({ v: 1, name: 'New pipeline', nodes: [], edges: [] });

function Describe() {
  const [text, setText] = useState('');
  const go = () => {
    const id = newTab();
    setDraft(id, text.trim());
    setTimeout(() => setAssistantOpen(true, id), 60);
    setText('');
  };
  return (
    <div className="sd-describe" data-testid="studio-describe">
      <Sparkles size={18} className="sd-describe-ic" />
      <textarea
        className="input"
        rows={2}
        placeholder="Describe what you want to automate, for example “each Monday, find 5 video ideas from trending searches and save them in a document”"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && text.trim()) {
            e.preventDefault();
            go();
          }
        }}
        aria-label="Describe what you want to automate"
      />
      <button className="btn primary" disabled={!text.trim()} onClick={go} data-testid="studio-describe-go" title="Open a new pipeline with the AI, your words already typed in">
        Build it <ArrowRight size={15} />
      </button>
    </div>
  );
}

function ActiveTriggers() {
  const [list, setList] = useState<ActivePipeline[] | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      triggers
        .list()
        .then((l) => live && setList(l))
        .catch(() => live && setList([]));
    read();
    const off = triggers.onChanged?.(read);
    const id = setInterval(read, 60_000);
    return () => {
      live = false;
      off?.();
      clearInterval(id);
    };
  }, []);
  const on = (list || []).filter((p) => p.active);
  return (
    <section className="sd-card" data-testid="studio-triggers">
      <h3 className="sd-h">
        <Zap size={15} /> Starts on its own
      </h3>
      {!list ? (
        <div className="fl-help">…</div>
      ) : !on.length ? (
        <p className="fl-help">No pipeline starts by itself yet. Give one a start like Schedule, File in folder or Google Form, publish it and switch it on.</p>
      ) : (
        <ul className="sd-list">
          {on.map((p) => (
            <li key={p.path}>
              <button className="sd-row" onClick={() => openPaths([p.path])} title={p.path}>
                <Workflow size={15} />
                <span className="sd-row-main">
                  <b>{p.name}</b>
                  <span className="fl-help">
                    {p.missing
                      ? 'The file is missing'
                      : p.error
                      ? p.error
                      : p.triggers.map((t) => `${t.title}${t.nextRun ? ` · next ${ago(t.nextRun)}` : t.lastFired ? ` · last ${ago(t.lastFired)}` : ''}`).join('; ')}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Recent() {
  const [recent, setRecent] = useState<RecentEntry[] | null>(null);
  useEffect(() => {
    api
      .getRecent()
      .then((r) => setRecent(r.filter((x) => /\.keaflow$/i.test(x.path)).slice(0, 8)))
      .catch(() => setRecent([]));
  }, []);
  return (
    <section className="sd-card" data-testid="studio-recent">
      <h3 className="sd-h">
        <Clock size={15} /> Recent pipelines
      </h3>
      {!recent ? (
        <div className="fl-help">…</div>
      ) : !recent.length ? (
        <p className="fl-help">Pipelines you open show here.</p>
      ) : (
        <ul className="sd-list">
          {recent.map((r) => (
            <li key={r.path}>
              <button className="sd-row" onClick={() => openPaths([r.path])} title={r.path}>
                <Workflow size={15} />
                <span className="sd-row-main">
                  <b>{fileName(r.path).replace(/\.keaflow$/i, '')}</b>
                  <span className="fl-help">{when(r.openedAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Runs with no tab open (started from a file in the background) are answered here. */
function Background() {
  const runs = useWaitingRuns().filter((r) => r.key.startsWith('bg:'));
  const open = useStudio((s) => s.open);
  if (!runs.length) return null;
  return (
    <div className="sd-bg">
      {runs.map((r) => (
        <div key={r.key} className={`sd-bg-run ${open === r.key ? 'on' : ''}`}>
          <b>{r.name}</b>
          <AskPanel ask={r.ask} />
        </div>
      ))}
    </div>
  );
}

function Told() {
  const told = useStudio((s) => s.told);
  if (!told.length) return null;
  return (
    <section className="sd-card">
      <h3 className="sd-h">
        <Bell size={15} /> What your pipelines told you
      </h3>
      <ul className="sd-list">
        {told.slice(0, 6).map((t) => (
          <li key={t.id} className="sd-told">
            <span className="sd-row-main">
              <b>{t.title}</b>
              <span className="fl-help">
                {t.message} · {when(t.at)}
              </span>
            </span>
            {t.files[0] && (
              <button className="btn sm ghost" onClick={() => openPaths(t.files.slice(0, 4))}>
                Open
              </button>
            )}
            <button className="icon-btn sm" title="Dismiss" onClick={() => dismissTold(t.id)}>
              <X size={13} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function StudioScreen() {
  // (The folder My pipelines shows: new pipelines and templates are saved there.)
  const [folder, setFolder] = useState(() => {
    try {
      return localStorage.getItem('kea.pipelines.folderShown') || '';
    } catch {
      return '';
    }
  });
  const showFolder = (rel: string) => {
    setFolder(rel);
    try {
      localStorage.setItem('kea.pipelines.folderShown', rel);
    } catch {}
  };
  return (
    <div className="studio" data-testid="studio">
      <div className="sd-page">
        <header className="sd-head">
          <h1>Pipelines</h1>
          <p>Automate anything, step by step: answer emails, build reports, sort files, post content. The AI writes or edits, Kea’s editors do their part, and it stops when it needs you. Describe what you want in the sidebar: it asks until the plan is clear, then builds it. Or build one by hand, or import a pipeline file.</p>
        </header>
        <Describe />
        <WaitingList title="Waiting for you" />
        <SocialQueue />
        <Background />
        <PipelineLibrary folder={folder} setFolder={showFolder} blank={blankFlow} />
        <div className="sd-grid">
          <ActiveTriggers />
          <Recent />
        </div>
        <Told />
        <UsageOverview />
        {/* (Kea 0.167: no templates. A pipeline built with the AI for your exact goal does better than any template;
            someone else's pipeline comes as a file they exported.) */}
        <section className="sd-templates">
          <div className="sd-templates-head">
            <h2>Start a pipeline</h2>
          </div>
          <div className="sd-start-row">
            <button className="btn sm ghost" onClick={() => newPipeline(folder)} data-testid="studio-empty">
              <FilePlus2 size={15} /> Start empty
            </button>
            <button className="btn sm ghost" onClick={() => void importFile(folder)} data-testid="studio-import">
              <FileDown size={15} /> Import a pipeline file…
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
