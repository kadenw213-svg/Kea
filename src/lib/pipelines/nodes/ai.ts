// Pipelines: the AI step (Kea 0.131). One AI turn, with its tool loop, through the same route and usage tracking as
// every other AI request (assistant.ts ask), in a hidden chat ("pipeline:<run>:<step>") that has Kea's workspace tools
// (create_file, open_file, editor_tools, use_editor, save_file…): every result is an ordinary file. The files coming in
// are opened first (in the background), so the AI can use them straight away; the files it makes or changes are saved
// and passed on with its final answer.
import { editorRegistry, useTabs, type AssistantTool } from '../../../store';
import { ask, stop } from '../../assistant';
import { useAssistant, chatOf } from '../../../components/assistant/assistantStore';
import { workspaceTools, setChatFolder } from '../../workspaceTools';
import { setting } from '../../settings';
import { api } from '../../api';
import { registerRun, fileName, filesIn, joinPath, keepFile, openQuietly, pathsIn, type RunCtx } from '../runtime';
import type { Item } from '../types';
import { usageCost } from '../variants';

const FILE_ID = /file id ([^\s,)]+)/;

/** The tab a tool's `file` input names (an id, or an open file's name). */
function tabRef(ref: any): string | null {
  const r = String(ref || '').trim().toLowerCase();
  if (!r) return null;
  const tabs = useTabs.getState().tabs;
  return (tabs.find((t) => t.id.toLowerCase() === r) || tabs.find((t) => t.name.toLowerCase() === r) || tabs.find((t) => r.length > 2 && t.name.toLowerCase().startsWith(r)))?.id || null;
}

function forget(chatId: string) {
  editorRegistry.delete(chatId);
  setChatFolder(chatId, '');
  const s = useAssistant.getState();
  if (s.chats[chatId]) {
    const chats = { ...s.chats };
    delete chats[chatId];
    s.set({ chats });
  }
}

