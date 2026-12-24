// Settings → Pipelines → Models on this PC (Advanced, Kea 0.137): every model Kea can run on this PC, in one list
// (Whisper, Kokoro voices, text models, background removal, the face finder), with its size, licence and where it
// comes from; how much is downloaded; and Delete. Downloads start from a step (or the feature that uses the model),
// never from here, so nothing downloads without a step that wants it.
import { useEffect, useState } from 'react';
import { Check, Cpu, Trash2 } from 'lucide-react';
import { ask, toast } from '../../../../src/core/packs/api/store';
import { api } from '../../../../src/core/packs/api/api';
import { sizeText } from '../../../../src/core/packs/api/localModels';
import './local.css';

/** The models' manager in main (electron/core/engine/local.cjs). */
async function local(op: string, args: Record<string, any> = {}): Promise<any> {
  if (!api.pipelinesLocal) throw new Error('This copy of Kea can’t run models on this PC yet. Restart Kea to finish its update.');
  const r = await api.pipelinesLocal(op, args);
  if (r && typeof r === 'object' && typeof r.error === 'string') throw new Error(r.error);
  return r;
}

interface Row {
  key: string;
  label: string;
  task: string;
  blurb?: string;
  license: string;
  source: string;
  size: number;
  have: number;
  installed: boolean;
  download: { status: string; received: number; total: number; error?: string } | null;
}
const TASK: Record<string, string> = { 'text-to-speech': 'Voice', 'speech-to-text': 'Speech to text', text: 'Text', 'background-removal': 'Background removal', 'face-detection': 'Face finder' };

export function LocalModels() {
  const [data, setData] = useState<{ models: Row[]; free: number | null; folder: string } | null>(null);
  const [problem, setProblem] = useState('');
  const load = () =>
    local('catalog')
      .then((d) => (setData(d), setProblem('')))
      .catch((e) => setProblem(String(e?.message || e)));
  useEffect(() => {
    load();
  }, []);
  const used = (data?.models || []).reduce((a, m) => a + (m.have || 0), 0);
  return (
    <section data-testid="pl-local-models">
      <h3>Models on this PC</h3>
      <p className="pl-sub">AI models that run on this PC: free, and what you give them never leaves it. Each downloads once, when a step (or a feature such as voice typing) first needs it and you agree, into Kea’s own folder. Delete one to free the space; it downloads again if a step needs it.</p>
      {problem && <p className="pl-sub bad">{problem}</p>}
      {data && (
        <p className="pl-sub pl-models-free">
          Using {sizeText(used)}
          {data.free != null ? ` · ${sizeText(data.free)} free on this drive` : ''} · <span title={data.folder}>kept in Kea’s app data</span>
        </p>
      )}
      <div className="pl-list">
        {(data?.models || []).map((m) => (
          <div key={m.key} className="pl-row" data-model={m.key}>
            {m.installed ? <Check size={16} /> : <Cpu size={16} />}
            <div className="pl-main">
              <span className="pl-name">
                {m.label} <span className="pl-sub">· {TASK[m.task] || m.task}</span>
              </span>
              <span className="pl-sub">
                {sizeText(m.size)} · {m.license} ·{' '}
                {m.installed ? 'on this PC' : m.download?.status === 'downloading' ? `downloading, ${Math.floor(((m.download.received || 0) / Math.max(1, m.download.total || m.size)) * 100)}%` : m.have > 0 ? `partly downloaded (${sizeText(m.have)})` : 'not downloaded'} ·{' '}
                <a href={m.source} target="_blank" rel="noreferrer" title={m.source}>
                  source
                </a>
              </span>
            </div>
            {(m.installed || m.have > 0) && (
              <button
                className="icon-btn sm"
                title={`Delete ${m.label} (${sizeText(m.have || m.size)})`}
                onClick={async () => {
                  const b = await ask(`Delete ${m.label}?`, `This frees ${sizeText(m.have || m.size)}. Steps and features that use it will download it again (asking first) when they next need it.`, [
                    { id: 'cancel', label: 'Cancel' },
                    { id: 'ok', label: 'Delete', danger: true }
                  ]);
                  if (b !== 'ok') return;
                  try {
                    await local('remove', { key: m.key });
                    load();
                  } catch (e: any) {
                    toast(String(e?.message || e), 'error');
                  }
                }}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
