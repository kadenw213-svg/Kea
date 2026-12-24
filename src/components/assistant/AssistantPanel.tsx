import { chooseRoute } from '../../core/account/plusUi';
import { useEffect, useMemo, useRef, useState } from 'react';
import { RateAnswer } from './RateAnswer';
import { Sparkles, X, Settings2, Trash2, Square, ArrowUp, Eye, Check, AlertCircle, ChevronRight, KeyRound, ExternalLink, Wrench, Paperclip, FileText, Gauge, RefreshCw, LogIn } from 'lucide-react';
import MarkdownIt from 'markdown-it';
import { openSettings, setting, useSettings } from '../../core/settings';
import { useTabs, editorRegistry, toast } from '../../store';
import { api, type PlanUsage } from '../../lib/api';
import { ask, stop, clear, noteAnswer } from '../../lib/assistant';
import { useAiProvider, useEngineChoice } from '../../core/account/plusUi';
import { addAttachment, isAttachable, ATTACHABLE, type Attachment } from '../../lib/attachments';
import { useAssistant, useAssistantOpen, setAssistantOpen, emptyChat, draftOf, setDraft, setFocus, INTERNAL_STEPS, type ChatItem } from './assistantStore';
import { AssignmentChip, AssignmentPicker } from './AssignmentPicker';
import { ProjectChip } from './ProjectChip';
import { ChatTitle, ChatEmpty } from './ChatPage';
import { UsageMenu } from './UsageMenu';
import { EnginePicker } from './EnginePicker';
import { BuildChip } from './BuildChip';
import { DocNotesButton } from './DocNotesDialog';

const BAR_KINDS = new Set(['doc', 'sheet', 'slides']);
import { DraftCard } from './DraftCard';
import { AskCard } from './AskCard';
import { StartCard } from './StartCard';
import { NotesLine } from './NotesList';
import { JobLine } from './JobLine';
import { visibleText } from '../../lib/notesCore';
import { answerAsk, openAsk } from '../../lib/askPerson';
import { useAssignments } from '../../../packs/school/lib/assignmentContext';
import { fileKey } from '../../lib/fileKey';
import { usePackOn } from '../../core/packs/registry';
import '../../styles/ai.css';
import { TIER_LABEL, modelLabel } from '../../lib/funnel';
import { ownModelLabel } from '../../lib/ownAi';
import '../../styles/assistant.css';
import '../../styles/selection.css';

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
// Links in answers open in the browser, not inside Kea.
md.renderer.rules.link_open = (tokens, i, options, _env, self) => {
  tokens[i].attrSet('target', '_blank');
  return self.renderToken(tokens, i, options);
};
// Wording Claude suggests (```suggestion blocks) comes with buttons: the student decides whether and where it goes.
const fence = md.renderer.rules.fence!;
md.renderer.rules.fence = (tokens, i, options, env, self) => {
  const t = tokens[i];
  if (t.info.trim().toLowerCase() !== 'suggestion') return fence(tokens, i, options, env, self);
  const text = md.utils.escapeHtml(t.content.replace(/\n$/, ''));
  return `<div class="as-suggest" data-text="${md.utils.escapeHtml(encodeURIComponent(t.content.replace(/\n$/, '')))}"><div class="as-suggest-text">${text}</div><div class="as-suggest-acts"><button data-act="replace" title="Put this in place of what's highlighted in the file">Replace highlight</button><button data-act="insert" title="Insert this at the cursor">Insert</button><button data-act="copy">Copy</button></div></div>`;
};
/** The buttons on a suggested passage: Replace highlight, Insert at the cursor, Copy. */
function onSuggestClick(tabId: string, e: React.MouseEvent) {
  const b = (e.target as HTMLElement).closest('button[data-act]') as HTMLElement | null;
  const box = b?.closest('.as-suggest') as HTMLElement | null;
  if (!b || !box) return;
  const text = decodeURIComponent(box.dataset.text || '');
  const hooks = editorRegistry.get(tabId)?.ai;
  const act = b.dataset.act;
  if (act === 'copy') return void navigator.clipboard.writeText(text).then(() => toast('Copied'));
  const tracked = <T,>(fn: () => T) => (setting('assistant.track') && hooks?.track ? hooks.track(fn) : fn());
  const ok = act === 'replace' ? tracked(() => hooks?.replaceSelection?.(text)) : tracked(() => hooks?.insertText?.(text));
  if (!ok) toast(act === 'replace' ? 'Highlight the passage to replace in the file first.' : 'Click in the file where it should go first.', 'error');
}
const NAMES: Record<string, string> = {
  read_document: 'Read the file',
  replace_text: 'Replaced text',
  insert_text: 'Inserted text',
  replace_selection: 'Replaced the selection',
  add_comment: 'Commented',
  show_in_document: 'Showed a passage',
  look: 'Looked at it',
  report_problem: 'Sent an anonymous problem report'
};
const stepName = (n = '') => NAMES[n] || n.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/**
 * The Claude Assistant (Ctrl+Shift+J): talk to Claude about the open file, and let it read and edit it. `page`: the
 * same chat filling a Claude tab (Home's Ask Claude bar, Kea 0.101), pinned to that tab (`tabId`).
 */