async function oneTurn(ctx: RunCtx, items: Item[], part: string): Promise<Item> {
  const c = ctx.config;
  // (Each version of a step trying versions has its own chat: they run at the same time.)
  const chatId = `pipeline:${ctx.execId}:${ctx.node.id}${part}${ctx.variant ? `:v${ctx.variant}` : ''}`;
  const touched = new Set<string>();
  const mentioned = new Set<string>();
  // The files coming in, open and ready (an opened file is inside what this step may use, so no "allow" question).
  const open: { path: string; id: string }[] = [];
  for (const p of filesIn(items)) {
    ctx.note(`Opening ${fileName(p)}…`);
    const o = await openQuietly(p);
    if (o.opened) ctx.opened(o.tabId);
    open.push({ path: p, id: o.tabId });
  }
  const track = (name: string, input: any, out: string) => {
    const id = (/^(create_file|open_file)$/.test(name) && FILE_ID.exec(out)?.[1]) || (/^(use_editor|save_file)$/.test(name) ? tabRef(input?.file) : null);
    if (id) touched.add(id);
    if (name === 'create_file' && id) ctx.opened(id);
    for (const p of pathsIn(out)) mentioned.add(p);
  };
  // The tools, wrapped so the step knows which files the AI made or changed.
  const tools = (): AssistantTool[] =>
    workspaceTools(chatId).map((t) => ({
      ...t,
      async run(input: any) {
        const out = String((await t.run(input)) ?? '');
        try {
          track(t.name, input, out);
        } catch {}
        return out;
      }
    }));
  setChatFolder(chatId, ctx.folder);
  editorRegistry.set(chatId, {
    save: async () => true,
    ai: {
      noun: 'pipeline step',
      workspace: true,
      get tools() {
        return tools();
      },
      getDocument: async () => ({ full: '', sections: [] }),
      context: () =>
        `[Kea pipeline “${ctx.flow.name}”, step “${ctx.node.title}” (an AI step). No one is chatting: do the task below completely with Kea's modules (kea_modules, create_file, open_file, editor_tools, use_editor, save_file), save every file you make or change with save_file, then finish with a short summary of what you made. New files go into ${ctx.folder || 'the Documents folder'}.]`
    }
  });
  const text = (items.length ? ['What the earlier steps gave this one:'] : ['Nothing comes into this step from earlier steps.'])
    .concat(
      items.map((it, i) => {
        const files = (it.files || []).map((p) => `${p} (already open: file id ${open.find((o) => o.path === p)?.id})`);
        const json = Object.keys(it.json || {}).filter((k) => !['path', 'name'].includes(k));
        return `Item ${i + 1}:${files.length ? `\n  files: ${files.join('; ')}` : ''}${it.text ? `\n  text: «${it.text.slice(0, 20000)}»` : ''}${json.length ? `\n  values: ${JSON.stringify(Object.fromEntries(json.map((k) => [k, it.json[k]]))).slice(0, 2000)}` : ''}`;
      })
    )
    .concat(['', `The task: ${String(c.prompt || '').trim()}`])
    .join('\n');
  ctx.onStop(() => stop(chatId));
  ctx.note('The AI is working…');
  const before = chatOf(chatId).items.length;
  // What it spends, as it goes (a step's versions share one spend cap).
  let billed = 0;
  const bill = () => {
    const c = useAssistant.getState().chats[chatId];
    if (!c) return;
    const total = usageCost(c.lastModel, c.usage);
    if (total > billed) ctx.spend?.(total - billed);
    billed = Math.max(billed, total);
  };
  const unsub = useAssistant.subscribe((s, prev) => {
    if (s.chats[chatId]?.usage !== prev.chats[chatId]?.usage) bill();
    const a = s.chats[chatId]?.items;
    const b = prev.chats[chatId]?.items;
    if (!a || a === b) return;
    const last = a[a.length - 1];
    if (last?.kind === 'tool' && last.id !== (b && b[b.length - 1]?.id)) ctx.note(`The AI is working: ${last.name?.replace(/_/g, ' ')}`);
  });
  try {
    const model = c.model && c.model !== 'default' ? c.model : String(setting('pipelines.model') || 'default');
    await ask(chatId, text, { feature: 'pipeline:ai-step', model, effort: c.effort, web: !!c.web, look: false });
    const done = chatOf(chatId).items.slice(before);
    for (const it of done) if (it.kind === 'tool') ctx.step(`${it.ok === false ? '✗ ' : ''}${it.name}${it.text ? ` (${it.text.slice(0, 80)})` : ''}`);
    if (ctx.stopped()) throw new Error('Stopped.');
    const err = done.filter((i) => i.kind === 'error').pop();
    const answer = done.filter((i) => i.kind === 'assistant' && i.text.trim()).pop()?.text || '';
    if (err && !answer) throw new Error(err.text);
    // Keep what it made or changed: saved, so the next steps get real files.
    const files: string[] = [];
    for (const id of touched) {
      const t = useTabs.getState().tabs.find((x) => x.id === id);
      if (!t || t.id === ctx.tabId) continue;
      const p = c.saveChanged === false ? t.path : await keepFile(id, ctx.folder);
      if (p) files.push(p);
    }
    for (const p of mentioned) if (!files.some((f) => f.toLowerCase() === p.toLowerCase())) files.push(p);
    return { json: { step: ctx.node.title, ...(err ? { warning: err.text } : {}) }, files, text: answer };
  } finally {
    bill();
    unsub();
    forget(chatId);
  }
}

/** A test run with the real AI works on copies in its scratch folder, so the person's own files are never changed. */
async function copiesFor(ctx: RunCtx, items: Item[]): Promise<Item[]> {
  if (!ctx.dry) return items;
  const out: Item[] = [];
  for (const it of items) {
    const files: string[] = [];
    for (const p of it.files || []) {
      const [name] = await api.context.copyIn(ctx.folder, [p]).catch(() => [] as string[]);
      files.push(name ? joinPath(ctx.folder, name) : p);
    }
    out.push({ ...it, ...(it.files ? { files } : {}) });
  }
  return out;
}

registerRun('ai', async (ctx) => {
  if (!ctx.config.each || ctx.items.length <= 1) return [await oneTurn(ctx, await copiesFor(ctx, ctx.items), '')];
  const max = Math.max(1, Number(ctx.config.maxItems) || 10);
  const items = await copiesFor(ctx, ctx.items.slice(0, max));
  const out: Item[] = [];
  for (let i = 0; i < items.length; i++) {
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.step(`— Item ${i + 1} of ${items.length}${items[i].files?.length ? `: ${items[i].files!.map(fileName).join(', ')}` : ''}`);
    out.push(await oneTurn(ctx, [items[i]], `:${i + 1}`));
  }
  if (ctx.items.length > max) ctx.step(`Only the first ${max} items were done (Advanced: “At most this many items”).`);
  return out;
});
