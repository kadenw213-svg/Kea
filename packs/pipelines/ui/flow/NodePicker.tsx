// The node picker: a searchable list of every node type, grouped by the job it does (pickerGroups.ts, Kea 0.138: "Send
// and share", "Spreadsheets and data"…; old names still find their step), opened by
// "Add step", a + on an output, a link dropped on empty canvas, or Tab. "My blocks" (Kea 0.133) lists the person's own
// custom blocks (blocks.ts).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Search, Package, Plug, Network, X } from 'lucide-react';
import { useSavedApis } from '../../../../src/core/packs/api/savedApis';
import { opStep, searchApiOps } from '../../../../src/core/packs/api/apiImport';
import { mcpToolStep, searchMcpTools, toolLabel, useMcpServers } from '../../../../src/core/packs/api/mcpServers';
import { forgetBlock, useBlocks, type BlockEntry } from '../../lib/blocks';
import { allSpecs } from '../../lib/specs';
import { pickerGroups } from '../../lib/pickerGroups';
import { NodeIcon, colorOf } from './icons';

export function NodePicker({ at, onPick, onPickBlock, onPickPreset, onClose, noTriggers }: { at: { x: number; y: number }; onPick: (type: string) => void; onPickBlock?: (b: BlockEntry) => void; onPickPreset?: (p: { type: string; title: string; config: Record<string, any> }) => void; onClose: () => void; noTriggers?: boolean }) {
  const blocks = useBlocks((s) => s.blocks);
  // (Kea 0.143: each connected MCP server's tools, as ready-made steps: Settings → Connections → Tools from an MCP server.)
  const mcpServers = useMcpServers((s) => s.servers);
  // (Kea 0.150: each saved API's operations, as ready-made “Call a web address” steps.)
  const savedApis = useSavedApis((s) => s.apis);
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8)) });
  }, [at.x, at.y]);
  useEffect(() => {
    const down = (e: PointerEvent) => !(e.target instanceof Node && ref.current?.contains(e.target)) && onClose();
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [onClose]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = pickerGroups(allSpecs(), q, noTriggers);
  const flat = groups.flatMap((g) => g.list);
  return (
    <div
      className="fl-picker"
      ref={ref}
      style={pos}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
        else if (e.key === 'ArrowDown') (e.preventDefault(), setI((x) => Math.min(flat.length - 1, x + 1)));
        else if (e.key === 'ArrowUp') (e.preventDefault(), setI((x) => Math.max(0, x - 1)));
        else if (e.key === 'Enter' && flat[i]) onPick(flat[i].type);
      }}
    >
      <div className="fl-picker-search">
        <Search size={15} />
        <input autoFocus placeholder="Search steps" value={q} onChange={(e) => (setQ(e.target.value), setI(0))} />
      </div>
      <div className="fl-picker-list">
        {onPickBlock && blocks.filter((b) => words.every((w) => `${b.title} ${b.what}`.toLowerCase().includes(w))).length > 0 && (
          <div>
            <div className="fl-picker-cat">
              <Package size={12} /> My blocks
            </div>
            {blocks
              .filter((b) => words.every((w) => `${b.title} ${b.what}`.toLowerCase().includes(w)))
              .map((b) => (
                // (Audit 2026-12-11 L1: a block can be taken off the list; its file stays where it is.)
                <div key={b.path} style={{ display: 'flex', alignItems: 'center' }}>
                  <button className="fl-picker-item" style={{ flex: 1, minWidth: 0 }} onClick={() => onPickBlock(b)} title={b.path} data-block={b.title}>
                    <span className="fl-badge" style={{ background: '#b4c5ff' }}>
                      <Package size={14} />
                    </span>
                    <span className="fl-picker-text">
                      <b>{b.title}</b>
                      <span>{b.what || 'Your own block.'}</span>
                    </span>
                  </button>
                  <button className="icon-btn sm" title={`Remove “${b.title}” from My blocks (its file stays)`} aria-label={`Remove ${b.title} from My blocks`} data-forget-block={b.title} onClick={() => forgetBlock(b.path)}>
                    <X size={13} />
                  </button>
                </div>
              ))}
          </div>
        )}
        {onPickPreset &&
          (() => {
            const found = searchMcpTools(mcpServers, q);
            if (!found.length) return null;
            const shown = q.trim() ? found : found.slice(0, 12);
            return (
              <div data-group="mcp-tools">
                <div className="fl-picker-cat">
                  <Plug size={12} /> Your MCP tools
                </div>
                {shown.map(({ server, tool }) => (
                  <button key={`${server.url}|${tool.name}`} className="fl-picker-item" onClick={() => onPickPreset(mcpToolStep(server, tool))} title={server.url} data-mcp-tool={tool.name}>
                    <span className="fl-badge" style={{ background: colorOf('mcp') }}>
                      <NodeIcon type="mcp" size={14} />
                    </span>
                    <span className="fl-picker-text">
                      <b>
                        {server.name}: {toolLabel(tool)}
                      </b>
                      <span>{tool.description || (tool.changes ? 'Changes or sends something (asks you first).' : 'Reads only.')}</span>
                    </span>
                  </button>
                ))}
                {shown.length < found.length && <div className="fl-picker-more">{found.length - shown.length} more: type to search them.</div>}
              </div>
            );
          })()}
        {onPickPreset &&
          (() => {
            const found = searchApiOps(savedApis, q);
            if (!found.length) return null;
            const shown = q.trim() ? found : found.slice(0, 8);
            return (
              <div data-group="api-ops">
                <div className="fl-picker-cat">
                  <Network size={12} /> Your APIs
                </div>
                {shown.map(({ api, op }) => (
                  <button key={`${api.name}|${op.id}`} className="fl-picker-item" onClick={() => onPickPreset(opStep(api, op))} title={`${op.method} ${api.baseUrl}${op.path}`} data-api-op={op.id}>
                    <span className="fl-badge" style={{ background: colorOf('http') }}>
                      <NodeIcon type="http" size={14} />
                    </span>
                    <span className="fl-picker-text">
                      <b>
                        {api.name}: {op.summary}
                      </b>
                      <span>
                        {op.method} {op.path}
                      </span>
                    </span>
                  </button>
                ))}
                {shown.length < found.length && <div className="fl-picker-more">{found.length - shown.length} more: type to search them.</div>}
              </div>
            );
          })()}
        {groups.map((g) => (
          <div key={g.group.id} data-group={g.group.id}>
            <div className="fl-picker-cat">
              <span className="fl-cat-dot" style={{ background: g.group.color }} /> {g.group.label}
            </div>
            {g.list.map((s) => (
              <button key={s.type} className={`fl-picker-item ${flat[i]?.type === s.type ? 'on' : ''}`} onClick={() => onPick(s.type)} onMouseEnter={() => setI(flat.indexOf(s))} title={s.what} data-type={s.type}>
                <span className="fl-badge" style={{ background: colorOf(s.type) }}>
                  <NodeIcon type={s.type} size={14} />
                </span>
                <span className="fl-picker-text">
                  <b>{s.title}</b>
                  <span>{s.what}</span>
                </span>
              </button>
            ))}
          </div>
        ))}
        {!flat.length && <div className="empty-note">No step matches “{q}”.</div>}
      </div>
    </div>
  );
}
