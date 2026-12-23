// A step's items, as a table (default), JSON, or the files they carry (Kea 0.133): used for a step's input and output
// in the side panel. Files open in Kea's own editors.
import { useMemo, useState } from 'react';
import { FileText } from 'lucide-react';
import { openPaths } from '../../../../src/core/packs/api/open';
import type { Item } from '../../lib/types';

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
const cell = (v: any) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v));
export type ItemsMode = 'table' | 'json' | 'files';

export function ItemsView({ items, mode: forced, empty }: { items: Item[]; mode?: ItemsMode; empty?: string }) {
  const files = useMemo(() => [...new Set(items.flatMap((i) => i.files || []))], [items]);
  const [mode, setMode] = useState<ItemsMode>(forced || 'table');
  const cols = useMemo(() => {
    const keys: string[] = [];
    for (const it of items.slice(0, 100)) for (const k of Object.keys(it.json || {})) if (!keys.includes(k) && keys.length < 24) keys.push(k);
    return keys;
  }, [items]);
  const hasText = items.some((i) => (i.text || '').trim());
  if (!items.length) return <div className="fl-help fl-items-empty">{empty || 'No items.'}</div>;
  return (
    <div className="fl-items" data-testid="flow-items">
      <div className="fl-items-bar">
        <span className="fl-help">
          {items.length} item{items.length === 1 ? '' : 's'}
          {files.length ? ` · ${files.length} file${files.length === 1 ? '' : 's'}` : ''}
        </span>
        <span className="tb-spacer" />
        <div className="fl-seg" role="tablist">
          {(['table', 'json', 'files'] as ItemsMode[]).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)} disabled={m === 'files' && !files.length}>
              {m === 'table' ? 'Table' : m === 'json' ? 'JSON' : 'Files'}
            </button>
          ))}
        </div>
      </div>
      {mode === 'table' && (
        <div className="fl-table-wrap">
          <table className="fl-table">
            <thead>
              <tr>
                <th>#</th>
                {cols.map((c) => (
                  <th key={c}>{c}</th>
                ))}
                {hasText && <th>text</th>}
                {files.length > 0 && <th>files</th>}
              </tr>
            </thead>
            <tbody>
              {items.slice(0, 100).map((it, i) => (
                <tr key={i}>
                  <td className="n">{i + 1}</td>
                  {cols.map((c) => (
                    <td key={c} title={cell(it.json?.[c])}>
                      {cell(it.json?.[c]).slice(0, 120)}
                    </td>
                  ))}
                  {hasText && <td title={it.text || ''}>{(it.text || '').slice(0, 200)}</td>}
                  {files.length > 0 && <td>{(it.files || []).map(fileName).join(', ')}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {items.length > 100 && <div className="fl-help">…and {items.length - 100} more (JSON shows them all).</div>}
        </div>
      )}
      {mode === 'json' && <pre className="fl-json">{JSON.stringify(items, null, 2).slice(0, 200000)}</pre>}
      {mode === 'files' && (
        <div className="fl-log-files">
          {files.map((p) => (
            <button key={p} className="fl-file" title={`Open ${p}`} onClick={() => openPaths([p])}>
              <FileText size={13} /> {fileName(p)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
