// A step's "model on this PC" setting (Kea 0.137): the choice (each with its size), what it's good for and its licence,
// whether it's on this PC, and a Download button that asks first (with the size) and shows the progress. Nothing
// downloads until the person presses it here or agrees when a run they started asks.
import { useEffect, useState } from 'react';
import { Check, HardDriveDownload, Loader2, Pause } from 'lucide-react';
import { api } from '../../../../src/core/packs/api/api';
import { toast } from '../../../../src/core/packs/api/store';
import { localModel, progressText, sizeText, type LocalState } from '../../lib/localModels';
import { confirmDownload, local } from '../../lib/nodes/local';
import type { FieldSpec, FlowNode } from '../../lib/types';
import './local.css';

export function LocalModelField({ f, node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any) => void }) {
  const key = String(node.config[f.key] ?? f.default ?? '');
  const m = localModel(key);
  const [s, setS] = useState<LocalState | null>(null);
  const downloading = s?.download?.status === 'downloading' || s?.download?.status === 'verifying';
  useEffect(() => {
    let live = true;
    setS(null);
    const load = () =>
      local('state', { key })
        .then((x) => live && setS(x))
        .catch(() => {});
    load();
    const off = api.onPipelinesLocalState?.((x) => x.key === key && live && setS(x as LocalState));
    return () => {
      live = false;
      off?.();
    };
  }, [key]);
  // (A download started somewhere else, e.g. a run: keep the bar moving.)
  useEffect(() => {
    if (!downloading) return;
    const t = setInterval(() => local('state', { key }).then(setS).catch(() => {}), 1000);
    return () => clearInterval(t);
  }, [downloading, key]);
  const download = async () => {
    if (!(await confirmDownload(key))) return;
    try {
      setS((x) => (x ? { ...x, download: { status: 'downloading', received: x.have, total: x.size } } : x));
      setS(await local('ensure', { key }));
      toast(`${m?.label || key} is on this PC now.`, 'success');
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
      local('state', { key }).then(setS).catch(() => {});
    }
  };
  const pct = s?.download ? Math.floor(((s.download.received || 0) / Math.max(1, s.download.total || s.size)) * 100) : 0;
  return (
    <div className="fl-local" data-testid="fl-local-model">
      <select className="select" value={key} onChange={(e) => onChange(f.key, e.target.value)}>
        {(f.options || []).map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
      {m && (
        <span className="fl-help">
          {m.note[0].toUpperCase() + m.note.slice(1)}. {sizeText(m.size)}, {m.license} licence. Runs on this PC: free, and nothing you give it leaves this PC.
        </span>
      )}
      {s && (
        <div className={`fl-local-state ${s.installed ? 'ok' : s.download?.status === 'error' ? 'bad' : ''}`}>
          {s.installed ? <Check size={14} /> : downloading ? <Loader2 size={14} className="spin-slow" /> : <HardDriveDownload size={14} />}
          <span>{progressText(key, s)}</span>
          {!s.installed && !downloading && (
            <button className="btn sm" data-testid="fl-local-download" onClick={download}>
              {s.have > 0 ? 'Carry on downloading' : `Download (${sizeText(s.size)})`}
            </button>
          )}
          {downloading && (
            <button className="btn sm ghost" onClick={() => local('pause', { key }).catch(() => {})}>
              <Pause size={13} /> Pause
            </button>
          )}
        </div>
      )}
      {downloading && (
        <div className="fl-local-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}
