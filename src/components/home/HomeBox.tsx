// Home's one box (2026-12-03 redesign): find a file, run a command, or ask Kea, from one place. It replaces the Ask bar
// and the recent-files search. Typing lists matching files first (recent files, then files with the words inside
// them), then Kea's commands and places, and last "Ask Kea: …". Enter runs the highlighted row; Ctrl+Enter always
// asks. Something that reads as a question ("how do I…", ends in "?", four words or more) puts "Ask Kea" first.
// Ctrl+K or / puts the cursor here; ↓ from the empty box moves into Up next.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { api, RecentEntry } from '../../lib/api';
import { askItem, paletteItems, type Item } from '../CommandPalette';
import { FolderChip, askKea } from './AskBar';
import { registerHomeBox } from './homeNav';
import { useHubStatus } from '../account/hubStore';

const FILE_GROUPS = new Set(['Recent files', 'Inside files']);
const QUESTION = /^(what|how|why|when|where|who|which|can|could|should|would|is|are|do|does|did|explain|help|write|make|summari[sz]e|tell)\b/i;
export const looksLikeQuestion = (q: string) => /\?\s*$/.test(q) || QUESTION.test(q.trim()) || q.trim().split(/\s+/).length >= 4;

export function HomeBox({ ask = true }: { ask?: boolean }) {
  const [q, setQ] = useState('');
  const [focused, setFocused] = useState(false);
  const [sel, setSel] = useState(0);
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const [hits, setHits] = useState<{ path: string; name: string; snippet: string }[] | null>(null);
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const status = useHubStatus();
  const signedOut = !!status && status.state === 'none';

  useEffect(() => {
    registerHomeBox(input.current);
    return () => registerHomeBox(null);
  }, []);
  // Recent files, read when the box is used (not on every Home render).
  useEffect(() => {
    if (focused) api.getRecent().then(setRecent).catch(() => {});
  }, [focused]);
  // Words inside files, once there are three letters (after a short pause).
  useEffect(() => {
    if (q.trim().length < 3) return setHits(null);
    let alive = true;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const r = await api.searchContent(q.trim());
        if (alive) setHits(r);
      } catch {
        if (alive) setHits([]);
      } finally {
        if (alive) setSearching(false);
      }
    }, 450);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const clear = () => {
    setQ('');
    input.current?.blur();
  };
  const items = useMemo<Item[]>(() => {
    const text = q.trim();
    if (!text) return [];
    const all = paletteItems(text, { recent, hits, close: clear, max: 40 });
    const seen = new Set<string>();
    const files = all.filter((i) => FILE_GROUPS.has(i.group)).filter((i) => {
      const key = i.id.replace(/^(rec|in)-/, '').toLowerCase();
      return seen.has(key) ? false : (seen.add(key), true);
    });
    const rest = all.filter((i) => !FILE_GROUPS.has(i.group));
    const list = [...files.slice(0, 5), ...rest.slice(0, files.length ? 4 : 7)];
    if (!ask) return list;
    const a = askItem(text, clear, null, () => askKea(text));
    if (signedOut) a.hint = 'Needs your Kea account';
    return looksLikeQuestion(text) || !list.length ? [a, ...list] : [...list, a];
  }, [q, recent, hits, ask, signedOut]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('.hb-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const open = focused && q.trim().length > 0;
  let lastGroup = '';
  return (
    <div className={`hb ${open ? 'open' : ''}`} role="search">
      <div className="hb-bar">
        <Search size={17} className="hb-icon" aria-hidden />
        <input
          ref={input}
          className="hb-input"
          role="combobox"
          aria-label="Search files, run a command, or ask Kea"
          aria-expanded={open}
          aria-controls="hb-list"
          aria-activedescendant={open && items[sel] ? `hb-${sel}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={ask ? 'Search files, run a command, or ask Kea…' : 'Search files or run a command…'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!q.trim()) (document.querySelector('.kh [data-nav]') as HTMLElement | null)?.focus();
              else setSel((s) => Math.min(items.length - 1, s + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === 'Enter' && q.trim()) {
              e.preventDefault();
              if ((e.ctrlKey || e.metaKey) && ask) {
                const text = q;
                clear();
                askKea(text);
              } else items[sel]?.run();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              if (q) setQ('');
              else input.current?.blur();
            }
          }}
        />
        {searching && <Loader2 size={15} className="spin muted" />}
        {ask && <FolderChip />}
        <kbd className="hb-key" aria-hidden>
          Ctrl K
        </kbd>
      </div>
      {open && (
        <div className="hb-list" id="hb-list" role="listbox" ref={listRef} onMouseDown={(e) => e.preventDefault()}>
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <div key={it.id} role="presentation">
                {head && <div className="hb-group">{head}</div>}
                <div id={`hb-${i}`} role="option" aria-selected={i === sel} className={`hb-item ${i === sel ? 'on' : ''} ${it.id === 'ask' ? 'ask' : ''}`} onMouseMove={() => setSel(i)} onClick={() => it.run()}>
                  <span className="hb-ic">{it.icon}</span>
                  <span className="hb-label">{it.label}</span>
                  {it.hint && <span className="hb-hint">{it.hint}</span>}
                </div>
              </div>
            );
          })}
          {!items.length && <div className="hb-empty">{searching ? 'Looking inside your files…' : 'Nothing found.'}</div>}
          <div className="hb-foot">↑↓ to move · Enter to open{ask ? ' · Ctrl+Enter to ask Kea' : ''} · Esc to clear</div>
        </div>
      )}
    </div>
  );
}