/** Files that are never schoolwork: no "Choose the assignment" strip in their chat (a pipeline, a code file). */
const NO_ASSIGNMENT = new Set(['flow', 'code']);

export function AssistantPanel({ tabId: pinned, page = false }: { tabId?: string; page?: boolean } = {}) {
  const openHere = useAssistantOpen();
  const open = page || openHere;
  const key = useAssistant((s) => s.key);
  const frontId = useTabs((s) => s.activeId);
  const activeId = pinned ?? frontId;
  const tab = useTabs((s) => s.tabs.find((t) => t.id === activeId));
  const chat = useAssistant((s) => s.chats[activeId]) || emptyChat();
  const hooks = editorRegistry.get(activeId)?.ai;
  // Each file has its own unsent message.
  const input = useAssistant((s) => s.drafts[activeId]) ?? draftOf(activeId);
  const setInput = (v: string) => setDraft(activeId, v);
  // A highlighted passage sent with Ask Claude, shown as a chip until the message goes.
  const focus = useAssistant((s) => s.focus[activeId]);
  const listRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  // (Your own key or plan only while Kea Plus allows it; otherwise Kea's AI: core/account/plus.ts.)
  const provider = useAiProvider();
  const choice = useEngineChoice();
  // (The person's own Claude plan: its sign-in card and usage bars. Another program says what it needs when asked.)
  const onPlan = provider === 'plan' && choice.engine === 'claude-code';
  // Kea's own AI (the default): no model to pick, no key or plan to set up, no maker's name on anything.
  const onKea = provider !== 'plan' && provider !== 'api';
  const showBars = useSettings((s) => s.values['assistant.usageBars']) !== false;
  const folderBar = useSettings((s) => s.values['assistant.folderBar']) !== false;
  const activeKind = useTabs((s) => s.tabs.find((t) => t.id === activeId)?.kind);
  const [plan, setPlan] = useState<{ installed: boolean; loggedIn: boolean; email: string; plan: string } | null>(null);
  const [usage, setUsage] = useState<PlanUsage | null>(null);
  // Files waiting to go with the next message (a flier to recreate, concept images, a PDF brief).
  const [pendingByTab, setPendingByTab] = useState<Record<string, Attachment[]>>({});
  const pending = pendingByTab[activeId] || [];
  const setPending = (fn: Attachment[] | ((p: Attachment[]) => Attachment[])) =>
    setPendingByTab((all) => ({ ...all, [activeId]: typeof fn === 'function' ? fn(all[activeId] || []) : fn }));
  const [dropHere, setDropHere] = useState(false);
  // The assignment picker (which assignment this file is for, or a pasted rubric).
  const [picking, setPicking] = useState(false);
  useEffect(() => setPicking(false), [activeId]);
  // Assignments belong to classes: the picker is there only when a class mode is on (or this file already has one).
  const school = usePackOn('school');
  const linked = useAssignments((s) => !!s.byFile[fileKey(activeId)]);
  const classes = school || linked;
  // How much the file holds, so the suggestions fit it (an empty page isn't offered "make the introduction stronger").
  const [paras, setParas] = useState<number | null>(null);
  useEffect(() => {
    setParas(null);
    if (!open || !hooks || chat.items.length) return;
    let live = true;
    hooks
      .getDocument()
      .then((d) => live && setParas(d.full.split(/\n+/).filter((l) => l.trim()).length))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open, activeId, !!hooks, chat.items.length]);

  useEffect(() => {
    if (open && !key) api.assistant.status().then((k) => useAssistant.getState().set({ key: k }));
  }, [open, key]);
  // On the Claude plan: is Claude Code there and signed in, and the plan's latest usage.
  useEffect(() => {
    if (!open || !onPlan) return;
    api.assistant.planStatus().then(setPlan);
    api.assistant.planUsage().then((u) => u && setUsage(u));
    return api.assistant.onPlanUsage(setUsage);
  }, [open, onPlan]);
  // New lines follow the conversation while you're at the bottom; scrolled up to read, it stays put.
  useEffect(() => {
    const el = listRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [chat.items]);
  // Opening the panel or coming back to a file starts at the latest message.
  const toBottom = () =>
    requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  useEffect(() => {
    if (!open) return;
    toBottom();
    setTimeout(() => {
      const box = boxRef.current;
      if (!box) return;
      box.focus();
      box.style.height = 'auto';
      box.style.height = `${Math.min(140, box.scrollHeight)}px`;
    }, 50);
  }, [open, activeId]);

  // (A question the AI asked in the chat is waiting: what's typed below answers it.)
  const asking = openAsk(chat.items);
  const send = (look?: boolean) => {
    const t = input.trim();
    if (asking && t) {
      setInput('');
      if (boxRef.current) boxRef.current.style.height = 'auto';
      noteAnswer(activeId, t);
      answerAsk(activeId, asking, t);
      return;
    }
    if (!t && !pending.length && !focus) return;
    // (While it works, what is typed goes into the answer under way, or next: assistant.ts followUp. Pictures and
    // a highlighted passage wait for the answer to end.)
    if (chat.busy && (!t || pending.length || focus || look)) return;
    toBottom();
    setInput('');
    if (boxRef.current) boxRef.current.style.height = 'auto';
    setPending([]);
    ask(activeId, t, { attachments: pending, ...(look ? { look: true } : {}) });
  };
  const usable = tab && tab.kind !== 'home';
  const canSend = usable && (!!input.trim() || pending.length > 0 || !!focus);

  const attach = async (files: { name: string; data: Uint8Array | Blob }[]) => {
    const added: Attachment[] = [];
    for (const f of files) {
      if (!isAttachable(f.name)) {
        toast(`${f.name}: only images and PDFs can be added.`, 'error');
        continue;
      }
      try {
        added.push(await addAttachment(f.name, f.data));
      } catch (err: any) {
        toast(err.message || String(err), 'error');
      }
    }
    if (added.length) setPending((p) => [...p, ...added]);
    boxRef.current?.focus();
  };
  const pickFiles = async () => {
    const files = await api.openDialog({ title: 'Add a file', multi: true, filters: [{ name: 'Images and PDFs', extensions: ATTACHABLE }] });
    if (files.length) attach(files);
  };
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  // While files are dragged over the panel, the window's "Drop to open" cover steps aside.
  useEffect(() => {
    document.body.classList.toggle('drop-to-claude', dropHere);
  }, [dropHere]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = Number(useSettings.getState().values['ai.sidebarWidth']) || 380;
    document.body.classList.add('col-resizing');
    const move = (ev: PointerEvent) => useSettings.getState().set({ 'ai.sidebarWidth': Math.round(Math.min(640, Math.max(300, startW + (startX - ev.clientX)))) });
    const up = () => {
      document.body.classList.remove('col-resizing');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <aside
      className={`ai-sidebar assistant ${open ? 'open' : ''} ${page ? 'page' : ''} ${dropHere ? 'drop-here' : ''}`}
      aria-hidden={!open}
      onDragOver={(e) => {
        if (!hasFiles(e) || !usable) return;
        e.preventDefault();
        e.stopPropagation();
        setDropHere(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropHere(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e) || !usable) return;
        // Files dropped here go to Claude instead of opening as tabs (the window's drop handler sees the flag and only
        // clears its cover).
        e.preventDefault();
        (e.nativeEvent as any).keaTaken = true;
        setDropHere(false);
        attach(Array.from(e.dataTransfer.files).map((f) => ({ name: f.name, data: f })));
      }}
    >
      {dropHere && <div className="as-drop">Drop to add {usable ? 'these files' : ''}</div>}
      {!page && <div className="ai-resize" title="Drag to resize" onPointerDown={startResize} onDoubleClick={() => useSettings.getState().set({ 'ai.sidebarWidth': 380 })} />}
      <div className="ai-inner">
        <div className="ai-head as-head">
          {page && <ChatTitle tabId={activeId} />}
          <div className="as-head-tools">
            {chat.items.length > 0 && (
              <button className="icon-btn sm" title="New conversation" onClick={() => clear(activeId)}>
                <Trash2 size={15} />
              </button>
            )}
            {/* (Notes: this file's, its folder's and yours; Kea 0.161) */}
            {!page && <DocNotesButton tabId={activeId} />}
            <EnginePicker />
            {/* (Which AI builds pipelines, projects and businesses: 2026-12-11.) */}
            <BuildChip />
            <UsageMenu onPlan={onPlan} showBars={showBars} />
            <button className="icon-btn sm" title="AI settings" onClick={() => openSettings('assistant')}>
              <Settings2 size={15} />
            </button>
            {!page && (
              <button className="icon-btn sm" title="Close (Ctrl+Shift+J)" onClick={() => setAssistantOpen(false)}>
                <X size={16} />
              </button>
            )}
          </div>
        </div>
        {/* (Docs, Sheets and Slides show the folder in the folder bar on the file instead: FolderBar.tsx.) */}
        {usable && !(folderBar && BAR_KINDS.has(activeKind || '')) && <ProjectChip tabId={activeId} />}

        {onPlan && plan && (!plan.installed || !plan.loggedIn) ? (
          <PlanSetup installed={plan.installed} onDone={() => api.assistant.planStatus().then(setPlan)} />
        ) : provider === 'api' && key && !key.hasKey ? (
          <KeySetup />
        ) : (
          <>
            <div className="ai-list as-list" ref={listRef}>
              {!chat.items.length && (
                page ? (
                  <ChatEmpty tabId={activeId} />
                ) : (
                <div className="ai-empty">
                  <div>{usable ? `Ask about this ${hooks?.noun || 'file'}, or say what to change.` : 'Open a file to work on it here.'}</div>
                  <div className="muted">
                    It reads the {hooks?.noun || 'file'}, makes the changes you ask for with the editor’s own tools, and tells you what it did. You can keep working while it does; each change is one Ctrl+Z. {onKea ? '' : onPlan ? 'It runs on your own Claude plan.' : `It uses your own Claude API key${key?.hint ? ` (${key.hint})` : ''}.`}
                  </div>
                  {usable && hooks && (
                    <div className="as-starters">
                      {starters(hooks.noun, { linked, paras }).map((s) => (
                        <button key={s} className="ai-chip" onClick={() => ask(activeId, s, { quiet: true, feature: 'sidebar:starter' })}>
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                )
              )}
              {setting('assistant.showSteps')
                ? chat.items.map((it) => <Item key={it.id} it={it} tabId={activeId} />)
                : group(chat.items, chat.busy).map((g) => (g.rate ? (onKea ? <RateAnswer key={g.key} conv={g.rate.conv!} feature={g.rate.feature || 'sidebar:chat'} /> : null) : g.steps ? <Steps key={g.key} items={g.steps} live={g.live} tabId={activeId} /> : <Item key={g.key} it={g.it!} tabId={activeId} />))}
              {chat.busy && setting('assistant.showSteps') && (
                <div className="ai-status">
                  <span className="dot-pulse" /> Working…
                </div>
              )}
            </div>
            {onPlan && showBars && <UsageBars usage={usage} onRefresh={async () => setUsage(await api.assistant.planUsageRefresh())} />}
            <div className="as-foot">
              {chat.usage.input + chat.usage.output > 0 && setting('assistant.showUsage') !== false && (
                <span className="as-usage" title="Tokens this conversation used, added up over every step. Cached input is the conversation so far, re-read on each step at a small fraction of the cost of new input (a twentieth on Opus 5.5)">
                  {fmt(chat.usage.input + chat.usage.cached)} in{chat.usage.cached ? ` (${fmt(chat.usage.cached)} cached)` : ''} · {fmt(chat.usage.output)} out
                </span>
              )}
            </div>
            {pending.length > 0 && (
              <div className="as-pending">
                {pending.map((a) => (
                  <div key={a.id} className="as-file" title={a.name}>
                    {a.mime.startsWith('image/') ? <img src={a.dataUrl} alt="" /> : <FileText size={16} />}
                    <span>{a.name}</span>
                    <button className="icon-btn sm" title="Remove" onClick={() => setPending((p) => p.filter((x) => x.id !== a.id))}>
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {focus && usable && (
              <div className="as-focus" title="It works on exactly this passage">
                <span className="as-focus-text">
                  {focus.where && <span className="as-focus-where">{focus.where}</span>}
                  {focus.text}
                </span>
                <button className="icon-btn sm" title="Don’t send this passage" onClick={() => setFocus(activeId, null)}>
                  <X size={12} />
                </button>
              </div>
            )}
            {picking && usable && <AssignmentPicker tabId={activeId} onClose={() => setPicking(false)} />}
            {usable && !page && classes && !NO_ASSIGNMENT.has(tab?.kind || '') && <AssignmentChip tabId={activeId} open={picking} onOpen={() => setPicking((v) => !v)} />}
            <div className="ai-composer">
              {usable && !chat.busy && (
                <button className="icon-btn sm" title="Attach an image or PDF: a flier to recreate, concept art, a brief (or paste / drop it here)" onClick={pickFiles}>
                  <Paperclip size={16} />
                </button>
              )}
              <textarea
                ref={boxRef}
                rows={1}
                value={input}
                disabled={!usable}
                placeholder={asking ? 'Type your answer…' : page ? 'Ask anything…' : usable ? `Ask about this ${hooks?.noun || 'file'}…` : 'Open a file first'}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px`;
                }}
                onPaste={(e) => {
                  const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf');
                  if (!files.length) return;
                  e.preventDefault();
                  const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'application/pdf': 'pdf' };
                  attach(files.map((f, i) => ({ name: f.name && f.name !== 'image.png' ? f.name : `pasted-${Date.now().toString(36)}${i || ''}.${EXT[f.type] || f.type.split('/')[1] || 'bin'}`, data: f })));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  } else if (e.key === 'Escape' && chat.busy) stop(activeId);
                }}
              />
              {hooks && !chat.busy && (
                <button className="icon-btn sm" title="Send with a picture of what you see" disabled={!canSend} onClick={() => send(true)}>
                  <Eye size={16} />
                </button>
              )}
              {chat.busy && asking && input.trim() ? (
                <button className="ai-send" title="Send your answer (Enter)" onClick={() => send()}>
                  <ArrowUp size={17} />
                </button>
              ) : chat.busy ? (
                <button className="ai-send" title="Stop (Esc)" onClick={() => stop(activeId)}>
                  <Square size={14} />
                </button>
              ) : (
                <button className="ai-send" title="Send (Enter)" disabled={!canSend} onClick={() => send()}>
                  <ArrowUp size={17} />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}

const modelName = (m: string) => m.replace('claude-', '').replace(/-(\d)-(\d)$/, ' $1.$2').replace(/-(\d)$/, ' $1').replace(/^./, (c) => c.toUpperCase());
const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** Suggestions that fit this file: the rubric only for a file linked to an assignment, "the introduction" only for a written piece. */
function starters(noun: string, f: { linked: boolean; paras: number | null }): string[] {
  const empty = f.paras === 0;
  switch (noun) {
    case 'document':
      if (empty) return ['Help me start: ask me what this is for', 'Make an outline I can fill in', ...(f.linked ? ['Make me a plan to finish this on time'] : [])];
      return [
        ...(f.linked ? ['Review this against my assignment’s rubric', 'Make me a plan to finish this on time'] : []),
        'Proofread this and fix mistakes',
        ...((f.paras ?? 0) > 3 ? ['Make the introduction stronger'] : ['Make this clearer and easier to read'])
      ];
    case 'spreadsheet':
      if (empty) return ['Set up a sheet for me: ask what it’s for', 'Make a monthly budget'];
      return ['Finish this sheet and make it look polished', 'Explain what this sheet does', 'Find anything that looks wrong'];
    case 'presentation':
      if (empty) return ['Make a deck for me: ask what it’s about', 'Turn my notes into slides'];
      return ['Turn my notes into a finished, well-designed deck', 'Redesign this slide so it looks professional', 'Add speaker notes'];
    case 'PDF':
      return ['Summarize this PDF', 'Highlight the key terms', 'Comment on anything unclear'];
    case 'image':
      return ['Make it look more vivid', 'Crop it to a square', 'Turn it black and white'];
    case 'video':
      return ['Trim the dead air at the start', 'Add a title at the beginning', 'Describe what’s on the timeline'];
    case 'pipeline':
      return ['Make a pipeline that writes 3 TikTok scripts, waits for me to record them, then edits each into a TikTok', 'Explain what this pipeline does', 'Find what would stop it running'];
    default:
      return ['Explain this file', 'Find bugs or mistakes', 'Clean it up'];
  }
}

/**
 * What the chat shows of each answer: the student's message, one folded line for all the work in between (steps,
 * reasoning, progress notes), then Claude's final message and any error. The file itself shows the work happening.
 */
function group(items: ChatItem[], busy: boolean): { key: string; it?: ChatItem; steps?: ChatItem[]; live?: boolean; rate?: ChatItem }[] {
  const out: { key: string; it?: ChatItem; steps?: ChatItem[]; live?: boolean; rate?: ChatItem }[] = [];
  const turns: ChatItem[][] = [];
  for (const it of items) {
    if (it.kind === 'user' || !turns.length) turns.push([]);
    turns[turns.length - 1].push(it);
  }
  turns.forEach((turn, ti) => {
    const last = ti === turns.length - 1;
    const live = last && busy;
    let final = -1;
    if (!live) for (let i = turn.length - 1; i >= 0; i--) if (turn[i].kind === 'assistant') {
      final = i;
      break;
    }
    const work: ChatItem[] = [];
    const after: ChatItem[] = [];
    turn.forEach((it, i) => {
      if (it.kind === 'user') out.push({ key: it.id, it });
      else if (it.kind === 'error' || it.kind === 'draft' || it.kind === 'ask' || it.kind === 'notes' || it.kind === 'start' || it.kind === 'job') after.push(it);
      else if (i === final) after.unshift(it);
      else work.push(it);
    });
    if (work.length || live) out.push({ key: `steps-${turn[0].id}`, steps: work, live });
    for (const it of after) out.push({ key: it.id, it });
    // (A finished answer on Kea's AI: thumbs up or down, Research.)
    if (!live && final >= 0 && turn[0].kind === 'user' && turn[0].conv) out.push({ key: `rate-${turn[0].id}`, rate: turn[0] });
  });
  return out;
}

function Steps({ items, live, tabId }: { items: ChatItem[]; live?: boolean; tabId: string }) {
  const [open, setOpen] = useState(false);
  const activity = useAssistant((s) => s.activity[tabId]);
  const tools = items.filter((i) => i.kind === 'tool');
  const edits = tools.filter((i) => !INTERNAL_STEPS.has(i.name || ''));
  // A batch (apply_edits) counts as the edits inside it.
  const inBatch = (i: ChatItem, what: 'done' | 'failed') => {
    const r = i.result || '';
    const all = /^(?:All )?(\d+) (?:done|edits? made)/.exec(r);
    const part = /(\d+) of (\d+) (?:done|edits made), (\d+) failed/.exec(r);
    if (what === 'done') return all ? +all[1] : part ? +part[1] : i.ok === false ? 0 : 1;
    return part ? +part[3] : i.ok === false ? 1 : 0;
  };
  const changes = edits.reduce((n, i) => n + (i.name === 'apply_edits' ? inBatch(i, 'done') : i.ok === false ? 0 : 1), 0);
  const failed = edits.reduce((n, i) => n + (i.name === 'apply_edits' ? inBatch(i, 'failed') : i.ok === false ? 1 : 0), 0);
  const shown = items.filter((i) => (i.kind === 'tool' ? !INTERNAL_STEPS.has(i.name || '') : i.kind === 'assistant' || (i.kind === 'thinking' && setting('assistant.showThinking'))));
  // Files from the project Claude read for this answer (shown even when the steps are folded).
  const read = tools.filter((i) => i.name === 'read_project_file' && i.ok !== false).map((i) => (/file: “([^”]+)/.exec(i.text || '')?.[1] || '').trim()).filter(Boolean);
  const label = live ? `${activity || 'Thinking…'}${tools.length ? ` · ${tools.length} step${tools.length === 1 ? '' : 's'}` : ''}` : changes ? `Made ${changes} change${changes === 1 ? '' : 's'}` : edits.length ? 'Tried to make changes' : tools.length ? 'Looked over the file' : 'Thought it through';
  return (
    <div className={`as-steps ${open ? 'open' : ''}`}>
      <button className="as-steps-head" onClick={() => setOpen(!open)} disabled={!shown.length}>
        {live ? <span className="dot-pulse" /> : <Check size={13} />}
        <span>{label}</span>
        {failed > 0 && !live && <span className="bad">{failed} didn’t work</span>}
        {read.length > 0 && <span className="as-read" title={`Read: ${read.join(', ')}`}>Read {read.length > 3 ? `${read.slice(0, 3).join(', ')} +${read.length - 3}` : read.join(', ')}</span>}
        {shown.length > 0 && <ChevronRight size={13} className="chev" />}
      </button>
      {open && (
        <div className="as-steps-body">
          {shown.map((it) => (it.kind === 'assistant' ? <div key={it.id} className="as-note">{visibleText(it.text)}</div> : <Item key={it.id} it={it} tabId={tabId} />))}
        </div>
      )}
    </div>
  );
}

function Item({ it, tabId }: { it: ChatItem; tabId: string }) {
  if (it.hidden) return null;
  if (it.kind === 'draft') return <DraftCard it={it} tabId={tabId} />;
  if (it.kind === 'ask') return <AskCard it={it} tabId={tabId} />;
  if (it.kind === 'start') return <StartCard it={it} tabId={tabId} />;
  if (it.kind === 'notes') return <NotesLine it={it} tabId={tabId} />;
  if (it.kind === 'job') return <JobLine it={it} />;
  return <ItemBody it={it} tabId={tabId} />;
}
function ItemBody({ it, tabId }: { it: ChatItem; tabId: string }) {
  const [open, setOpen] = useState(false);
  const html = useMemo(() => (it.kind === 'assistant' ? md.render(visibleText(it.text)) : it.kind === 'thinking' ? md.render(it.text) : ''), [it.kind, it.text]);
  if (it.kind === 'user')
    return (
      <div className="ai-msg user">
        {it.image && <img className="as-shot" src={it.image} alt="What the AI was shown" />}
        {it.files?.map((f, i) =>
          f.thumb ? (
            <img key={i} className="as-shot" src={f.thumb} alt={f.name} title={f.name} />
          ) : (
            <div key={i} className="as-file sent" title={f.name}>
              <FileText size={16} />
              <span>{f.name}</span>
            </div>
          )
        )}
        {it.text && <div className="ai-bubble">{it.text}</div>}
        {it.focus && (
          <div className="ai-msg-focus" title={it.focus}>
            About: “{it.focus.slice(0, 120)}”
          </div>
        )}
        {it.route && (
          <div className="ai-msg-route" title={`${it.route.why}. Settings → AI → “Pick the right model for each message”`}>
            {TIER_LABEL[it.route.tier]} · {/^(own|local):/.test(it.route.model) ? ownModelLabel(it.route.model) : modelLabel(it.route.model)}
          </div>
        )}
      </div>
    );
  if (it.kind === 'assistant')
    return (
      <div className="ai-msg assistant">
        <div className="ai-md" onClick={(e) => onSuggestClick(tabId, e)} dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    );
  if (it.kind === 'thinking')
    return (
      <div className={`as-think ${open ? 'open' : ''}`}>
        <button className="as-think-head" onClick={() => setOpen(!open)}>
          <ChevronRight size={13} /> Reasoning
        </button>
        {open && <div className="ai-md" dangerouslySetInnerHTML={{ __html: html }} />}
      </div>
    );
  if (it.kind === 'tool')
    return (
      <div className={`as-step ${it.ok === false ? 'bad' : it.ok ? 'ok' : ''}`} title={it.text}>
        <button className="as-step-head" onClick={() => setOpen(!open)}>
          {it.ok === undefined ? <span className="dot-pulse" /> : it.ok ? <Check size={13} /> : <AlertCircle size={13} />}
          <Wrench size={12} className="as-step-icon" />
          <span className="as-step-name">{stepName(it.name)}</span>
          {it.ok === false && <span className="as-step-err">{it.result}</span>}
        </button>
        {open && (
          <div className="as-step-body">
            {it.text && <div className="as-step-in">{it.text}</div>}
            {it.result && it.ok && <div className="as-step-out">{it.result}</div>}
          </div>
        )}
        {it.image && <img className="as-shot" src={it.image} alt="What the AI saw" />}
      </div>
    );
  return (
    <div className="ai-msg error">
      <div className="ai-md">{it.text}</div>
    </div>
  );
}

/** The plan's usage windows as bars: the rolling 5-hour window and the week, with when each resets. */
function UsageBars({ usage, onRefresh }: { usage: PlanUsage | null; onRefresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60000);
    return () => clearInterval(t);
  }, []);
  const when = (ms: number | null) => {
    if (!ms) return '';
    const left = ms - Date.now();
    if (left <= 0) return 'reset';
    if (left < 36e5) return `resets in ${Math.max(1, Math.round(left / 6e4))} min`;
    if (left < 864e5) return `resets in ${Math.floor(left / 36e5)} h ${Math.round((left % 36e5) / 6e4)} min`;
    return `resets ${new Date(ms).toLocaleDateString(undefined, { weekday: 'short' })} ${new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  };
  const row = (label: string, w: PlanUsage['fiveHour']) => {
    // A window that has reset since the last reading starts again from zero.
    const past = !!w?.resetsAt && w.resetsAt < Date.now();
    const pct = w && !past ? Math.round(w.used * 100) : 0;
    return (
      <div className="as-bar" title={w ? `${pct}% of your plan’s ${label.toLowerCase()} limit used` : 'Not known yet: send a message or refresh'}>
        <div className="as-bar-top">
          <span>{label}</span>
          <span>{w ? `${pct}%${past ? '' : ` · ${when(w.resetsAt)}`}` : '—'}</span>
        </div>
        <div className="as-bar-track">
          <div className={`as-bar-fill ${pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : ''}`} style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
      </div>
    );
  };
  return (
    <div className="as-usage-bars">
      <div className="as-bars">
        {row('5-hour window', usage?.fiveHour || null)}
        {row('Weekly', usage?.week || null)}
      </div>
      <button
        className="icon-btn sm"
        title={`Refresh (sends a tiny message to check)${usage ? `. Last checked ${new Date(usage.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : ''}`}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await onRefresh().finally(() => setBusy(false));
        }}
      >
        <RefreshCw size={13} className={busy ? 'spin' : ''} />
      </button>
    </div>
  );
}

/** First run on the plan: install Claude Code if needed and sign in with the student's Claude account. */
function PlanSetup({ installed, onDone }: { installed: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="as-setup">
      <LogIn size={28} />
      <div className="as-setup-title">Use your Claude plan</div>
      <div className="muted">
        Kea runs Claude through Claude Code, Anthropic’s official app, signed in with your Claude account, so it uses your Pro or Max plan instead of an API key. {installed ? '' : 'Kea installs it for you first (into your own user folder). '}A sign-in window opens in your browser; come back here when it says you’re signed in.
      </div>
      {err && <div className="as-err">{err}</div>}
      <div className="as-setup-actions">
        <button
          className="btn primary sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setErr('');
            try {
              const r = await api.assistant.planSignIn();
              if (!r.loggedIn)
                setErr(
                  `Sign-in didn’t finish. Try again. If no window opened, open Terminal (Windows key, type Terminal), paste ${r.command || 'claude auth login'} and press Enter, sign in in your browser, then come back.`
                );
            } catch (e: any) {
              setErr(e?.message || String(e));
            }
            setBusy(false);
            onDone();
          }}
        >
          {busy ? (installed ? 'Waiting for sign-in…' : 'Installing and signing in…') : 'Sign in to Claude'}
        </button>
        <button className="btn sm text" onClick={() => chooseRoute('api')}>
          Use an API key instead
        </button>
      </div>
    </div>
  );
}

/** First run: the student pastes their Claude API key; Kea checks it before keeping it. */
function KeySetup() {
  const [k, setK] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setBusy(true);
    setErr('');
    const r = await api.assistant.setKey(k.trim());
    setBusy(false);
    if (!r.ok) return setErr(r.error || 'That key didn’t work.');
    setK('');
    useAssistant.getState().set({ key: await api.assistant.status() });
    toast('Claude is connected', 'success');
  };
  return (
    <div className="as-setup">
      <KeyRound size={28} />
      <div className="as-setup-title">Connect Claude</div>
      <div className="muted">
        Paste an API key from your Anthropic account. Kea keeps it encrypted on this computer and sends it only to Claude. You pay Anthropic for what you use; the panel shows how much each conversation took.
      </div>
      <input className="input" type="password" placeholder="sk-ant-…" value={k} onChange={(e) => setK(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && k.trim() && save()} autoFocus />
      {err && <div className="as-err">{err}</div>}
      <div className="as-setup-actions">
        <button className="btn primary sm" disabled={!k.trim() || busy} onClick={save}>
          {busy ? 'Checking…' : 'Connect'}
        </button>
        <a className="btn sm text" href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
          Get a key <ExternalLink size={13} />
        </a>
        <button className="btn sm text" onClick={() => chooseRoute('plan')}>
          Use my Claude plan
        </button>
      </div>
    </div>
  );
}

/** Toolbar button that opens/closes the Claude panel. */
export function AssistantButton() {
  const open = useAssistantOpen();
  const on = useSettings((s) => s.values['assistant.enabled']) !== false;
  if (!on) return null;
  return (
    <button className={`ai-toolbar-btn ${open ? 'on' : ''}`} title="AI: ask about this file or have it make changes (Ctrl+Shift+J)" aria-label="AI" onMouseDown={(e) => e.preventDefault()} onClick={() => setAssistantOpen(!open)}>
      <Sparkles size={15} />
    </button>
  );
}
