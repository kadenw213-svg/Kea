// A Generate step's "Your service" (Kea 0.152): one of the person's own generation services that makes this step's
// kind of file, with its price, and a way to set one up (Settings → Connections → Your own generation service).
import { useEffect } from 'react';
import { Plus } from 'lucide-react';
import { openSettings } from '../../../../src/core/packs/api/settings';
import { useGenServices } from '../../../../src/core/packs/api/genServices';
import { UNIT_WORDS } from '../../lib/genCustom';
import type { FieldSpec, FlowNode } from '../../lib/types';

const KIND: Record<string, string> = { 'gen-image': 'image', 'gen-video': 'video', 'gen-voice': 'voice', 'gen-music': 'music', 'gen-sfx': 'sfx' };

export function GenServiceField({ f, node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any) => void }) {
  const { list, loaded, reload } = useGenServices();
  useEffect(() => {
    if (!loaded) void reload();
  }, [loaded, reload]);
  const kind = KIND[node.type] || 'image';
  const fits = list.filter((s) => (s.kinds as string[]).includes(kind));
  const v = String(node.config[f.key] ?? '');
  const cur = list.find((s) => s.name.toLowerCase() === v.trim().toLowerCase());
  return (
    <div className="fl-row" data-testid="fl-genservice">
      <select className="select" value={cur ? cur.name : v} onChange={(e) => onChange(f.key, e.target.value)}>
        <option value="">{fits.length ? 'Pick your service' : 'None set up for this yet'}</option>
        {fits.map((s) => (
          <option key={s.name} value={s.name}>
            {s.name}
            {typeof s.price.amount === 'number' ? ` ($${s.price.amount} for ${UNIT_WORDS[s.price.unit]})` : ' (no price yet)'}
          </option>
        ))}
        {v && !cur && <option value={v}>{v} (not on this PC)</option>}
      </select>
      <button className="btn sm ghost" title="Set up a service" onClick={() => openSettings('connections')}>
        <Plus size={14} /> Set one up
      </button>
    </div>
  );
}
